import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NodemailerMailAdapter } from './nodemailer-mail.adapter.js';

@Module({
  imports: [ConfigModule],
  providers: [NodemailerMailAdapter],
  exports: [NodemailerMailAdapter],
})
export class MailModule {}
