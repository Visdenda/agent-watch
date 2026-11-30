/**
 * Next.js 15 round-trip: `next start` serves a real production build, `middleware.ts`
 * calls `requestMiddleware`, and exactly one probe must reach the collector.
 * Exit code is the result. Run `npm run build` first (CI does).
 *
 * If the middleware file is renamed to Next 16's `proxy.js`, the build still succeeds
 * and this test times out waiting for a probe — that is the silent failure this row
 * exists to catch.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { connect, createServer } from "node:net";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { assertSingleProbe, CRAWLER_UA, startCollector, TOKEN } from "../shared/collector.mjs";

const projectDir = dirname(fileURLToPath(import.meta.url));
if (!existsSync(new URL("./.next/BUILD_ID", import.meta.url))) {
  throw new Error("missing .next; run `npm run build` first");
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (!address || typeof address === "string") reject(new Error("no TCP address"));
        else resolve(address.port);
      });
    });
  });

const waitForPort = async (port, timeoutMs = 30_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const open = await new Promise((resolve) => {
      const socket = connect({ port, host: "127.0.0.1" });
      socket.setTimeout(250);
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("timeout", () => {
        socket.destroy();
        resolve(false);
      });
      socket.once("error", () => resolve(false));
    });
    if (open) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`next start did not listen on 127.0.0.1:${port} within ${timeoutMs}ms`);
};

const collector = await startCollector();
const port = await freePort();
const server = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "-p", String(port)],
  {
    cwd: projectDir,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      AGENT_WATCH_TOKEN: TOKEN,
      AGENT_WATCH_ENDPOINT: collector.endpoint,
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let serverLog = "";
server.stdout.on("data", (chunk) => {
  serverLog += chunk;
});
server.stderr.on("data", (chunk) => {
  serverLog += chunk;
});

try {
  await waitForPort(port);
  const response = await fetch(`http://127.0.0.1:${port}/pricing`, {
    headers: { "user-agent": CRAWLER_UA },
  });
  assert.equal(response.status, 200);
  await response.text();

  const { payload, version } = await assertSingleProbe(collector, {
    ua: CRAWLER_UA,
    path: "/pricing",
    status: "absent",
  });
  console.log(`[next15] probe ok: ${JSON.stringify(payload)} (x-agent-watch: ${version})`);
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
