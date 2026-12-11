import { describe, expect, it } from "vitest";
import { createTicketStore } from "./tickets";

describe("createTicketStore", () => {
  it("gives a ticket's session once", () => {
    const tickets = createTicketStore();
    const ticket = tickets.issue("session-1");

    expect(tickets.redeem(ticket)).toBe("session-1");
    expect(tickets.redeem(ticket)).toBeUndefined();
  });

  it("gives a different ticket every time", () => {
    const tickets = createTicketStore();
    const first = tickets.issue("session-1");
    const second = tickets.issue("session-1");

    expect(first).not.toBe(second);
    expect(first).toMatch(/^[\w-]{43}$/);
  });

  it("refuses a ticket it did not issue", () => {
    expect(createTicketStore().redeem("made-up")).toBeUndefined();
  });

  it("refuses a ticket after its time", () => {
    let time = 0;
    const tickets = createTicketStore({ ttlMs: 30_000, now: () => time });
    const late = tickets.issue("session-1");
    const onTime = tickets.issue("session-2");

    time = 29_999;
    expect(tickets.redeem(onTime)).toBe("session-2");
    time = 30_000;
    expect(tickets.redeem(late)).toBeUndefined();
  });
});
