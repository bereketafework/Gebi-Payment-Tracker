import { describe, expect, it } from 'vitest';
import type { SystemConfig } from './api/types';
import { buildConfigPatch, parseVerifierOrigin } from './admin-config';

function config(): SystemConfig {
  return {
    registration: { open: true },
    sms: {
      provider: 'AFROMESSAGE',
      afromessage: { baseUrl: 'https://api.afromessage.com/api', token: '••••abcd', identifier: 'id-1', sender: '', callbackUrl: null },
      geezsms: { baseUrl: 'https://api.geezsms.com/api/v1', token: null, shortcodeId: null },
      defaultMaxPerShopPerDay: 200,
    },
    smtp: { enabled: false, host: null, port: 587, secure: false, user: null, password: '••••pass', from: 'Gebi <no-reply@example.com>' },
    push: { fcmEnabled: false, unifiedPushEnabled: true, unifiedPushAllowedHosts: ['ntfy.sh'] },
    verification: {
      enabled: true,
      timeoutMs: 15000,
      httpProxy: '••••3128',
      cacheHours: 24,
      providers: {
        cbe: { enabled: true, origin: 'https://apps.cbe.com.et:100', tls: 'insecure' },
        telebirr: { enabled: false },
      },
    },
    capture: { silentCheckIntervalMinutes: 5 },
  };
}

type Body = { [k: string]: never } & Record<string, unknown>;
const at = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((v, k) => (v as Body | undefined)?.[k], o);

describe('buildConfigPatch', () => {
  it('sends masked secrets back unchanged so the server keeps them', () => {
    const original = config();
    const { patch, reset } = buildConfigPatch(structuredClone(original), original, {});
    expect(reset).toBeNull();
    expect(at(patch, 'sms.afromessage.token')).toBe('••••abcd');
    expect(at(patch, 'smtp.password')).toBe('••••pass');
    expect(at(patch, 'verification.httpProxy')).toBe('••••3128');
    expect(at(patch, 'sms.geezsms.token')).toBeNull();
    expect(at(patch, 'sms.afromessage.sender')).toBeNull(); // blank → null
  });

  it('replaces and clears secrets, including the verification HTTP proxy', () => {
    const original = config();
    const { patch } = buildConfigPatch(structuredClone(original), original, {
      'verification.httpProxy': 'http://user:secret@proxy.local:3128',
      'smtp.password': null,
    });
    expect(at(patch, 'verification.httpProxy')).toBe('http://user:secret@proxy.local:3128');
    expect(at(patch, 'smtp.password')).toBeNull();
  });

  it('emits null for provider overrides removed in the draft', () => {
    const original = config();
    const draft = structuredClone(original);
    delete draft.verification.providers.telebirr;
    draft.verification.providers.boa = { enabled: true, tls: 'strict' };
    const { patch, reset } = buildConfigPatch(draft, original, {});
    expect(at(patch, 'verification.providers')).toEqual({
      cbe: { enabled: true, origin: 'https://apps.cbe.com.et:100', tls: 'insecure' },
      telebirr: null,
      boa: { enabled: true, tls: 'strict' },
    });
    expect(reset).toBeNull();
  });

  it('resets an override first when one of its fields was cleared (deep-merge cannot unset a field)', () => {
    const original = config();
    const draft = structuredClone(original);
    delete draft.verification.providers.cbe.origin;
    const { patch, reset } = buildConfigPatch(draft, original, {});
    expect(reset).toEqual({ verification: { providers: { cbe: null } } });
    expect(at(patch, 'verification.providers.cbe')).toEqual({ enabled: true, tls: 'insecure' });
  });

  it('does not mutate the draft', () => {
    const original = config();
    const draft = structuredClone(original);
    buildConfigPatch(draft, original, { 'sms.geezsms.token': 'new' });
    expect(draft).toEqual(original);
  });
});

describe('parseVerifierOrigin', () => {
  it('accepts and normalizes https origins with an optional port', () => {
    expect(parseVerifierOrigin(' https://New-Host.bank.et:8443/ ')).toEqual({ origin: 'https://new-host.bank.et:8443' });
    expect(parseVerifierOrigin('https://apps.cbe.com.et')).toEqual({ origin: 'https://apps.cbe.com.et' });
  });
  it('rejects http, paths, queries, credentials and junk', () => {
    expect(parseVerifierOrigin('http://bank.et').error).toMatch(/https/);
    expect(parseVerifierOrigin('https://bank.et/receipt').error).toMatch(/no path/);
    expect(parseVerifierOrigin('https://bank.et/?a=1').error).toMatch(/no path/);
    expect(parseVerifierOrigin('https://u:p@bank.et').error).toMatch(/credentials/);
    expect(parseVerifierOrigin('bank.et').error).toBeDefined();
  });
});
