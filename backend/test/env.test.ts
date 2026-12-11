import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.ts';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_ACCESS_SECRET: 'x'.repeat(40),
};

describe('loadEnv', () => {
  it('treats empty .env values as unset', () => {
    const env = loadEnv({ ...base, RELEASE_PUBLISH_TOKEN: '', SMS_PROVIDER: '', SMTP_PORT: '', VERIFICATION_HTTP_PROXY: '' });
    expect(env.RELEASE_PUBLISH_TOKEN).toBeUndefined();
    expect(env.SMS_PROVIDER).toBe('LOG');
    expect(env.SMTP_PORT).toBe(587);
    expect(env.VERIFICATION_HTTP_PROXY).toBeUndefined();
  });

  it('still rejects a too-short release token', () => {
    expect(() => loadEnv({ ...base, RELEASE_PUBLISH_TOKEN: 'short' })).toThrow(/RELEASE_PUBLISH_TOKEN/);
  });

  it('requires the data encryption key in production', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', DATA_ENCRYPTION_KEY: '' })).toThrow(/DATA_ENCRYPTION_KEY/);
    const key = Buffer.alloc(32, 7).toString('base64');
    expect(loadEnv({ ...base, NODE_ENV: 'production', DATA_ENCRYPTION_KEY: key }).NODE_ENV).toBe('production');
  });
});
