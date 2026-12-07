import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { SystemMetricsCollector } from './collectors/system-metrics.collector.js';
import { TrafficMetricsCollector } from './collectors/traffic-metrics.collector.js';
import { WeightCalculator } from './calculators/weight.calculator.js';
import { HaproxyAgentServer } from './agent/haproxy-agent.server.js';
import { MetricsService } from './metrics.service.js';
import { MetricsInterceptor } from './metrics.interceptor.js';

@Module({
  providers: [
    SystemMetricsCollector,
    TrafficMetricsCollector,
    WeightCalculator,
    HaproxyAgentServer,
    MetricsService,
    {
      provide: APP_INTERCEPTOR,
      useClass: MetricsInterceptor,
    },
  ],
  exports: [MetricsService],
})
export class MetricsModule {}
