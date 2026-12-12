import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../components/ui/Button';
import { Card, CardBody, CardHeader, PageHeader } from '../components/ui/Card';
import { Checkbox, Input, Select, Switch, Textarea } from '../components/ui/Field';
import { PageSpinner } from '../components/ui/Spinner';
import { EmptyState, InlineError } from '../components/ui/States';
import { useT } from '../i18n';
import { canManage, isOwner, useCurrentShop } from '../hooks/useShops';
import { shopsApi } from '../lib/api/endpoints';
import { DIRECTIONS, SMS_FALLBACK_MODES, type Shop, type ShareRuleFields, type ShopSettings, type SmsFallbackMode } from '../lib/api/types';
import { KNOWN_PROVIDERS } from '../lib/providers';
import { describePolicy, draftToPolicy, policyToDraft, type SharingPolicyDraft } from '../lib/sharing-policy';
import { parseMoneyInput } from '../lib/money';
import { qk, queryClient } from '../lib/query-client';
import { DEFAULT_SMS_TEMPLATE, renderSmsTemplate, SAMPLE_TEMPLATE_INPUT, SMS_PLACEHOLDERS, smsSegments } from '../lib/sms-template';
import { validateShopSettings } from '../lib/validation';
import { usePrefs } from '../stores/prefs';
import { toast } from '../stores/toast';

const MODE_INFO: Record<SmsFallbackMode, string> = {
  OFF: 'Never send SMS. Members only get live/push notifications and email.',
  DEVICE: 'The owner phone sends the SMS from its own SIM (free with an SMS bundle; needs the phone online).',
  GATEWAY: 'The server sends through the configured SMS gateway (AfroMessage / GeezSMS; costs per SMS).',
  DEVICE_THEN_GATEWAY: 'Try the owner phone first; if it does not confirm within 60 s, use the gateway.',
};

interface FormState {
  name: string;
  description: string;
  smsAfterSeconds: string;
  emailAfterSeconds: string;
  smsImmediatelyWhenOffline: boolean;
  mode: SmsFallbackMode;
  maxPerDay: string;
  smsTemplate: string;
  autoVerify: boolean;
  requireForNotify: boolean;
  amountTolerance: string;
  silentAlertMinutes: string;
  storeRawSms: boolean;
  lateCaptureMinutes: string;
  rejectNumericSenders: boolean;
  flagDuplicateReference: boolean;
  policy: SharingPolicyDraft;
}

const POLICY_FIELDS: { key: keyof ShareRuleFields; label: string; description: string }[] = [
  { key: 'showBalance', label: 'Account balance', description: 'The balance after each payment. Usually private to owners.' },
  { key: 'showCounterparty', label: 'Payer / payee name', description: 'Who sent or received the money.' },
  { key: 'showReference', label: 'Transaction reference', description: 'Needed to look a payment up with the bank.' },
  { key: 'showReason', label: 'Payment reason', description: 'The note the payer typed, if any.' },
  { key: 'showAccount', label: 'Account numbers', description: 'Masked account numbers of the other party.' },
  { key: 'showFee', label: 'Fees', description: 'Service charges taken by the bank.' },
];

function fromShop(shop: Shop): FormState {
  const s = shop.settings;
  return {
    name: shop.name,
    description: shop.description ?? '',
    smsAfterSeconds: String(s.escalation.smsAfterSeconds),
    emailAfterSeconds: String(s.escalation.emailAfterSeconds),
    smsImmediatelyWhenOffline: s.escalation.smsImmediatelyWhenOffline,
    mode: s.smsFallback.mode,
    maxPerDay: String(s.smsFallback.maxPerDay),
    smsTemplate: s.smsTemplate || DEFAULT_SMS_TEMPLATE,
    autoVerify: s.verification.auto,
    requireForNotify: s.verification.requireForNotify,
    amountTolerance: s.verification.amountTolerance,
    silentAlertMinutes: String(s.capture.silentAlertMinutes),
    storeRawSms: s.capture.storeRawSms,
    lateCaptureMinutes: String(s.capture.lateCaptureMinutes),
    rejectNumericSenders: s.fraud.rejectNumericSenders,
    flagDuplicateReference: s.fraud.flagDuplicateReference,
    policy: policyToDraft(s.sharing),
  };
}

const int = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : Number.NaN);

