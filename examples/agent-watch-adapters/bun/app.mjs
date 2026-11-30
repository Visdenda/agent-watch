/**
 * Bun runtime row for the fetch shape.
 *
 * Why this row exists: `wrapFetch` claims `Request -> Response` on any fetch runtime.
 * The `workers/` row proves workerd; Bun is a different runtime with its own server
 * object and no `ctx.waitUntil`, so it is the second runtime proof. The glue stays
 * byte-identical to `workers/` on purpose — if it needed a Bun-specific branch, the
 * adapter would not be runtime-agnostic.
 *
 * Port 0: Bun picks a free port and exposes the real one as `server.port` after
 * listen, so the test reads it from stdout instead of racing a fixed port (CI runs
 * several adapters at once).
 *
 * Bun has `process`, so argv works like Node. Deno does not (see ../deno/app.mjs);
 * that asymmetry is a runtime difference, not an adapter difference.
 */
import { wrapFetch } from "@visdenda/agent-watch/workers";

const [token, endpoint] = process.argv.slice(2);
if (!token || !endpoint) {
  throw new Error("usage: bun app.mjs <token> <endpoint>");
}

const page = (request) => {
  const { pathname } = new URL(request.url);
  if (request.method === "GET" && pathname === "/pricing") {
    return new Response("<!doctype html><title>Pricing</title>", {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
  return new Response("not found", { status: 404 });
};

// Bun.serve calls fetch(request, server). No `waitUntil` lives on that second argument,
// so `wrapFetch` takes its documented fire-and-forget fallback (the same branch Deno
// takes, and the one workerd's ctx.waitUntil path never exercises).
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: wrapFetch({ token, endpoint }, page),
});

console.log(`[bun] listening on http://127.0.0.1:${server.port}`);
