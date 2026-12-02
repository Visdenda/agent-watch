/**
 * Collector stub shared by every adapter example.
 *
 * One adapter test = one real request through the adapter + exactly one probe POST
 * to this server. Field names come from `packages/contracts/src/telemetry/site-telemetry.ts`
 * (`probePayloadSchema`); `v` is the probe protocol version, which the schema lets
 * through as an extra key but the roadmap treats as the v2 boundary.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";

/** `vdc_` token from Search → Sessions → Traffic; `probePayloadSchema.site` is min(8). */
export const TOKEN = "vdc_adapter_matrix_token";
/** A real crawler UA. The SDK reports any non-empty UA; matching happens server-side. */
export const CRAWLER_UA = "GPTBot/1.2 (+https://openai.com/gptbot)";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const startCollector = async () => {
  /** @type {{ method?: string, url?: string, headers: Record<string, string | string[] | undefined>, body: string }[]} */
  const requests = [];
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      requests.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body,
      });
      response.writeHead(204, { "cache-control": "no-store" });
      response.end();
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("collector has no TCP address");

  return {
    endpoint: `http://127.0.0.1:${address.port}`,
    requests,
    waitForProbe: async (timeoutMs = 5_000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (requests.length > 0) return requests[0];
        await sleep(25);
      }
      throw new Error(`no probe reached the collector within ${timeoutMs}ms`);
    },
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
};

/**
 * Assert the wire shape the collector relies on:
 * `POST /v1/probe` + `x-agent-watch`, payload `v/site/ua/path` and optionally `status`.
 *
 * @param {Awaited<ReturnType<typeof startCollector>>} collector
 * @param {{ ua: string, path: string, status?: number | "absent" }} expected
 */
export const assertSingleProbe = async (collector, expected) => {
  const request = await collector.waitForProbe();

  assert.equal(request.method, "POST", "probe must be a POST");
  assert.equal(request.url, "/v1/probe", "probe must hit /v1/probe");
  assert.match(String(request.headers["content-type"]), /^application\/json/);
  const version = request.headers["x-agent-watch"];
  assert.equal(typeof version, "string", "x-agent-watch header is missing");
  assert.ok(String(version).length > 0, "x-agent-watch header is empty");

  const payload = JSON.parse(request.body);
  assert.equal(payload.v, 2, "payload must carry probe protocol v2");
  assert.equal(payload.site, TOKEN, "payload.site must be the configured token");
  assert.equal(payload.ua, expected.ua, "payload.ua must be the inbound user agent");
  assert.equal(payload.path, expected.path, "payload.path must be the request pathname");

  if (expected.status === "absent") {
    assert.equal(payload.status, undefined, "request-only adapters report no status");
  } else if (expected.status !== undefined) {
    assert.equal(
      payload.status,
      expected.status,
      "payload.status must be the real response status",
    );
  }

  // Fire-and-forget must still mean exactly one probe: wait for a late duplicate.
  await sleep(200);
  assert.equal(collector.requests.length, 1, "exactly one probe per request");

  return { payload, version };
};
