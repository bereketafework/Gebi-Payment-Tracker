import type { TokenStore } from './client';
import type { Tokens } from './types';

const REFRESH_KEY = 'gebi.refreshToken';

type Listener = (accessToken: string | null) => void;

/**
 * Access token lives only in memory (never persisted, limits XSS blast radius);
 * the rotating refresh token is kept in localStorage so a reload can resume the session.
 */
class BrowserTokenStore implements TokenStore {
  private accessToken: string | null = null;
  private listeners = new Set<Listener>();

  getAccessToken(): string | null {
    return this.accessToken;
  }

  getRefreshToken(): string | null {
    try {
      return localStorage.getItem(REFRESH_KEY);
    } catch {
      return null;
    }
  }

  setTokens(tokens: Tokens): void {
    this.accessToken = tokens.accessToken;
    try {
      localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
    } catch {
      /* storage unavailable (private mode) – session lasts for this tab only */
    }
    this.emit();
  }

  clear(): void {
    this.accessToken = null;
    try {
      localStorage.removeItem(REFRESH_KEY);
    } catch {
      /* ignore */
    }
    this.emit();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of this.listeners) l(this.accessToken);
  }
}

export const tokenStore = new BrowserTokenStore();
