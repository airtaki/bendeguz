import { randomBytes } from "node:crypto";

/** Single-use tickets that let a browser open a session's voice socket. */
export type TicketStore = {
  /** A new ticket for the session. */
  issue(sessionId: string): string;
  /** The ticket's session, once: the ticket is spent. Undefined if invalid. */
  redeem(ticket: string): string | undefined;
};

/**
 * A browser cannot send an Authorization header when it opens a WebSocket,
 * and a token in the URL would end up in logs and history. So the client
 * asks for a ticket with its token, and opens the socket with the ticket: it
 * works once, for one session, within `ttlMs`.
 */
export function createTicketStore({
  ttlMs = 30_000,
  now = Date.now,
}: { ttlMs?: number; now?: () => number } = {}): TicketStore {
  const tickets = new Map<string, { sessionId: string; expires: number }>();

  return {
    issue(sessionId) {
      for (const [ticket, { expires }] of tickets) {
        if (expires <= now()) tickets.delete(ticket);
      }
      const ticket = randomBytes(32).toString("base64url");
      tickets.set(ticket, { sessionId, expires: now() + ttlMs });
      return ticket;
    },
    redeem(ticket) {
      const entry = tickets.get(ticket);
      tickets.delete(ticket);
      return entry && entry.expires > now() ? entry.sessionId : undefined;
    },
  };
}
