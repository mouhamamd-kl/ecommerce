import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { ChannelModel, ConfirmChannel, Options } from 'amqplib';
import { RabbitMqConnection } from './rabbitmq-connection.service.js';
import { publishConfirmed } from './publish-confirmed.js';

@Injectable()
export class RabbitMqPublisher implements OnApplicationShutdown {
  private connection?: ChannelModel;
  private channel?: ConfirmChannel;
  private connecting?: Promise<ConfirmChannel>;
  private stopping = false;

  constructor(private readonly connections: RabbitMqConnection) {}

  private async connect(): Promise<ConfirmChannel> {
    if (this.stopping) throw new Error('RabbitMQ publisher is stopping.');
    if (this.channel) return this.channel;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const connection = await this.connections.open();
      this.connection = connection;
      connection.on('close', () => {
        if (this.connection === connection) {
          this.connection = undefined;
          this.channel = undefined;
        }
      });
      try {
        const channel = await connection.createConfirmChannel();
        channel.on('error', () => undefined);
        channel.once('close', () => {
          if (this.channel === channel) this.channel = undefined;
          void connection.close().catch(() => undefined);
        });
        this.channel = channel;
        return channel;
      } catch (error) {
        await connection.close().catch(() => undefined);
        throw error;
      }
    })();
    try {
      return await this.connecting;
    } finally {
      this.connecting = undefined;
    }
  }

  async publish(
    exchange: string,
    routingKey: string,
    body: Buffer,
    options: Options.Publish,
    topology: (channel: ConfirmChannel) => Promise<void>,
  ): Promise<void> {
    const channel = await this.connect();
    try {
      await topology(channel);
      await publishConfirmed(channel, exchange, routingKey, body, options);
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  async close(): Promise<void> {
    const connection = this.connection;
    this.connection = undefined;
    this.channel = undefined;
    await connection?.close().catch(() => undefined);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    await this.connecting?.catch(() => undefined);
    await this.close();
  }
}
