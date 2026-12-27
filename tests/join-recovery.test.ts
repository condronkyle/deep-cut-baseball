import assert from "node:assert/strict";
import test from "node:test";
import { readPendingJoin, readToken, rememberPendingJoin, saveJoinedToken } from "../components/deepcut/session.ts";

const room = "c12537094d00491ba0948f3f1073d41d";
const attempt = { name: "Riley", requestId: "9bc6ce82-51ef-402a-b279-fe6c007a46db" };

function browserStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

test("a pending join survives a reload with its original name and request ID", () => {
  const storage = browserStorage();
  assert.equal(rememberPendingJoin(room, attempt, storage), true);
  assert.deepEqual(readPendingJoin(room, storage), attempt);
  assert.equal(readPendingJoin("another-room", storage), null);
});

test("a saved seat token replaces the pending join", () => {
  const storage = browserStorage();
  rememberPendingJoin(room, attempt, storage);
  assert.equal(saveJoinedToken(room, "seat-token", attempt, storage), true);
  assert.deepEqual(readToken(room, storage), { token: "seat-token", saved: true });
  assert.equal(readPendingJoin(room, storage), null);
});

test("a seat token write failure leaves the pending join available", () => {
  const storage = browserStorage();
  rememberPendingJoin(room, attempt, storage);
  const fullStorage = { ...storage, setItem() { throw new Error("quota exceeded"); } };
  assert.equal(saveJoinedToken(room, "seat-token", attempt, fullStorage), false);
  assert.deepEqual(readPendingJoin(room, storage), attempt);
});

test("blocked storage allows the caller to fall back to memory", () => {
  const denied = () => { throw new Error("storage denied"); };
  const storage = { getItem: denied, setItem: denied, removeItem: denied };
  assert.equal(rememberPendingJoin(room, attempt, storage), false);
  assert.equal(readPendingJoin(room, storage), null);
  assert.deepEqual(readToken(room, storage), { token: null, saved: false });
});

test("saving a seat leaves a newer pending join intact", () => {
  const storage = browserStorage();
  const newerAttempt = { name: "Avery", requestId: "d36b82b6-8621-4535-983d-759e49b00877" };
  rememberPendingJoin(room, newerAttempt, storage);
  assert.equal(saveJoinedToken(room, "seat-token", attempt, storage), true);
  assert.deepEqual(readPendingJoin(room, storage), newerAttempt);
});
