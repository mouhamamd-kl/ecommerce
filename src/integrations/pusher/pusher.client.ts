import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Pusher from 'pusher';

@Injectable()
export class PusherClient {
  private readonly pusher: Pusher;
  constructor(private readonly config: ConfigService) {
    this.pusher = new Pusher({
      appId: config.get('PUSHER_APP_ID', 'ecommerce'),
      key: config.get('PUSHER_APP_KEY', 'ecommerce-local'),
      secret: config.get('PUSHER_APP_SECRET', ''),
      host: config.get('PUSHER_HOST', 'localhost'),
      port: config.get('PUSHER_PORT', '6001'),
      useTLS: config.get('PUSHER_SCHEME', 'http') === 'https',
      timeout: 1500,
    });
  }
  clientConfig() {
    return {
      enabled: this.config.get('ASYNC_EVENTS_ENABLED', 'false') === 'true',
      key: this.config.get('PUSHER_APP_KEY', 'ecommerce-local'),
      host: this.config.get('PUSHER_PUBLIC_HOST', 'localhost'),
      port: Number(this.config.get('PUSHER_PUBLIC_PORT', 6001)),
      tls: this.config.get('PUSHER_PUBLIC_TLS', 'false') === 'true',
    };
  }
  signChannel(socketId: string, channel: string) {
    return this.pusher.authorizeChannel(socketId, channel);
  }
  async publish(channel: string, event: string, data: object): Promise<void> {
    await this.pusher.trigger(channel, event, data);
  }
}
