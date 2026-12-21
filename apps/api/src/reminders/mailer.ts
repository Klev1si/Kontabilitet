import { Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { z } from 'zod';

export type MailAttachment = { filename: string; content: Buffer; contentType: string };
export type Mail = { to: string; subject: string; text: string; html: string; replyTo?: string | null; fromName?: string; attachments?: MailAttachment[] };
export type MailResult = { status: 'sent' | 'logged' | 'failed'; messageId?: string; error?: string };

/**
 * Dërgimi i email-eve me SMTP (`SMTP_URL`, p.sh. smtps://user:pass@smtp.example.com:465).
 * Pa `SMTP_URL` email-i vetëm regjistrohet (zhvillim); `SMTP_URL=json` e ndërton mesazhin pa e dërguar (teste).
 */
@Injectable()
export class Mailer {
  private readonly log = new Logger('Mailer');
  private cache?: { url: string; t: Transporter };

  private transport() {
    const url = process.env.SMTP_URL;
    if (!url) return null;
    if (this.cache?.url !== url) {
      this.cache = { url, t: url === 'json' ? createTransport({ jsonTransport: true }) : createTransport(url) };
    }
    return this.cache.t;
  }

  /** Adresa e dërguesit nga MAIL_FROM; emri që shfaqet mund të jetë i biznesit. */
  private from(name?: string) {
    const raw = process.env.MAIL_FROM ?? 'Klemora <no-reply@localhost>';
    const address = raw.match(/<([^>]+)>/)?.[1] ?? raw.trim();
    const display = (name ?? raw.replace(/<[^>]+>/, '').trim()) || 'Klemora';
    return { name: display.replace(/["\r\n]/g, ''), address };
  }

  async sendInvitation(m: Mail): Promise<MailResult> {
    const key = process.env.BREVO_INVITE_API_KEY;
    if (!key) return this.send(m);
    const sender = z.email().safeParse(process.env.BREVO_INVITE_FROM?.trim());
    if (!sender.success) return { status: 'failed', error: 'Kontrollo adresën BREVO_INVITE_FROM' };
    try {
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { 'api-key': key.trim(), 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          sender: { email: sender.data, name: this.from(m.fromName).name },
          to: [{ email: m.to }], subject: m.subject, htmlContent: m.html, textContent: m.text,
        }),
      });
      // Never expose provider responses, which may contain private invitation data.
      if (response.status === 201) {
        const data = z.object({ messageId: z.string().min(1) }).parse(await response.json());
        return { status: 'sent', messageId: data.messageId };
      }
      await response.body?.cancel();
      return { status: 'failed', error: response.status === 429
        ? 'U arrit kufiri i Brevo. Provo përsëri më vonë'
        : `Brevo nuk pranoi ftesën (HTTP ${response.status})` };
    } catch {
      return { status: 'failed', error: 'Dërgimi nuk u konfirmua. Kontrollo historikun në Brevo para ridërgimit' };
    }
  }

  async send(m: Mail): Promise<MailResult> {
    const t = this.transport();
    if (!t) {
      this.log.log(`Pa SMTP_URL: email-i nuk u dërgua, vetëm u regjistrua → ${m.to}: ${m.subject}`);
      return { status: 'logged' };
    }
    try {
      const info = await t.sendMail({ from: this.from(m.fromName), to: m.to, replyTo: m.replyTo ?? undefined, subject: m.subject, text: m.text, html: m.html, attachments: m.attachments });
      return { status: 'sent', messageId: info.messageId };
    } catch (e) {
      const error = (e as Error).message.slice(0, 500) || 'Dërgimi dështoi';
      this.log.warn(`Dërgimi te ${m.to} dështoi: ${error}`);
      return { status: 'failed', error };
    }
  }
}
