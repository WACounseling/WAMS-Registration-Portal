// Email. Messages are queued in the outbox table inside the same transaction as the
// change that caused them, then sent by sendQueued() every minute.
// With EMAIL_ENABLED=false (the default) nothing is sent; the outbox still shows what would go out.
import { config } from './config.js';
import { asSystem } from './db.js';

let transport = null;

export async function queueEmail(q, to, subject, body) {
  const email = String(to || '').trim();
  if (!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(email)) return;
  const domain = email.split('@')[1].toLowerCase();
  if (config.mail.allowedDomains.length && !config.mail.allowedDomains.includes(domain)) return;
  const text = `${body}\n\nOpen the registration portal: ${config.baseUrl || ''}\n\n${config.schoolName}`;
  await q(`INSERT INTO outbox (to_email, subject, body) VALUES ($1, $2, $3)`, [email, subject.slice(0, 200), text.slice(0, 10000)]);
}

export async function sendQueued(limit = 50) {
  if (!config.mail.enabled) return 0;
  if (!transport) {
    const nodemailer = (await import('nodemailer')).default;
    transport = nodemailer.createTransport({
      host: config.mail.host, port: config.mail.port, secure: config.mail.port === 465, requireTLS: config.mail.port !== 465,
      auth: config.mail.user ? { user: config.mail.user, pass: config.mail.pass } : undefined,
    });
  }
  const rows = await asSystem(q => q(`SELECT id, to_email, subject, body FROM outbox WHERE sent_at IS NULL AND tries < 5 ORDER BY id LIMIT $1`, [limit]));
  let sent = 0;
  for (const m of rows) {
    try {
      await transport.sendMail({ from: config.mail.from, to: m.to_email, subject: m.subject, text: m.body });
      await asSystem(q => q(`UPDATE outbox SET sent_at = now(), tries = tries + 1, error = NULL WHERE id = $1`, [m.id]));
      sent++;
    } catch (e) {
      await asSystem(q => q(`UPDATE outbox SET tries = tries + 1, error = $2 WHERE id = $1`, [m.id, String(e.message).slice(0, 500)]));
    }
  }
  return sent;
}
