import 'reflect-metadata';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import type { EntityManager, DataSource } from 'typeorm';
import type { ConfirmChannel } from 'amqplib';
import { AuthorizeOrderChannelUseCase } from '../src/modules/orders/application/use-cases/authorize-order-channel.use-case.js';
import { PusherClient } from '../src/integrations/pusher/pusher.client.js';
import type { OrderRepositoryPort } from '../src/modules/orders/application/ports/repositories/order-repository.port.js';
import { emailTransport } from '../src/integrations/mail/mail-transport.js';
import {
  parseOrderCreated as parseEmailJob,
  type OrderCreatedV1,
} from '../src/events/orders/order-created.v1.js';
import { OrderEventsOutboxAdapter } from '../src/modules/orders/infrastructure/messaging/order-events-outbox.adapter.js';
import { TypeOrmOrderTransactionContext } from '../src/modules/orders/infrastructure/persistence/typeorm-order-transaction-context.js';
import { OutboxWriter } from '../src/core/outbox/outbox-writer.service.js';
import { publishConfirmed } from '../src/integrations/rabbitmq/publish-confirmed.js';
import { SendOrderConfirmationUseCase } from '../src/modules/notifications/application/use-cases/send-order-confirmation.use-case.js';
import { EmailDeliveryTypeOrmRepository } from '../src/modules/notifications/infrastructure/persistence/email-delivery.typeorm-repository.js';
import { orderConfirmationTemplate } from '../src/modules/notifications/infrastructure/templates/order-confirmation.template.js';
import type { Order } from '../src/modules/orders/domain/entities/order.entity.js';
import type { MailSenderPort } from '../src/modules/notifications/application/ports/mail-sender.port.js';

async function capture(manager: EntityManager, order: Order, created: boolean) {
  const adapter = new OrderEventsOutboxAdapter(new OutboxWriter());
  return adapter[created ? 'created' : 'updated'](
    new TypeOrmOrderTransactionContext(manager),
    order,
  );
}
function deliverEmail(
  db: DataSource,
  send: MailSenderPort['send'],
  _from: string,
  job: OrderCreatedV1,
) {
  return new SendOrderConfirmationUseCase(
    new EmailDeliveryTypeOrmRepository(db),
    { send },
    {
      render: (payload) =>
        orderConfirmationTemplate(payload, 'USD', 'http://localhost:5173'),
    },
  ).execute(job);
}

