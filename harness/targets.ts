import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";

/** Stands in for every site a short link points to. */
export async function startTargets() {
  const server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><title>Target</title><h1>Arrived at ${req.headers.host}</h1>`);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    port: (server.address() as AddressInfo).port,
    stop: async () => { server.closeAllConnections(); server.close(); await once(server, "close"); },
  };
}
