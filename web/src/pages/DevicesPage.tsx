import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Badge } from '../components/ui/Badge';
import { buttonClasses } from '../components/ui/button-classes';
import { Card, CardBody, CardHeader, PageHeader } from '../components/ui/Card';
import { PageSpinner } from '../components/ui/Spinner';
import { EmptyState, ErrorState } from '../components/ui/States';
import { useT } from '../i18n';
import { useNow } from '../hooks/useNow';
import { canManage, useCurrentShop } from '../hooks/useShops';
import { shopsApi } from '../lib/api/endpoints';
import type { Device } from '../lib/api/types';
import { relativeTime } from '../lib/dates';
import { describeUploadProviders } from '../lib/providers';
import { qk } from '../lib/query-client';

function Check({ ok, label, hint }: { ok: boolean | null | undefined; label: string; hint?: string }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      <span aria-hidden="true" className={ok ? 'text-green-600' : ok === false ? 'text-red-600' : 'text-slate-400'}>
        {ok ? '✓' : ok === false ? '✕' : '–'}
      </span>
      <span>
        {label}
        <span className="sr-only">{ok ? ': OK' : ok === false ? ': problem' : ': unknown'}</span>
        {!ok && hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </li>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  );
}

function DeviceCard({ device, silentAfterMinutes, now }: { device: Device; silentAfterMinutes: number; now: number }) {
  const h = device.health;
  const lastSeenMin = device.lastSeenAt ? (now - new Date(device.lastSeenAt).getTime()) / 60000 : null;
  const silent = lastSeenMin === null || lastSeenMin > silentAfterMinutes;
  const healthy = !silent && h?.smsPermission && h?.notificationPermission && h?.batteryOptimizationIgnored;
  const banks = describeUploadProviders(h?.uploadProviders);

  return (
    <Card className={silent ? 'ring-2 ring-red-500' : undefined}>
      <CardHeader
        title={device.name ?? device.model ?? 'Unnamed device'}
        subtitle={`${device.platform} ${device.osVersion ?? ''} · app ${device.appVersion ?? '?'}${h?.oem ? ` · ${h.oem}` : ''}`}
        actions={silent ? <Badge tone="critical" icon="⚠">Silent</Badge> : healthy ? <Badge tone="good" icon="✓">Healthy</Badge> : <Badge tone="warning" icon="!">Needs attention</Badge>}
      />
      <CardBody className="grid gap-5 sm:grid-cols-2">
        <dl className="grid grid-cols-2 gap-3">
          <Stat label="Last seen">{relativeTime(device.lastSeenAt, new Date(now))}</Stat>
          <Stat label="Last bank SMS">{relativeTime(h?.lastSmsAt ?? null, new Date(now))}</Stat>
          <Stat label="Waiting to upload">
            {h?.pendingOutbox ?? 0}
            {(h?.pendingOutbox ?? 0) > 0 && <span className="ml-1 text-xs text-amber-600">(offline?)</span>}
          </Stat>
          <Stat label="SIM cards">{h?.simCount ?? '—'}</Stat>
          <Stat label="Push">{device.hasPushToken ? device.pushProvider : 'none'}</Stat>
          <Stat label="Sends SMS">{device.capabilities.smsSend ? 'yes' : 'no'}</Stat>
          <div className="col-span-2">
            <dt className="text-xs text-slate-500">Banks sent to this shop</dt>
            <dd className="text-sm font-medium">{banks.label}</dd>
            {!banks.all && (
              <dd className="mt-0.5 text-xs text-slate-500">
                Chosen on the phone. Payments from other banks stay on the phone and won't appear here.
              </dd>
            )}
          </div>
        </dl>
        <ul className="space-y-1.5">
          <Check ok={h?.smsPermission} label="SMS permission" hint="Open Gebi on the phone and grant SMS access (Android may require 'Allow restricted settings')." />
          <Check ok={h?.notificationPermission} label="Notification permission" />
          <Check
            ok={h?.batteryOptimizationIgnored}
            label="Battery optimization disabled"
            hint="Tecno/Infinix/Samsung may stop the app. Use the setup wizard in the app to allow background running."
          />
          <Check ok={h?.notificationListener} label="Bank-app notification reader (optional)" />
        </ul>
      </CardBody>
    </Card>
  );
}

export function DevicesPage() {
  const t = useT();
  const { shop } = useCurrentShop();
  const now = useNow(30_000);
  const devices = useQuery({
    queryKey: qk.devices(shop?.id ?? 'none'),
    queryFn: () => shopsApi.devices(shop?.id as string),
    enabled: Boolean(shop),
    refetchInterval: 60_000,
  });

  if (!shop) return <PageSpinner />;
  if (!canManage(shop.myRole)) return <EmptyState title="Only owners and managers can see capture devices." />;

  return (
    <>
      <PageHeader
        title={t('devices.title')}
        subtitle="Phones that read bank SMS for this shop. Keep at least one healthy and online."
      />
      {devices.isLoading ? (
        <PageSpinner />
      ) : devices.error ? (
        <Card>
          <ErrorState error={devices.error} onRetry={() => void devices.refetch()} />
        </Card>
      ) : (devices.data ?? []).length === 0 ? (
        <Card>
          <EmptyState
            icon="📱"
            title="No capture phone linked"
            body="Install the Gebi Android app on the phone that receives your bank SMS, log in, and choose this shop as the capture shop."
            action={
              <Link to="/download" className={buttonClasses('primary')}>
                <span aria-hidden="true">⬇</span>
                {t('nav.downloadApp')}
              </Link>
            }
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {devices.data?.map((d) => <DeviceCard key={d.id} device={d} silentAfterMinutes={shop.settings.capture.silentAlertMinutes} now={now} />)}
        </div>
      )}
    </>
  );
}
