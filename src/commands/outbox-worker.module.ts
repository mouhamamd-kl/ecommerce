import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { OutboxModule } from '../core/outbox/outbox.module.js';
import { OutboxDispatcher } from '../core/outbox/outbox-dispatcher.service.js';
import { OUTBOX_DELIVERY_HANDLERS } from '../core/outbox/ports/outbox-delivery-handler.port.js';
import { OrdersModule } from '../modules/orders/orders.module.js';
import { OrderRealtimeDeliveryHandler } from '../modules/orders/infrastructure/messaging/order-realtime-delivery.handler.js';
import { NotificationsPublishingModule } from '../modules/notifications/infrastructure/messaging/notifications-publishing.module.js';
import { OrderEmailDeliveryHandler } from '../modules/notifications/infrastructure/messaging/order-email-delivery.handler.js';

/** Explicit runner composition. The API currently hosts this runner. */
@Module({
  imports: [
    ConfigModule,
    OutboxModule,
    OrdersModule,
    NotificationsPublishingModule,
  ],
  providers: [
    {
      provide: OUTBOX_DELIVERY_HANDLERS,
      inject: [OrderEmailDeliveryHandler, OrderRealtimeDeliveryHandler],
      useFactory: (
        email: OrderEmailDeliveryHandler,
        realtime: OrderRealtimeDeliveryHandler,
      ) => [email, realtime],
    },
    OutboxDispatcher,
  ],
})
export class OutboxWorkerModule {}
