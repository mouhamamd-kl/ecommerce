import { Inject, Injectable } from '@nestjs/common';
import type { OrderCreatedV1 } from '../../../../events/orders/order-created.v1.js';
import { MAIL_SENDER, type MailSenderPort } from '../ports/mail-sender.port.js';
import {
  EMAIL_DELIVERY_REPOSITORY,
  type EmailDeliveryRepositoryPort,
} from '../ports/email-delivery-repository.port.js';
import {
  ORDER_CONFIRMATION_RENDERER,
  type OrderConfirmationRenderer,
} from '../ports/order-confirmation-renderer.port.js';

@Injectable()
export class SendOrderConfirmationUseCase {
  constructor(
    @Inject(EMAIL_DELIVERY_REPOSITORY)
    private readonly deliveries: EmailDeliveryRepositoryPort,
    @Inject(MAIL_SENDER) private readonly mail: MailSenderPort,
    @Inject(ORDER_CONFIRMATION_RENDERER)
    private readonly template: OrderConfirmationRenderer,
  ) {}
  execute(job: OrderCreatedV1): Promise<'sent' | 'duplicate'> {
    return this.deliveries.deliverOnce(job, () =>
      this.mail.send(this.template.render(job)),
    );
  }
}
