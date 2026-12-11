import { CHANNELS, DIRECTIONS, type ShareRule, type ShopSettings, type DeepPartial } from './api/types';
import { compareMoney, parseMoneyInput } from './money';

export type FieldErrors = Record<string, string>;

const EMAIL_RE = /^[A-Za-z0-9+_.-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Normalizes Ethiopian phone numbers to E.164 like the server (contract §4.1):
 * 0911…, 911…, 251911…, +251911… -> +251911…; returns null if not a valid Ethiopian mobile.
 */
export function normalizeEthiopianPhone(input: string): string | null {
  const digits = input.replace(/[\s()-]/g, '');
  let m = /^\+?251([79]\d{8})$/.exec(digits);
  if (m) return `+251${m[1]}`;
  m = /^0([79]\d{8})$/.exec(digits);
  if (m) return `+251${m[1]}`;
  m = /^([79]\d{8})$/.exec(digits);
  if (m) return `+251${m[1]}`;
  return null;
}

export function isValidEmail(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}

export interface ShareRuleDraft extends Omit<ShareRule, 'minAmount' | 'maxAmount'> {
  /** Raw text from inputs; '' means "no bound". */
  minAmount: string;
  maxAmount: string;
}

export function ruleToDraft(rule: ShareRule): ShareRuleDraft {
  return { ...rule, minAmount: rule.minAmount ?? '', maxAmount: rule.maxAmount ?? '' };
}

export interface RuleValidation {
  errors: FieldErrors;
  warnings: string[];
  /** The normalized rule ready to PUT, present only when there are no errors. */
  value?: ShareRule;
}

/** Validates the per-member ShareRule editor. */
export function validateShareRule(draft: ShareRuleDraft): RuleValidation {
  const errors: FieldErrors = {};
  const warnings: string[] = [];

  let minAmount: string | null = null;
  let maxAmount: string | null = null;
  if (draft.minAmount.trim()) {
    minAmount = parseMoneyInput(draft.minAmount);
    if (!minAmount) errors.minAmount = 'Enter a valid amount (max 2 decimals)';
  }
  if (draft.maxAmount.trim()) {
    maxAmount = parseMoneyInput(draft.maxAmount);
    if (!maxAmount) errors.maxAmount = 'Enter a valid amount (max 2 decimals)';
  }
  if (minAmount && maxAmount && compareMoney(minAmount, maxAmount) > 0) {
    errors.maxAmount = 'Maximum must be greater than or equal to minimum';
  }

  const directions = DIRECTIONS.filter((d) => draft.directions.includes(d));
  if (draft.enabled && directions.length === 0) {
    warnings.push('No direction selected: this member will not be notified about anything.');
  }

  let smsPhone: string | null = null;
  if (draft.smsPhone?.trim()) {
    smsPhone = normalizeEthiopianPhone(draft.smsPhone);
    if (!smsPhone) errors.smsPhone = 'Enter an Ethiopian mobile number, e.g. 0911223344';
  }
  let email: string | null = null;
  if (draft.email?.trim()) {
    email = draft.email.trim();
    if (!isValidEmail(email)) errors.email = 'Enter a valid email address';
  }

  let quietHours = draft.quietHours;
  if (quietHours) {
    const startOk = HHMM_RE.test(quietHours.start);
    const endOk = HHMM_RE.test(quietHours.end);
    if (!startOk) errors['quietHours.start'] = 'Use HH:MM (24h)';
    if (!endOk) errors['quietHours.end'] = 'Use HH:MM (24h)';
    if (startOk && endOk && quietHours.start === quietHours.end) {
      errors['quietHours.end'] = 'Start and end must differ';
    }
  } else {
    quietHours = null;
  }

  const channels = Object.fromEntries(CHANNELS.map((c) => [c, Boolean(draft.channels[c])])) as ShareRule['channels'];
  if (draft.enabled && !CHANNELS.some((c) => channels[c])) {
    warnings.push('All channels are off: this member will only see transactions when opening the app.');
  }
  if (draft.enabled && !channels.REALTIME && !channels.PUSH && (channels.SMS || channels.EMAIL)) {
    warnings.push('Only SMS/email are enabled: notifications will wait for the escalation delay.');
  }

  if (Object.keys(errors).length > 0) return { errors, warnings };

  return {
    errors,
    warnings,
    value: {
      enabled: draft.enabled,
      directions,
      minAmount,
      maxAmount,
      providers: [...new Set(draft.providers)],
      accountIds: [...new Set(draft.accountIds)],
      fields: { ...draft.fields },
      channels,
      smsPhone,
      email,
      quietHours,
    },
  };
}

/** Validates the shop settings form; returns field errors keyed by dotted path. */
export function validateShopSettings(s: DeepPartial<ShopSettings>): FieldErrors {
  const errors: FieldErrors = {};
  const nonNegInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
  const e = s.escalation;
  if (e) {
    if (e.smsAfterSeconds !== undefined && !nonNegInt(e.smsAfterSeconds))
      errors['escalation.smsAfterSeconds'] = 'Whole seconds ≥ 0';
    if (e.emailAfterSeconds !== undefined && !nonNegInt(e.emailAfterSeconds))
      errors['escalation.emailAfterSeconds'] = 'Whole seconds ≥ 0';
    if (
      nonNegInt(e.smsAfterSeconds) &&
      nonNegInt(e.emailAfterSeconds) &&
      (e.emailAfterSeconds as number) < (e.smsAfterSeconds as number)
    ) {
      errors['escalation.emailAfterSeconds'] = 'Email escalation should come after SMS';
    }
  }
  if (s.smsFallback?.maxPerDay !== undefined && !nonNegInt(s.smsFallback.maxPerDay))
    errors['smsFallback.maxPerDay'] = 'Whole number ≥ 0';
  if (s.verification?.amountTolerance !== undefined && parseMoneyInput(s.verification.amountTolerance) === null)
    errors['verification.amountTolerance'] = 'Enter a valid amount';
  if (s.capture) {
    if (s.capture.silentAlertMinutes !== undefined && !nonNegInt(s.capture.silentAlertMinutes))
      errors['capture.silentAlertMinutes'] = 'Whole minutes ≥ 0';
    if (s.capture.lateCaptureMinutes !== undefined && !nonNegInt(s.capture.lateCaptureMinutes))
      errors['capture.lateCaptureMinutes'] = 'Whole minutes ≥ 0';
  }
  if (s.smsTemplate !== undefined && !s.smsTemplate.trim()) errors.smsTemplate = 'Template cannot be empty';
  return errors;
}
