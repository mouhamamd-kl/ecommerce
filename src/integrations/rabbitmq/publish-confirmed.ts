import type { ConfirmChannel, ConsumeMessage, Options } from 'amqplib';

export function publishConfirmed(
  channel: ConfirmChannel,
  exchange: string,
  routingKey: string,
  body: Buffer,
  options: Options.Publish,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let returned = false;
    const onReturn = (message: ConsumeMessage) => {
      if (message.properties.messageId === options.messageId) returned = true;
    };
    const timer = setTimeout(
      () => finish(new Error('RabbitMQ publisher confirmation timed out.')),
      3000,
    );
    const finish = (error?: unknown) => {
      clearTimeout(timer);
      channel.off('return', onReturn);
      channel.off('close', onClose);
      if (error) reject(error);
      else if (returned) reject(new Error('RabbitMQ message was not routed.'));
      else resolve();
    };
    const onClose = () =>
      finish(new Error('RabbitMQ channel closed before confirmation.'));
    channel.on('return', onReturn);
    channel.once('close', onClose);
    try {
      channel.publish(
        exchange,
        routingKey,
        body,
        { ...options, persistent: true, mandatory: true },
        finish,
      );
    } catch (error) {
      finish(error);
    }
  });
}
