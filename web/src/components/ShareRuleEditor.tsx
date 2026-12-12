import { useState, type ReactNode } from 'react';
import { CHANNELS, DIRECTIONS, type Channel, type ShareRule, type ShareRuleFields, type ShopAccount } from '../lib/api/types';
import { KNOWN_PROVIDERS } from '../lib/providers';
import { renderSmsTemplate, SAMPLE_TEMPLATE_INPUT, DEFAULT_SMS_TEMPLATE } from '../lib/sms-template';
import { ruleToDraft, validateShareRule, type ShareRuleDraft } from '../lib/validation';
import { useT } from '../i18n';
import { Button } from './ui/Button';
import { Checkbox, Input, Switch } from './ui/Field';
import { InlineError } from './ui/States';

const FIELD_INFO: { key: keyof ShareRuleFields; label: string; description: string }[] = [
  { key: 'showCounterparty', label: 'Payer / payee name', description: 'Who sent or received the money.' },
  { key: 'showReference', label: 'Transaction reference', description: 'Needed to look the payment up with the bank.' },
  { key: 'showReason', label: 'Payment reason', description: 'The note the payer typed, if any.' },
  { key: 'showAccount', label: 'Account numbers', description: 'Masked account numbers of the counterparty.' },
  { key: 'showFee', label: 'Fees', description: 'Service charges taken by the bank.' },
  { key: 'showBalance', label: 'Account balance', description: 'Your balance after the transaction. Usually keep this private.' },
];

const CHANNEL_INFO: Record<Channel, { label: string; description: string }> = {
  REALTIME: { label: 'Live (app / web open)', description: 'Instant, free. Used when the member has Gebi open.' },
  PUSH: { label: 'Push notification', description: 'Reaches the phone even when the app is closed (needs internet).' },
  SMS: { label: 'SMS fallback', description: 'Sent if the member has not received it live within the shop’s SMS delay. Uses the shop phone or the SMS gateway.' },
  EMAIL: { label: 'Email', description: 'Sent if the member has not seen it within the shop’s email delay.' },
};

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3 border-t border-slate-200 pt-4 first:border-t-0 first:pt-0 dark:border-slate-800">
      <legend className="sr-only">{title}</legend>
      <div>
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
        {description && <p className="text-xs text-slate-500 dark:text-slate-400">{description}</p>}
      </div>
      {children}
    </fieldset>
  );
}

interface Props {
  initial: ShareRule;
  accounts: ShopAccount[];
  smsTemplate?: string;
  memberName: string;
  /** Shown when a shop-wide rule limits this member (owners are exempt). */
  policyNote?: string | null;
  saving?: boolean;
  error?: unknown;
  onSave: (rule: ShareRule) => void;
  onCancel: () => void;
}

