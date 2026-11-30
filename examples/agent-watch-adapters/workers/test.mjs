/**
 * Cloudflare Workers round-trip under miniflare: dispatch one request to the bundled
 * Worker, then assert the probe it sent to the local collector.
 * Exit code is the result. Run `npm run build` first (CI does).
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Miniflare } from "miniflare";

import { assertSingleProbe, CRAWLER_UA, startCollector, TOKEN } from "../shared/collector.mjs";

const scriptPath = fileURLToPath(new URL("./dist/worker.mjs", import.meta.url));
if (!existsSync(scriptPath)) {
  throw new Error(`missing ${scriptPath}; run \`npm run build\` first`);
}

const collector = await startCollector();
const miniflare = new Miniflare({
  modules: true,
  scriptPath,
  // workerd ignores future dates; a pinned past date keeps behaviour stable.
  compatibilityDate: "2026-01-01",
  bindings: {
    AGENT_WATCH_TOKEN: TOKEN,
    AGENT_WATCH_ENDPOINT: collector.endpoint,
  },
});

try {
  const response = await miniflare.dispatchFetch("https://example.test/pricing", {
    headers: { "user-agent": CRAWLER_UA },
  });
  assert.equal(response.status, 200);
  await response.text();

  const { payload, version } = await assertSingleProbe(collector, {
    ua: CRAWLER_UA,
    path: "/pricing",
    status: 200,
  });
  console.log(`[workers] probe ok: ${JSON.stringify(payload)} (x-agent-watch: ${version})`);
} finally {
  await miniflare.dispose();
  await collector.close();
}
