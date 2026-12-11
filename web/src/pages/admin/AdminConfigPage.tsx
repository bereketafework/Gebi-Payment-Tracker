import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader, PageHeader } from '../../components/ui/Card';
import { Input, Select, Switch, Textarea } from '../../components/ui/Field';
import { PageSpinner } from '../../components/ui/Spinner';
import { ErrorState, InlineError } from '../../components/ui/States';
import { useT } from '../../i18n';
import { buildConfigPatch, getSecret, parseVerifierOrigin, type SecretEdits, type SecretPath } from '../../lib/admin-config';
import { adminApi, verificationApi } from '../../lib/api/endpoints';
import { SMS_GATEWAYS, type SmsGateway, type SystemConfig } from '../../lib/api/types';
import { qk, queryClient } from '../../lib/query-client';
import { toast } from '../../stores/toast';

const GATEWAY_LABEL: Record<SmsGateway, string> = {
  AFROMESSAGE: 'AfroMessage',
  GEEZSMS: 'GeezSMS',
  LOG: 'Log only (development)',
  NONE: 'Disabled',
};

function SecretInput({
  label,
  stored,
  value,
  onChange,
  hint,
  placeholder,
}: {
  label: string;
  stored: string | null;
  value: string | null | undefined;
  onChange: (v: string | null | undefined) => void;
  hint?: ReactNode;
  placeholder?: string;
}) {
  const status =
    value === null ? (
      <Badge tone="warning">Will be cleared</Badge>
    ) : value !== undefined ? (
      <Badge tone="info">Will be replaced</Badge>
    ) : stored ? (
      <Badge tone="good">Stored {stored}</Badge>
    ) : (
      <Badge>Not set</Badge>
    );
  return (
    <div className="space-y-1.5">
      <Input
        label={
          <span className="flex items-center gap-2">
            {label} {status}
          </span>
        }
        type="password"
        autoComplete="new-password"
        placeholder={stored ? 'Leave blank to keep the stored value' : (placeholder ?? 'Not set')}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        hint={hint ?? 'Write-only. The stored value is never sent to the browser.'}
      />
      {(stored || value !== undefined) && (
        <div className="flex gap-2">
          {value !== undefined && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange(undefined)}>
              Keep stored value
            </Button>
          )}
          {stored && value !== null && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>
              Clear
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} subtitle={subtitle} />
      <CardBody className="space-y-4">{children}</CardBody>
    </Card>
  );
}

