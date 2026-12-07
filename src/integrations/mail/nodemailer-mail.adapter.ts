import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  MailMessage,
  MailSenderPort,
} from '../../modules/notifications/application/ports/mail-sender.port.js';
import { emailTransport } from './mail-transport.js';

@Injectable()
export class NodemailerMailAdapter
  implements MailSenderPort, OnApplicationShutdown
{
  private readonly mail: ReturnType<typeof emailTransport>;
  constructor(config: ConfigService) {
    const keys = [
      'EMAIL_TRANSPORT',
      'MAILPIT_HOST',
      'SMTP_HOST',
      'SMTP_PORT',
      'SMTP_SECURE',
      'SMTP_REQUIRE_TLS',
      'SMTP_USER',
      'SMTP_PASSWORD',
      'SMTP_FROM',
    ];
    this.mail = emailTransport(
      Object.fromEntries(keys.map((key) => [key, config.get<string>(key)])),
    );
  }
  async send(message: MailMessage): Promise<{ messageId: string }> {
    const result = await this.mail.transport.sendMail({
      ...message,
      from: this.mail.from,
    });
    if (!result.accepted?.length)
      throw new Error('SMTP did not accept the recipient.');
    return { messageId: result.messageId };
  }
  onApplicationShutdown(): void {
    this.mail.transport.close();
  }
}
