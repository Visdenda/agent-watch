/**
 * Next.js 15 middleware convention: **`middleware.ts`** (project root, next to `app/`).
 *
 * This row exists only because of that file name. Next 16 renamed the convention to
 * `proxy.js`; on Next 15 a root `proxy.js` is just an ordinary module — the build does
 * not warn, `next start` does not invoke it, and every probe silently never fires.
 * Copying the Next 16 example onto Next 15 therefore fails quietly, not loudly.
 *
 * `requestMiddleware` is the request-only shape: the response does not exist yet, so
 * the probe is sent without `status` (the console shows `no-status-source`, expected
 * here). `event.waitUntil` keeps the middleware invocation alive until the POST settles.
 *
 * Token/endpoint are read from the environment at server start; the placeholder only
 * keeps module evaluation safe if a build ever imports this file without them.
 */
import { NextResponse } from "next/server";
import type { NextFetchEvent, NextRequest } from "next/server";
import { requestMiddleware } from "@visdenda/agent-watch/next";

const probe = requestMiddleware({
  token: process.env.AGENT_WATCH_TOKEN ?? "vdc_next15_build_placeholder",
  ...(process.env.AGENT_WATCH_ENDPOINT ? { endpoint: process.env.AGENT_WATCH_ENDPOINT } : {}),
});

export function middleware(request: NextRequest, event: NextFetchEvent) {
  probe(request, (task) => event.waitUntil(task));
  return NextResponse.next();
}

export const config = { matcher: "/:path*" };
