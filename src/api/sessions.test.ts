import { describe, expect, it } from "vitest";
import type { Session } from "../app";
import { createSessionStore } from "./sessions";

const fakeSession = () => ({}) as Session;

/** A store on a clock the test moves by hand. */
const storeAt = (options: { idleMs?: number; maxSessions?: number } = {}) => {
  const clock = { now: 0 };
  const store = createSessionStore({
    newSession: fakeSession,
    now: () => clock.now,
    ...options,
  });
  return { store, clock };
};

describe("createSessionStore", () => {
  it("creates sessions with distinct ids and finds them again", () => {
    const { store } = storeAt();
    const a = store.create()!;
    const b = store.create()!;

    expect(a.id).not.toBe(b.id);
    expect(store.get(a.id)).toBe(a.session);
    expect(store.get(b.id)).toBe(b.session);
    expect(store.get("no-such-id")).toBeUndefined();
  });

  it("deletes a session", () => {
    const { store } = storeAt();
    const { id } = store.create()!;

    expect(store.delete(id)).toBe(true);
    expect(store.get(id)).toBeUndefined();
    expect(store.delete(id)).toBe(false);
  });

  it("ends idle sessions, but not the ones in use", () => {
    const { store, clock } = storeAt({ idleMs: 1000 });
    const idle = store.create()!;
    const used = store.create()!;

    clock.now = 800;
    store.get(used.id);
    clock.now = 1500;

    expect(store.sweep()).toBe(1);
    expect(store.get(idle.id)).toBeUndefined();
    expect(store.get(used.id)).toBe(used.session);
  });

  it("does not hand out an idle session that was not swept yet", () => {
    const { store, clock } = storeAt({ idleMs: 1000 });
    const { id } = store.create()!;

    clock.now = 1001;
    expect(store.get(id)).toBeUndefined();
    expect(store.size).toBe(0);
  });

  it("refuses a new session when full, unless idle ones can go", () => {
    const { store, clock } = storeAt({ idleMs: 1000, maxSessions: 2 });
    store.create();
    store.create();

    expect(store.create()).toBeUndefined();
    clock.now = 2000;
    expect(store.create()).toBeDefined();
    expect(store.size).toBe(1);
  });
});
