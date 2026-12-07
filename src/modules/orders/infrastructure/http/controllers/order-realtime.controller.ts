import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthorizeOrderChannelUseCase } from '../../../application/use-cases/authorize-order-channel.use-case.js';
import {
  ORDER_REALTIME,
  type OrderRealtimePort,
  type RealtimeUser,
} from '../../../application/ports/services/order-realtime.port.js';
import { AuthorizeOrderChannelDto } from '../dtos/authorize-order-channel.dto.js';

@ApiTags('Real-time orders')
@ApiBearerAuth('access-token')
@Controller({ path: 'realtime', version: '1' })
@UseGuards(AuthGuard(['admin-jwt', 'customer-jwt']))
export class OrderRealtimeController {
  constructor(
    private readonly authorizeChannel: AuthorizeOrderChannelUseCase,
    @Inject(ORDER_REALTIME) private readonly realtime: OrderRealtimePort,
  ) {}
  @Get('config')
  config() {
    return {
      status: 'success',
      message: 'Real-time connection settings.',
      data: this.realtime.clientConfig(),
    };
  }

  @Post('auth')
  @HttpCode(200)
  async authorize(
    @Req() request: { user: RealtimeUser },
    @Body() body: AuthorizeOrderChannelDto,
  ) {
    return {
      status: 'success',
      message: 'Channel authorized.',
      data: await this.authorizeChannel.execute(
        request.user,
        body.channel_name,
        body.socket_id,
      ),
    };
  }
}
