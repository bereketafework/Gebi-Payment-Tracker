import { create } from 'zustand';
import { api, setAuthLostHandler, tokenStore } from '../lib/api';
import { authApi } from '../lib/api/endpoints';
import type { AuthResponse, User } from '../lib/api/types';
import { queryClient } from '../lib/query-client';

type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthState {
  status: AuthStatus;
  user: User | null;
  bootstrap: () => Promise<void>;
  login: (identifier: string, password: string) => Promise<void>;
  register: (input: { fullName: string; phone: string; password: string; email?: string; username?: string }) => Promise<void>;
  logout: () => Promise<void>;
  setUser: (user: User) => void;
}

function accept(res: AuthResponse, set: (s: Partial<AuthState>) => void) {
  tokenStore.setTokens(res.tokens);
  set({ status: 'authenticated', user: res.user });
}

export const useAuth = create<AuthState>()((set, get) => ({
  status: 'loading',
  user: null,

  bootstrap: async () => {
    if (!tokenStore.getRefreshToken()) {
      set({ status: 'anonymous', user: null });
      return;
    }
    try {
      const ok = await api.refresh();
      if (!ok) {
        // Either the refresh token was rejected (tokens cleared) or the network is down.
        set({ status: tokenStore.getRefreshToken() ? 'loading' : 'anonymous' });
        if (tokenStore.getRefreshToken()) {
          // Offline at startup: retry shortly instead of logging the user out.
          setTimeout(() => void get().bootstrap(), 5000);
        }
        return;
      }
      const user = await authApi.me();
      set({ status: 'authenticated', user });
    } catch {
      set({ status: tokenStore.getRefreshToken() ? 'loading' : 'anonymous' });
      if (tokenStore.getRefreshToken()) setTimeout(() => void get().bootstrap(), 5000);
    }
  },

  login: async (identifier, password) => {
    accept(await authApi.login({ identifier, password }), set);
  },

  register: async (input) => {
    accept(await authApi.register(input), set);
  },

  logout: async () => {
    const refreshToken = tokenStore.getRefreshToken();
    if (refreshToken) {
      try {
        await authApi.logout(refreshToken);
      } catch {
        /* best effort; the token is discarded locally either way */
      }
    }
    tokenStore.clear();
    queryClient.clear();
    set({ status: 'anonymous', user: null });
  },

  setUser: (user) => set({ user }),
}));

setAuthLostHandler(() => {
  queryClient.clear();
  useAuth.setState({ status: 'anonymous', user: null });
});
