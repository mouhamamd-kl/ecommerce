import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { RabbitMqModule } from '../../../../integrations/rabbitmq/rabbitmq.module.js';
import { OrderEmailDeliveryHandler } from './order-email-delivery.handler.js';

/** Producer dependencies only; importing this module cannot consume or send mail. */
@Module({
  imports: [ConfigModule, RabbitMqModule],
  providers: [OrderEmailDeliveryHandler],
  exports: [OrderEmailDeliveryHandler],
})
export class NotificationsPublishingModule {}
