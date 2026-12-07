import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { METRICS_CONFIG } from './constants/metrics.constants.js';
import { SystemMetricsCollector } from './collectors/system-metrics.collector.js';
import { TrafficMetricsCollector } from './collectors/traffic-metrics.collector.js';
import { WeightCalculator, RawServerMetrics } from './calculators/weight.calculator.js';
import { HaproxyAgentServer } from './agent/haproxy-agent.server.js';

@Injectable()
export class MetricsService implements OnModuleInit, OnModuleDestroy {
  private currentWeight = 256;
  private latestSnapshot: RawServerMetrics = {
    cpuPercent: 0,
    memoryPercent: 0,
    networkMbps: 0,
    avgResponseTimeMs: 0,
    activeConnections: 0,
  };
  private intervalRef: NodeJS.Timeout;

  constructor(
    private readonly systemCollector: SystemMetricsCollector,
    private readonly trafficCollector: TrafficMetricsCollector,
    private readonly weightCalculator: WeightCalculator,
    private readonly agentServer: HaproxyAgentServer,
  ) {}

  onModuleInit(): void {
    this.intervalRef = setInterval(
      () => this.refreshWeight(),
      METRICS_CONFIG.UPDATE_INTERVAL_MS,
    );
    this.agentServer.start(METRICS_CONFIG.AGENT_PORT, () => this.currentWeight);
  }

  onModuleDestroy(): void {
    clearInterval(this.intervalRef);
    this.agentServer.stop();
  }

  private refreshWeight(): void {
    this.latestSnapshot = {
      cpuPercent: this.systemCollector.getCpuPercent(),
      memoryPercent: this.systemCollector.getMemoryPercent(),
      networkMbps: this.systemCollector.getNetworkMbps(),
      avgResponseTimeMs: this.trafficCollector.getAverageResponseTime(),
      activeConnections: this.trafficCollector.getActiveConnections(),
    };

    this.currentWeight = this.weightCalculator.calculate(this.latestSnapshot);
  }

  getDebugStats() {
    return {
      calculatedWeight: this.currentWeight,
      cpuPercent: Number(this.latestSnapshot.cpuPercent.toFixed(2)),
      memoryPercent: Number(this.latestSnapshot.memoryPercent.toFixed(2)),
      networkMbps: Number(this.latestSnapshot.networkMbps.toFixed(3)),
      avgResponseTimeMs: Number(this.latestSnapshot.avgResponseTimeMs.toFixed(2)),
      activeConnections: this.latestSnapshot.activeConnections,
    };
  }
}
