import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { SystemConfigService } from '../core/system-config.service.ts';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private transport: { key: string; t: Transporter } | null = null;

  constructor(@Inject(SystemConfigService) private readonly config: SystemConfigService) {}

  async enabled(): Promise<boolean> {
    const c = (await this.config.get()).smtp;
    return c.enabled && !!c.host;
  }

  async send(to: string, subject: string, text: string, html: string): Promise<{ ok: boolean; id?: string; error?: string }> {
    const c = (await this.config.get()).smtp;
    if (!c.enabled || !c.host) return { ok: false, error: 'SMTP not configured' };
    const key = JSON.stringify([c.host, c.port, c.secure, c.user, c.password]);
    if (!this.transport || this.transport.key !== key) {
      this.transport = {
        key,
        t: createTransport({
          host: c.host,
          port: c.port,
          secure: c.secure,
          auth: c.user ? { user: c.user, pass: c.password ?? '' } : undefined,
          pool: true,
          maxConnections: 3,
        }),
      };
    }
    try {
      const info = await this.transport.t.sendMail({ from: c.from, to, subject, text, html });
      return { ok: true, id: info.messageId };
    } catch (e) {
      this.logger.warn(`Email to ${to} failed: ${(e as Error).message}`);
      return { ok: false, error: (e as Error).message };
    }
  }
}
