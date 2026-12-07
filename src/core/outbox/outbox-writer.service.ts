import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { OutboxDelivery } from './ports/outbox-delivery-handler.port.js';

@Injectable()
export class OutboxWriter {
  /** The caller must supply the manager belonging to its business transaction. */
  async append(
    manager: EntityManager,
    deliveries: OutboxDelivery[],
  ): Promise<void> {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('Outbox writes require an active business transaction.');
    if (!deliveries.length) return;
    await manager.query(
      `INSERT INTO order_outbox (id, kind, payload)
       SELECT id, kind, payload FROM jsonb_to_recordset($1::jsonb)
       AS delivery(id uuid, kind text, payload jsonb)`,
      [JSON.stringify(deliveries)],
    );
  }
}
