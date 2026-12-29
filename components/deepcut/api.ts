import type { PublicGame } from "@/lib/types";

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public game?: PublicGame) {
    super(message);
  }
}

export async function api<T>(path: string, options: {
  body?: object;
  token?: string | null;
  accountId?: string;
  signal?: AbortSignal;
  credentials?: RequestCredentials;
} = {}): Promise<T> {
  const { body, token, accountId, signal, credentials } = options;
  const headers = new Headers({ Accept: "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (accountId) headers.set("X-DeepCut-Account", accountId);
  if (body) headers.set("Content-Type", "application/json");

  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal,
    credentials,
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const failure = data as { error?: string; code?: string; game?: PublicGame } | null;
    throw new ApiError(
      failure?.error || (response.ok ? "The server returned an unreadable response." : "The server could not complete this request."),
      response.status,
      failure?.code,
      failure?.game,
    );
  }
  return data as T;
}

export function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

export function requestId() {
  if (window.crypto.randomUUID) return window.crypto.randomUUID();
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
