param(
    [string]$BaseUrl = "http://localhost:3000",
    [string]$StatsUrl = "http://localhost:8404/stats",
    [string]$MailpitUrl = "http://localhost:8025",
    [string]$LoginEndpoint = "/api/v1/auth/customer/login",   # Customer login: /api/v1/auth/customer/login (admin login: /api/v1/auth/admin/login)
    [string]$RegisterEndpoint = "/api/v1/auth/customer/register",
    [string]$LoadEndpoint = "/api/v1/products",     # Public GET route: /api/v1/products
    [int]$Connections = 100,
    [int]$DurationSeconds = 60,
    [string]$OrderEndpoint = "/api/v1/orders",
    [string]$OrderPayload = '{"shippingAddress":"123 Test Street, Testville","paymentMethod":"cash_on_delivery"}',
    [string]$CartEndpoint = "/api/v1/cart/items",
    [int]$CartProductId = 1,
    [int]$OrderCount = 12
)

$ErrorActionPreference = "Stop"

function Write-Header($title) {
    Write-Host "`n=======================================================" -ForegroundColor Cyan
    Write-Host " $title" -ForegroundColor Cyan
    Write-Host "=======================================================" -ForegroundColor Cyan
}

# 1. Verify Docker Containers & Replicas
Write-Header "1. Checking Containers & Email Worker Replicas"
$psOutput = docker compose ps --format json | ConvertFrom-Json
if (-not $psOutput) {
    throw "No running containers found. Start the stack first with: docker compose up -d"
}

$psOutput | Select-Object Service, Name, State, Health | Format-Table -AutoSize

$workerCount = ($psOutput | Where-Object { $_.Service -eq "email-worker" -and $_.State -eq "running" }).Count
if ($workerCount -lt 3) {
    Write-Warning "Expected 3 running email-worker replicas, found $workerCount."
} else {
    Write-Host "OK: All $workerCount email-worker replicas are running." -ForegroundColor Green
}

# 2. Check HAProxy Stats Availability
Write-Header "2. Checking HAProxy Stats Dashboard"
try {
    $haproxyResp = Invoke-WebRequest -Uri $StatsUrl -UseBasicParsing -TimeoutSec 5
    if ($haproxyResp.StatusCode -eq 200) {
        Write-Host "OK: HAProxy Stats UI reachable at $StatsUrl" -ForegroundColor Green
    }
} catch {
    throw "Cannot reach HAProxy Stats at $StatsUrl. Check haproxy container logs."
}

# # 3. Sample Idle Weights Across app-1, app-2, app-3
# Write-Header "3. Baseline Idle Weights (15 Samples via HAProxy)"
# $idleSamples = @()
# for ($i = 1; $i -le 15; $i++) {
#     try {
#         $res = Invoke-RestMethod -Uri $StatsUrl -TimeoutSec 3
#         $idleSamples += $res
#     } catch {
#         Write-Warning "Request $i to $StatsUrl failed: $_"
#     }
# }

# $idleSamples | Group-Object container | ForEach-Object {
#     $avgWeight = ($_.Group | Measure-Object -Property calculatedWeight -Average).Average
#     $avgCpu    = ($_.Group | Measure-Object -Property cpuPercent -Average).Average
#     $avgMem    = ($_.Group | Measure-Object -Property memoryPercent -Average).Average
#     [PSCustomObject]@{
#         Container       = $_.Name
#         RequestsHandled = $_.Count
#         AvgWeight       = [math]::Round($avgWeight, 1)
#         AvgCpuPercent   = [math]::Round($avgCpu, 2)
#         AvgMemPercent   = [math]::Round($avgMem, 2)
#     }
# } | Sort-Object AvgWeight -Descending | Format-Table -AutoSize

# 4. Run Load Test & Observe Dynamic Weight Shifting
Write-Header "4. Running Load Test ($Connections connections for ${DurationSeconds}s)"
$targetUrl = "$BaseUrl$LoadEndpoint"
Write-Host "Target: $targetUrl" -ForegroundColor Yellow

$pollJob = Start-Job -ScriptBlock {
    param($url, $seconds)
    $samples = @()
    $end = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $end) {
        try {
            $samples += Invoke-RestMethod -Uri $url -TimeoutSec 2
        } catch {}
        Start-Sleep -Milliseconds 300
    }
    return $samples
} -ArgumentList $StatsUrl, $DurationSeconds