function intOr(v: string, fallback: number): number {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function ConfigForm({ original }: { original: SystemConfig }) {
  const t = useT();
  const [draft, setDraft] = useState<SystemConfig>(() => structuredClone(original));
  const [secrets, setSecrets] = useState<SecretEdits>({});
  const [hostsText, setHostsText] = useState(original.push.unifiedPushAllowedHosts.join('\n'));
  const [newVerifier, setNewVerifier] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [originErrors, setOriginErrors] = useState<Record<string, string>>({});

  // Overrides are keyed by verifier id (contract §4.5 / §4.9), not by rule-bundle provider key.
  const verifiers = useQuery({ queryKey: qk.providers, queryFn: verificationApi.providers, staleTime: 10 * 60_000 });
  const verifierName = (id: string) => verifiers.data?.find((v) => v.id === id)?.name ?? id;

  const update = (fn: (d: SystemConfig) => void) =>
    setDraft((d) => {
      const next = structuredClone(d);
      fn(next);
      return next;
    });
  const setSecret = (path: SecretPath) => (v: string | null | undefined) => setSecrets((s) => ({ ...s, [path]: v }));

  const save = useMutation({
    mutationFn: async (body: ReturnType<typeof buildConfigPatch>) => {
      // Clearing a field of an existing override needs a delete first: PUT deep-merges.
      if (body.reset) await adminApi.putConfig(body.reset);
      return adminApi.putConfig(body.patch);
    },
    onSuccess: (cfg) => {
      queryClient.setQueryData(qk.adminConfig, cfg);
      toast.success(t('common.saved'), 'System configuration updated. Workers pick it up within 30 seconds.');
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: qk.adminConfig }),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: string[] = [];
    const hosts = hostsText
      .split(/[\s,]+/)
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    if (hosts.some((h) => !/^[a-z0-9.-]+$/.test(h))) errs.push('Push: allowed hosts must be plain host names (no scheme or path).');
    for (const [name, u] of [
      ['AfroMessage base URL', draft.sms.afromessage.baseUrl],
      ['GeezSMS base URL', draft.sms.geezsms.baseUrl],
    ] as const) {
      try {
        new URL(u);
      } catch {
        errs.push(`${name} must be a full URL (https://…).`);
      }
    }
    const proxy = secrets['verification.httpProxy'];
    if (typeof proxy === 'string') {
      try {
        const u = new URL(proxy.trim());
        if (!['http:', 'https:', 'socks5:', 'socks:'].includes(u.protocol)) throw new Error();
      } catch {
        errs.push('Verification HTTP proxy must be a URL such as http://user:pass@proxy:3128.');
      }
    }
    if (draft.verification.timeoutMs < 1000 || draft.verification.timeoutMs > 120000) errs.push('Verification timeout must be between 1000 and 120000 ms.');
    if (draft.smtp.enabled && !draft.smtp.host?.trim()) errs.push('SMTP host is required when email is enabled.');
    if (draft.sms.provider === 'AFROMESSAGE' && !getSecret(original, 'sms.afromessage.token') && !secrets['sms.afromessage.token']) {
      errs.push('AfroMessage needs an API token.');
    }
    if (draft.sms.provider === 'GEEZSMS' && !getSecret(original, 'sms.geezsms.token') && !secrets['sms.geezsms.token']) {
      errs.push('GeezSMS needs an API token.');
    }

    // Normalize origin overrides to bare https origins.
    const normalized = structuredClone(draft);
    normalized.push.unifiedPushAllowedHosts = hosts;
    const oErrs: Record<string, string> = {};
    for (const [id, o] of Object.entries(normalized.verification.providers)) {
      if (!o.origin?.trim()) {
        delete o.origin;
        continue;
      }
      const r = parseVerifierOrigin(o.origin);
      if (r.error) oErrs[id] = r.error;
      else o.origin = r.origin;
    }
    if (Object.keys(oErrs).length) errs.push('Fix the origin overrides marked below.');

    setOriginErrors(oErrs);
    setErrors(errs);
    if (errs.length) return;
    save.mutate(buildConfigPatch(normalized, original, secrets), { onSuccess: () => setSecrets({}) });
  }

  const overrides = Object.entries(draft.verification.providers);
  const addable = (verifiers.data ?? []).filter((v) => !(v.id in draft.verification.providers));

  return (
    <form onSubmit={submit} className="space-y-6 pb-24" noValidate>
      <Section title="Registration">
        <Switch
          checked={draft.registration.open}
          onChange={(v) => update((d) => void (d.registration.open = v))}
          label="Open registration"
          description="When off, only existing users can log in."
        />
      </Section>

      <Section title="SMS gateway" subtitle="Used for the SMS fallback when a staff member is offline (contract §7).">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Provider" value={draft.sms.provider} onChange={(e) => update((d) => void (d.sms.provider = e.target.value as SmsGateway))}>
            {SMS_GATEWAYS.map((g) => (
              <option key={g} value={g}>
                {GATEWAY_LABEL[g]}
              </option>
            ))}
          </Select>
          <Input
            label="Default max SMS per shop per day"
            type="number"
            min={0}
            value={draft.sms.defaultMaxPerShopPerDay}
            onChange={(e) => update((d) => void (d.sms.defaultMaxPerShopPerDay = Math.max(0, intOr(e.target.value, 0))))}
            hint="A shop's own smsFallback.maxPerDay can lower this."
          />
        </div>
        <fieldset className={draft.sms.provider === 'AFROMESSAGE' ? 'space-y-4' : 'space-y-4 opacity-60'}>
          <legend className="mb-2 text-sm font-semibold">AfroMessage</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Base URL" value={draft.sms.afromessage.baseUrl} onChange={(e) => update((d) => void (d.sms.afromessage.baseUrl = e.target.value))} />
            <SecretInput label="API token" stored={original.sms.afromessage.token} value={secrets['sms.afromessage.token']} onChange={setSecret('sms.afromessage.token')} />
            <Input
              label="Identifier ID"
              value={draft.sms.afromessage.identifier ?? ''}
              onChange={(e) => update((d) => void (d.sms.afromessage.identifier = e.target.value))}
              hint="The sender identifier from the AfroMessage dashboard."
            />
            <Input label="Sender name" value={draft.sms.afromessage.sender ?? ''} onChange={(e) => update((d) => void (d.sms.afromessage.sender = e.target.value))} />
            <Input
              label="Delivery callback URL"
              value={draft.sms.afromessage.callbackUrl ?? ''}
              onChange={(e) => update((d) => void (d.sms.afromessage.callbackUrl = e.target.value))}
              wrapperClassName="sm:col-span-2"
            />
          </div>
        </fieldset>
        <fieldset className={draft.sms.provider === 'GEEZSMS' ? 'space-y-4' : 'space-y-4 opacity-60'}>
          <legend className="mb-2 text-sm font-semibold">GeezSMS</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Base URL" value={draft.sms.geezsms.baseUrl} onChange={(e) => update((d) => void (d.sms.geezsms.baseUrl = e.target.value))} />
            <SecretInput label="API token" stored={original.sms.geezsms.token} value={secrets['sms.geezsms.token']} onChange={setSecret('sms.geezsms.token')} />
            <Input label="Shortcode ID" value={draft.sms.geezsms.shortcodeId ?? ''} onChange={(e) => update((d) => void (d.sms.geezsms.shortcodeId = e.target.value))} />
          </div>
        </fieldset>
      </Section>

      <Section title="Email (SMTP)" subtitle="Used for the email fallback and account emails.">
        <Switch checked={draft.smtp.enabled} onChange={(v) => update((d) => void (d.smtp.enabled = v))} label="Send email" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Host" value={draft.smtp.host ?? ''} onChange={(e) => update((d) => void (d.smtp.host = e.target.value))} placeholder="smtp.example.com" />
          <Input label="Port" type="number" min={1} max={65535} value={draft.smtp.port} onChange={(e) => update((d) => void (d.smtp.port = intOr(e.target.value, 587)))} />
          <Input label="Username" value={draft.smtp.user ?? ''} autoComplete="off" onChange={(e) => update((d) => void (d.smtp.user = e.target.value))} />
          <SecretInput label="Password" stored={original.smtp.password} value={secrets['smtp.password']} onChange={setSecret('smtp.password')} />
          <Input label="From address" value={draft.smtp.from} onChange={(e) => update((d) => void (d.smtp.from = e.target.value))} placeholder="Gebi <no-reply@example.com>" />
        </div>
        <Switch
          checked={draft.smtp.secure}
          onChange={(v) => update((d) => void (d.smtp.secure = v))}
          label="Implicit TLS"
          description="On for port 465. Leave off for 587 (STARTTLS is negotiated automatically)."
        />
      </Section>

      <Section title="Push">
        <Switch
          checked={draft.push.fcmEnabled}
          onChange={(v) => update((d) => void (d.push.fcmEnabled = v))}
          label="Firebase Cloud Messaging"
          description="Requires the Firebase service-account file on the server."
        />
        <Switch
          checked={draft.push.unifiedPushEnabled}
          onChange={(v) => update((d) => void (d.push.unifiedPushEnabled = v))}
          label="UnifiedPush (ntfy etc.)"
          description="For phones without Google Play services."
        />
        <Textarea
          label="UnifiedPush allowed hosts"
          rows={3}
          value={hostsText}
          onChange={(e) => setHostsText(e.target.value)}
          hint="One host per line. The server only POSTs to endpoints on these hosts (SSRF protection)."
        />
      </Section>

      <Section title="Verification" subtitle="How the server checks transactions against the banks' official receipt endpoints.">
        <Switch checked={draft.verification.enabled} onChange={(v) => update((d) => void (d.verification.enabled = v))} label="Verify transactions automatically" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Timeout (ms)"
            type="number"
            min={1000}
            max={120000}
            step={500}
            value={draft.verification.timeoutMs}
            onChange={(e) => update((d) => void (d.verification.timeoutMs = intOr(e.target.value, 15000)))}
          />
          <Input
            label="Cache results (hours)"
            type="number"
            min={0}
            value={draft.verification.cacheHours}
            onChange={(e) => update((d) => void (d.verification.cacheHours = Math.max(0, intOr(e.target.value, 0))))}
          />
          <div className="sm:col-span-2">
            <SecretInput
              label="HTTP proxy"
              stored={original.verification.httpProxy}
              value={secrets['verification.httpProxy']}
              onChange={setSecret('verification.httpProxy')}
              placeholder="http://user:pass@proxy:3128"
              hint="Route bank requests through an Ethiopian egress (some endpoints are geo-restricted). Write-only: it may contain credentials."
            />
          </div>
        </div>

        <div>
          <h3 className="text-sm font-semibold">Verifier overrides</h3>
          <p className="mb-3 text-xs text-slate-500">
            Disable a verifier whose bank endpoint is down, point it at a new https origin when a bank moves its receipt host, or relax TLS for
            banks with broken certificate chains. Removing an override returns the verifier to its built-in defaults.
          </p>
          {overrides.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Verifier</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">Origin override</th>
                    <th className="py-2 pr-3 font-medium">TLS</th>
                    <th className="py-2">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {overrides.map(([id, o]) => (
                    <tr key={id} className="align-top">
                      <td className="py-2 pr-3">
                        <span className="font-medium">{verifierName(id)}</span> <span className="font-mono text-xs text-slate-500">{id}</span>
                      </td>
                      <td className="py-2 pr-3">
                        <Select
                          aria-label={`${id} status`}
                          value={o.enabled === false ? 'off' : 'on'}
                          onChange={(e) => update((d) => void (d.verification.providers[id].enabled = e.target.value === 'on'))}
                        >
                          <option value="on">Enabled</option>
                          <option value="off">Disabled</option>
                        </Select>
                      </td>
                      <td className="py-2 pr-3">
                        <Input
                          aria-label={`${id} origin override`}
                          placeholder="https://new-host.bank.et:8443"
                          value={o.origin ?? ''}
                          error={originErrors[id]}
                          onChange={(e) =>
                            update((d) => {
                              if (e.target.value) d.verification.providers[id].origin = e.target.value;
                              else delete d.verification.providers[id].origin;
                            })
                          }
                        />
                      </td>
                      <td className="py-2 pr-3">
                        <Select
                          aria-label={`${id} TLS`}
                          value={o.tls ?? 'strict'}
                          onChange={(e) => update((d) => void (d.verification.providers[id].tls = e.target.value as 'strict' | 'insecure'))}
                        >
                          <option value="strict">Strict</option>
                          <option value="insecure">Insecure (skip certificate check)</option>
                        </Select>
                      </td>
                      <td className="py-2 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Remove ${verifierName(id)} override`}
                          onClick={() => update((d) => void delete d.verification.providers[id])}
                        >
                          {t('common.remove')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <Select
              label="Add override"
              value={newVerifier}
              onChange={(e) => setNewVerifier(e.target.value)}
              wrapperClassName="min-w-56"
              disabled={!verifiers.data}
              hint={verifiers.isLoading ? 'Loading verifiers…' : verifiers.error ? 'Could not load GET /verification/providers.' : undefined}
            >
              <option value="">Choose a verifier…</option>
              {addable.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.id})
                </option>
              ))}
            </Select>
            <Button
              type="button"
              variant="secondary"
              disabled={!newVerifier}
              onClick={() => {
                update((d) => void (d.verification.providers[newVerifier] = { enabled: true, tls: 'strict' }));
                setNewVerifier('');
              }}
            >
              {t('common.add')}
            </Button>
          </div>
        </div>
      </Section>

      <Section title="Capture monitoring">
        <Input
          label="Silent-device check interval (minutes)"
          type="number"
          min={1}
          value={draft.capture.silentCheckIntervalMinutes}
          onChange={(e) => update((d) => void (d.capture.silentCheckIntervalMinutes = Math.max(1, intOr(e.target.value, 5))))}
          hint="How often the server looks for capture phones that stopped reporting (each shop sets its own alert threshold)."
          wrapperClassName="max-w-xs"
        />
      </Section>

      <div className="sticky bottom-0 -mx-4 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 dark:border-slate-800 dark:bg-slate-950/95">
        {errors.length > 0 && (
          <ul className="mb-2 list-inside list-disc text-sm text-red-700 dark:text-red-400" role="alert">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        <InlineError error={save.error} />
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setDraft(structuredClone(original));
              setSecrets({});
              setHostsText(original.push.unifiedPushAllowedHosts.join('\n'));
              setErrors([]);
              setOriginErrors({});
            }}
          >
            Discard changes
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </div>
    </form>
  );
}

export function AdminConfigPage() {
  const t = useT();
  const config = useQuery({ queryKey: qk.adminConfig, queryFn: adminApi.getConfig, staleTime: Infinity });
  return (
    <>
      <PageHeader title={t('nav.adminConfig')} subtitle="Server-wide settings. Secrets are write-only and shown masked." />
      {config.isLoading ? (
        <PageSpinner />
      ) : config.error || !config.data ? (
        <ErrorState error={config.error} onRetry={() => void config.refetch()} />
      ) : (
        // Re-mount the form when the server copy changes so the draft starts from it.
        <ConfigForm key={config.dataUpdatedAt} original={config.data} />
      )}
    </>
  );
}
