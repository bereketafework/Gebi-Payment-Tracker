import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Field';
import { InlineError } from '../../components/ui/States';
import { useT } from '../../i18n';
import { isApiError } from '../../lib/api/client';
import { isValidEmail, normalizeEthiopianPhone, type FieldErrors } from '../../lib/validation';
import { useAuth } from '../../stores/auth';
import { AuthLayout } from './AuthLayout';

export function RegisterPage() {
  const t = useT();
  const status = useAuth((s) => s.status);
  const register = useAuth((s) => s.register);
  const navigate = useNavigate();
  const [form, setForm] = useState({ fullName: '', phone: '', email: '', username: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (status === 'authenticated') return <Navigate to="/" replace />;

  const set = (k: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  function validate(): FieldErrors {
    const errs: FieldErrors = {};
    if (form.fullName.trim().length < 2) errs.fullName = 'Enter your full name';
    if (!normalizeEthiopianPhone(form.phone)) errs.phone = 'Enter an Ethiopian mobile number, e.g. 0911223344';
    if (form.email.trim() && !isValidEmail(form.email)) errs.email = 'Enter a valid email address';
    if (form.username.trim() && !/^[a-z0-9_.]{3,32}$/i.test(form.username.trim()))
      errs.username = '3–32 letters, numbers, "_" or "."';
    if (form.password.length < 8) errs.password = 'At least 8 characters';
    if (form.confirm !== form.password) errs.confirm = 'Passwords do not match';
    return errs;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const errs = validate();
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setError(null);
    try {
      await register({
        fullName: form.fullName.trim(),
        phone: normalizeEthiopianPhone(form.phone) as string,
        password: form.password,
        email: form.email.trim() || undefined,
        username: form.username.trim() || undefined,
      });
      navigate('/', { replace: true });
    } catch (err) {
      if (isApiError(err) && err.details.length) {
        setErrors(Object.fromEntries(err.details.filter((d) => d.field).map((d) => [d.field as string, d.issue ?? 'Invalid'])));
      }
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      title={t('auth.register')}
      footer={
        <>
          {t('auth.haveAccount')}{' '}
          <Link to="/login" className="font-medium text-teal-700 hover:underline dark:text-teal-400">
            {t('auth.login')}
          </Link>
        </>
      }
    >
      <form className="space-y-4" onSubmit={(e) => void onSubmit(e)} noValidate>
        <Input label={t('auth.fullName')} autoComplete="name" value={form.fullName} onChange={set('fullName')} error={errors.fullName} required />
        <Input
          label={t('auth.phone')}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="09…"
          value={form.phone}
          onChange={set('phone')}
          error={errors.phone}
          hint="Used to log in and for SMS fallback notifications."
          required
        />
        <Input label={t('auth.email')} type="email" autoComplete="email" value={form.email} onChange={set('email')} error={errors.email} />
        <Input label={t('auth.username')} autoComplete="username" value={form.username} onChange={set('username')} error={errors.username} hint="Lets shop owners find you." />
        <Input label={t('auth.password')} type="password" autoComplete="new-password" value={form.password} onChange={set('password')} error={errors.password} required />
        <Input label="Confirm password" type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} error={errors.confirm} required />
        <InlineError error={error} />
        <Button type="submit" className="w-full" size="lg" loading={busy}>
          {t('auth.register')}
        </Button>
      </form>
    </AuthLayout>
  );
}
