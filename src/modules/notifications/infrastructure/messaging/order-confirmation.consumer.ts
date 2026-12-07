import {
  Injectable,
  Logger,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ChannelModel, ConfirmChannel, ConsumeMessage } from 'amqplib';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { RabbitMqConnection } from '../../../../integrations/rabbitmq/rabbitmq-connection.service.js';
import {
  declareEmailTopology,
  MQ,
} from '../../../../integrations/rabbitmq/email-topology.js';
import { publishConfirmed } from '../../../../integrations/rabbitmq/publish-confirmed.js';
import { parseOrderCreated } from '../../../../events/orders/order-created.v1.js';
import { SendOrderConfirmationUseCase } from '../../application/use-cases/send-order-confirmation.use-case.js';

@Injectable()
export class OrderConfirmationConsumer
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(OrderConfirmationConsumer.name);
  private readonly maxAttempts: number;
  private readonly retryDelay: number;
  private readonly heartbeatPath: string;
  private readonly abort = new AbortController();
  private stopping = false;
  private running?: Promise<void>;
  private shutdown?: () => Promise<void>;

  constructor(
    private readonly connections: RabbitMqConnection,
    private readonly deliver: SendOrderConfirmationUseCase,
    config: ConfigService,
  ) {
    this.maxAttempts = Number(config.get('EMAIL_MAX_ATTEMPTS', 4));
    this.retryDelay = Number(config.get('EMAIL_RETRY_DELAY_MS', 5000));
    this.heartbeatPath = config.get(
      'EMAIL_WORKER_HEALTH_PATH',
      join(tmpdir(), 'order-email-worker.health'),
    );
    if (
      !Number.isInteger(this.maxAttempts) ||
      this.maxAttempts < 1 ||
      this.maxAttempts > 20 ||
      !Number.isInteger(this.retryDelay) ||
      this.retryDelay < 1000
    )
      throw new Error('Invalid email retry configuration.');
  }

  onModuleInit(): void {
    this.running = this.run();
  }

  private async pause(ms: number): Promise<void> {
    await sleep(ms, undefined, { signal: this.abort.signal }).catch(
      () => undefined,
    );
  }

  async handle(
    message: ConsumeMessage,
    channel: ConfirmChannel,
  ): Promise<void> {
    let job;
    try {
      job = parseOrderCreated(message.content);
    } catch {
      this.logger.warn('Invalid confirmation message moved to DLQ.');
      channel.nack(message, false, false);
      return;
    }
    const attempt = Number(message.properties.headers?.['x-attempt'] ?? 1);
    if (!Number.isInteger(attempt) || attempt < 1) {
      channel.nack(message, false, false);
      return;
    }
    try {
      const result = await this.deliver.execute(job);
      // Acknowledge only after SMTP acceptance and the delivery receipt commit.
      channel.ack(message);
      this.logger.log(
        `Order #${job.orderId}: ${result}; event=${job.eventId}.`,
      );
    } catch {
      if (attempt >= this.maxAttempts) {
        this.logger.warn(
          `Order #${job.orderId}: retries exhausted; moving to DLQ.`,
        );
        channel.nack(message, false, false);
        return;
      }
      try {
        await publishConfirmed(
          channel,
          MQ.retryExchange,
          'email.retry',
          message.content,
          {
            messageId: job.eventId,
            contentType: 'application/json',
            type: 'order.created',
            headers: { 'x-attempt': attempt + 1 },
          },
        );
        // The durable, confirmed retry copy now owns this delivery.
        channel.ack(message);
        this.logger.warn(`Order #${job.orderId}: retry scheduled.`);
      } catch {
        await this.pause(1000);
        channel.nack(message, false, true);
      }
    }
  }

  private async run(): Promise<void> {
    while (!this.stopping) {
      let connection: ChannelModel | undefined;
      let heartbeat: NodeJS.Timeout | undefined;
      try {
        connection = await this.connections.open();
        const currentConnection = connection;
        const closed = new Promise<void>((resolve) =>
          currentConnection.once('close', resolve),
        );
        if (this.stopping) break;
        const channel = await connection.createConfirmChannel();
        channel.on('error', () => undefined);
        channel.once('close', () => {
          void currentConnection.close().catch(() => undefined);
        });
        await declareEmailTopology(channel, this.retryDelay);
        await channel.prefetch(1);
        const active = new Set<Promise<void>>();
        const consumer = await channel.consume(
          MQ.queue,
          (message) => {
            if (!message) {
              void currentConnection.close().catch(() => undefined);
              return;
            }
            const operation = this.handle(message, channel)
              .catch(() => {
                void currentConnection.close().catch(() => undefined);
              })
              .finally(() => active.delete(operation));
            active.add(operation);
          },
          { noAck: false },
        );
        const writeHeartbeat = () =>
          writeFileSync(this.heartbeatPath, String(Date.now()));
        writeHeartbeat();
        heartbeat = setInterval(() => {
          try {
            writeHeartbeat();
          } catch {
            void currentConnection.close().catch(() => undefined);
          }
        }, 5000);
        this.shutdown = async () => {
          if (heartbeat) clearInterval(heartbeat);
          await channel.cancel(consumer.consumerTag).catch(() => undefined);
          await Promise.allSettled(active);
          await currentConnection.close().catch(() => undefined);
        };
        this.logger.log(
          `Consuming ${MQ.queue}; manual acknowledgements enabled.`,
        );
        if (this.stopping) await this.shutdown();
        await closed;
        // Wait for any in-flight SMTP operation before reconnecting or closing the database.
        await Promise.allSettled(active);
      } catch {
        if (!this.stopping)
          this.logger.warn(
            'Email worker connection unavailable; reconnecting.',
          );
      } finally {
        if (heartbeat) clearInterval(heartbeat);
        await connection?.close().catch(() => undefined);
        this.shutdown = undefined;
        rmSync(this.heartbeatPath, { force: true });
      }
      if (!this.stopping) await this.pause(2000);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    this.abort.abort();
    await this.shutdown?.();
    await this.running;
  }
}
