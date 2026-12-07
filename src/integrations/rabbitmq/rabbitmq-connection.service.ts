import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import amqp, { type ChannelModel } from 'amqplib';

@Injectable()
export class RabbitMqConnection {
  constructor(private readonly config: ConfigService) {}

  async open(): Promise<ChannelModel> {
    const connection = await amqp.connect(
      this.config.get('RABBITMQ_URL', 'amqp://localhost:5672'),
      { timeout: 3000 },
    );
    // Owners observe close and implement reconnect; errors must not crash the process.
    connection.on('error', () => undefined);
    return connection;
  }
}
