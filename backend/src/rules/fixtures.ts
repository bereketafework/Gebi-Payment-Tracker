import type { RuleEngine } from '../parser/rule-engine.ts';
import type { ParsedSms } from '../parser/rule-types.ts';

export interface Fixture {
  id: string;
  sender: string;
  body: string;
  allowUnknownSenderFallback?: boolean;
  expect: Record<string, unknown> | null;
}

export interface FixtureReport {
  passed: number;
  failed: Array<{ id: string; errors: string[] }>;
}

/** Runs golden fixtures (rules/README.md) — shared by unit tests and the publish gate. */
export function runFixtures(engine: RuleEngine, fixtures: Fixture[]): FixtureReport {
  const failed: FixtureReport['failed'] = [];
  let passed = 0;
  for (const fx of fixtures) {
    const r = engine.parse(fx.sender, fx.body, { allowUnknownSenderFallback: !!fx.allowUnknownSenderFallback });
    const errors: string[] = [];
    if (fx.expect === null) {
      if (r !== null) errors.push(`expected null, got ${r.providerKey} ${r.amount}`);
    } else if (r === null) {
      errors.push('expected a parse result, got null');
    } else {
      for (const [k, v] of Object.entries(fx.expect)) {
        const key = (k === 'provider' ? 'providerKey' : k) as keyof ParsedSms;
        const got = r[key];
        if (JSON.stringify(got ?? null) !== JSON.stringify(v)) {
          errors.push(`${k}: expected ${JSON.stringify(v)}, got ${JSON.stringify(got)}`);
        }
      }
    }
    if (errors.length) failed.push({ id: fx.id, errors });
    else passed++;
  }
  return { passed, failed };
}
