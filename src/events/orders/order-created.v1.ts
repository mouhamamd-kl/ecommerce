/** Versioned integration contract. Keep compatible with persisted outbox and broker jobs. */
export interface OrderCreatedV1 {
  version: 1;
  eventId: string;
  orderId: number;
  customerEmail: string;
  total: number;
}

export function parseOrderCreated(body: Buffer): OrderCreatedV1 {
  const job = JSON.parse(
    body.toString('utf8'),
  ) as Partial<OrderCreatedV1> | null;
  if (
    !job ||
    job.version !== 1 ||
    typeof job.eventId !== 'string' ||
    !/^[0-9a-f-]{36}$/i.test(job.eventId) ||
    !Number.isSafeInteger(job.orderId) ||
    job.orderId! < 1 ||
    typeof job.customerEmail !== 'string' ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(job.customerEmail) ||
    typeof job.total !== 'number' ||
    !Number.isFinite(job.total) ||
    job.total < 0
  )
    throw new Error('Invalid order confirmation message.');
  return job as OrderCreatedV1;
}
