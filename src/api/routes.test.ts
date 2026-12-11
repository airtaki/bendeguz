import type { SttEngine } from "../voice/stt";
import type { UpgradeWebSocket } from "hono/ws";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Session } from "../app";
import { trace } from "../libs/log.lib";
import { createApi } from "./routes";
import { createSessionStore, type SessionStore } from "./sessions";

vi.mock("../libs/log.lib", () => ({ trace: vi.fn() }));

const token = "test-token-".padEnd(32, "x");
const auth = { Authorization: `Bearer ${token}` };

/** The voice socket's upgrade, which these tests never reach. */
const upgradeWebSocket = vi.fn() as unknown as UpgradeWebSocket;

const setup = (
  options: {
    corsOrigins?: string[];
    sessions?: SessionStore;
    voice?: boolean | { stt: SttEngine };
    webRoot?: string;
  } = {},
) => {
  const sessions =
    options.sessions ??
    createSessionStore({ newSession: () => ({}) as Session });
  const { voice, ...rest } = options;
  const api = createApi({
    token,
    ...rest,
    sessions,
    ...(voice && {
      voice: { upgradeWebSocket, ...(voice !== true && voice) },
    }),
  });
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
  describe("the voice ticket and socket", () => {
    const newSession = async (api: ReturnType<typeof setup>["api"]) => {
      const res = await api.request("/v1/sessions", {
        method: "POST",
        headers: auth,
      });
      return ((await res.json()) as { sessionId: string }).sessionId;
    };
    const ticket = async (api: ReturnType<typeof setup>["api"], id: string) => {
      const res = await api.request(`/v1/sessions/${id}/voice`, {
        method: "POST",
        headers: auth,
      });
      return { status: res.status, body: (await res.json()) as object };
    };
    const openSocket = (api: ReturnType<typeof setup>["api"], ticket = "") =>
      api.request(`/v1/voice?ticket=${ticket}`, {
        headers: { Upgrade: "websocket" },
      });

    it("gives a ticket for a session", async () => {
      const { api } = setup({ voice: true });
      const { status, body } = await ticket(api, await newSession(api));

      expect(status).toBe(201);
      expect(body).toEqual({
        ticket: expect.stringMatching(/^[\w-]{43}$/),
        listen: false,
      });
    });

    it("says whether the socket takes spoken questions", async () => {
      const stt = { name: "fake", transcribe: async () => "" };
      const { api } = setup({ voice: { stt } });
      const { body } = await ticket(api, await newSession(api));
      expect(body).toMatchObject({ listen: true });
    });

    it("gives a ticket only with the token", async () => {
      const { api } = setup({ voice: true });
      const res = await api.request(
        `/v1/sessions/${await newSession(api)}/voice`,
        { method: "POST" },
      );
      expect(res.status).toBe(401);
    });

    it("gives no ticket for a session that does not exist", async () => {
      const { status, body } = await ticket(setup({ voice: true }).api, "nope");
      expect(status).toBe(404);
      expect(body).toEqual({ error: "Session not found" });
    });

    it("has no voice routes without voice", async () => {
      const { api } = setup();
      expect((await ticket(api, await newSession(api))).status).toBe(404);
      expect((await openSocket(api)).status).toBe(404);
    });

    it("answers 426 to a request that is not an upgrade", async () => {
      const res = await setup({ voice: true }).api.request("/v1/voice");
      expect(res.status).toBe(426);
      expect(await res.json()).toEqual({
        error: "Expected a WebSocket upgrade",
      });
    });

    it("refuses a socket without a valid ticket, token or not", async () => {
      const { api } = setup({ voice: true });
      expect((await openSocket(api)).status).toBe(401);
      expect((await openSocket(api, "made-up")).status).toBe(401);
      const withToken = await api.request("/v1/voice", {
        headers: { ...auth, Upgrade: "websocket" },
      });
      expect(withToken.status).toBe(401);
      expect(upgradeWebSocket).not.toHaveBeenCalled();
    });

    it("refuses a socket for a session ended since its ticket", async () => {
      const { api, sessions } = setup({ voice: true });
      const id = await newSession(api);
      const { body } = await ticket(api, id);
      sessions.delete(id);

      const res = await openSocket(api, (body as { ticket: string }).ticket);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Session not found" });
    });

    it("does not log the ticket", async () => {
      vi.mocked(trace).mockClear();
      await openSocket(setup({ voice: true }).api, "secret-ticket");

      expect(trace).toHaveBeenCalledWith(
        expect.stringMatching(/^GET \/v1\/voice 401 \d+ ms$/),
      );
      expect(JSON.stringify(vi.mocked(trace).mock.calls)).not.toContain(
        "secret-ticket",
      );
    });
  });

  describe("the web client", () => {
    /** A web root with a page, and a file beside it that must not be served. */
    const webRoot = () => {
      const dir = mkdtempSync(join(tmpdir(), "bendeguz-web-"));
      writeFileSync(join(dir, "secret.txt"), "not for the web");
      mkdirSync(join(dir, "public"));
      writeFileSync(join(dir, "public", "index.html"), "<!doctype html>");
      writeFileSync(join(dir, "public", "app.js"), "export {};");
      return join(dir, "public");
    };

    it("serves the page at / with a strict security policy", async () => {
      const res = await setup({ webRoot: webRoot() }).api.request("/");

      expect(res.status).toBe(200);
      expect(await res.text()).toBe("<!doctype html>");
      expect(res.headers.get("Content-Type")).toMatch(/^text\/html/);
      expect(res.headers.get("Content-Security-Policy")).toBe(
        "default-src 'self'; connect-src 'self'; object-src 'none'; " +
          "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      );
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(res.headers.get("Cache-Control")).toBe("no-cache");
    });

    it("serves its scripts as JavaScript", async () => {
      const res = await setup({ webRoot: webRoot() }).api.request("/app.js");
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toMatch(/^text\/javascript/);
    });

    it.each(["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt"])(
      "serves nothing outside its folder: %s",
      async (path) => {
        const res = await setup({ webRoot: webRoot() }).api.request(path);
        expect(res.status).toBe(404);
        expect(await res.text()).not.toContain("not for the web");
      },
    );

    it("leaves the API as it was", async () => {
      const { api } = setup({ webRoot: webRoot() });

      const health = await api.request("/health");
      expect(await health.json()).toEqual({ status: "ok" });
      expect(health.headers.get("Content-Security-Policy")).toBeNull();
      const sessions = await api.request("/v1/sessions", { method: "POST" });
      expect(sessions.status).toBe(401);
    });

    it("is not served without a web root", async () => {
      const res = await setup().api.request("/");
      expect(res.status).toBe(404);
    });
  });
});
