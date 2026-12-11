import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { z } from 'zod';
import { normalizeMoney } from './money.ts';

export const sha256Hex = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Ethiopian-first E.164 normalization: 0911…, 911…, 251911…, +251911… → +251911… */
export function normalizePhone(raw: string): string | null {
  const cleaned = raw.replace(/[\s()-]/g, '');
  if (!cleaned) return null;
  let candidate = cleaned;
  if (/^0[79]\d{8}$/.test(candidate)) candidate = `+251${candidate.slice(1)}`;
  else if (/^[79]\d{8}$/.test(candidate)) candidate = `+251${candidate}`;
  else if (/^251[79]\d{8}$/.test(candidate)) candidate = `+${candidate}`;
  const parsed = parsePhoneNumberFromString(candidate, 'ET');
  return parsed?.isValid() ? parsed.number : null;
}

export function maskPhone(phone: string): string {
  if (phone.length < 8) return phone;
  return `${phone.slice(0, 5)}****${phone.slice(-4)}`;
}

export function maskSecret(v: string | null | undefined): string | null {
  if (!v) return null;
  return v.length <= 4 ? '••••' : `••••${v.slice(-4)}`;
}

export const isMasked = (v: unknown) => typeof v === 'string' && v.startsWith('••••');

// ---- zod helpers -------------------------------------------------------------------------------
export const zMoney = z
  .union([z.string(), z.number()])
  .transform((v, ctx) => {
    const n = normalizeMoney(v);
    if (n === null) {
      ctx.addIssue({ code: 'custom', message: 'must be a non-negative decimal amount' });
      return z.NEVER;
    }
    return n;
  });
export const zUuid = z.string().uuid();
export const zIsoDate = z.coerce.date();
export const zPhone = z.string().transform((v, ctx) => {
  const p = normalizePhone(v);
  if (!p) {
    ctx.addIssue({ code: 'custom', message: 'invalid phone number' });
    return z.NEVER;
  }
  return p;
});

// ---- symmetric encryption for secrets at rest (AES-256-GCM) ----------------------------------
export function encryptSecret(plain: string, keyB64: string | undefined): string {
  if (!keyB64) return plain;
  const key = Buffer.from(keyB64, 'base64');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `enc:v1:${Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64')}`;
}

export function decryptSecret(value: string, keyB64: string | undefined): string {
  if (!value.startsWith('enc:v1:')) return value;
  if (!keyB64) throw new Error('DATA_ENCRYPTION_KEY is required to decrypt stored secrets');
  const raw = Buffer.from(value.slice(7), 'base64');
  const d = createDecipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

// ---- cursor pagination ---------------------------------------------------------------------------
export interface Cursor {
  t: string; // ISO createdAt
  id: string;
}
export const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url');
export function decodeCursor(raw: string | undefined | null): Cursor | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Cursor;
    return typeof c.t === 'string' && typeof c.id === 'string' ? c : null;
  } catch {
    return null;
  }
}

export function deepMerge<T>(base: T, patch: unknown): T {
  if (patch === undefined) return base;
  if (typeof base !== 'object' || base === null || Array.isArray(base)) return patch as T;
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return patch as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    out[k] = k in out ? deepMerge(out[k], v) : v;
  }
  return out as T;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
