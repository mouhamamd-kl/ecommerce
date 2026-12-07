import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { OutboxWriter } from '../../../../core/outbox/outbox-writer.service.js';
import type { OutboxDelivery } from '../../../../core/outbox/ports/outbox-delivery-handler.port.js';
import type { OrderCreatedV1 } from '../../../../events/orders/order-created.v1.js';
import type { OrderRealtimeDelivery } from '../../../../events/orders/order-updated.v1.js';
import type { OrderEventsPort } from '../../application/ports/services/order-events.port.js';
import type { OrderTransactionContext } from '../../application/ports/services/order-transaction-context.js';
import type { Order } from '../../domain/entities/order.entity.js';
import { TypeOrmOrderTransactionContext } from '../persistence/typeorm-order-transaction-context.js';

@Injectable()
export class OrderEventsOutboxAdapter implements OrderEventsPort {
  constructor(private readonly outbox: OutboxWriter) {}
  created(transaction: OrderTransactionContext, order: Order): Promise<void> {
    return this.append(transaction, order, true);
  }
  updated(transaction: OrderTransactionContext, order: Order): Promise<void> {
    return this.append(transaction, order, false);
  }

  private async append(
    transaction: OrderTransactionContext,
    order: Order,
    created: boolean,
  ): Promise<void> {
    if (!(transaction instanceof TypeOrmOrderTransactionContext))
      throw new Error('Invalid order transaction context.');
    if (order.id === null)
      throw new Error('Order events require a persisted order ID.');
    const manager = transaction.manager;
    const eventId = randomUUID();
    const data = {
      eventId,
      orderId: order.id,
      status: order.status,
      updatedAt: order.updatedAt.toISOString(),
    };
    const event = created ? 'order.created' : 'order.updated';
    const deliveries: OutboxDelivery[] = [
      'private-admin.orders',
      `private-orders.${order.id}`,
    ].map((channel) => ({
      id: randomUUID(),
      kind: 'realtime',
      payload: { channel, event, data } satisfies OrderRealtimeDelivery,
    }));
    if (created) {
      const [customer]: Array<{ email: string }> = await manager.query(
        'SELECT email FROM "user" WHERE id=$1',
        [order.userId],
      );
      if (!customer) throw new Error('Order customer is missing.');
      const payload: OrderCreatedV1 = {
        version: 1,
        eventId,
        orderId: order.id,
        customerEmail: customer.email,
        total: Number(order.total),
      };
      deliveries.push({ id: eventId, kind: 'email', payload });
    }
    await this.outbox.append(manager, deliveries);
  }
}
