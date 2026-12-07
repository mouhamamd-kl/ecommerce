import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { RabbitMqConnection } from './rabbitmq-connection.service.js';
import { RabbitMqPublisher } from './rabbitmq-publisher.service.js';

@Module({
  imports: [ConfigModule],
  providers: [RabbitMqConnection, RabbitMqPublisher],
  exports: [RabbitMqConnection, RabbitMqPublisher],
})
export class RabbitMqModule {}
