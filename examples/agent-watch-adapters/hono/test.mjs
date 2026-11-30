/**
 * Hono round-trip: start the collector stub, boot `app.mjs` as a child process, read the
 * port it prints on stdout, make one crawler request, and assert the probe the adapter sent.
 * Exit code is the result.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { assertSingleProbe, CRAWLER_UA, startCollector, TOKEN } from "../shared/collector.mjs";

const projectDir = dirname(fileURLToPath(import.meta.url));

const collector = await startCollector();
const server = spawn(process.execPath, ["app.mjs"], {
  cwd: projectDir,
  env: {
    ...process.env,
    PORT: "0",
    AGENT_WATCH_TOKEN: TOKEN,
    AGENT_WATCH_ENDPOINT: collector.endpoint,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.setEncoding("utf8");
server.stdout.on("data", (chunk) => {
  serverLog += chunk;
});
server.stderr.setEncoding("utf8");
server.stderr.on("data", (chunk) => {
  serverLog += chunk;
});

/** Resolve with the port the app printed; rejects if it exits first. */
const readPort = (timeoutMs = 10_000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(new Error(`the app did not print its port within ${timeoutMs}ms:\n${serverLog}`)),
      timeoutMs,
    );
    server.stdout.on("data", () => {
      const match = /\[hono\] listening on 127\.0\.0\.1:(\d+)/.exec(serverLog);
      if (!match) return;
      clearTimeout(timer);
      resolve(Number(match[1]));
    });
    server.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`the app exited with ${code} before printing its port:\n${serverLog}`));
    });
  });

try {
  const port = await readPort();
  const response = await fetch(`http://127.0.0.1:${port}/pricing`, {
    headers: { "user-agent": CRAWLER_UA },
  });
  assert.equal(response.status, 200);
  await response.text();

  const { payload, version } = await assertSingleProbe(collector, {
    ua: CRAWLER_UA,
    path: "/pricing",
    // Unlike the request-only row, `context + next()` knows the real status.
    status: 200,
  });
  console.log(`[hono] probe ok: ${JSON.stringify(payload)} (x-agent-watch: ${version})`);
} catch (error) {
  console.error(serverLog);
  throw error;
} finally {
  server.kill("SIGTERM");
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      server.kill("SIGKILL");
      resolve();
    }, 5_000);
    server.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  await collector.close();
}
