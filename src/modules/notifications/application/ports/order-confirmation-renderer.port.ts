import type { OrderCreatedV1 } from '../../../../events/orders/order-created.v1.js';
import type { MailMessage } from './mail-sender.port.js';

export interface OrderConfirmationRenderer {
  render(job: OrderCreatedV1): MailMessage;
}
export const ORDER_CONFIRMATION_RENDERER = Symbol(
  'ORDER_CONFIRMATION_RENDERER',
);
