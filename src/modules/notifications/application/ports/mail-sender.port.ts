export interface MailMessage {
  to: string;
  messageId: string;
  subject: string;
  text: string;
}
export interface MailSenderPort {
  send(message: MailMessage): Promise<{ messageId: string }>;
}
export const MAIL_SENDER = Symbol('MAIL_SENDER');
