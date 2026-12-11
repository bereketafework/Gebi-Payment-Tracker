import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { BarChart } from '../components/charts/BarChart';
import { ColumnChart } from '../components/charts/ColumnChart';
import { SegmentedBar, type Segment } from '../components/charts/SegmentedBar';
import { StatTile } from '../components/charts/StatTile';
import { Card, CardBody, PageHeader } from '../components/ui/Card';
import { PageSpinner } from '../components/ui/Spinner';
import { ErrorState } from '../components/ui/States';
import { cn } from '../components/ui/cn';
import { useT } from '../i18n';
import { useCurrentShop } from '../hooks/useShops';
import { shopsApi } from '../lib/api/endpoints';
import type { VerificationStatus } from '../lib/api/types';
import { addisDayKey, formatDayKey, startOfAddisDay } from '../lib/dates';
import { compactMoney, formatMoney, moneyToNumberForGeometry } from '../lib/money';
import { providerShortName } from '../lib/providers';
import { qk } from '../lib/query-client';
import { usePrefs } from '../stores/prefs';

const PRESETS = [
  { id: 'today', label: 'Today', days: 1 },
  { id: '7d', label: 'Last 7 days', days: 7 },
  { id: '30d', label: 'Last 30 days', days: 30 },
  { id: '90d', label: 'Last 90 days', days: 90 },
] as const;

type PresetId = (typeof PRESETS)[number]['id'];

const STATUS_SEGMENTS: { status: VerificationStatus; label: string; colorVar: string; icon: string; ink: Segment['ink'] }[] = [
  { status: 'VERIFIED', label: 'Verified', colorVar: '--status-good', icon: '✓', ink: 'light' },
  { status: 'PENDING', label: 'Checking', colorVar: '--status-neutral', icon: '…', ink: 'light' },
  { status: 'UNREACHABLE', label: 'Bank unreachable', colorVar: '--status-warning', icon: '!', ink: 'dark' },
  { status: 'ERROR', label: 'Error', colorVar: '--status-serious', icon: '!', ink: 'light' },
  { status: 'MISMATCH', label: 'Mismatch', colorVar: '--status-critical', icon: '✕', ink: 'light' },
  { status: 'NOT_FOUND', label: 'Not found', colorVar: '--status-critical', icon: '✕', ink: 'light' },
];

export function StatsPage() {
  const t = useT();
  const { shop } = useCurrentShop();
  const calendar = usePrefs((s) => s.calendar);
  const [preset, setPreset] = useState<PresetId>('7d');
  const days = PRESETS.find((p) => p.id === preset)?.days ?? 7;
  // The range is anchored to the Addis day; recomputed only when the preset changes.
  const range = useMemo(() => ({ from: startOfAddisDay(new Date(), -(days - 1)), days }), [days]);

  const stats = useQuery({
    queryKey: qk.stats(shop?.id ?? 'none', range.from),
    queryFn: () => shopsApi.stats(shop?.id as string, range.from),
    enabled: Boolean(shop),
    placeholderData: (prev) => prev,
  });

  const currency = shop?.settings.currency ?? 'ETB';

  const byDay = useMemo(() => {
    const rows = new Map((stats.data?.byDay ?? []).map((d) => [d.date.slice(0, 10), d]));
    const start = new Date(range.from).getTime() + 3 * 3600 * 1000; // midday-safe anchor inside the first Addis day
    return Array.from({ length: range.days }, (_, i) => {
      const key = addisDayKey(new Date(start + i * 86_400_000));
      const row = rows.get(key);
      const credit = row?.credit ?? '0.00';
      const debit = row?.debit ?? '0.00';
      return {
        key,
        label: formatDayKey(key, calendar),
        values: { credit: moneyToNumberForGeometry(credit), debit: moneyToNumberForGeometry(debit) },
        display: { credit: formatMoney(credit, { currency }), debit: formatMoney(debit, { currency }) },
        extra: String(row?.count ?? 0),
      };
    });
  }, [stats.data, range, calendar, currency]);

  const byProvider = useMemo(
    () =>
      [...(stats.data?.byProvider ?? [])]
        .sort((a, b) => moneyToNumberForGeometry(b.credit) - moneyToNumberForGeometry(a.credit))
        .slice(0, 10)
        .map((p) => ({
          key: p.provider,
          label: p.providerName ?? providerShortName(p.provider),
          value: moneyToNumberForGeometry(p.credit),
          tip: compactMoney(p.credit),
          details: [
            ['Money in', formatMoney(p.credit, { currency })],
            ['Money out', formatMoney(p.debit, { currency })],
            ['Transactions', String(p.count)],
          ] as [string, string][],
        })),
    [stats.data, currency],
  );

  if (!shop) return <PageSpinner />;

  const v = stats.data?.verification ?? {};
  const other = (v.UNSUPPORTED ?? 0) + (v.SKIPPED ?? 0);
  const segments: Segment[] = [
    ...STATUS_SEGMENTS.map((s) => ({ key: s.status, label: s.label, value: v[s.status] ?? 0, colorVar: s.colorVar, icon: s.icon, ink: s.ink })),
    { key: 'OTHER', label: 'Not checked', value: other, colorVar: '--status-muted', icon: '–', ink: 'dark' as const },
  ];
  const totals = stats.data?.totals;
  const refetching = stats.isFetching && !stats.isLoading;

  return (
    <>
      <PageHeader title={t('stats.title')} subtitle={shop.name} />
      {/* One filter row above everything it scopes. */}
      <div className="mb-5 flex flex-wrap gap-2" role="radiogroup" aria-label="Date range">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={preset === p.id}
            onClick={() => setPreset(p.id)}
            className={cn(
              'rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-inset',
              preset === p.id
                ? 'bg-teal-700 text-white ring-teal-700 dark:bg-teal-600'
                : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700',
            )}
          >
            {preset === p.id && <span aria-hidden="true">✓ </span>}
            {p.label}
          </button>
        ))}
      </div>

      {stats.error && !stats.data ? (
        <Card>
          <ErrorState error={stats.error} onRetry={() => void stats.refetch()} />
        </Card>
      ) : stats.isLoading ? (
        <PageSpinner />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <StatTile label={t('dash.moneyIn')} value={totals ? formatMoney(totals.credit, { currency }) : '—'} loading={refetching} />
            <StatTile label={t('dash.moneyOut')} value={totals ? formatMoney(totals.debit, { currency }) : '—'} loading={refetching} />
            <StatTile label={t('dash.count')} value={totals ? totals.count.toLocaleString('en-US') : '—'} loading={refetching} />
          </div>
          {range.days > 1 && (
            <Card>
              <CardBody>
                <ColumnChart
                  title={`Money in and out per day (${currency})`}
                  dimmed={refetching}
                  series={[
                    { id: 'credit', name: 'Money in', colorVar: '--series-1' },
                    { id: 'debit', name: 'Money out', colorVar: '--series-2' },
                  ]}
                  data={byDay}
                />
              </CardBody>
            </Card>
          )}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardBody>
                {byProvider.length ? (
                  <BarChart title={`Money in by bank / wallet (${currency})`} data={byProvider} dimmed={refetching} />
                ) : (
                  <p className="text-sm text-slate-500">No transactions in this period.</p>
                )}
              </CardBody>
            </Card>
            <Card>
              <CardBody>
                <SegmentedBar title="Bank verification of transactions" segments={segments} />
              </CardBody>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
