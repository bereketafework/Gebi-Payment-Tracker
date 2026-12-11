import { Logger } from '@nestjs/common';
import type { SystemConfig } from '../../core/system-config.service.ts';

export interface SmsSendResult {
  ok: boolean;
  externalId?: string;
  error?: string;
  provider: string;
}

const logger = new Logger('SmsProviders');

/** Sends one SMS through the configured server-side gateway (AfroMessage / GeezSMS / LOG). */
export async function sendViaGateway(cfg: SystemConfig['sms'], to: string, message: string): Promise<SmsSendResult> {
  switch (cfg.provider) {
    case 'AFROMESSAGE':
      return afroMessage(cfg.afromessage, to, message);
    case 'GEEZSMS':
      return geezSms(cfg.geezsms, to, message);
    case 'LOG':
      logger.log(`[SMS LOG] → ${to}: ${message}`);
      return { ok: true, provider: 'LOG', externalId: `log-${Date.now()}` };
    default:
      return { ok: false, provider: 'NONE', error: 'No SMS gateway configured' };
  }
}

async function afroMessage(c: SystemConfig['sms']['afromessage'], to: string, message: string): Promise<SmsSendResult> {
  if (!c.token) return { ok: false, provider: 'AFROMESSAGE', error: 'AfroMessage token not configured' };
  const params = new URLSearchParams({ to, message });
  if (c.identifier) params.set('from', c.identifier);
  if (c.sender) params.set('sender', c.sender);
  if (c.callbackUrl) params.set('callback', c.callbackUrl);
  try {
    const res = await fetch(`${c.baseUrl.replace(/\/$/, '')}/send?${params.toString()}`, {
      headers: { Authorization: `Bearer ${c.token}` },
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => null)) as {
      acknowledge?: string;
      response?: { message_id?: string; errors?: string[] };
    } | null;
    if (res.ok && body?.acknowledge === 'success') {
      return { ok: true, provider: 'AFROMESSAGE', externalId: body.response?.message_id };
    }
    return { ok: false, provider: 'AFROMESSAGE', error: body?.response?.errors?.join('; ') ?? `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, provider: 'AFROMESSAGE', error: (e as Error).message };
  }
}

async function geezSms(c: SystemConfig['sms']['geezsms'], to: string, message: string): Promise<SmsSendResult> {
  if (!c.token) return { ok: false, provider: 'GEEZSMS', error: 'GeezSMS token not configured' };
  const phone = to.replace(/^\+/, '');
  const body = new URLSearchParams({ token: c.token, phone, msg: message.slice(0, 330) });
  if (c.shortcodeId) body.set('shortcode_id', c.shortcodeId);
  try {
    const res = await fetch(`${c.baseUrl.replace(/\/$/, '')}/sms/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-GeezSMS-Key': c.token },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => null)) as { error?: boolean | string; msg?: string; data?: { api_log_id?: string } } | null;
    if (res.ok && json && !json.error) return { ok: true, provider: 'GEEZSMS', externalId: json.data?.api_log_id };
    return { ok: false, provider: 'GEEZSMS', error: json?.msg ?? `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, provider: 'GEEZSMS', error: (e as Error).message };
  }
}
