import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import './index.css';
import { queryClient } from './lib/query-client';
import { realtime } from './realtime/manager';
import { useAuth } from './stores/auth';
import { applyTheme, usePrefs } from './stores/prefs';
import { useRealtime } from './stores/realtime';

// Theme: apply now, on preference change, and when the OS switches (for "system").
applyTheme(usePrefs.getState().theme);
usePrefs.subscribe((s, prev) => {
  if (s.theme !== prev.theme) applyTheme(s.theme);
  if (s.locale !== prev.locale) document.documentElement.lang = s.locale;
});
document.documentElement.lang = usePrefs.getState().locale;
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme(usePrefs.getState().theme));

// Realtime socket follows the session.
useAuth.subscribe((s, prev) => {
  if (s.status === prev.status) return;
  if (s.status === 'authenticated') void realtime.start();
  else {
    realtime.stop();
    useRealtime.getState().reset();
  }
});
void useAuth.getState().bootstrap();

// Offline shell + auto-updating service worker (vite-plugin-pwa).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
