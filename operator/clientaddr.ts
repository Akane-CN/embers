// The address a request came from, for per-client limits (the board's takes, the LSP's registrations).
//
// Behind a reverse proxy every request arrives from the proxy, so the socket address is the same for
// everyone and a per-client limit becomes one limit for the whole site. Each trusted proxy appends the
// address it received the request from to X-Forwarded-For, so with N trusted proxies in front the
// client is the N-th entry from the right. Entries further left were written by the client itself
// and are ignored: they can say anything.
//
// TRUST_PROXY_HOPS (default 0) is the number of trusted proxies. With 0 the header is never read, so a
// server reached directly cannot be fooled by it. deploy/compose.yml runs behind Coolify's proxy (1).
import type { IncomingMessage } from "node:http";

export function trustedHops(env: string | undefined = process.env.TRUST_PROXY_HOPS): number {
  const n = Number(env ?? 0);
  return Number.isInteger(n) && n >= 0 && n <= 5 ? n : 0;
}

export function clientAddress(request: Pick<IncomingMessage, "headers" | "socket">, hops: number = trustedHops()): string {
  const socket = request.socket?.remoteAddress ?? "unknown";
  if (hops <= 0) return socket;
  const raw = request.headers["x-forwarded-for"];
  const list = (Array.isArray(raw) ? raw.join(",") : raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  // Fewer entries than trusted proxies: the request did not come through all of them.
  if (list.length < hops) return socket;
  return list[list.length - hops];
}
