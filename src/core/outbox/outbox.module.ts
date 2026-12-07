import { Module } from '@nestjs/common';
import { OutboxWriter } from './outbox-writer.service.js';
import { OutboxTypeOrmRepository } from './persistence/outbox.typeorm-repository.js';
import { OUTBOX_REPOSITORY } from './ports/outbox-repository.port.js';

/** Storage only. Importing this module never starts a polling loop. */
@Module({
  providers: [
    OutboxWriter,
    OutboxTypeOrmRepository,
    { provide: OUTBOX_REPOSITORY, useExisting: OutboxTypeOrmRepository },
  ],
  exports: [OutboxWriter, OUTBOX_REPOSITORY],
})
export class OutboxModule {}
