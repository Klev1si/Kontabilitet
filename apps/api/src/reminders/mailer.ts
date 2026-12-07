import { Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';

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
    const raw = process.env.MAIL_FROM ?? 'Kontabilist <no-reply@localhost>';
    const address = raw.match(/<([^>]+)>/)?.[1] ?? raw.trim();
    const display = (name ?? raw.replace(/<[^>]+>/, '').trim()) || 'Kontabilist';
    return { name: display.replace(/["\r\n]/g, ''), address };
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
