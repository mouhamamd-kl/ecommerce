import type { ConfirmChannel } from 'amqplib';

export const MQ = {
  exchange: 'ecommerce.orders',
  queue: 'ecommerce.order-confirmation',
  retryExchange: 'ecommerce.email.retry',
  retryQueue: 'ecommerce.order-confirmation.retry',
  deadExchange: 'ecommerce.email.dead',
  deadQueue: 'ecommerce.order-confirmation.dlq',
  routingKey: 'order.created',
} as const;

export async function declareEmailTopology(
  channel: ConfirmChannel,
  retryDelayMs: number,
): Promise<void> {
  for (const name of [MQ.exchange, MQ.retryExchange, MQ.deadExchange])
    await channel.assertExchange(name, 'direct', { durable: true });
  await channel.assertQueue(MQ.deadQueue, {
    durable: true,
    arguments: { 'x-queue-type': 'quorum' },
  });
  await channel.bindQueue(MQ.deadQueue, MQ.deadExchange, 'email.failed');
  await channel.assertQueue(MQ.queue, {
    durable: true,
    arguments: {
      'x-queue-type': 'quorum',
      'x-dead-letter-exchange': MQ.deadExchange,
      'x-dead-letter-routing-key': 'email.failed',
      'x-dead-letter-strategy': 'at-least-once',
      'x-overflow': 'reject-publish',
      'x-delivery-limit': 20,
    },
  });
  await channel.bindQueue(MQ.queue, MQ.exchange, MQ.routingKey);
  await channel.assertQueue(MQ.retryQueue, {
    durable: true,
    arguments: {
      'x-queue-type': 'quorum',
      'x-message-ttl': retryDelayMs,
      'x-dead-letter-exchange': MQ.exchange,
      'x-dead-letter-routing-key': MQ.routingKey,
      'x-dead-letter-strategy': 'at-least-once',
      'x-overflow': 'reject-publish',
    },
  });
  await channel.bindQueue(MQ.retryQueue, MQ.retryExchange, 'email.retry');
}
