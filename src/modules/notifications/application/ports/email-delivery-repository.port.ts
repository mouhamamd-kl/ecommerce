import type { OrderCreatedV1 } from '../../../../events/orders/order-created.v1.js';

export interface EmailDeliveryRepositoryPort {
  deliverOnce(
    job: OrderCreatedV1,
    send: () => Promise<{ messageId: string }>,
  ): Promise<'sent' | 'duplicate'>;
}
export const EMAIL_DELIVERY_REPOSITORY = Symbol('EMAIL_DELIVERY_REPOSITORY');
