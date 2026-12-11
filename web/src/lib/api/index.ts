import { createApiClient } from './client';
import { tokenStore } from './tokens';

export const API_BASE_URL: string = import.meta.env.VITE_API_URL || '/api/v1';

let authLostHandler: () => void = () => {};

/** Registered by the auth store so the API layer can force a logout without a circular import. */
export function setAuthLostHandler(handler: () => void): void {
  authLostHandler = handler;
}

export const api = createApiClient({
  baseUrl: API_BASE_URL,
  tokenStore,
  onAuthLost: () => authLostHandler(),
});

export { tokenStore };
export * from './client';
