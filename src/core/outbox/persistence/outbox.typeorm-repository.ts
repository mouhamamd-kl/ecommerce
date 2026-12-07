import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type {
  OutboxBatch,
  OutboxRepositoryPort,
  PendingOutboxDelivery,
} from '../ports/outbox-repository.port.js';

@Injectable()
export class OutboxTypeOrmRepository implements OutboxRepositoryPort {
  constructor(private readonly db: DataSource) {}

  async withPendingBatch(
    work: (batch: OutboxBatch) => Promise<void>,
  ): Promise<void> {
    // Retain the existing table and locking protocol so old and new releases can coexist.
    await this.db.transaction(async (manager) => {
      const deliveries: PendingOutboxDelivery[] = await manager.query(`
        SELECT id, kind, payload, attempts FROM order_outbox
        WHERE published_at IS NULL AND next_attempt_at <= now()
        ORDER BY created_at, id LIMIT 10 FOR UPDATE SKIP LOCKED`);
      await work({
        deliveries,
        complete: async (id) => {
          await manager.query(
            'UPDATE order_outbox SET published_at=now(), last_error=NULL WHERE id=$1',
            [id],
          );
        },
        defer: async (delivery) => {
          await manager.query(
            `UPDATE order_outbox SET attempts=attempts+1,
             next_attempt_at=now()+($2::int * interval '1 second'), last_error=$3 WHERE id=$1`,
            [
              delivery.id,
              Math.min(30, 2 ** Math.min(delivery.attempts, 5)),
              'Delivery destination unavailable',
            ],
          );
        },
      });
    });
  }
}
