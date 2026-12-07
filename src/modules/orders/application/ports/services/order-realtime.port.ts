export interface RealtimeUser {
  id: number;
  role: string;
}
export interface RealtimeClientConfig {
  enabled: boolean;
  key: string;
  host: string;
  port: number;
  tls: boolean;
}
export interface OrderRealtimePort {
  clientConfig(): RealtimeClientConfig;
  signChannel(socketId: string, channel: string): { auth: string };
  publish(channel: string, event: string, data: object): Promise<void>;
}
export const ORDER_REALTIME = Symbol('ORDER_REALTIME');
