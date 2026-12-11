import { create } from 'zustand';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface Toast {
  id: number;
  title: string;
  body?: string;
  tone: ToastTone;
  href?: string;
}

interface ToastState {
  toasts: Toast[];
  push: (toast: Omit<Toast, 'id'>, ttlMs?: number) => void;
  dismiss: (id: number) => void;
}

let seq = 0;

export const useToasts = create<ToastState>()((set, get) => ({
  toasts: [],
  push: (toast, ttlMs = 6000) => {
    const id = ++seq;
    set({ toasts: [...get().toasts, { ...toast, id }].slice(-5) });
    if (ttlMs > 0) setTimeout(() => get().dismiss(id), ttlMs);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

export const toast = {
  info: (title: string, body?: string) => useToasts.getState().push({ title, body, tone: 'info' }),
  success: (title: string, body?: string) => useToasts.getState().push({ title, body, tone: 'success' }),
  warning: (title: string, body?: string) => useToasts.getState().push({ title, body, tone: 'warning' }, 10000),
  danger: (title: string, body?: string) => useToasts.getState().push({ title, body, tone: 'danger' }, 12000),
};