if (Get-Command npx -ErrorAction SilentlyContinue) {
    npx --yes autocannon -c $Connections -d $DurationSeconds $targetUrl
} else {
    Write-Host "npx not found; using PowerShell parallel HTTP flood..." -ForegroundColor Yellow
    $endTime = (Get-Date).AddSeconds($DurationSeconds)
    1..$Connections | ForEach-Object -Parallel {
        while ((Get-Date) -lt $using:endTime) {
            try { Invoke-WebRequest -Uri $using:targetUrl -UseBasicParsing -TimeoutSec 3 | Out-Null } catch {}
        }
    } -ThrottleLimit $Connections
}

# $loadSamples = Receive-Job -Job $pollJob -Wait
# Remove-Job -Job $pollJob

# Write-Header "5. Under-Load Weight & Traffic Distribution"
# $loadSamples | Group-Object container | ForEach-Object {
#     $avgWeight = ($_.Group | Measure-Object -Property calculatedWeight -Average).Average
#     $minWeight = ($_.Group | Measure-Object -Property calculatedWeight -Minimum).Minimum
#     $avgCpu    = ($_.Group | Measure-Object -Property cpuPercent -Average).Average
#     $avgMem    = ($_.Group | Measure-Object -Property memoryPercent -Average).Average
#     [PSCustomObject]@{
#         Container     = $_.Name
#         Samples       = $_.Count
#         AvgWeight     = [math]::Round($avgWeight, 1)
#         MinWeight     = $minWeight
#         AvgCpuPercent = [math]::Round($avgCpu, 2)
#         AvgMemPercent = [math]::Round($avgMem, 2)
#     }
# } | Sort-Object AvgWeight -Descending | Format-Table -AutoSize

# 6. Test Parallel Orders -> RabbitMQ -> 3 Email Workers -> Mailpit
Write-Header "7. Testing $OrderCount Parallel Orders -> RabbitMQ -> 3 Email Workers -> Mailpit"
    $beforeEmails = 0
    try {
        $inbox = Invoke-RestMethod -Uri "$MailpitUrl/api/v1/messages"
        if ($inbox.messages) { $beforeEmails = @($inbox.messages).Count }
    } catch {}

    # Orders are created from a customer's cart, so register a customer per order, add a product, then check out.
    $orderTokens = @()
    for ($i = 1; $i -le $OrderCount; $i++) {
        $regEmail = "load-test-${i}-$(([guid]::NewGuid().ToString('N').Substring(0, 8)))@example.test"
        $regPassword = [guid]::NewGuid().ToString('N')
        $registerBody = @{ email = $regEmail; password = $regPassword } | ConvertTo-Json
        try {
            $registerResponse = Invoke-RestMethod -Uri "$BaseUrl$RegisterEndpoint" -Method POST -ContentType "application/json" -Body $registerBody
            $regToken = $registerResponse.access_token
            if (-not $regToken) { $regToken = $registerResponse.data.access_token }
            if (-not $regToken) { throw "Registration response did not include an access_token." }
            $regHeaders = @{
                Authorization  = "Bearer $regToken"
                "Content-Type" = "application/json"
            }
            $regCartBody = @{ productId = $CartProductId; quantity = 1 } | ConvertTo-Json
            Invoke-RestMethod -Uri "$BaseUrl$CartEndpoint" -Method POST -Headers $regHeaders -Body $regCartBody | Out-Null
            if ($regToken) { $orderTokens += $regToken }
        } catch {
            Write-Warning "Order $i customer setup failed: $_"
        }
    }

    $orderTokens | ForEach-Object -Parallel {
        $token = $_
        try {
            Invoke-RestMethod -Uri "$using:BaseUrl$using:OrderEndpoint" -Method POST -Headers @{ Authorization = "Bearer $token"; "Content-Type" = "application/json" } -Body $using:OrderPayload | Out-Null
            Write-Host "Order submitted." -ForegroundColor Gray
        } catch {
            Write-Warning "Order failed: $_"
        }
    } -ThrottleLimit 6

    Write-Host "Waiting 5 seconds for the 3 email workers to process RabbitMQ queue..." -ForegroundColor Yellow
    Start-Sleep -Seconds 5

    try {
        $inbox = Invoke-RestMethod -Uri "$MailpitUrl/api/v1/messages"
        $afterEmails = if ($inbox.messages) { @($inbox.messages).Count } else { 0 }
        $delivered = $afterEmails - $beforeEmails
        Write-Host "Mailpit new emails delivered: $delivered / $OrderCount" -ForegroundColor Green
    } catch {
        Write-Warning "Could not query Mailpit API at $MailpitUrl/api/v1/messages"
    }

Write-Host "`nRecent logs across email-worker replicas:" -ForegroundColor Cyan
docker compose logs --tail=15 email-worker

Write-Header "All Tests Completed"
Write-Host "Live HAProxy Stats: $StatsUrl"
Write-Host "Mailpit Inbox:      $MailpitUrl"
