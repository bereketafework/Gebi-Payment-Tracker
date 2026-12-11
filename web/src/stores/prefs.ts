import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CalendarMode } from '../lib/dates';

export type ThemePref = 'system' | 'light' | 'dark';

interface PrefsState {
  theme: ThemePref;
  calendar: CalendarMode;
  locale: 'en' | 'am';
  sound: boolean;
  notifications: boolean;
  selectedShopId: string | null;
  setTheme: (theme: ThemePref) => void;
  setCalendar: (calendar: CalendarMode) => void;
  setLocale: (locale: 'en' | 'am') => void;
  setSound: (sound: boolean) => void;
  setNotifications: (enabled: boolean) => void;
  selectShop: (shopId: string | null) => void;
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set) => ({
      theme: 'system',
      calendar: 'gregorian',
      locale: 'en',
      sound: true,
      notifications: true,
      selectedShopId: null,
      setTheme: (theme) => set({ theme }),
      setCalendar: (calendar) => set({ calendar }),
      setLocale: (locale) => set({ locale }),
      setSound: (sound) => set({ sound }),
      setNotifications: (notifications) => set({ notifications }),
      selectShop: (selectedShopId) => set({ selectedShopId }),
    }),
    { name: 'gebi.prefs', version: 1 },
  ),
);

/** Applies the theme preference to <html class="dark">, following the OS when set to "system". */
export function applyTheme(theme: ThemePref): void {
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  const dark = theme === 'dark' || (theme === 'system' && prefersDark);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b1220' : '#0f766e');
}
