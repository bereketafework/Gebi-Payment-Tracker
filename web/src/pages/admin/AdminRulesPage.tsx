import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader, PageHeader } from '../../components/ui/Card';
import { Input } from '../../components/ui/Field';
import { PageSpinner } from '../../components/ui/Spinner';
import { EmptyState, ErrorState, InlineError } from '../../components/ui/States';
import { useT } from '../../i18n';
import { isApiError } from '../../lib/api/client';
import { itemsOf, rulesApi } from '../../lib/api/endpoints';
import type { CurrentRuleBundle, JsonObject } from '../../lib/api/types';
import { formatDateTime, relativeTime } from '../../lib/dates';
import { providerName } from '../../lib/providers';
import { qk, queryClient } from '../../lib/query-client';
import { parseJsonWithPosition, validateRuleBundle } from '../../lib/rule-bundle';
import { usePrefs } from '../../stores/prefs';
import { toast } from '../../stores/toast';

/**
 * Loads the bundle being served. Prefers the backend's admin endpoint (decoded JSON, not in contract v1)
 * and falls back to the public signed endpoint (§4.7), whose `bundle` is a JSON string.
 */
async function loadCurrentBundle(): Promise<CurrentRuleBundle | null> {
  try {
    return await rulesApi.current();
  } catch (e) {
    if (!isApiError(e) || (e.status !== 404 && e.status !== 405)) throw e;
  }
  const latest = await rulesApi.latest();
  if (!latest) return null;
  return { version: latest.version, bundle: JSON.parse(latest.bundle) as JsonObject };
}

