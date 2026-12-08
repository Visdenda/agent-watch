/**
 * Workers / Bun / Deno: the fetch shape inside the Worker ABI's own type.
 *
 * `ExportedHandler<Env>` types `fetch` as `(request, env, ctx) => Response | Promise<Response>`.
 * Assigning the wrapped handler to it is the check that a worker author can paste the
 * README snippet without a cast — including the `env.ASSETS.fetch(request)` passthrough.
 */
import { wrapFetch } from "@visdenda/agent-watch/workers";

interface Env {
  AGENT_WATCH_TOKEN: string;
  AGENT_WATCH_ENDPOINT: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const handler: ExportedHandler<Env> = {
  fetch: wrapFetch(
    { token: (env: Env) => env.AGENT_WATCH_TOKEN, tokenName: "AGENT_WATCH_TOKEN" },
    (request, env: Env, ctx: ExecutionContext) => env.ASSETS.fetch(request),
  ),
};

export default handler;

/**
 * Negative control for the wrapped handler's return type: `wrapFetch` returns the
 * caller's own handler type, so a handler returning something other than a Response
 * must still fail when it is assigned into the Worker ABI.
 */
// @ts-expect-error — a handler that returns a string is not an ExportedHandler fetch.
const badHandler: ExportedHandler<Env> = { fetch: wrapFetch({ token: "t" }, () => "nope") };

export { badHandler };
