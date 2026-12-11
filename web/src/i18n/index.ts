import { useCallback } from 'react';
import { am } from './am';
import { en, type MessageKey } from './en';
import { usePrefs } from '../stores/prefs';

export type Locale = 'en' | 'am';
export type { MessageKey };

const dictionaries: Record<Locale, Partial<Record<MessageKey, string>>> = { en, am };

export function translate(locale: Locale, key: MessageKey, vars?: Record<string, string | number>): string {
  let text = dictionaries[locale][key] ?? en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, String(v));
  }
  return text;
}

/** `const t = useT(); t('nav.dashboard')` */
export function useT() {
  const locale = usePrefs((s) => s.locale);
  return useCallback(
    (key: MessageKey, vars?: Record<string, string | number>) => translate(locale, key, vars),
    [locale],
  );
}
