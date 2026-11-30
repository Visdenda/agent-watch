/**
 * Next.js 16 `proxy` convention (the successor of `middleware`): the request-only
 * shape through `requestMiddleware`. The response does not exist yet, so the probe
 * is sent without `status` (the console shows `no-status-source`, expected here).
 *
 * The token/endpoint are read from env at server start; the placeholder only keeps
 * module evaluation safe if a build ever imports the file without them.
 */
import { NextResponse } from "next/server";
import { requestMiddleware } from "@visdenda/agent-watch/next";

const probe = requestMiddleware({
  token: process.env.AGENT_WATCH_TOKEN ?? "vdc_next_build_placeholder",
  ...(process.env.AGENT_WATCH_ENDPOINT ? { endpoint: process.env.AGENT_WATCH_ENDPOINT } : {}),
});

export function proxy(request, event) {
  probe(request, (task) => event.waitUntil(task));
  return NextResponse.next();
}

export const config = { matcher: "/:path*" };
