/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API base URL. Defaults to same-origin `/api/v1`. */
  readonly VITE_API_URL?: string;
  /** Socket.IO origin (namespace `/rt`, path `/socket.io`). Defaults to same-origin. */
  readonly VITE_SOCKET_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
