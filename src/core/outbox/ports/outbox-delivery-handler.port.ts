export interface OutboxDelivery {
  id: string;
  kind: string;
  payload: unknown;
}

export interface OutboxDeliveryHandler {
  readonly kind: string;
  deliver(delivery: OutboxDelivery): Promise<void>;
}

export const OUTBOX_DELIVERY_HANDLERS = Symbol('OUTBOX_DELIVERY_HANDLERS');
