import type { Order } from '../../../domain/entities/order.entity.js';
import type { OrderTransactionContext } from './order-transaction-context.js';

export interface OrderEventsPort {
  created(transaction: OrderTransactionContext, order: Order): Promise<void>;
  updated(transaction: OrderTransactionContext, order: Order): Promise<void>;
}
export const ORDER_EVENTS = Symbol('ORDER_EVENTS');
