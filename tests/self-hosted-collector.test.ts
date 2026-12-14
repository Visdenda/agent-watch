// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createCollector } from "../examples/agent-watch-self-hosted-collector/collector.mjs";

const cleanups: Array<() => Promise<void> | void> = [];

const startCollector = async (token?: string) => {
  const dir = mkdtempSync(join(tmpdir(), "agent-watch-collector-"));
  const file = join(dir, "events.jsonl");
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

  const collector = createCollector({ file, port: 0, token });
  cleanups.push(() => collector.close());

  return { url: await collector.ready, file };
};

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop();
    if (cleanup) await cleanup();
  }
});

describe("agent-watch self-hosted collector example", () => {
  it("accepts a probe and exposes it through the JSON and HTML views", async () => {
    const { url, file } = await startCollector();

    const probe = await fetch(`${url}/v1/probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        site: "vdc_example",
        ua: "GPTBot",
        path: "/pricing",
        status: 200,
        neg: "html",
      }),
    });
    expect(probe.status).toBe(204);
    expect(await probe.text()).toBe("");

    const response = await fetch(`${url}/api/events`);
    expect(response.status).toBe(200);
    const events = (await response.json()) as Array<Record<string, unknown>>;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      site: "vdc_example",
      ua: "GPTBot",
      agent: "GPTBot",
      path: "/pricing",
      status: 200,
      neg: "html",
    });
    expect(events[0]?.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(typeof events[0]?.category).toBe("string");

    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "{}")).toEqual(events[0]);

    const html = await (await fetch(`${url}/`)).text();
    expect(html).toContain("GPTBot");
    expect(html).toContain("/pricing");
    expect(html).toContain("Total hits");
  });

  it("enforces the optional token on /v1/probe/check", async () => {
    const { url } = await startCollector("vdc_collector_secret");

    const valid = await fetch(`${url}/v1/probe/check`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ site: "vdc_collector_secret" }),
    });
    expect(valid.status).toBe(200);
    expect(await valid.json()).toEqual({
      code: "OK",
      message: "Success",
      data: { valid: true },
    });

    const invalid = await fetch(`${url}/v1/probe/check`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ site: "vdc_other" }),
    });
    expect(invalid.status).toBe(404);
    const body = (await invalid.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("NOT_FOUND");
  });

  it("drops writes with a mismatched site as a silent 204", async () => {
    const { url } = await startCollector("vdc_collector_secret");

    const probe = await fetch(`${url}/v1/probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ site: "vdc_other", ua: "GPTBot", path: "/pricing" }),
    });
    expect(probe.status).toBe(204);
    expect(await probe.text()).toBe("");

    const batch = await fetch(`${url}/v1/probe/batch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ site: "vdc_other", events: [{ ua: "GPTBot", path: "/pricing" }] }),
    });
    expect(batch.status).toBe(204);

    expect(await (await fetch(`${url}/api/events`)).json()).toEqual([]);

    const accepted = await fetch(`${url}/v1/probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        site: "vdc_collector_secret",
        ua: "GPTBot",
        path: "/accepted",
      }),
    });
    expect(accepted.status).toBe(204);
    expect(await (await fetch(`${url}/api/events`)).json()).toHaveLength(1);
  });

  it("answers check for any non-empty site when no token is configured", async () => {
    const { url } = await startCollector();

    const response = await fetch(`${url}/v1/probe/check`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ site: "vdc_any_site" }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { valid: true } });
  });
});
