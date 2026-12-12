import type { Direction, ShareRuleFields, SharingPolicy } from './api/types';
import { formatMoney, parseMoneyInput } from './money';
import { providerShortName } from './providers';

/** The default: no shop-wide limit (each member's own rule decides). */
export const OPEN_POLICY: SharingPolicy = {
  directions: ['CREDIT', 'DEBIT'],
  providers: [],
  minAmount: null,
  maxAmount: null,
  fields: { showBalance: true, showCounterparty: true, showReason: true, showReference: true, showAccount: true, showFee: true },
};

export interface SharingPolicyDraft {
  directions: Direction[];
  onlySomeBanks: boolean;
  providers: string[];
  minAmount: string;
  maxAmount: string;
  fields: ShareRuleFields;
}

export function policyToDraft(p: SharingPolicy | undefined): SharingPolicyDraft {
  const policy = p ?? OPEN_POLICY;
  return {
    directions: [...policy.directions],
    onlySomeBanks: policy.providers.length > 0,
    providers: [...policy.providers],
    minAmount: policy.minAmount ?? '',
    maxAmount: policy.maxAmount ?? '',
    fields: { ...policy.fields },
  };
}

/** Validates the draft; field errors are keyed like the server's (`sharing.minAmount`). */
export function draftToPolicy(d: SharingPolicyDraft): { value: SharingPolicy | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (d.directions.length === 0) errors['sharing.directions'] = 'Share money in, money out, or both';
  if (d.onlySomeBanks && d.providers.length === 0) errors['sharing.providers'] = 'Tick at least one bank, or share all banks';
  const min = d.minAmount.trim() ? parseMoneyInput(d.minAmount) : null;
  const max = d.maxAmount.trim() ? parseMoneyInput(d.maxAmount) : null;
  if (d.minAmount.trim() && min === null) errors['sharing.minAmount'] = 'Enter a valid amount';
  if (d.maxAmount.trim() && max === null) errors['sharing.maxAmount'] = 'Enter a valid amount';
  if (min !== null && max !== null && Number(min) > Number(max)) errors['sharing.minAmount'] = 'Minimum must not be above the maximum';
  if (Object.keys(errors).length) return { value: null, errors };
  return {
    value: {
      directions: (['CREDIT', 'DEBIT'] as const).filter((x) => d.directions.includes(x)),
      providers: d.onlySomeBanks ? [...new Set(d.providers)] : [],
      minAmount: min,
      maxAmount: max,
      fields: { ...d.fields },
    },
    errors,
  };
}

export const isOpenPolicy = (p: SharingPolicy | undefined): boolean =>
  !p ||
  (p.directions.length === 2 &&
    p.providers.length === 0 &&
    p.minAmount === null &&
    p.maxAmount === null &&
    Object.values(p.fields).every(Boolean));

/** One line for people: "Money in only · CBE, telebirr · 100.00 ETB or more · balance hidden". */
export function describePolicy(p: SharingPolicy | undefined): string {
  if (!p || isOpenPolicy(p)) return 'No shop-wide limit: each member’s own rule decides.';
  const parts: string[] = [];
  if (p.directions.length === 1) parts.push(p.directions[0] === 'CREDIT' ? 'Money in only' : 'Money out only');
  if (p.providers.length) {
    const names = p.providers.map(providerShortName);
    parts.push(names.length > 4 ? `${names.slice(0, 4).join(', ')} +${names.length - 4} more` : names.join(', '));
  }
  if (p.minAmount && p.maxAmount) parts.push(`${formatMoney(p.minAmount)}–${formatMoney(p.maxAmount)} ETB`);
  else if (p.minAmount) parts.push(`${formatMoney(p.minAmount)} ETB or more`);
  else if (p.maxAmount) parts.push(`up to ${formatMoney(p.maxAmount)} ETB`);
  const hidden = (Object.entries(p.fields) as Array<[keyof ShareRuleFields, boolean]>).filter(([, on]) => !on).map(([k]) => FIELD_NAMES[k]);
  if (hidden.length) parts.push(`${hidden.join(', ')} hidden`);
  return parts.join(' · ');
}

const FIELD_NAMES: Record<keyof ShareRuleFields, string> = {
  showBalance: 'balance',
  showCounterparty: 'payer/payee',
  showReason: 'reason',
  showReference: 'reference',
  showAccount: 'account numbers',
  showFee: 'fees',
};
