import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ConfirmChannel } from 'amqplib';
import type {
  OutboxDelivery,
  OutboxDeliveryHandler,
} from '../../../../core/outbox/ports/outbox-delivery-handler.port.js';
import { RabbitMqPublisher } from '../../../../integrations/rabbitmq/rabbitmq-publisher.service.js';
import {
  declareEmailTopology,
  MQ,
} from '../../../../integrations/rabbitmq/email-topology.js';
import { parseOrderCreated } from '../../../../events/orders/order-created.v1.js';

@Injectable()
export class OrderEmailDeliveryHandler implements OutboxDeliveryHandler {
  readonly kind = 'email';
  private readonly configuredChannels = new WeakSet<ConfirmChannel>();
  private readonly retryDelayMs: number;
  constructor(
    private readonly publisher: RabbitMqPublisher,
    config: ConfigService,
  ) {
    this.retryDelayMs = Number(config.get('EMAIL_RETRY_DELAY_MS', 5000));
    if (!Number.isInteger(this.retryDelayMs) || this.retryDelayMs < 1000)
      throw new Error('Invalid email retry delay.');
  }
  async deliver(delivery: OutboxDelivery): Promise<void> {
    const body = Buffer.from(JSON.stringify(delivery.payload));
    const job = parseOrderCreated(body);
    if (job.eventId !== delivery.id)
      throw new Error('Email delivery ID does not match the event.');
    await this.publisher.publish(
      MQ.exchange,
      MQ.routingKey,
      body,
      {
        messageId: delivery.id,
        contentType: 'application/json',
        type: 'order.created',
        headers: { 'x-attempt': 1 },
      },
      async (channel) => {
        if (this.configuredChannels.has(channel)) return;
        await declareEmailTopology(channel, this.retryDelayMs);
        this.configuredChannels.add(channel);
      },
    );
  }
}