describe('private order channels', () => {
  function service(owner = 7) {
    const query = vi.fn(async (customerId: number) =>
      customerId === owner ? { id: 12 } : null,
    );
    return {
      query,
      realtime: new AuthorizeOrderChannelUseCase(
        { findByIdForCustomer: query } as unknown as OrderRepositoryPort,
        new PusherClient(
          new ConfigService({ PUSHER_APP_SECRET: 'unit-test-secret' }),
        ),
      ),
    };
  }
  it('signs the admin channel only for administrators', async () => {
    const { realtime, query } = service();
    expect(
      (
        await realtime.execute(
          { id: 1, role: 'admin' },
          'private-admin.orders',
          '1.2',
        )
      ).auth,
    ).toMatch(/^ecommerce-local:/);
    await expect(
      realtime.execute(
        { id: 7, role: 'customer' },
        'private-admin.orders',
        '1.2',
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(query).not.toHaveBeenCalled();
  });
  it('signs an order channel only for the owning customer', async () => {
    const { realtime } = service();
    expect(
      (
        await realtime.execute(
          { id: 7, role: 'customer' },
          'private-orders.12',
          '1.2',
        )
      ).auth,
    ).toBeTruthy();
    await expect(
      realtime.execute({ id: 8, role: 'customer' }, 'private-orders.12', '1.2'),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      realtime.execute({ id: 1, role: 'admin' }, 'private-orders.12', '1.2'),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('rejects nonexistent, arbitrary, and unsafe order channel names', async () => {
    const { realtime, query } = service();
    query.mockResolvedValueOnce(null);
    await expect(
      realtime.execute({ id: 7, role: 'customer' }, 'private-orders.99', '1.2'),
    ).rejects.toMatchObject({ status: 403 });
    for (const channel of [
      'public-orders.1',
      'private-orders.1.extra',
      'private-orders.9007199254740993',
    ]) {
      await expect(
        realtime.execute({ id: 7, role: 'customer' }, channel, '1.2'),
      ).rejects.toMatchObject({ status: 403 });
    }
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe('transactional order event capture', () => {
  const order = {
    id: 3,
    userId: 7,
    status: 'pending',
    total: 12.5,
    updatedAt: new Date('2026-11-16T10:00:00Z'),
  } as Order;
  it('rejects outbox writes outside an active business transaction', async () => {
    const query = vi.fn();
    await expect(
      new OutboxWriter().append({ query } as unknown as EntityManager, [
        { id: randomUUID(), kind: 'email', payload: {} },
      ]),
    ).rejects.toThrow('active business transaction');
    expect(query).not.toHaveBeenCalled();
  });
  it('fails the order transaction when the customer cannot be loaded', async () => {
    const query = vi.fn(async () => []);
    await expect(
      capture(
        {
          query,
          queryRunner: { isTransactionActive: true },
        } as unknown as EntityManager,
        order,
        true,
      ),
    ).rejects.toThrow('customer');
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('records an email and two restricted broadcasts through the supplied transaction manager', async () => {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => [
      { email: 'owner@example.test' },
    ]);
    await capture(
      {
        query,
        queryRunner: { isTransactionActive: true },
      } as unknown as EntityManager,
      order,
      true,
    );
    const deliveries = JSON.parse(query.mock.calls[1]![1]![0] as string);
    expect(deliveries).toHaveLength(3);
    expect(
      deliveries.find((item: { kind: string }) => item.kind === 'email').payload
        .customerEmail,
    ).toBe('owner@example.test');
    const broadcasts = deliveries.filter(
      (item: { kind: string }) => item.kind === 'realtime',
    );
    expect(
      broadcasts.map(
        (item: { payload: { channel: string } }) => item.payload.channel,
      ),
    ).toEqual(['private-admin.orders', 'private-orders.3']);
    expect(JSON.stringify(broadcasts)).not.toContain('owner@example.test');
  });
  it('does not create another confirmation email for status changes', async () => {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => []);
    await capture(
      {
        query,
        queryRunner: { isTransactionActive: true },
      } as unknown as EntityManager,
      order,
      false,
    );
    const deliveries = JSON.parse(query.mock.calls[0]![1]![0] as string);
    expect(deliveries).toHaveLength(2);
    expect(
      deliveries.every((item: { kind: string }) => item.kind === 'realtime'),
    ).toBe(true);
  });
});

describe('SMTP delivery and broker redelivery', () => {
  const job = {
    version: 1 as const,
    eventId: randomUUID(),
    orderId: 3,
    customerEmail: 'owner@example.test',
    total: 12.5,
  };
  function dependencies(alreadySent = false) {
    const statements: string[] = [];
    const query = vi.fn(async (sql: string) => {
      statements.push(sql);
      return sql.startsWith('SELECT event_id') && alreadySent
        ? [{ event_id: job.eventId }]
        : [];
    });
    const release = vi.fn();
    const pool = {
      transaction: async (
        work: (manager: EntityManager) => Promise<unknown>,
      ) => {
        statements.push('BEGIN');
        try {
          const result = await work({ query } as unknown as EntityManager);
          statements.push('COMMIT');
          return result;
        } catch (error) {
          statements.push('ROLLBACK');
          throw error;
        } finally {
          release();
        }
      },
    } as unknown as DataSource;
    const sendMail = vi.fn(async () => ({
      accepted: ['owner@example.test'],
      messageId: 'test-message',
    }));
    return {
      pool,
      transport: sendMail,
      sendMail,
      statements,
      release,
    };
  }
  it('records a successful SMTP acceptance before completing delivery', async () => {
    const { pool, transport, statements, sendMail, release } = dependencies();
    expect(await deliverEmail(pool, transport, 'shop@example.test', job)).toBe(
      'sent',
    );
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(
      statements.some((sql) =>
        sql.startsWith('INSERT INTO order_email_deliveries'),
      ),
    ).toBe(true);
    expect(statements.at(-1)).toBe('COMMIT');
    expect(release).toHaveBeenCalled();
  });
  it('does not resend an event that already has a committed delivery record', async () => {
    const { pool, transport, sendMail } = dependencies(true);
    expect(await deliverEmail(pool, transport, 'shop@example.test', job)).toBe(
      'duplicate',
    );
    expect(sendMail).not.toHaveBeenCalled();
  });
  it('rolls back the receipt when SMTP fails so the job can be retried', async () => {
    const { pool, transport, statements, sendMail } = dependencies();
    sendMail.mockRejectedValueOnce(new Error('SMTP unavailable'));
    await expect(
      deliverEmail(pool, transport, 'shop@example.test', job),
    ).rejects.toThrow('SMTP unavailable');
    expect(statements.at(-1)).toBe('ROLLBACK');
    expect(
      statements.some((sql) =>
        sql.startsWith('INSERT INTO order_email_deliveries'),
      ),
    ).toBe(false);
  });
  it('rejects invalid mail payloads before attempting SMTP', () => {
    expect(parseEmailJob(Buffer.from(JSON.stringify(job)))).toEqual(job);
    expect(() =>
      parseEmailJob(
        Buffer.from(
          JSON.stringify({ ...job, customerEmail: 'bad\r\nrecipient' }),
        ),
      ),
    ).toThrow();
    expect(() =>
      parseEmailJob(Buffer.from(JSON.stringify({ ...job, total: -1 }))),
    ).toThrow();
  });
  it('requires external credentials and TLS when selecting Gmail SMTP', () => {
    expect(() =>
      emailTransport({ EMAIL_TRANSPORT: 'smtp', SMTP_HOST: 'smtp.gmail.com' }),
    ).toThrow('Configure');
    const result = emailTransport({
      EMAIL_TRANSPORT: 'smtp',
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_USER: 'test@gmail.com',
      SMTP_PASSWORD: 'unit-test-only',
    });
    expect(result.transport.options).toMatchObject({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      requireTLS: true,
    });
    result.transport.close();
  });
});

describe('publisher confirmations', () => {
  it('does not treat an unroutable confirmed message as delivered', async () => {
    const channel = new EventEmitter() as EventEmitter & {
      publish: (...args: unknown[]) => void;
    };
    channel.publish = (_exchange, _key, _body, options, callback) => {
      channel.emit('return', {
        properties: { messageId: (options as { messageId: string }).messageId },
      });
      (callback as (error: null) => void)(null);
    };
    await expect(
      publishConfirmed(
        channel as unknown as ConfirmChannel,
        'test',
        'missing',
        Buffer.from('{}'),
        { messageId: 'event' },
      ),
    ).rejects.toThrow('not routed');
  });
});
