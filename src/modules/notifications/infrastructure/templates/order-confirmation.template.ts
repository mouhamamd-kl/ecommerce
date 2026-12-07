import type { OrderCreatedV1 } from '../../../../events/orders/order-created.v1.js';
import type { MailMessage } from '../../application/ports/mail-sender.port.js';

export function orderConfirmationTemplate(
  job: OrderCreatedV1,
  currency: string,
  storefrontUrl: string,
): MailMessage {
  return {
    to: job.customerEmail,
    messageId: `<${job.eventId}.order-${job.orderId}@barakah.local>`,
    subject: `BARAKAH — order #${job.orderId} received`,
    text: `Thank you for your order!\n\nOrder: #${job.orderId}\nTotal: ${job.total.toFixed(2)} ${currency}\nStatus: pending\n\nYou can follow your order at ${storefrontUrl}/orders?order=${job.orderId}\n`,
  };
}