function toSettings(f: FormState): Omit<ShopSettings, 'sharing'> {
  return {
    timezone: 'Africa/Addis_Ababa',
    currency: 'ETB',
    escalation: {
      smsAfterSeconds: int(f.smsAfterSeconds),
      emailAfterSeconds: int(f.emailAfterSeconds),
      smsImmediatelyWhenOffline: f.smsImmediatelyWhenOffline,
    },
    smsFallback: { mode: f.mode, maxPerDay: int(f.maxPerDay) },
    smsTemplate: f.smsTemplate,
    verification: {
      auto: f.autoVerify,
      requireForNotify: f.requireForNotify,
      amountTolerance: parseMoneyInput(f.amountTolerance) ?? f.amountTolerance,
    },
    capture: {
      silentAlertMinutes: int(f.silentAlertMinutes),
      storeRawSms: f.storeRawSms,
      lateCaptureMinutes: int(f.lateCaptureMinutes),
    },
    fraud: { rejectNumericSenders: f.rejectNumericSenders, flagDuplicateReference: f.flagDuplicateReference },
  };
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} subtitle={subtitle} />
      <CardBody className="space-y-4">{children}</CardBody>
    </Card>
  );
}

function SettingsForm({ shop }: { shop: Shop }) {
  const t = useT();
  const navigate = useNavigate();
  const selectShop = usePrefs((s) => s.selectShop);
  const [f, setF] = useState<FormState>(() => fromShop(shop));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const owner = isOwner(shop.myRole);
  const save = useMutation({
    mutationFn: (body: { name: string; description: string; settings: Partial<ShopSettings> }) => shopsApi.update(shop.id, body),
    onSuccess: (updated) => {
      queryClient.setQueryData<Shop[]>(qk.shops, (old) => old?.map((s) => (s.id === updated.id ? { ...s, ...updated } : s)));
      void queryClient.invalidateQueries({ queryKey: qk.shops });
      toast.success(t('common.saved'));
    },
  });
  const del = useMutation({
    mutationFn: () => shopsApi.remove(shop.id),
    onSuccess: () => {
      selectShop(null);
      void queryClient.invalidateQueries({ queryKey: qk.shops });
      navigate('/');
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const settings = toSettings(f);
    const errs = validateShopSettings(settings);
    if (!f.name.trim()) errs.name = 'Shop name is required';
    // Only owners send the shop-wide rule (the server refuses it from managers).
    const policy = owner ? draftToPolicy(f.policy) : null;
    if (policy) Object.assign(errs, policy.errors);
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.warning('Please fix the highlighted fields');
      return;
    }
    save.mutate({
      name: f.name.trim(),
      description: f.description.trim(),
      settings: policy?.value ? { ...settings, sharing: policy.value } : settings,
    });
  }

  const preview = renderSmsTemplate(f.smsTemplate, { ...SAMPLE_TEMPLATE_INPUT, shopName: f.name || shop.name });
  const seg = smsSegments(preview);
  const setPolicy = (patch: Partial<SharingPolicyDraft>) => setF({ ...f, policy: { ...f.policy, ...patch } });
  const toggleIn = <T,>(list: T[], value: T, on: boolean) => (on ? [...new Set([...list, value])] : list.filter((v) => v !== value));
  const draftPolicy = draftToPolicy(f.policy).value;

  return (
    <form className="space-y-6" onSubmit={submit} noValidate>
      <Section title="General">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Shop name" value={f.name} error={errors.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input label="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          <Input label="Time zone" value="Africa/Addis_Ababa (EAT, UTC+3)" disabled />
          <Input label="Currency" value="ETB" disabled />
        </div>
      </Section>

      <Section
        title="Rules for everyone in this shop"
        subtitle="A limit on what every member except owners can see and be told, managers included. Each member's own rule can only narrow it further."
      >
        <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-200">
          {describePolicy(draftPolicy ?? undefined)}
        </p>
        {!owner && <p className="text-sm text-slate-500">Only an owner can change these rules.</p>}
        <fieldset disabled={!owner} className="space-y-4 disabled:opacity-60">
          <div>
            <p className="text-sm font-medium text-slate-800 dark:text-slate-100">Payments members may see</p>
            <div className="mt-2 flex flex-wrap gap-4">
              {DIRECTIONS.map((d) => (
                <Checkbox
                  key={d}
                  label={t(`dir.${d}`)}
                  checked={f.policy.directions.includes(d)}
                  onChange={(on) => setPolicy({ directions: toggleIn(f.policy.directions, d, on) })}
                />
              ))}
            </div>
            {errors['sharing.directions'] && <p className="mt-1 text-xs text-red-600">{errors['sharing.directions']}</p>}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Minimum amount"
              inputMode="decimal"
              placeholder="No minimum"
              value={f.policy.minAmount}
              error={errors['sharing.minAmount']}
              hint="Smaller payments are visible to owners only."
              onChange={(e) => setPolicy({ minAmount: e.target.value })}
            />
            <Input
              label="Maximum amount"
              inputMode="decimal"
              placeholder="No maximum"
              value={f.policy.maxAmount}
              error={errors['sharing.maxAmount']}
              hint="Larger payments are visible to owners only."
              onChange={(e) => setPolicy({ maxAmount: e.target.value })}
            />
          </div>
          <div>
            <Switch
              checked={f.policy.onlySomeBanks}
              onChange={(on) => setPolicy({ onlySomeBanks: on, providers: on ? f.policy.providers : [] })}
              label="Only some banks and wallets"
              description={f.policy.onlySomeBanks ? 'Members see only the ticked banks; the rest stay with owners.' : 'Payments from every bank and wallet can be shared.'}
            />
            {f.policy.onlySomeBanks && (
              <div className="mt-2 grid max-h-48 grid-cols-2 gap-2 overflow-y-auto rounded-lg p-3 ring-1 ring-slate-200 sm:grid-cols-3 dark:ring-slate-700">
                {KNOWN_PROVIDERS.map((p) => (
                  <Checkbox
                    key={p.key}
                    label={p.shortName}
                    checked={f.policy.providers.includes(p.key)}
                    onChange={(on) => setPolicy({ providers: toggleIn(f.policy.providers, p.key, on) })}
                  />
                ))}
              </div>
            )}
            {errors['sharing.providers'] && <p className="mt-1 text-xs text-red-600">{errors['sharing.providers']}</p>}
          </div>
          <div>
            <p className="text-sm font-medium text-slate-800 dark:text-slate-100">Details members may see</p>
            <div className="grid gap-x-6 sm:grid-cols-2">
              {POLICY_FIELDS.map((x) => (
                <Switch
                  key={x.key}
                  checked={f.policy.fields[x.key]}
                  onChange={(on) => setPolicy({ fields: { ...f.policy.fields, [x.key]: on } })}
                  label={x.label}
                  description={x.description}
                />
              ))}
            </div>
          </div>
        </fieldset>
      </Section>

      <Section title="Notification escalation" subtitle="Live and push go out instantly. If nobody confirms receipt, Gebi escalates.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Send SMS after (seconds)"
            inputMode="numeric"
            value={f.smsAfterSeconds}
            error={errors['escalation.smsAfterSeconds']}
            hint="If a member has not received the live/push notification by then."
            onChange={(e) => setF({ ...f, smsAfterSeconds: e.target.value })}
          />
          <Input
            label="Send email after (seconds)"
            inputMode="numeric"
            value={f.emailAfterSeconds}
            error={errors['escalation.emailAfterSeconds']}
            hint="If a member still has not seen it."
            onChange={(e) => setF({ ...f, emailAfterSeconds: e.target.value })}
          />
        </div>
        <Switch
          checked={f.smsImmediatelyWhenOffline}
          onChange={(v) => setF({ ...f, smsImmediatelyWhenOffline: v })}
          label="SMS immediately when the member is offline"
          description="Skip the wait if the member has no live connection and no push token."
        />
      </Section>

      <Section title="SMS fallback">
        <Select label="SMS is sent by" value={f.mode} hint={MODE_INFO[f.mode]} onChange={(e) => setF({ ...f, mode: e.target.value as SmsFallbackMode })}>
          {SMS_FALLBACK_MODES.map((m) => (
            <option key={m} value={m}>
              {m === 'DEVICE_THEN_GATEWAY' ? 'Owner phone, then gateway' : m === 'DEVICE' ? 'Owner phone SIM' : m === 'GATEWAY' ? 'SMS gateway' : 'Off'}
            </option>
          ))}
        </Select>
        <Input
          label="Maximum SMS per day"
          inputMode="numeric"
          value={f.maxPerDay}
          error={errors['smsFallback.maxPerDay']}
          hint="Protects your airtime / gateway balance."
          onChange={(e) => setF({ ...f, maxPerDay: e.target.value })}
        />
        <Textarea
          label="SMS template"
          value={f.smsTemplate}
          error={errors.smsTemplate}
          rows={3}
          className="font-mono"
          onChange={(e) => setF({ ...f, smsTemplate: e.target.value })}
        />
        <div className="flex flex-wrap gap-1.5" aria-label="Insert placeholder">
          {SMS_PLACEHOLDERS.map((p) => (
            <button
              key={p.key}
              type="button"
              title={p.description}
              onClick={() => setF({ ...f, smsTemplate: `${f.smsTemplate}{${p.key}}` })}
              className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              {`{${p.key}}`}
            </button>
          ))}
          <button type="button" className="ml-auto text-xs font-medium text-teal-700 hover:underline dark:text-teal-400" onClick={() => setF({ ...f, smsTemplate: DEFAULT_SMS_TEMPLATE })}>
            Reset to default
          </button>
        </div>
        <div className="rounded-lg bg-slate-100 p-3 dark:bg-slate-800">
          <p className="mb-1 text-xs text-slate-500">
            Preview · {seg.units} chars · {seg.segments} SMS ({seg.encoding})
          </p>
          <p className="font-mono text-sm">{preview}</p>
        </div>
      </Section>

      <Section title="Bank verification">
        <Switch
          checked={f.autoVerify}
          onChange={(v) => setF({ ...f, autoVerify: v })}
          label="Verify every transaction automatically"
          description="Checks each payment against the bank's official receipt record."
        />
        <Switch
          checked={f.requireForNotify}
          onChange={(v) => setF({ ...f, requireForNotify: v })}
          label="Wait for verification before notifying members"
          description="Safer against fake SMS, but notifications arrive a few seconds later (unverifiable banks are still sent, marked)."
        />
        <Input
          label="Amount tolerance"
          inputMode="decimal"
          value={f.amountTolerance}
          error={errors['verification.amountTolerance']}
          hint="Allowed difference between SMS amount and bank amount (e.g. fees)."
          onChange={(e) => setF({ ...f, amountTolerance: e.target.value })}
        />
      </Section>

      <Section title="Capture phone">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Alert when silent for (minutes)"
            inputMode="numeric"
            value={f.silentAlertMinutes}
            error={errors['capture.silentAlertMinutes']}
            hint="Warn everyone if the owner phone stops reporting."
            onChange={(e) => setF({ ...f, silentAlertMinutes: e.target.value })}
          />
          <Input
            label="Flag late capture after (minutes)"
            inputMode="numeric"
            value={f.lateCaptureMinutes}
            error={errors['capture.lateCaptureMinutes']}
            onChange={(e) => setF({ ...f, lateCaptureMinutes: e.target.value })}
          />
        </div>
        <Switch
          checked={f.storeRawSms}
          onChange={(v) => setF({ ...f, storeRawSms: v })}
          label="Store the original SMS text on the server"
          description="Helps debug parsing. The text can contain balances and names — leave off unless needed."
        />
      </Section>

      <Section title="Fraud protection">
        <Switch
          checked={f.rejectNumericSenders}
          onChange={(v) => setF({ ...f, rejectNumericSenders: v })}
          label="Treat bank-like SMS from phone numbers as fake"
          description="Real bank alerts come from names/short codes (e.g. CBE, 127), never from 09… numbers."
        />
        <Switch
          checked={f.flagDuplicateReference}
          onChange={(v) => setF({ ...f, flagDuplicateReference: v })}
          label="Flag reused transaction references"
          description="Catches the same receipt being shown twice."
        />
      </Section>

      <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t border-slate-200 bg-slate-50/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border dark:border-slate-800 dark:bg-slate-950/95">
        <InlineError error={save.error} />
        <Button type="submit" loading={save.isPending}>
          {t('common.save')}
        </Button>
      </div>

      {isOwner(shop.myRole) && (
        <Card className="ring-red-300 dark:ring-red-500/40">
          <CardHeader title="Danger zone" subtitle="Deleting the shop removes its members, rules and history for everyone." />
          <CardBody>
            <InlineError error={del.error} />
            <Button
              variant="danger"
              loading={del.isPending}
              onClick={() => {
                const typed = window.prompt(`Type the shop name "${shop.name}" to delete it permanently.`);
                if (typed === shop.name) del.mutate();
              }}
            >
              Delete shop
            </Button>
          </CardBody>
        </Card>
      )}
    </form>
  );
}

export function ShopSettingsPage() {
  const t = useT();
  const { shop } = useCurrentShop();
  if (!shop) return <PageSpinner />;
  if (!canManage(shop.myRole)) return <EmptyState title="Only owners and managers can change shop settings." />;
  return (
    <>
      <PageHeader title={t('settings.title')} subtitle={shop.name} />
      <SettingsForm key={shop.id} shop={shop} />
    </>
  );
}
