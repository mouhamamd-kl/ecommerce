import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PusherClient } from './pusher.client.js';

@Module({
  imports: [ConfigModule],
  providers: [PusherClient],
  exports: [PusherClient],
})
export class PusherModule {}
