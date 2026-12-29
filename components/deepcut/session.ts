export type PendingJoin = { name: string; requestId: string; signedIn?: true };

type RoomStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function inviteLink(roomId: string) {
  return `/?game=${encodeURIComponent(roomId)}`;
}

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
      ? { name: candidate.name, requestId: candidate.requestId, ...(candidate.signedIn === true ? { signedIn: true } : {}) }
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
  clearPendingJoin(roomId, attempt, storage);
  return true;
}

export function clearPendingJoin(roomId: string, attempt: PendingJoin, storage?: RoomStorage) {
  try {
    const store = storage ?? localStorage;
    const saved = readPendingJoin(roomId, store);
    if (saved?.requestId === attempt.requestId && saved.name === attempt.name && saved.signedIn === attempt.signedIn) {
      store.removeItem(pendingKey(roomId));
    }
  } catch {
    // A saved seat can resume even if the browser fails to remove the pending entry.
  }
}

export function browserSeats() {
  try {
    return Object.keys(localStorage).flatMap((key) => {
      const gameId = /^deep-cut:room:([a-zA-Z0-9-]{1,64})$/.exec(key)?.[1];
      if (!gameId) return [];
      const token = readToken(gameId).token;
      return token && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(token) ? [{ gameId, token }] : [];
    });
  } catch {
    return [];
  }
}
