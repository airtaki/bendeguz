import { randomUUID } from "node:crypto";
import type { Session } from "../app";

/** The conversations of the API's clients, kept in memory. */
export type SessionStore = {
  /** Starts a session; undefined when the store is full. */
  create(): { id: string; session: Session } | undefined;
  /** A live session, which counts as used now; undefined if there is none. */
  get(id: string): Session | undefined;
  /** Ends a session; false if there was none. */
  delete(id: string): boolean;
  /** Ends the sessions idle for too long; returns how many. */
  sweep(): number;
  readonly size: number;
};

/**
 * Sessions live in memory and end after `idleMs` without use, or on a
 * restart; their turns are archived as they are answered, so nothing said is
 * lost. `maxSessions` keeps a client that never ends its sessions from using
 * up the memory.
 */
export function createSessionStore({
  newSession,
  idleMs = 30 * 60_000,
  maxSessions = 100,
  now = Date.now,
}: {
  newSession: () => Session;
  idleMs?: number;
  maxSessions?: number;
  now?: () => number;
}): SessionStore {
  const sessions = new Map<string, { session: Session; lastUsed: number }>();
  const expired = (lastUsed: number) => now() - lastUsed > idleMs;

  function sweep() {
    let ended = 0;
    for (const [id, { lastUsed }] of sessions) {
      if (expired(lastUsed)) {
        sessions.delete(id);
        ended++;
      }
    }
    return ended;
  }

  return {
    create() {
      if (sessions.size >= maxSessions) sweep();
      if (sessions.size >= maxSessions) return undefined;
      const id = randomUUID();
      const session = newSession();
      sessions.set(id, { session, lastUsed: now() });
      return { id, session };
    },
    get(id) {
      const entry = sessions.get(id);
      if (!entry) return undefined;
      // Not swept yet, but over: as good as gone.
      if (expired(entry.lastUsed)) {
        sessions.delete(id);
        return undefined;
      }
      entry.lastUsed = now();
      return entry.session;
    },
    delete: (id) => sessions.delete(id),
    sweep,
    get size() {
      return sessions.size;
    },
  };
}
