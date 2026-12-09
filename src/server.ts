#!/usr/bin/env -S npx tsx

// The HTTP API for other front ends (a phone, a web page): see README, "API".

import { serve } from "@hono/node-server";
import { createApi } from "./api/routes";
import { createSessionStore } from "./api/sessions";
import { createApp, type App } from "./app";
import { loadConfig, type ServerConfig } from "./config";
import { trace } from "./libs/log.lib";

let app: App;
let settings: ServerConfig;
try {
  const config = loadConfig();
  if (!config.server) {
    throw new Error(
      "API_TOKEN is required for the server; generate one with: openssl rand -base64 32",
    );
  }
  settings = config.server;
  app = createApp(config);
} catch (e) {
  console.error(`Cannot start:\n${(e as Error).message}`);
  process.exit(1);
}

const sessions = createSessionStore({ newSession: app.newSession });
const api = createApi({
  sessions,
  token: settings.token,
  corsOrigins: settings.corsOrigins,
});

const server = serve(
  { fetch: api.fetch, hostname: settings.host, port: settings.port },
  ({ address, port }) => trace(`Listening on http://${address}:${port}`),
);
server.on("error", (e) => {
  console.error(`Cannot start:\n${e.message}`);
  app.close();
  process.exit(1);
});

// Idle sessions end within a minute of their time; the timer alone does not
// keep the process alive.
const sweeper = setInterval(() => {
  const ended = sessions.sweep();
  if (ended) trace(`Sessions: ${ended} idle ended, ${sessions.size} left`);
}, 60_000);
sweeper.unref();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    trace("Shutting down.");
    clearInterval(sweeper);
    server.close(() => {
      app.close();
      process.exit(0);
    });
  });
}
