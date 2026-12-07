import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { OrderCreatedV1 } from '../../../../events/orders/order-created.v1.js';
import type { EmailDeliveryRepositoryPort } from '../../application/ports/email-delivery-repository.port.js';

@Injectable()
export class EmailDeliveryTypeOrmRepository implements EmailDeliveryRepositoryPort {
  constructor(private readonly db: DataSource) {}

  async deliverOnce(
    job: OrderCreatedV1,
    send: () => Promise<{ messageId: string }>,
  ): Promise<'sent' | 'duplicate'> {
    return this.db.transaction(async (manager) => {
      // Serialize duplicate events across workers until the delivery receipt commits.
      await manager.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [job.eventId],
      );
      const existing: unknown[] = await manager.query(
        'SELECT event_id FROM order_email_deliveries WHERE event_id=$1',
        [job.eventId],
      );
      if (existing.length) return 'duplicate';
      const result = await send();
      await manager.query(
        `INSERT INTO order_email_deliveries (event_id, order_id, recipient, provider_message_id) VALUES ($1,$2,$3,$4)`,
        [job.eventId, job.orderId, job.customerEmail, result.messageId],
      );
      return 'sent';
    });
  }
}
