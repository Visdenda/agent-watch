/**
 * Fastify: the same Node shape, but the hook hands over `FastifyRequest` /
 * `FastifyReply` — the probe only accepts the real Node objects, so the user writes
 * `request.raw` / `reply.raw`. This fixture proves those two are accepted and that
 * Fastify's `done` callback fits the third parameter.
 */
import { nodeMiddleware } from "@visdenda/agent-watch/node";
import Fastify from "fastify";

const app = Fastify();
const probe = nodeMiddleware({ token: "vdc_type_fixture_token" });

app.addHook("onRequest", (request, reply, done) => {
  probe(request.raw, reply.raw, done);
});

app.get("/pricing", async (_request, reply) => {
  await reply.type("html").send("<!doctype html><title>Pricing</title>");
});

export { app };

/**
 * Negative control: if `nodeMiddleware` ever loosens to accept anything, this line stops
 * erroring and the directive becomes "unused" — which tsc also rejects. The failure it
 * guards is the one that shipped before 0.5.5: Fastify's own `request`/`reply` are not
 * Node objects (no `on("finish")`), so passing them must be a type error, not a 500.
 */
app.addHook("onRequest", (request, reply, done) => {
  // @ts-expect-error — FastifyReply has no `.on("finish")`; only `.raw` does.
  probe(request, reply, done);
});
