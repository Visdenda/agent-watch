/**
 * Fastify app: the one adapter shape whose glue is ours, not the framework's.
 *
 * Fastify does not speak Node's `(req, res, next)`: hooks receive `FastifyRequest`
 * / `FastifyReply`, and `FastifyReply` has no `.on("finish")`. `nodeMiddleware`
 * needs the real `ServerResponse` (it registers the `finish` listener there and
 * reads the final `statusCode`), so the hook must hand it `request.raw` /
 * `reply.raw` — the genuine `IncomingMessage` / `ServerResponse` underneath.
 *
 * Passing `request` / `reply` straight in does not quietly degrade: the first
 * request throws a `.on is not a function` TypeError, Fastify answers 500, and
 * no probe is ever sent (measured on Fastify 5.12.8).
 *
 * `onRequest` vs `preHandler`: both run before the route handler, so at both
 * points the status is not known yet — `reply.statusCode` and
 * `reply.raw.statusCode` still read the HTTP default 200 (measured: a 404 and a
 * 500 route both report 200 inside `onRequest`). That is fine here because
 * `nodeMiddleware` never reads status synchronously: it registers the `finish`
 * listener on `reply.raw` first and reports once Fastify has written the real
 * status. `onRequest` is the earliest point and therefore also sees requests
 * that match no route (a 404 still produces a probe with `status: 404`).
 *
 * Do not "simplify" this into reporting inside the hook: every probe would say
 * 200. Do not move it to `onResponse` either: by then the raw response has
 * already finished, the `finish` event is gone, and the listener never fires —
 * zero probes, with no error anywhere (also measured).
 */
import { pathToFileURL } from "node:url";

import Fastify from "fastify";

import { nodeMiddleware } from "@visdenda/agent-watch/node";

/**
 * @param {{ token: string, endpoint: string }} config
 */
export const createApp = ({ token, endpoint }) => {
  const app = Fastify();
  const probe = nodeMiddleware({ token, endpoint });

  // Callback-style hook: `done` is Fastify's continuation, the same role as
  // Express's `next`. `nodeMiddleware` calls it synchronously right after it
  // has attached the `finish` listener, so the response cannot slip past it.
  app.addHook("onRequest", (request, reply, done) => {
    probe(request.raw, reply.raw, done);
  });

  app.get("/pricing", (_request, reply) => {
    reply.type("html").send("<!doctype html><title>Pricing</title>");
  });

  return app;
};

// Run directly: `node app.mjs`. The collector settings are env-only so this file
// stays importable (test.mjs builds the same app with an in-process collector).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = createApp({
    token: process.env.AGENT_WATCH_TOKEN ?? "vdc_agent_watch_example",
    endpoint: process.env.AGENT_WATCH_ENDPOINT ?? "http://127.0.0.1:8787",
  });
  await app.listen({ port: Number(process.env.PORT ?? 0), host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("fastify has no TCP address");
  console.log(`[fastify] listening on http://127.0.0.1:${address.port}`);
}
