/**
 * Express 5 round-trip: start the collector stub, boot the app on an ephemeral port,
 * fetch a crawler request once, and assert the probe the adapter sent.
 * Exit code is the result.
 */
import assert from "node:assert/strict";

import { assertSingleProbe, CRAWLER_UA, startCollector, TOKEN } from "../shared/collector.mjs";
import { createApp } from "./app.mjs";

const collector = await startCollector();
try {
  const app = createApp({ token: TOKEN, endpoint: collector.endpoint });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("express has no TCP address");

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/pricing`, {
      headers: { "user-agent": CRAWLER_UA },
    });
    assert.equal(response.status, 200);
    await response.text();

    const { payload, version } = await assertSingleProbe(collector, {
      ua: CRAWLER_UA,
      path: "/pricing",
      status: 200,
    });
    console.log(`[express] probe ok: ${JSON.stringify(payload)} (x-agent-watch: ${version})`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
} finally {
  await collector.close();
}
