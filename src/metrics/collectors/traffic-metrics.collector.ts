import { Injectable } from '@nestjs/common';
import { METRICS_CONFIG } from '../constants/metrics.constants.js';

@Injectable()
export class TrafficMetricsCollector {
  private activeConnections = 0;
  private responseTimes: number[] = [];

  incrementConnections(): void {
    this.activeConnections++;
  }

  decrementConnections(): void {
    this.activeConnections = Math.max(0, this.activeConnections - 1);
  }

  recordResponseTime(ms: number): void {
    this.responseTimes.push(ms);
    if (this.responseTimes.length > METRICS_CONFIG.MAX_RESPONSE_SAMPLES) {
      this.responseTimes.shift();
    }
  }

  getActiveConnections(): number {
    return this.activeConnections;
  }

  getAverageResponseTime(): number {
    if (this.responseTimes.length === 0) return 0;
    const sum = this.responseTimes.reduce((a, b) => a + b, 0);
    return sum / this.responseTimes.length;
  }
}
