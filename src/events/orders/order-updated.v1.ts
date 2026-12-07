/** Public order update data; deliberately excludes customer details. */
export interface OrderUpdatedV1 {
  eventId: string;
  orderId: number;
  status: string;
  updatedAt: string;
}

export interface OrderRealtimeDelivery {
  channel: string;
  event: 'order.created' | 'order.updated';
  data: OrderUpdatedV1;
}

export function parseOrderRealtimeDelivery(
  value: unknown,
): OrderRealtimeDelivery {
  const job = value as Partial<OrderRealtimeDelivery> | null;
  if (
    !job ||
    typeof job.channel !== 'string' ||
    !/^private-(admin\.orders|orders\.[1-9]\d*)$/.test(job.channel) ||
    !['order.created', 'order.updated'].includes(job.event || '') ||
    !job.data ||
    typeof job.data.eventId !== 'string' ||
    !Number.isSafeInteger(job.data.orderId) ||
    job.data.orderId < 1 ||
    typeof job.data.status !== 'string' ||
    typeof job.data.updatedAt !== 'string'
  )
    throw new Error('Invalid order realtime delivery.');
  if (
    job.channel !== 'private-admin.orders' &&
    job.channel !== `private-orders.${job.data.orderId}`
  )
    throw new Error('Order channel does not match the delivery.');
  return job as OrderRealtimeDelivery;
}
