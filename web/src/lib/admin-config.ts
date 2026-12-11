/**
 * Save logic for `PUT /admin/config` (contract §4.9). The server deep-merges the body into the stored
 * config; secrets are write-only (GET returns "••••1234", sending the masked value back keeps the stored
 * secret); a provider override set to `null` is deleted.
 */
import type { JsonObject, SystemConfig, VerifierOverride } from './api/types';

export const SECRET_PATHS = ['sms.afromessage.token', 'sms.geezsms.token', 'smtp.password', 'verification.httpProxy'] as const;
export type SecretPath = (typeof SECRET_PATHS)[number];
/** Per secret: undefined = unchanged, null = clear, string = replace. */
export type SecretEdits = Partial<Record<SecretPath, string | null>>;

export function getSecret(cfg: SystemConfig, path: SecretPath): string | null {
  switch (path) {
    case 'sms.afromessage.token':
      return cfg.sms.afromessage.token;
    case 'sms.geezsms.token':
      return cfg.sms.geezsms.token;
    case 'smtp.password':
      return cfg.smtp.password;
    case 'verification.httpProxy':
      return cfg.verification.httpProxy;
  }
}

function setSecret(cfg: SystemConfig, path: SecretPath, value: string | null): void {
  switch (path) {
    case 'sms.afromessage.token':
      cfg.sms.afromessage.token = value;
      break;
    case 'sms.geezsms.token':
      cfg.sms.geezsms.token = value;
      break;
    case 'smtp.password':
      cfg.smtp.password = value;
      break;
    case 'verification.httpProxy':
      cfg.verification.httpProxy = value;
      break;
  }
}

export const isMaskedSecret = (v: unknown): boolean => typeof v === 'string' && v.startsWith('••••');

/**
 * Validates a verifier origin override: an https origin only (scheme + host + optional port), e.g.
 * `https://new-host.bank.et:8443`. Returns the normalized origin or an error message.
 */
export function parseVerifierOrigin(input: string): { origin?: string; error?: string } {
  const v = input.trim();
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return { error: 'Enter a full origin such as https://new-host.bank.et:8443' };
  }
  if (u.protocol !== 'https:') return { error: 'Must use https://' };
  if (u.username || u.password) return { error: 'Must not contain credentials' };
  if ((u.pathname && u.pathname !== '/') || u.search || u.hash) return { error: 'Origin only: no path, query or fragment' };
  return { origin: u.origin };
}

const nullIfBlank = (v: string | null): string | null => (v && v.trim() ? v.trim() : null);

export interface ConfigSave {
  /**
   * Sent first when an existing override lost a field (e.g. its origin was cleared): deep-merge cannot
   * unset a field, so those overrides are deleted (`null`) and then re-created by `patch`.
   */
  reset: JsonObject | null;
  patch: JsonObject;
}

/** Builds the PUT body (and the optional reset body) from the edited draft. */
export function buildConfigPatch(draft: SystemConfig, original: SystemConfig, secrets: SecretEdits): ConfigSave {
  const body = structuredClone(draft);
  for (const path of SECRET_PATHS) {
    const edit = secrets[path];
    // Unchanged → send the masked value back (server keeps the stored secret).
    setSecret(body, path, edit === undefined ? getSecret(original, path) : edit === null ? null : edit.trim() || null);
  }
  body.sms.afromessage.identifier = nullIfBlank(body.sms.afromessage.identifier);
  body.sms.afromessage.sender = nullIfBlank(body.sms.afromessage.sender);
  body.sms.afromessage.callbackUrl = nullIfBlank(body.sms.afromessage.callbackUrl);
  body.sms.geezsms.shortcodeId = nullIfBlank(body.sms.geezsms.shortcodeId);
  body.smtp.host = nullIfBlank(body.smtp.host);
  body.smtp.user = nullIfBlank(body.smtp.user);

  const providers: Record<string, VerifierOverride | null> = {};
  const resetIds: string[] = [];
  for (const [id, o] of Object.entries(draft.verification.providers)) {
    const clean: VerifierOverride = {};
    if (o.enabled !== undefined) clean.enabled = o.enabled;
    if (o.origin) clean.origin = o.origin;
    if (o.tls) clean.tls = o.tls;
    providers[id] = clean;
    const before = original.verification.providers[id];
    if (before && (Object.keys(before) as (keyof VerifierOverride)[]).some((k) => before[k] !== undefined && clean[k] === undefined)) {
      resetIds.push(id);
    }
  }
  for (const id of Object.keys(original.verification.providers)) {
    if (!(id in draft.verification.providers)) providers[id] = null;
  }

  const patch = { ...body, verification: { ...body.verification, providers } } as unknown as JsonObject;
  const reset = resetIds.length
    ? ({ verification: { providers: Object.fromEntries(resetIds.map((id) => [id, null])) } } as JsonObject)
    : null;
  return { reset, patch };
}
