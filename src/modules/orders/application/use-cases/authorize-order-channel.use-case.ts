import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import {
  ORDER_REPOSITORY,
  type OrderRepositoryPort,
} from '../ports/repositories/order-repository.port.js';
import {
  ORDER_REALTIME,
  type OrderRealtimePort,
  type RealtimeUser,
} from '../ports/services/order-realtime.port.js';

@Injectable()
export class AuthorizeOrderChannelUseCase {
  constructor(
    @Inject(ORDER_REPOSITORY) private readonly orders: OrderRepositoryPort,
    @Inject(ORDER_REALTIME) private readonly realtime: OrderRealtimePort,
  ) {}
  async execute(user: RealtimeUser, channel: string, socketId: string) {
    if (channel === 'private-admin.orders') {
      if (user.role !== 'admin')
        throw new ForbiddenException('This channel requires an administrator.');
    } else {
      const match = /^private-orders\.([1-9]\d*)$/.exec(channel);
      if (!match || user.role !== 'customer')
        throw new ForbiddenException('Order channel access denied.');
      const orderId = Number(match[1]);
      if (!Number.isSafeInteger(orderId))
        throw new ForbiddenException('Order channel access denied.');
      if (!(await this.orders.findByIdForCustomer(user.id, orderId)))
        throw new ForbiddenException('Order channel access denied.');
    }
    return this.realtime.signChannel(socketId, channel);
  }
}
