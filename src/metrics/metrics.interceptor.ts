import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { TrafficMetricsCollector } from './collectors/traffic-metrics.collector.js';

@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  constructor(private readonly trafficCollector: TrafficMetricsCollector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const req = context.switchToHttp().getRequest();
    if (req.url === '/api/v1/health') {
      return next.handle();
    }

    this.trafficCollector.incrementConnections();
    const start = process.hrtime.bigint();

    return next.handle().pipe(
      finalize(() => {
        const end = process.hrtime.bigint();
        const durationMs = Number(end - start) / 1_000_000;
        this.trafficCollector.recordResponseTime(durationMs);
        this.trafficCollector.decrementConnections();
      }),
    );
  }
}
