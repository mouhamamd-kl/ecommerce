import { Injectable, Logger } from '@nestjs/common';
import * as net from 'net';

@Injectable()
export class HaproxyAgentServer {
  private readonly logger = new Logger(HaproxyAgentServer.name);
  private server: net.Server;

  start(port: number, getWeight: () => number): void {
    this.server = net.createServer((socket) => {
      socket.on('error', () => socket.destroy()); // or log + destroy
      const weight = getWeight();
      const weightPercent = Math.max(1, Math.min(100, Math.round((weight / 256) * 100)));
      socket.write(`${weightPercent}%\n`);
      socket.end();
    });

    this.server.listen(port, '0.0.0.0', () => {
      this.logger.log(`HAProxy Agent Check listening on TCP port ${port}`);
    });
  }

  stop(): void {
    if (this.server) {
      this.server.close();
    }
  }
}