/** Editor for a member's ShareRule (contract §3.5). Every field is covered and explained. */
export function ShareRuleEditor({ initial, accounts, smsTemplate, memberName, policyNote, saving, error, onSave, onCancel }: Props) {
  const t = useT();
  const [draft, setDraft] = useState<ShareRuleDraft>(() => ruleToDraft(initial));
  const [showProviders, setShowProviders] = useState(initial.providers.length > 0);
  const validation = validateShareRule(draft);
  const { errors, warnings } = validation;

  const toggleIn = <T,>(list: T[], value: T, on: boolean) => (on ? [...new Set([...list, value])] : list.filter((v) => v !== value));

  const preview = renderSmsTemplate(smsTemplate || DEFAULT_SMS_TEMPLATE, {
    ...SAMPLE_TEMPLATE_INPUT,
    counterparty: draft.fields.showCounterparty ? SAMPLE_TEMPLATE_INPUT.counterparty : null,
    reference: draft.fields.showReference ? SAMPLE_TEMPLATE_INPUT.reference : null,
    reason: draft.fields.showReason ? SAMPLE_TEMPLATE_INPUT.reason : null,
    balance: draft.fields.showBalance ? SAMPLE_TEMPLATE_INPUT.balance : null,
  });

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (validation.value) onSave(validation.value);
      }}
      noValidate
    >
      {policyNote && (
        <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900 dark:bg-teal-500/10 dark:text-teal-200">
          Shop-wide limit: {policyNote}. This rule can only narrow it.
        </p>
      )}
      <Switch
        checked={draft.enabled}
        onChange={(enabled) => setDraft({ ...draft, enabled })}
        label={`Share payments with ${memberName}`}
        description="When off, this member gets no notifications (they can still open the app if their role allows)."
      />

      <fieldset disabled={!draft.enabled} className="space-y-5 disabled:opacity-60">
        <Section title="Which transactions" description="A transaction is shared only if it matches everything below.">
          <div className="flex flex-wrap gap-4">
            {DIRECTIONS.map((d) => (
              <Checkbox
                key={d}
                label={t(`dir.${d}`)}
                checked={draft.directions.includes(d)}
                onChange={(on) => setDraft({ ...draft, directions: toggleIn(draft.directions, d, on) })}
              />
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Minimum amount"
              inputMode="decimal"
              placeholder="No minimum"
              value={draft.minAmount}
              error={errors.minAmount}
              hint="e.g. 500 shares only payments of 500.00 or more."
              onChange={(e) => setDraft({ ...draft, minAmount: e.target.value })}
            />
            <Input
              label="Maximum amount"
              inputMode="decimal"
              placeholder="No maximum"
              value={draft.maxAmount}
              error={errors.maxAmount}
              onChange={(e) => setDraft({ ...draft, maxAmount: e.target.value })}
            />
          </div>
          <div>
            <Switch
              checked={showProviders}
              onChange={(on) => {
                setShowProviders(on);
                if (!on) setDraft({ ...draft, providers: [] });
              }}
              label="Only some banks / wallets"
              description={showProviders ? 'Tick the banks to share. None ticked = all.' : 'All banks and wallets are shared.'}
            />
            {showProviders && (
              <div className="mt-2 grid max-h-48 grid-cols-2 gap-2 overflow-y-auto rounded-lg p-3 ring-1 ring-slate-200 sm:grid-cols-3 dark:ring-slate-700">
                {KNOWN_PROVIDERS.map((p) => (
                  <Checkbox
                    key={p.key}
                    label={p.shortName}
                    checked={draft.providers.includes(p.key)}
                    onChange={(on) => setDraft({ ...draft, providers: toggleIn(draft.providers, p.key, on) })}
                  />
                ))}
              </div>
            )}
          </div>
          {accounts.length > 0 && (
            <div>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">Accounts</p>
              <p className="mb-2 text-xs text-slate-500">None ticked = all monitored accounts.</p>
              <div className="flex flex-wrap gap-4">
                {accounts.map((a) => (
                  <Checkbox
                    key={a.id}
                    label={`${a.label} (…${a.accountSuffix})`}
                    checked={draft.accountIds.includes(a.id)}
                    onChange={(on) => setDraft({ ...draft, accountIds: toggleIn(draft.accountIds, a.id, on) })}
                  />
                ))}
              </div>
            </div>
          )}
        </Section>

        <Section title="What they can see" description="Hidden details are removed on the server before anything is sent.">
          <div className="grid gap-x-6 sm:grid-cols-2">
            {FIELD_INFO.map((f) => (
              <Switch
                key={f.key}
                checked={draft.fields[f.key]}
                onChange={(on) => setDraft({ ...draft, fields: { ...draft.fields, [f.key]: on } })}
                label={f.label}
                description={f.description}
              />
            ))}
          </div>
        </Section>

        <Section title="How they are notified" description="Live first; SMS and email only when the live notification was not received in time.">
          {CHANNELS.map((c) => (
            <Switch
              key={c}
              checked={draft.channels[c]}
              onChange={(on) => setDraft({ ...draft, channels: { ...draft.channels, [c]: on } })}
              label={CHANNEL_INFO[c].label}
              description={CHANNEL_INFO[c].description}
            />
          ))}
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="SMS number (override)"
              type="tel"
              placeholder="Member's phone"
              value={draft.smsPhone ?? ''}
              error={errors.smsPhone}
              disabled={!draft.channels.SMS}
              onChange={(e) => setDraft({ ...draft, smsPhone: e.target.value || null })}
            />
            <Input
              label="Email (override)"
              type="email"
              placeholder="Member's email"
              value={draft.email ?? ''}
              error={errors.email}
              disabled={!draft.channels.EMAIL}
              onChange={(e) => setDraft({ ...draft, email: e.target.value || null })}
            />
          </div>
          <Switch
            checked={draft.quietHours !== null}
            onChange={(on) => setDraft({ ...draft, quietHours: on ? { start: '22:00', end: '06:00' } : null })}
            label="Quiet hours"
            description="No SMS or email in this window (Addis Ababa time). Live and push still arrive."
          />
          {draft.quietHours && (
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="From"
                type="time"
                value={draft.quietHours.start}
                error={errors['quietHours.start']}
                onChange={(e) => setDraft({ ...draft, quietHours: { start: e.target.value, end: draft.quietHours?.end ?? '' } })}
              />
              <Input
                label="Until"
                type="time"
                value={draft.quietHours.end}
                error={errors['quietHours.end']}
                onChange={(e) => setDraft({ ...draft, quietHours: { start: draft.quietHours?.start ?? '', end: e.target.value } })}
              />
            </div>
          )}
        </Section>

        <Section title="SMS preview" description="What a fallback SMS would look like for this member (sample payment).">
          <p className="rounded-lg bg-slate-100 p-3 font-mono text-sm text-slate-800 dark:bg-slate-800 dark:text-slate-100">{preview}</p>
        </Section>
      </fieldset>

      {warnings.length > 0 && (
        <ul className="space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          {warnings.map((w) => (
            <li key={w}>! {w}</li>
          ))}
        </ul>
      )}
      <InlineError error={error} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" loading={saving} disabled={!validation.value}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}
