import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChannelModel, ConfirmChannel, ConsumeMessage } from 'amqplib';
import { OutboxDispatcher } from '../src/core/outbox/outbox-dispatcher.service.js';
import type { OutboxBatch } from '../src/core/outbox/ports/outbox-repository.port.js';
import type { RabbitMqConnection } from '../src/integrations/rabbitmq/rabbitmq-connection.service.js';
import { OrderConfirmationConsumer } from '../src/modules/notifications/infrastructure/messaging/order-confirmation.consumer.js';
import type { SendOrderConfirmationUseCase } from '../src/modules/notifications/application/use-cases/send-order-confirmation.use-case.js';
import { MQ } from '../src/integrations/rabbitmq/email-topology.js';

afterEach(() => vi.useRealTimers());

describe('outbox delivery coordination', () => {
  it('retries unavailable and unsupported destinations independently of successful deliveries', async () => {
    const batch: OutboxBatch = {
      deliveries: [
        { id: 'email-id', kind: 'email', payload: {}, attempts: 0 },
        { id: 'broadcast-id', kind: 'realtime', payload: {}, attempts: 0 },
        { id: 'unknown-id', kind: 'unknown', payload: {}, attempts: 0 },
      ],
      complete: vi.fn(async () => {}),
      defer: vi.fn(async () => {}),
    };
    const dispatcher = new OutboxDispatcher(
      { withPendingBatch: async (work) => work(batch) },
      new ConfigService(),
      [
        {
          kind: 'email',
          deliver: async () => {
            throw new Error('offline');
          },
        },
        { kind: 'realtime', deliver: async () => {} },
      ],
    );
    await dispatcher.dispatch();
    expect(batch.complete).toHaveBeenCalledExactlyOnceWith('broadcast-id');
    expect(batch.defer).toHaveBeenCalledTimes(2);
    expect(batch.defer).toHaveBeenCalledWith(batch.deliveries[2]);
  });

  it('propagates a receipt persistence failure so the batch transaction rolls back', async () => {
    const defer = vi.fn(async () => {});
    const dispatcher = new OutboxDispatcher(
      {
        withPendingBatch: async (work) =>
          work({
            deliveries: [{ id: 'id', kind: 'email', payload: {}, attempts: 0 }],
            complete: async () => {
              throw new Error('database failed');
            },
            defer,
          }),
      },
      new ConfigService(),
      [{ kind: 'email', deliver: async () => {} }],
    );
    await expect(dispatcher.dispatch()).rejects.toThrow('database failed');
    expect(defer).not.toHaveBeenCalled();
  });

  it('prevents overlapping polls and drains the active batch during shutdown', async () => {
    vi.useFakeTimers();
    let complete!: () => void;
    const work = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          complete = resolve;
        }),
    );
    const dispatcher = new OutboxDispatcher(
      { withPendingBatch: work },
      new ConfigService({ ASYNC_EVENTS_ENABLED: 'true' }),
      [],
    );
    dispatcher.onModuleInit();
    await vi.advanceTimersByTimeAsync(1000);
    expect(work).toHaveBeenCalledOnce();
    let stopped = false;
    const shutdown = dispatcher.onModuleDestroy().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    complete();
    await shutdown;
    await vi.advanceTimersByTimeAsync(1000);
    expect(work).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not poll when disabled', async () => {
    vi.useFakeTimers();
    const work = vi.fn(async () => {});
    const dispatcher = new OutboxDispatcher(
      { withPendingBatch: work },
      new ConfigService({ ASYNC_EVENTS_ENABLED: 'false' }),
      [],
    );
    dispatcher.onModuleInit();
    await vi.advanceTimersByTimeAsync(1000);
    await dispatcher.onModuleDestroy();
    expect(work).not.toHaveBeenCalled();
  });
});

