import {
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  OUTBOX_REPOSITORY,
  type OutboxRepositoryPort,
} from './ports/outbox-repository.port.js';
import {
  OUTBOX_DELIVERY_HANDLERS,
  type OutboxDeliveryHandler,
} from './ports/outbox-delivery-handler.port.js';

@Injectable()
export class OutboxDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxDispatcher.name);
  private readonly handlers = new Map<string, OutboxDeliveryHandler>();
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopping = false;

  constructor(
    @Inject(OUTBOX_REPOSITORY)
    private readonly repository: OutboxRepositoryPort,
    private readonly config: ConfigService,
    @Inject(OUTBOX_DELIVERY_HANDLERS) handlers: OutboxDeliveryHandler[],
  ) {
    for (const handler of handlers) {
      if (this.handlers.has(handler.kind))
        throw new Error(`Duplicate outbox handler: ${handler.kind}`);
      this.handlers.set(handler.kind, handler);
    }
  }

  onModuleInit(): void {
    if (this.config.get('ASYNC_EVENTS_ENABLED', 'false') !== 'true') return;
    this.timer = setInterval(() => {
      if (!this.running && !this.stopping) {
        this.running = this.dispatch()
          .catch(() => this.logger.warn('Outbox dispatch will retry.'))
          .finally(() => {
            this.running = undefined;
          });
      }
    }, 250);
  }

  async dispatch(): Promise<void> {
    await this.repository.withPendingBatch(async (batch) => {
      for (const delivery of batch.deliveries) {
        try {
          const handler = this.handlers.get(delivery.kind);
          if (!handler) throw new Error('Unsupported outbox delivery kind.');
          await handler.deliver(delivery);
        } catch {
          await batch.defer(delivery);
          this.logger.warn(
            `Outbox delivery ${delivery.id} deferred; it remains in PostgreSQL.`,
          );
          continue;
        }
        // A storage failure must roll back the batch rather than be treated as a transport error.
        await batch.complete(delivery.id);
      }
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }
}
