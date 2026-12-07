import nodemailer from 'nodemailer';

export function emailTransport(env: NodeJS.ProcessEnv = process.env) {
  const mode = env.EMAIL_TRANSPORT || 'mailpit';
  if (!['mailpit', 'smtp'].includes(mode))
    throw new Error('EMAIL_TRANSPORT must be mailpit or smtp.');
  if (
    mode === 'smtp' &&
    (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASSWORD)
  ) {
    throw new Error(
      'Configure SMTP_HOST, SMTP_USER, and SMTP_PASSWORD before enabling external SMTP.',
    );
  }
  const transport = nodemailer.createTransport({
    host: mode === 'mailpit' ? env.MAILPIT_HOST || 'localhost' : env.SMTP_HOST,
    port: mode === 'mailpit' ? 1025 : Number(env.SMTP_PORT || 587),
    secure: mode === 'smtp' && env.SMTP_SECURE === 'true',
    requireTLS: mode === 'smtp' && env.SMTP_REQUIRE_TLS !== 'false',
    ...(mode === 'smtp'
      ? { auth: { user: env.SMTP_USER!, pass: env.SMTP_PASSWORD! } }
      : {}),
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 15000,
  });
  return {
    transport,
    mode,
    from:
      env.SMTP_FROM ||
      (mode === 'smtp'
        ? `BARAKAH <${env.SMTP_USER}>`
        : 'BARAKAH <no-reply@barakah.test>'),
  };
}
