/**
 * Cloudflare Workers entry: the Fetch API shape through `wrapFetch`.
 *
 * Token and endpoint arrive as Worker bindings, which only exist per invocation.
 * Cache the wrapped handler per isolate so it mirrors the module-scope pattern in
 * the README (`export default { fetch: wrapFetch(config, handler) }`).
 */
import { wrapFetch } from "@visdenda/agent-watch/workers";

const page = () =>
  new Response("<!doctype html><title>Pricing</title>", {
    headers: { "content-type": "text/html; charset=utf-8" },
  });

let wrapped;

// Named binding before the default export: the Worker ABI only looks at the module's
// default export object, and lint forbids exporting the object literal anonymously.
const worker = {
  fetch(request, env, ctx) {
    wrapped ??= wrapFetch(
      { token: env.AGENT_WATCH_TOKEN, endpoint: env.AGENT_WATCH_ENDPOINT },
      page,
    );
    return wrapped(request, env, ctx);
  },
};

export default worker;