describe('email consumer reliability', () => {
  const job = {
    version: 1,
    eventId: randomUUID(),
    orderId: 3,
    customerEmail: 'owner@example.test',
    total: 12.5,
  };
  function message(attempt = 1): ConsumeMessage {
    return {
      content: Buffer.from(JSON.stringify(job)),
      properties: { headers: { 'x-attempt': attempt } },
    } as unknown as ConsumeMessage;
  }
  function dependencies() {
    const execute = vi.fn(async (): Promise<'sent' | 'duplicate'> => 'sent');
    const open = vi.fn();
    const consumer = new OrderConfirmationConsumer(
      { open } as unknown as RabbitMqConnection,
      { execute } as unknown as SendOrderConfirmationUseCase,
      new ConfigService({ EMAIL_MAX_ATTEMPTS: 2 }),
    );
    const channel = Object.assign(new EventEmitter(), {
      ack: vi.fn(),
      nack: vi.fn(),
      publish: vi.fn(
        (
          _exchange: string,
          _key: string,
          _body: Buffer,
          _options: unknown,
          callback: (error: Error | null) => void,
        ) => {
          callback(null);
          return true;
        },
      ),
    });
    return {
      execute,
      open,
      consumer,
      channel,
      amqp: channel as unknown as ConfirmChannel,
    };
  }

  it('acknowledges only after the use case completes', async () => {
    const { consumer, execute, channel, amqp } = dependencies();
    let finish!: () => void;
    execute.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve('sent');
        }),
    );
    const delivery = consumer.handle(message(), amqp);
    expect(channel.ack).not.toHaveBeenCalled();
    finish();
    await delivery;
    expect(channel.ack).toHaveBeenCalledOnce();
  });

  it('waits for a confirmed retry copy before acknowledging the original', async () => {
    const { consumer, execute, channel, amqp } = dependencies();
    execute.mockRejectedValueOnce(new Error('SMTP offline'));
    let confirm!: () => void;
    channel.publish.mockImplementationOnce(
      (_exchange, _key, _body, _options, callback) => {
        confirm = () => callback(null);
        return true;
      },
    );
    const delivery = consumer.handle(message(), amqp);
    await Promise.resolve();
    expect(channel.ack).not.toHaveBeenCalled();
    expect(channel.publish).toHaveBeenCalledWith(
      MQ.retryExchange,
      'email.retry',
      expect.any(Buffer),
      expect.objectContaining({
        persistent: true,
        mandatory: true,
        headers: { 'x-attempt': 2 },
      }),
      expect.any(Function),
    );
    confirm();
    await delivery;
    expect(channel.ack).toHaveBeenCalledOnce();
  });

  it('requeues the original when retry publication cannot be confirmed', async () => {
    vi.useFakeTimers();
    const { consumer, execute, channel, amqp } = dependencies();
    execute.mockRejectedValueOnce(new Error('SMTP offline'));
    channel.publish.mockImplementationOnce(
      (_exchange, _key, _body, _options, callback) => {
        callback(new Error('broker offline'));
        return true;
      },
    );
    const original = message();
    const delivery = consumer.handle(original, amqp);
    await vi.advanceTimersByTimeAsync(1000);
    await delivery;
    expect(channel.ack).not.toHaveBeenCalled();
    expect(channel.nack).toHaveBeenCalledExactlyOnceWith(original, false, true);
  });

  it('dead-letters exhausted retries and malformed jobs', async () => {
    const { consumer, execute, channel, amqp } = dependencies();
    execute.mockRejectedValueOnce(new Error('SMTP offline'));
    const exhausted = message(2);
    await consumer.handle(exhausted, amqp);
    expect(channel.nack).toHaveBeenCalledWith(exhausted, false, false);
    const invalid = { ...message(), content: Buffer.from('null') };
    await consumer.handle(invalid, amqp);
    const invalidAttempt = message(0);
    await consumer.handle(invalidAttempt, amqp);
    expect(channel.nack).toHaveBeenCalledWith(invalid, false, false);
    expect(channel.nack).toHaveBeenCalledWith(invalidAttempt, false, false);
    expect(execute).toHaveBeenCalledOnce();
    expect(channel.publish).not.toHaveBeenCalled();
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it('cancels consumption and drains in-flight delivery before closing the connection', async () => {
    const healthPath = join(tmpdir(), `email-worker-test-${randomUUID()}`);
    const connection = Object.assign(new EventEmitter(), {
      close: vi.fn(async () => {
        connection.emit('close');
      }),
    });
    let accept!: (message: ConsumeMessage) => void;
    const channel = Object.assign(new EventEmitter(), {
      assertExchange: vi.fn(async () => {}),
      assertQueue: vi.fn(async () => {}),
      bindQueue: vi.fn(async () => {}),
      prefetch: vi.fn(async () => {}),
      ack: vi.fn(),
      nack: vi.fn(),
      cancel: vi.fn(async () => {}),
      consume: vi.fn(async (_queue, callback) => {
        accept = callback;
        return { consumerTag: 'test-consumer' };
      }),
    });
    const open = vi.fn(
      async () =>
        Object.assign(connection, {
          createConfirmChannel: async () => channel,
        }) as unknown as ChannelModel,
    );
    let finish!: () => void;
    const execute = vi.fn(
      () =>
        new Promise<'sent'>((resolve) => {
          finish = () => resolve('sent');
        }),
    );
    const consumer = new OrderConfirmationConsumer(
      { open } as unknown as RabbitMqConnection,
      { execute } as unknown as SendOrderConfirmationUseCase,
      new ConfigService({ EMAIL_WORKER_HEALTH_PATH: healthPath }),
    );
    consumer.onModuleInit();
    try {
      await vi.waitFor(() => expect(existsSync(healthPath)).toBe(true));
      accept(message());
      const stopping = consumer.onModuleDestroy();
      await vi.waitFor(() =>
        expect(channel.cancel).toHaveBeenCalledWith('test-consumer'),
      );
      expect(connection.close).not.toHaveBeenCalled();
      finish();
      await stopping;
      expect(channel.ack).toHaveBeenCalledOnce();
      expect(connection.close).toHaveBeenCalled();
      expect(existsSync(healthPath)).toBe(false);
    } finally {
      finish?.();
      await consumer.onModuleDestroy();
    }
  });
});
