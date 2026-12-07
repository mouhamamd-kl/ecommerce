import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RabbitMqModule } from '../integrations/rabbitmq/rabbitmq.module.js';
import { MailModule } from '../integrations/mail/mail.module.js';
import { NodemailerMailAdapter } from '../integrations/mail/nodemailer-mail.adapter.js';
import { SendOrderConfirmationUseCase } from '../modules/notifications/application/use-cases/send-order-confirmation.use-case.js';
import { MAIL_SENDER } from '../modules/notifications/application/ports/mail-sender.port.js';
import { EMAIL_DELIVERY_REPOSITORY } from '../modules/notifications/application/ports/email-delivery-repository.port.js';
import { ORDER_CONFIRMATION_RENDERER } from '../modules/notifications/application/ports/order-confirmation-renderer.port.js';
import { EmailDeliveryTypeOrmRepository } from '../modules/notifications/infrastructure/persistence/email-delivery.typeorm-repository.js';
import { orderConfirmationTemplate } from '../modules/notifications/infrastructure/templates/order-confirmation.template.js';
import { OrderConfirmationConsumer } from '../modules/notifications/infrastructure/messaging/order-confirmation.consumer.js';
import type { OrderCreatedV1 } from '../events/orders/order-created.v1.js';

/** Standalone worker composition: primary database only, no HTTP app or API poller. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres' as const,
        host: config.get<string>('DB_HOST', 'localhost'),
        port: Number(config.get('DB_PORT', 5432)),
        username: config.get<string>('DB_USERNAME', 'postgres'),
        password: config.get<string>('DB_PASSWORD'),
        database: config.get<string>('DB_DATABASE', 'ecommerce'),
        synchronize: false,
        entities: [],
        extra: { max: 2, connectionTimeoutMillis: 3000 },
      }),
    }),
    RabbitMqModule,
    MailModule,
  ],
  providers: [
    EmailDeliveryTypeOrmRepository,
    {
      provide: EMAIL_DELIVERY_REPOSITORY,
      useExisting: EmailDeliveryTypeOrmRepository,
    },
    { provide: MAIL_SENDER, useExisting: NodemailerMailAdapter },
    {
      provide: ORDER_CONFIRMATION_RENDERER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        render: (job: OrderCreatedV1) =>
          orderConfirmationTemplate(
            job,
            config.get('MAIL_CURRENCY', 'USD'),
            config.get('STOREFRONT_URL', 'http://localhost:5173'),
          ),
      }),
    },
    SendOrderConfirmationUseCase,
    OrderConfirmationConsumer,
  ],
})
export class EmailWorkerModule {}
