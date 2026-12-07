import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service.js';

@Controller()
export class AppController {
  @Get('health')
  checkHealth() {
    return { status: 'ok' };
  }
}
