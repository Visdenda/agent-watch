/**
 * Deno runtime row for the fetch shape.
 *
 * Why this row exists: Bun covers a second runtime, but Deno is the third and the
 * strictest one — no `process` by default, permissions instead of implicit access,
 * and its own server API. It also exercises the one `wrapFetch` branch workerd cannot:
 * `Deno.serve` calls the handler with `(request, info)`, never a Worker `ctx`, so the
 * probe takes the documented fire-and-forget fallback instead of `ctx.waitUntil`.
 *
 * Runtime differences that matter here:
 * - `Deno.args` replaces `process.argv` (there is no `process` global unless the
 *   node:process compat module is imported);
 * - network is a permission: the test grants `--allow-net` explicitly;
 * - `Deno.serve({ port: 0 })` assigns a free port and reports the real one to
 *   `onListen`, which is the only reliable moment to print it (same reason as Bun).
 *
 * `deno.json` pins `nodeModulesDir: "manual"` (BYONM): Deno resolves bare specifiers
 * from the `node_modules` that `npm install` produced and never rewrites it.
 */
import { wrapFetch } from "@visdenda/agent-watch/workers";

const [token, endpoint] = Deno.args;
if (!token || !endpoint) {
  throw new Error("usage: deno run --allow-net app.mjs <token> <endpoint>");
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

// No handle is kept: `Deno.serve` keeps the process alive on its own and the test
// owns the lifecycle (SIGTERM). The port marker comes from `onListen`, not `.addr`,
// so it is printed exactly when the socket is bound.
Deno.serve(
  {
    port: 0,
    hostname: "127.0.0.1",
    onListen: ({ port }) => console.log(`[deno] listening on http://127.0.0.1:${port}`),
  },
  wrapFetch({ token, endpoint }, page),
);