function BundleEditor({ current }: { current: CurrentRuleBundle | null }) {
  const [text, setText] = useState(() => (current ? JSON.stringify(current.bundle, null, 2) : '{\n  "schemaVersion": 3,\n  "providers": []\n}'));
  const [notes, setNotes] = useState('');
  const [confirming, setConfirming] = useState(false);

  const parsed = useMemo(() => parseJsonWithPosition(text), [text]);
  const check = useMemo(() => (parsed.error ? null : validateRuleBundle(parsed.value)), [parsed]);
  const lines = text.split('\n').length;
  const blocking = !!parsed.error || (check?.errors.length ?? 0) > 0;

  const publish = useMutation({
    mutationFn: () => rulesApi.publish(parsed.value as JsonObject, notes.trim() || undefined),
    onSuccess: (res) => {
      toast.success(`Published bundle v${res.version}`, 'Capture phones download it on their next rule check.');
      setConfirming(false);
      setNotes('');
      void queryClient.invalidateQueries({ queryKey: qk.adminRules });
    },
    onError: () => setConfirming(false),
  });

  return (
    <Card>
      <CardHeader
        title={current ? `Bundle editor · serving v${current.version}` : 'Bundle editor · no bundle published yet'}
        subtitle="Edit the schema v3 JSON (see rules/README.md). The server re-runs every golden fixture before accepting it."
        actions={
          <Button
            size="sm"
            variant="ghost"
            disabled={!!parsed.error}
            onClick={() => setText(JSON.stringify(parsed.value, null, 2))}
          >
            Format JSON
          </Button>
        }
      />
      <CardBody className="space-y-4">
        <label htmlFor="bundle-json" className="sr-only">
          Rule bundle JSON
        </label>
        <textarea
          id="bundle-json"
          spellCheck={false}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setConfirming(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Tab' && !e.shiftKey) {
              e.preventDefault();
              const el = e.currentTarget;
              const { selectionStart: a, selectionEnd: b } = el;
              const next = `${text.slice(0, a)}  ${text.slice(b)}`;
              setText(next);
              requestAnimationFrame(() => el.setSelectionRange(a + 2, a + 2));
            }
          }}
          aria-invalid={blocking}
          aria-describedby="bundle-status"
          className="h-[28rem] w-full resize-y rounded-lg border border-slate-300 bg-slate-50 p-3 font-mono text-xs leading-5 text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/30 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
        <div id="bundle-status" className="space-y-2 text-sm" aria-live="polite">
          <p className="text-xs text-slate-500">
            {lines} lines · {text.length.toLocaleString()} characters
            {check && ` · ${check.providerCount} providers · ${check.patternCount} patterns`}
          </p>
          {parsed.error ? (
            <p className="text-red-700 dark:text-red-400">{parsed.error}</p>
          ) : check && check.errors.length === 0 ? (
            <Badge tone="good" icon="✓">
              Structure and regexes look valid
            </Badge>
          ) : null}
          {check && check.errors.length > 0 && (
            <div>
              <p className="font-medium text-red-700 dark:text-red-400">
                {check.errors.length} error{check.errors.length === 1 ? '' : 's'} must be fixed before publishing
              </p>
              <ul className="mt-1 max-h-48 list-inside list-disc overflow-auto font-mono text-xs text-red-700 dark:text-red-400">
                {check.errors.slice(0, 50).map((e, i) => (
                  <li key={i}>
                    {e.path}: {e.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {check && check.warnings.length > 0 && (
            <ul className="list-inside list-disc font-mono text-xs text-amber-700 dark:text-amber-400">
              {check.warnings.slice(0, 20).map((w, i) => (
                <li key={i}>
                  {w.path}: {w.message}
                </li>
              ))}
            </ul>
          )}
        </div>
        <Input label="Release notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Add Siinqee Bank credit format" />
        <InlineError error={publish.error} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {confirming ? (
            <>
              <span className="text-sm text-slate-600 dark:text-slate-400">
                Publish as v{(current?.version ?? 0) + 1} to every capture phone?
              </span>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button onClick={() => publish.mutate()} loading={publish.isPending}>
                Yes, publish
              </Button>
            </>
          ) : (
            <Button disabled={blocking} onClick={() => setConfirming(true)}>
              Publish new version
            </Button>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

function History() {
  const calendar = usePrefs((s) => s.calendar);
  const history = useQuery({ queryKey: [...qk.adminRules, 'history'], queryFn: rulesApi.history, retry: false });
  if (history.error && isApiError(history.error) && history.error.status === 404) return null;
  return (
    <Card>
      <CardHeader title="Published versions" />
      {history.isLoading ? (
        <PageSpinner />
      ) : history.error ? (
        <ErrorState error={history.error} onRetry={() => void history.refetch()} />
      ) : (history.data ?? []).length === 0 ? (
        <EmptyState title="Nothing published yet" />
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {history.data?.map((v) => (
            <li key={v.version} className="flex flex-wrap items-baseline gap-x-3 px-5 py-3 text-sm">
              <span className="font-mono font-semibold">v{v.version}</span>
              <span className="text-slate-500">{formatDateTime(v.createdAt, calendar)}</span>
              <span className="text-xs text-slate-500">min app {v.minAppVersion}</span>
              {v.notes && <span className="w-full text-slate-700 dark:text-slate-300">{v.notes}</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function UnknownTemplates() {
  const unknown = useQuery({ queryKey: qk.adminUnknown, queryFn: async () => itemsOf(await rulesApi.unknown()) });
  return (
    <Card>
      <CardHeader
        title="Unknown SMS formats"
        subtitle="Messages from known senders that no pattern matched, reported with the user's consent. Digits and names are replaced by placeholders."
      />
      {unknown.isLoading ? (
        <PageSpinner />
      ) : unknown.error ? (
        <ErrorState error={unknown.error} onRetry={() => void unknown.refetch()} />
      ) : (unknown.data ?? []).length === 0 ? (
        <EmptyState icon="✓" title="No unknown formats reported" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b border-slate-200 text-left text-xs text-slate-500 dark:border-slate-800">
              <tr>
                <th className="px-5 py-2 font-medium">Sender</th>
                <th className="px-3 py-2 font-medium">Template</th>
                <th className="px-3 py-2 text-right font-medium">Seen</th>
                <th className="px-5 py-2 font-medium">Last seen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {unknown.data?.map((u) => (
                <tr key={u.skeletonHash} className="align-top">
                  <td className="px-5 py-3">
                    <p className="font-medium">{u.sender}</p>
                    {u.providerGuess && <p className="text-xs text-slate-500">{providerName(u.providerGuess)}?</p>}
                  </td>
                  <td className="px-3 py-3">
                    <p className="whitespace-pre-wrap break-words font-mono text-xs">{u.skeleton}</p>
                    <button
                      type="button"
                      className="mt-1 text-xs font-medium text-teal-700 hover:underline dark:text-teal-400"
                      onClick={() => {
                        void navigator.clipboard?.writeText(u.skeleton);
                        toast.info('Template copied');
                      }}
                    >
                      Copy
                    </button>
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{u.count.toLocaleString()}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-slate-500">{relativeTime(u.lastSeenAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function AdminRulesPage() {
  const t = useT();
  const current = useQuery({ queryKey: qk.adminRules, queryFn: loadCurrentBundle, staleTime: Infinity });
  return (
    <>
      <PageHeader title={t('nav.adminRules')} subtitle="Signed parser bundle shared by the Android capture app and the server." />
      <div className="space-y-6">
        {current.isLoading ? (
          <PageSpinner />
        ) : current.error ? (
          <ErrorState error={current.error} onRetry={() => void current.refetch()} />
        ) : (
          <BundleEditor key={current.data?.version ?? 0} current={current.data ?? null} />
        )}
        <div className="grid gap-6 xl:grid-cols-[1fr_2fr]">
          <History />
          <UnknownTemplates />
        </div>
      </div>
    </>
  );
}
