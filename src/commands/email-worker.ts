import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { EmailWorkerModule } from './email-worker.module.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(EmailWorkerModule);
  app.enableShutdownHooks();
}

bootstrap().catch(() => {
  Logger.error(
    'Email worker bootstrap failed; check database and transport configuration.',
    'EmailWorker',
  );
  process.exitCode = 1;
});
