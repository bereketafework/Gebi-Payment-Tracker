/**
 * Golden-fixture parity check for the TypeScript rule engine. Runs under plain Node (type stripping),
 * no build needed:  node test/rules-parity.ts [rulesDir]
 * The Android CI job runs the same fixtures against the Kotlin engine.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RuleEngine } from '../src/parser/rule-engine.ts';
import type { RuleBundle } from '../src/parser/rule-types.ts';
import { runFixtures, type Fixture, type FixtureReport } from '../src/rules/fixtures.ts';

export const RULES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../rules');

export function loadBundle(dir = RULES_DIR): RuleBundle {
  return JSON.parse(readFileSync(join(dir, 'bundle/bundle.json'), 'utf8')) as RuleBundle;
}

export function loadFixtures(dir = RULES_DIR): Fixture[] {
  const fxDir = join(dir, 'fixtures');
  return readdirSync(fxDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .flatMap((f) => JSON.parse(readFileSync(join(fxDir, f), 'utf8')) as Fixture[]);
}

export function checkParity(dir = RULES_DIR): FixtureReport & { total: number } {
  const warnings: string[] = [];
  const engine = new RuleEngine(loadBundle(dir), (w) => warnings.push(w));
  if (warnings.length) throw new Error(`bundle has invalid regexes:\n${warnings.join('\n')}`);
  const fixtures = loadFixtures(dir);
  return { ...runFixtures(engine, fixtures), total: fixtures.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = checkParity(process.argv[2] ? resolve(process.argv[2]) : RULES_DIR);
  for (const f of report.failed) console.error(`✗ ${f.id}\n    ${f.errors.join('\n    ')}`);
  console.log(`${report.passed}/${report.total} fixtures passed`);
  process.exit(report.failed.length ? 1 : 0);
}
