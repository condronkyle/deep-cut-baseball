export type PendingJoin = { name: string; requestId: string };

type RoomStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function seatKey(roomId: string) {
  return `deep-cut:room:${roomId}`;
}

function pendingKey(roomId: string) {
  return `${seatKey(roomId)}:pending-join`;
}

export function readToken(roomId: string, storage?: RoomStorage) {
  try {
    return { token: (storage ?? localStorage).getItem(seatKey(roomId)), saved: true };
  } catch {
    return { token: null, saved: false };
  }
}

export function saveToken(roomId: string, token: string, storage?: RoomStorage) {
  try {
    const store = storage ?? localStorage;
    const key = seatKey(roomId);
    store.setItem(key, token);
    return store.getItem(key) === token;
  } catch {
    return false;
  }
}

export function readPendingJoin(roomId: string, storage?: RoomStorage): PendingJoin | null {
  try {
    const raw = (storage ?? localStorage).getItem(pendingKey(roomId));
    if (!raw) return null;
    const candidate = JSON.parse(raw) as Partial<PendingJoin> | null;
    return typeof candidate?.name === "string" && typeof candidate.requestId === "string"
      ? { name: candidate.name, requestId: candidate.requestId }
      : null;
  } catch {
    return null;
  }
}

export function rememberPendingJoin(roomId: string, attempt: PendingJoin, storage?: RoomStorage) {
  try {
    const store = storage ?? localStorage;
    const key = pendingKey(roomId);
    const value = JSON.stringify(attempt);
    store.setItem(key, value);
    return store.getItem(key) === value;
  } catch {
    return false;
  }
}

export function saveJoinedToken(roomId: string, token: string, attempt: PendingJoin, storage?: RoomStorage) {
  if (!saveToken(roomId, token, storage)) return false;
  try {
    const store = storage ?? localStorage;
    const saved = readPendingJoin(roomId, store);
    if (saved?.requestId === attempt.requestId && saved.name === attempt.name) {
      store.removeItem(pendingKey(roomId));
    }
  } catch {
    // The seat is saved even if the browser fails to remove the pending entry.
  }
  return true;
}
