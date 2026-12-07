import { Injectable } from '@nestjs/common';
import { METRICS_CONFIG } from '../constants/metrics.constants.js';

export interface RawServerMetrics {
  cpuPercent: number;
  memoryPercent: number;
  networkMbps: number;
  avgResponseTimeMs: number;
  activeConnections: number;
}

@Injectable()
export class WeightCalculator {
  calculate(metrics: RawServerMetrics): number {
    const { CEILINGS, FORMULA } = METRICS_CONFIG;

    // 1. Normalize all metrics to 0 - 100
    const C_i = Math.min(100, Math.max(0, metrics.cpuPercent));
    const M_i = Math.min(100, Math.max(0, metrics.memoryPercent));
    const N_i = Math.min(100, (metrics.networkMbps / CEILINGS.MAX_NETWORK_MBPS) * 100);
    const R_i = Math.min(100, (metrics.avgResponseTimeMs / CEILINGS.SLA_RESPONSE_MS) * 100);
    const A_i = Math.min(100, (metrics.activeConnections / CEILINGS.MAX_CONNECTIONS) * 100);

    // 2. Calculate Pressure P_i
    const P_i =
      FORMULA.W_CPU * C_i +
      FORMULA.W_MEM * M_i +
      FORMULA.W_NET * N_i +
      FORMULA.W_RES * R_i +
      FORMULA.W_CON * A_i;

    // 3. Calculate Weight W_i = K / (epsilon + P_i)
    const rawWeight = FORMULA.K / (FORMULA.EPSILON + P_i);

    return Math.max(1, Math.min(256, Math.round(rawWeight)));
  }
}
