import { usePrefs } from '../stores/prefs';

/** Short two-tone chime generated with WebAudio (no audio asset needed, works offline). */
let audioCtx: AudioContext | null = null;

export function playChime(kind: 'payment' | 'alert' | 'success' = 'payment'): void {
  if (!usePrefs.getState().sound) return;
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audioCtx ??= new Ctx();
    const ctx = audioCtx;
    if (ctx.state === 'suspended') void ctx.resume();
    const notes =
      kind === 'alert' ? [440, 330, 440] : kind === 'success' ? [523.25, 659.25, 783.99] : [659.25, 987.77];
    const start = ctx.currentTime + 0.01;
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t0 = start + i * 0.14;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.32);
    });
  } catch {
    /* audio blocked until a user gesture – ignore */
  }
}

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  return notificationsSupported() ? Notification.permission : 'unsupported';
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!notificationsSupported()) return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  return Notification.requestPermission();
}

/**
 * Shows a system notification while the tab is hidden. `tag` makes duplicates replace each other
 * instead of stacking (same rule as the Android client: tag = transaction id).
 */
export async function showSystemNotification(title: string, body: string, tag: string, url?: string): Promise<boolean> {
  if (!usePrefs.getState().notifications) return false;
  if (!notificationsSupported() || Notification.permission !== 'granted') return false;
  if (document.visibilityState === 'visible') return false;
  const options: NotificationOptions = { body, tag, icon: '/icons/icon-192.png', badge: '/icons/badge-72.png', data: { url } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.showNotification(title, options);
      return true;
    }
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      if (url) window.location.assign(url);
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}
