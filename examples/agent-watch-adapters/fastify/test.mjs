/**
 * Fastify round-trip: boot the app behind the `req.raw` / `reply.raw` hook, send
 * one crawler request, and assert the probe that reached the collector. The 404
 * case follows because this row's whole point is that the probe carries the real
 * status, not `onRequest`'s default 200. Exit code is the result.
 */
import assert from "node:assert/strict";

import { assertSingleProbe, CRAWLER_UA, startCollector, TOKEN } from "../shared/collector.mjs";
import { createApp } from "./app.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const collector = await startCollector();
try {
  const app = createApp({ token: TOKEN, endpoint: collector.endpoint });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("fastify has no TCP address");
  const origin = `http://127.0.0.1:${address.port}`;

  try {
    const response = await fetch(`${origin}/pricing`, {
      headers: { "user-agent": CRAWLER_UA },
    });
    assert.equal(response.status, 200);
    await response.text();

    const { payload, version } = await assertSingleProbe(collector, {
      ua: CRAWLER_UA,
      path: "/pricing",
      status: 200,
    });
    console.log(`[fastify] probe ok: ${JSON.stringify(payload)} (x-agent-watch: ${version})`);

    // Fastify answers 404 through its not-found handler, and the raw response must
    // still report 404 — a hook that reported synchronously would have said 200.
    const missing = await fetch(`${origin}/missing`, {
      headers: { "user-agent": CRAWLER_UA },
    });
    assert.equal(missing.status, 404);
    await missing.text();

    const deadline = Date.now() + 5_000;
    while (collector.requests.length < 2 && Date.now() < deadline) await sleep(25);
    assert.equal(collector.requests.length, 2, "exactly one probe per request");
    const unmatched = JSON.parse(collector.requests[1].body);
    assert.equal(unmatched.path, "/missing");
    assert.equal(
      unmatched.status,
      404,
      "probe must carry the final 404, not onRequest's default 200",
    );
    await sleep(150);
    assert.equal(collector.requests.length, 2, "no retry after the 404 probe");
    console.log(`[fastify] unmatched route ok: ${JSON.stringify(unmatched)}`);
  } finally {
    await app.close();
  }
} finally {
  await collector.close();
}
