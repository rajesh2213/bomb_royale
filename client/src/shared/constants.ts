export const SOCKET_URL =
  (import.meta as unknown as { env: { VITE_SOCKET_URL?: string } }).env
    .VITE_SOCKET_URL ?? "http://localhost:3001"