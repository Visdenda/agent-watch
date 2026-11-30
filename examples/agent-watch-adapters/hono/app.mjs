/**
 * Hono app on `@hono/node-server`: the `context + next()` shape through `contextMiddleware`.
 *
 * Why this row exists: this is the only shape whose status is unknown when the middleware
 * starts. `context.res` is still unset at entry, so the probe can only be built after
 * `await next()` — the request-only row (`next/`) never sees a status at all, and the Node
 * `(req, res, next)` row reads it from the response `finish` event instead.
 *
 * Token and endpoint come from the environment (like the `next/` example) because the test
 * boots this file as a child process and reads the port it prints below.
 */
import { serve } from "@hono/node-server";
import { contextMiddleware } from "@visdenda/agent-watch/hono";
import { Hono } from "hono";

const token = process.env.AGENT_WATCH_TOKEN;
const endpoint = process.env.AGENT_WATCH_ENDPOINT;
if (!token || !endpoint) {
  throw new Error("AGENT_WATCH_TOKEN and AGENT_WATCH_ENDPOINT must be set");
}

const app = new Hono();
// `*` covers every route; one probe per request, fire-and-forget, after the handler returns.
app.use("*", contextMiddleware({ token, endpoint }));

app.get("/pricing", (context) => context.html("<!doctype html><title>Pricing</title>"));

serve(
  {
    fetch: app.fetch,
    hostname: "127.0.0.1",
    // PORT=0 lets the OS pick; the actual port is printed once the socket is bound.
    port: Number(process.env.PORT ?? 0),
  },
  (info) => {
    // One machine-readable line: the test reads the real port instead of assuming one.
    console.log(`[hono] listening on 127.0.0.1:${info.port}`);
  },
);
