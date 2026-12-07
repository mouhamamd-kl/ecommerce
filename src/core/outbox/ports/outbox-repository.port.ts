import type { OutboxDelivery } from './outbox-delivery-handler.port.js';

export interface PendingOutboxDelivery extends OutboxDelivery {
  attempts: number;
}

export interface OutboxBatch {
  deliveries: PendingOutboxDelivery[];
  complete(this: void, id: string): Promise<void>;
  defer(this: void, delivery: PendingOutboxDelivery): Promise<void>;
}

export interface OutboxRepositoryPort {
  withPendingBatch(work: (batch: OutboxBatch) => Promise<void>): Promise<void>;
}

export const OUTBOX_REPOSITORY = Symbol('OUTBOX_REPOSITORY');
