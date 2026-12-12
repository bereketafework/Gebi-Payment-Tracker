import { describe, expect, it } from 'vitest';
import { RuleEngine } from '../src/parser/rule-engine.ts';
import { checkParity, loadBundle } from './rules-parity.ts';

describe('rule bundle', () => {
  it('passes every golden fixture (parity with the Kotlin engine)', () => {
    const report = checkParity();
    expect(report.failed).toEqual([]);
    expect(report.passed).toBe(report.total);
    expect(report.total).toBeGreaterThanOrEqual(40);
  });

  it('never trusts bank-looking text from a personal number', () => {
    const engine = new RuleEngine(loadBundle());
    const r = engine.parse(
      '+251911223344',
      'Dear Customer your Account 1****5678 has been Credited with ETB 25,000.00 from Abebe Kebede, on 10/12/2026 at 10:00:00 with Ref No FT24345ABCDE',
      { allowUnknownSenderFallback: true },
    );
    expect(r?.flags ?? []).toContain('SPOOF_SUSPECT');
  });

  it('ignores OTP messages', () => {
    const engine = new RuleEngine(loadBundle());
    expect(engine.parse('CBE', 'Your OTP is 123456. Do not share it with anyone.', {})).toBeNull();
  });
});

describe('bundle file publishing', () => {
  it('a Windows checkout of the same file does not republish', async () => {
    const { bundleFileTag } = await import('../src/rules/rules.service.ts');
    expect(bundleFileTag('{\r\n  "a": 1\r\n}\r\n')).toBe(bundleFileTag('{\n  "a": 1\n}'));
    expect(bundleFileTag('{"a":1}')).not.toBe(bundleFileTag('{"a":2}'));
  });
});
