import { Injectable } from '@nestjs/common';
import * as os from 'os';
import * as fs from 'fs';

@Injectable()
export class SystemMetricsCollector {
  private lastCpuUsage = process.cpuUsage();
  private lastCpuTime = process.hrtime.bigint();
  private lastNetBytes = 0;
  private lastNetTime = Date.now();

  private readonly cpuLimitCores: number;
  private readonly memoryLimitBytes: number;

  constructor() {
    this.lastNetBytes = this.readNetworkBytes();
    this.cpuLimitCores = this.detectContainerCpuLimit();
    this.memoryLimitBytes = this.detectContainerMemoryLimit();
  }

  private detectContainerCpuLimit(): number {
    try {
      // cgroups v2 (modern Docker)
      const cpuMax = fs.readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim();
      const [quotaStr, periodStr] = cpuMax.split(' ');
      if (quotaStr !== 'max') {
        return parseInt(quotaStr, 10) / parseInt(periodStr, 10);
      }
    } catch {}
    return os.cpus().length || 1;
  }

  private detectContainerMemoryLimit(): number {
    try {
      // cgroups v2 (modern Docker)
      const memMax = fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
      if (memMax !== 'max') {
        return parseInt(memMax, 10);
      }
    } catch {}
    return os.totalmem();
  }

  private getContainerMemoryUsed(): number {
    try {
      // cgroups v2 current container memory usage
      const memCurrent = fs.readFileSync('/sys/fs/cgroup/memory.current', 'utf8').trim();
      return parseInt(memCurrent, 10);
    } catch {
      return process.memoryUsage().rss;
    }
  }

  getCpuPercent(): number {
    const nowCpuTime = process.hrtime.bigint();
    const cpuDiff = process.cpuUsage(this.lastCpuUsage);
    const elapsedMicros = Number(nowCpuTime - this.lastCpuTime) / 1000;

    const rawCpu = ((cpuDiff.user + cpuDiff.system) / (elapsedMicros * this.cpuLimitCores)) * 100;
    this.lastCpuUsage = process.cpuUsage();
    this.lastCpuTime = nowCpuTime;

    return Math.min(100, Math.max(0, rawCpu));
  }

  getMemoryPercent(): number {
    const usedMem = this.getContainerMemoryUsed();
    return Math.min(100, Math.max(0, (usedMem / this.memoryLimitBytes) * 100));
  }

  getNetworkMbps(): number {
    const nowNetTime = Date.now();
    const currentBytes = this.readNetworkBytes();
    const secondsElapsed = (nowNetTime - this.lastNetTime) / 1000;

    let mbps = 0;
    if (secondsElapsed > 0 && currentBytes >= this.lastNetBytes) {
      const bitsPerSec = ((currentBytes - this.lastNetBytes) * 8) / secondsElapsed;
      mbps = bitsPerSec / 1_000_000;
    }

    this.lastNetBytes = currentBytes;
    this.lastNetTime = nowNetTime;
    return mbps;
  }

  private readNetworkBytes(): number {
    try {
      const data = fs.readFileSync('/proc/net/dev', 'utf8');
      const lines = data.split('\n').slice(2);
      let totalBytes = 0;

      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 10 && !parts[0].startsWith('lo:')) {
          const rxBytes = parseInt(parts[1], 10) || 0;
          const txBytes = parseInt(parts[9], 10) || 0;
          totalBytes += rxBytes + txBytes;
        }
      }
      return totalBytes;
    } catch {
      return 0;
    }
  }
}
