import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../components/ui/Button';
import { Card, CardBody, CardHeader, PageHeader } from '../components/ui/Card';
import { Input, Select, Switch } from '../components/ui/Field';
import { InlineError } from '../components/ui/States';
import { useT } from '../i18n';
import { authApi } from '../lib/api/endpoints';
import type { User } from '../lib/api/types';
import { formatDate } from '../lib/dates';
import { notificationPermission, playChime, requestNotificationPermission } from '../lib/notify';
import { isValidEmail } from '../lib/validation';
import { useAuth } from '../stores/auth';
import { usePrefs, type ThemePref } from '../stores/prefs';
import { toast } from '../stores/toast';

function ProfileForm({ user }: { user: User }) {
  const t = useT();
  const setUser = useAuth((s) => s.setUser);
  const [form, setForm] = useState({ fullName: user.fullName, email: user.email ?? '', username: user.username ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () =>
      authApi.updateMe({ fullName: form.fullName.trim(), email: form.email.trim() || undefined, username: form.username.trim() || undefined }),
    onSuccess: (u) => {
      setUser(u);
      toast.success(t('common.saved'));
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (form.fullName.trim().length < 2) errs.fullName = 'Enter your full name';
    if (form.email.trim() && !isValidEmail(form.email)) errs.email = 'Enter a valid email address';
    if (form.username.trim() && !/^[a-z0-9_.]{3,32}$/i.test(form.username.trim())) errs.username = '3–32 letters, numbers, "_" or "."';
    setErrors(errs);
    if (!Object.keys(errs).length) save.mutate();
  }
  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      <Input label={t('auth.fullName')} value={form.fullName} error={errors.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
      <Input label={t('auth.phone')} value={user.phone} disabled hint="Contact support to change your phone number." />
      <Input label={t('auth.email')} type="email" value={form.email} error={errors.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
      <Input label={t('auth.username')} value={form.username} error={errors.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
      <InlineError error={save.error} />
      <Button type="submit" loading={save.isPending}>
        {t('common.save')}
      </Button>
    </form>
  );
}

function PasswordForm() {
  const t = useT();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const change = useMutation({
    mutationFn: () => authApi.changePassword({ currentPassword: form.currentPassword, newPassword: form.newPassword }),
    onSuccess: () => {
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
      toast.success('Password changed');
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.currentPassword) errs.currentPassword = 'Required';
    if (form.newPassword.length < 8) errs.newPassword = 'At least 8 characters';
    if (form.confirm !== form.newPassword) errs.confirm = 'Passwords do not match';
    setErrors(errs);
    if (!Object.keys(errs).length) change.mutate();
  }
  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      <Input label="Current password" type="password" autoComplete="current-password" value={form.currentPassword} error={errors.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} />
      <Input label="New password" type="password" autoComplete="new-password" value={form.newPassword} error={errors.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} />
      <Input label="Confirm new password" type="password" autoComplete="new-password" value={form.confirm} error={errors.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
      <InlineError error={change.error} />
      <Button type="submit" loading={change.isPending}>
        {t('profile.changePassword')}
      </Button>
    </form>
  );
}

function Preferences() {
  const t = useT();
  const prefs = usePrefs();
  const [perm, setPerm] = useState(notificationPermission());
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Select label={t('pref.theme')} value={prefs.theme} onChange={(e) => prefs.setTheme(e.target.value as ThemePref)}>
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </Select>
        <Select
          label={t('pref.calendar')}
          value={prefs.calendar}
          onChange={(e) => prefs.setCalendar(e.target.value as 'gregorian' | 'ethiopian')}
          hint={`Today: ${formatDate(new Date(), prefs.calendar === 'gregorian' ? 'ethiopian' : 'gregorian', prefs.locale)}`}
        >
          <option value="gregorian">Gregorian (GC)</option>
          <option value="ethiopian">Ethiopian (ዓ.ም)</option>
        </Select>
        <Select label={t('pref.language')} value={prefs.locale} onChange={(e) => prefs.setLocale(e.target.value as 'en' | 'am')}>
          <option value="en">English</option>
          <option value="am">አማርኛ</option>
        </Select>
      </div>
      <Switch
        checked={prefs.sound}
        onChange={(v) => {
          prefs.setSound(v);
          if (v) playChime('payment');
        }}
        label={t('pref.sound')}
      />
      <Switch
        checked={prefs.notifications && perm === 'granted'}
        onChange={async (v) => {
          prefs.setNotifications(v);
          if (v) setPerm(await requestNotificationPermission());
        }}
        label={t('pref.notifications')}
        description={perm === 'denied' ? 'Blocked in the browser settings for this site.' : perm === 'unsupported' ? 'Not supported by this browser.' : 'Shown when Gebi is in the background.'}
        disabled={perm === 'denied' || perm === 'unsupported'}
      />
    </div>
  );
}

export function ProfilePage() {
  const t = useT();
  const user = useAuth((s) => s.user);
  if (!user) return null;
  return (
    <>
      <PageHeader title={t('profile.title')} subtitle={user.phone} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={t('profile.title')} />
          <CardBody>
            <ProfileForm user={user} />
          </CardBody>
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader title={t('profile.preferences')} />
            <CardBody>
              <Preferences />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title={t('profile.changePassword')} />
            <CardBody>
              <PasswordForm />
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
