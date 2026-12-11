import { describe, expect, it } from 'vitest';
import { parseJsonWithPosition, validateRuleBundle } from './rule-bundle';

const good = {
  schemaVersion: 3,
  patternVersion: 4,
  minAppVersion: 1,
  peripheralAddresses: ['8888'],
  personalSenderPattern: '^(?:\\+?251|0)[79]\\d{8}$',
  spoofBodyPattern: { source: 'credited with ETB', flags: 'i' },
  providers: [
    {
      key: 'cbe',
      displayName: 'Commercial Bank of Ethiopia',
      shortName: 'CBE',
      type: 'bank',
      addresses: ['CBE', 'regex:^CBE[-_ ]?ALERT$'],
      patterns: [
        {
          id: 'cbe.credit.en.1',
          type: 'TRANSFER',
          direction: 'CREDIT',
          identifier: { source: 'has been Credited', flags: 'i' },
          amount: { source: 'ETB\\s?([\\d,]+\\.\\d{2})', flags: 'i' },
          reference: { source: 'id=(FT\\w+)' },
        },
      ],
    },
  ],
};

describe('validateRuleBundle', () => {
  it('accepts a well-formed bundle and counts providers/patterns', () => {
    const r = validateRuleBundle(good);
    expect(r.errors).toEqual([]);
    expect(r.providerCount).toBe(1);
    expect(r.patternCount).toBe(1);
  });

  it('requires an object with a providers array', () => {
    expect(validateRuleBundle([]).errors[0].path).toBe('$');
    expect(validateRuleBundle({ schemaVersion: 3 }).errors.map((e) => e.path)).toContain('providers');
  });

  it('reports missing amount/identifier, bad direction and non-compiling regexes', () => {
    const bad = structuredClone(good) as typeof good & { providers: Record<string, unknown>[] };
    bad.providers[0].patterns = [
      { id: 'x.1', direction: 'IN', identifier: { source: '([a-z' } },
    ] as never;
    const paths = validateRuleBundle(bad).errors.map((e) => `${e.path}: ${e.message}`);
    expect(paths.some((p) => p.includes('patterns[0].direction'))).toBe(true);
    expect(paths.some((p) => p.includes('patterns[0].amount: is required'))).toBe(true);
    expect(paths.some((p) => p.includes('patterns[0].identifier.source: does not compile'))).toBe(true);
  });

  it('rejects duplicate provider keys and pattern ids, and non-portable flags', () => {
    const dup = structuredClone(good);
    dup.providers.push(structuredClone(good.providers[0]));
    dup.providers[0].patterns[0].amount = { source: '(\\d+)', flags: 'g' };
    const msgs = validateRuleBundle(dup).errors.map((e) => e.message);
    expect(msgs).toContain('duplicate provider key');
    expect(msgs).toContain('duplicate pattern id "cbe.credit.en.1"');
    expect(msgs.some((m) => m.includes('flags'))).toBe(true);
  });

  it('checks regex sender addresses', () => {
    const b = structuredClone(good);
    b.providers[0].addresses = ['regex:(['];
    expect(validateRuleBundle(b).errors[0].path).toContain('addresses[0]');
  });

  it('warns (not errors) on an unexpected schemaVersion', () => {
    const r = validateRuleBundle({ ...good, schemaVersion: 2 });
    expect(r.errors).toEqual([]);
    expect(r.warnings[0].path).toBe('schemaVersion');
  });
});

describe('parseJsonWithPosition', () => {
  it('parses valid JSON', () => {
    expect(parseJsonWithPosition('{"a":1}').value).toEqual({ a: 1 });
  });
  it('reports a readable error for invalid JSON', () => {
    const r = parseJsonWithPosition('{\n  "a": 1,\n}');
    expect(r.value).toBeUndefined();
    expect(r.error).toMatch(/Invalid JSON/);
  });
});
