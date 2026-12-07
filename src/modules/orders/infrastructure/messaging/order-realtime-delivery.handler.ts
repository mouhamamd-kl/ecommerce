import { Inject, Injectable } from '@nestjs/common';
import type {
  OutboxDelivery,
  OutboxDeliveryHandler,
} from '../../../../core/outbox/ports/outbox-delivery-handler.port.js';
import { parseOrderRealtimeDelivery } from '../../../../events/orders/order-updated.v1.js';
import {
  ORDER_REALTIME,
  type OrderRealtimePort,
} from '../../application/ports/services/order-realtime.port.js';

@Injectable()
export class OrderRealtimeDeliveryHandler implements OutboxDeliveryHandler {
  readonly kind = 'realtime';
  constructor(
    @Inject(ORDER_REALTIME) private readonly realtime: OrderRealtimePort,
  ) {}
  async deliver(delivery: OutboxDelivery): Promise<void> {
    const job = parseOrderRealtimeDelivery(delivery.payload);
    await this.realtime.publish(job.channel, job.event, job.data);
  }
}
