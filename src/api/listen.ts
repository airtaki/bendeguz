import { serve, type ServerType } from "@hono/node-server";
import type { Hono } from "hono";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";

/** A question is at most a few kilobytes of JSON. */
const maxSocketMessageBytes = 64 * 1024;

/**
 * Serves the API, with its voice sockets, on `hostname:port` (port 0: any
 * free port). `close()` ends the open sockets, which would keep the server
 * open, then the server.
 */
export function listen(
  api: Hono,
  { hostname, port }: { hostname: string; port: number },
  onListening?: (address: AddressInfo) => void,
): { server: ServerType; close(): Promise<void> } {
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: maxSocketMessageBytes,
  });
  const server = serve(
    { fetch: api.fetch, hostname, port, websocket: { server: sockets } },
    onListening,
  );
  return {
    server,
    close: () =>
      new Promise((resolve, reject) => {
        for (const socket of sockets.clients) {
          socket.close(1001, "Shutting down");
        }
        server.close((e) => (e ? reject(e) : resolve()));
      }),
  };
}
