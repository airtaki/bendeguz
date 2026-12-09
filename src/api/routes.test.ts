import { describe, expect, it, vi } from "vitest";
import type { Session } from "../app";
import { trace } from "../libs/log.lib";
import { createApi } from "./routes";
import { createSessionStore, type SessionStore } from "./sessions";

vi.mock("../libs/log.lib", () => ({ trace: vi.fn() }));

const token = "test-token-".padEnd(32, "x");
const auth = { Authorization: `Bearer ${token}` };

const setup = (
  options: { corsOrigins?: string[]; sessions?: SessionStore } = {},
) => {
  const sessions =
    options.sessions ??
    createSessionStore({ newSession: () => ({}) as Session });
  const api = createApi({ token, ...options, sessions });
  return { api, sessions };
};

describe("createApi", () => {
  it("answers the health check without a token", async () => {
    const res = await setup().api.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it.each([
    ["no token", {}],
    ["a wrong token", { Authorization: `Bearer ${"y".repeat(32)}` }],
  ])("refuses a request with %s", async (_, headers) => {
    const { api, sessions } = setup();
    const res = await api.request("/v1/sessions", { method: "POST", headers });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(sessions.size).toBe(0);
  });

  it("refuses a malformed Authorization header as a bad request", async () => {
    const { api, sessions } = setup();
    const res = await api.request("/v1/sessions", {
      method: "POST",
      headers: { Authorization: `Basic ${token}` },
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "Malformed Authorization header",
    });
    expect(sessions.size).toBe(0);
  });

  it("starts a session and ends it", async () => {
    const { api, sessions } = setup();

    const created = await api.request("/v1/sessions", {
      method: "POST",
      headers: auth,
    });
    expect(created.status).toBe(201);
    const { sessionId } = (await created.json()) as { sessionId: string };
    expect(sessions.get(sessionId)).toBeDefined();

    const ended = await api.request(`/v1/sessions/${sessionId}`, {
      method: "DELETE",
      headers: auth,
    });
    expect(ended.status).toBe(204);
    expect(sessions.size).toBe(0);
  });

  it("answers 404 for a session that does not exist", async () => {
    const res = await setup().api.request("/v1/sessions/nope", {
      method: "DELETE",
      headers: auth,
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Session not found" });
  });

  it("answers 503 when there are too many sessions", async () => {
    const sessions = createSessionStore({
      newSession: () => ({}) as Session,
      maxSessions: 1,
    });
    const { api } = setup({ sessions });
    const post = () =>
      api.request("/v1/sessions", { method: "POST", headers: auth });

    expect((await post()).status).toBe(201);
    const res = await post();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Too many sessions" });
  });

  it("answers unknown paths with a JSON 404", async () => {
    const res = await setup().api.request("/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });

  it("hides internal errors from the client, but traces them", async () => {
    const sessions = createSessionStore({
      newSession: () => {
        throw new Error("database is locked");
      },
    });
    const res = await setup({ sessions }).api.request("/v1/sessions", {
      method: "POST",
      headers: auth,
    });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal error" });
    expect(trace).toHaveBeenCalledWith(
      expect.stringContaining("database is locked"),
    );
  });

  it("logs every request without its token", async () => {
    vi.mocked(trace).mockClear();
    await setup().api.request("/v1/sessions", {
      method: "POST",
      headers: auth,
    });

    expect(trace).toHaveBeenCalledWith(
      expect.stringMatching(/^POST \/v1\/sessions 201 \d+ ms$/),
    );
    expect(JSON.stringify(vi.mocked(trace).mock.calls)).not.toContain(token);
  });

  describe("CORS", () => {
    const preflight = (api: ReturnType<typeof setup>["api"], origin: string) =>
      api.request("/v1/sessions", {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "authorization",
        },
      });

    it("lets an allowed origin through its preflight, without a token", async () => {
      const { api } = setup({ corsOrigins: ["https://app.test"] });
      const res = await preflight(api, "https://app.test");

      expect(res.status).toBe(204);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe(
        "https://app.test",
      );
    });

    it("does not allow other origins", async () => {
      const { api } = setup({ corsOrigins: ["https://app.test"] });
      const res = await preflight(api, "https://evil.test");
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    });

    it("allows no origin by default", async () => {
      const res = await preflight(setup().api, "https://app.test");
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    });
  });
});
