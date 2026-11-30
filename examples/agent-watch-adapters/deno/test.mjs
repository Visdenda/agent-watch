/**
 * Deno round-trip: spawn the real `deno` binary, serve one crawler GET through
 * `Deno.serve` + `wrapFetch`, and assert that exactly one probe reached the collector.
 * Exit code is the result.
 *
 * `DENO_BIN` points the test at a specific binary (CI downloads Deno to a temp dir;
 * local runs may have it on PATH). `--allow-net` is the minimum permission: the app
 * both listens and POSTs the probe.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { assertSingleProbe, CRAWLER_UA, startCollector, TOKEN } from "../shared/collector.mjs";

const runtime = process.env.DENO_BIN ?? "deno";
const appPath = fileURLToPath(new URL("./app.mjs", import.meta.url));

const collector = await startCollector();
/** @type {import("node:child_process").ChildProcess | undefined} */
let child;
let output = "";

try {
  // `cwd` is the adapter dir so Deno finds deno.json (nodeModulesDir: "manual") and
  // resolves the npm-installed tarball from ./node_modules.
  child = spawn(runtime, ["run", "--allow-net", appPath, TOKEN, collector.endpoint], {
    cwd: dirname(appPath),
    stdio: ["ignore", "pipe", "pipe"],
  });

  // The app prints the OS-assigned port because port 0 is only resolved at listen time.
  const port = await new Promise((resolve, reject) => {
    child.once("error", (error) => {
      reject(
        error.code === "ENOENT"
          ? new Error(`${runtime} not found; set DENO_BIN to the runtime binary`)
          : error,
      );
    });
    child.once("exit", (code, signal) => {
      reject(
        new Error(`${runtime} exited before listening (code ${code}, signal ${signal})\n${output}`),
      );
    });
    const read = (chunk) => {
      output += chunk;
      const match = output.match(/\[deno\] listening on http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) resolve(Number(match[1]));
    };
    child.stdout.on("data", read);
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
  });

  const response = await fetch(`http://127.0.0.1:${port}/pricing`, {
    headers: { "user-agent": CRAWLER_UA },
  });
  assert.equal(response.status, 200);
  await response.text();

  const { payload, version } = await assertSingleProbe(collector, {
    ua: CRAWLER_UA,
    path: "/pricing",
    status: 200,
  });
  console.log(`[deno] probe ok: ${JSON.stringify(payload)} (x-agent-watch: ${version})`);
} catch (error) {
  if (output) console.error(output);
  throw error;
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), 5_000);
    await exited;
    clearTimeout(force);
  }
  await collector.close();
}
