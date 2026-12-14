// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  parseCliArgs,
  runCi,
  runInit,
  type CiOptions,
  type CliIO,
  type InitOptions,
} from "@visdenda/agent-watch/cli";

const TMP_ROOT = tmpdir();
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const makeRoot = async (): Promise<string> => {
  const root = await mkdtemp(join(TMP_ROOT, "agent-watch-ci-"));
  roots.push(root);
  return root;
};

const writeText = async (root: string, name: string, content: string): Promise<void> => {
  const target = join(root, name);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
};

const writeJson = async (root: string, name: string, value: unknown): Promise<void> => {
  await writeText(root, name, `${JSON.stringify(value, null, 2)}\n`);
};

const capture = (overrides: Partial<CliIO> = {}) => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io: CliIO = {
    stdout: (text) => stdout.push(text),
    stderr: (text) => stderr.push(text),
    env: {},
    isTTY: false,
    cwd: TMP_ROOT,
    fetch: globalThis.fetch,
    random: () => 0.5,
    confirm: async () => false,
    ...overrides,
  };
  return { io, stdout: () => stdout.join(""), stderr: () => stderr.join("") };
};

const initOptions = (root: string): InitOptions => ({
  cwd: root,
  yes: true,
  dryRun: false,
  force: false,
  json: false,
  verbose: false,
});

const wiredProject = async (): Promise<string> => {
  const root = await makeRoot();
  await writeJson(root, "package.json", { dependencies: { astro: "5.0.0" } });
  expect(await runInit(initOptions(root), capture().io)).toBe(0);
  return root;
};

const ciOptions = (root: string, overrides: Partial<CiOptions> = {}): CiOptions => ({
  cwd: root,
  token: "vdc_ci_token",
  endpoint: "https://collector.test",
  url: "https://example.com/",
  ua: "GPTBot/1.1",
  verify: true,
  timeoutMs: 100,
  json: false,
  verbose: false,
  ...overrides,
});

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const collectorFetch = (events: unknown[], calls: string[] = []): typeof fetch =>
  (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url === "https://collector.test/v1/probe/check") {
      return jsonResponse({ data: { valid: true } });
    }
    if (url === "https://example.com/") {
      return new Response("<html>ok</html>", { status: 200 });
    }
    if (url === "https://collector.test/api/events") {
      return jsonResponse(events);
    }
    return jsonResponse({});
  }) as typeof fetch;

describe("agent-watch ci arguments", () => {
  it("requires --url, --token and --endpoint", () => {
    expect(() => parseCliArgs(["ci"])).toThrow(/--url, --token, --endpoint/);
    expect(() =>
      parseCliArgs(["ci", "--url", "https://example.com/", "--endpoint", "https://collector.test"]),
    ).toThrow(/--token/);
    expect(() => parseCliArgs(["ci", "--url", "https://example.com/", "--token", "vdc_x"])).toThrow(
      /--endpoint/,
    );
    expect(() => parseCliArgs(["ci", "--token", "vdc_x", "--endpoint", "https://c.test"])).toThrow(
      /--url/,
    );
  });

  it("forces verify on and keeps the explicit values", () => {
    const parsed = parseCliArgs([
      "ci",
      "--url",
      "https://example.com/pricing",
      "--token",
      "vdc_x",
      "--endpoint",
      "https://collector.test",
      "--ua",
      "ClaudeBot/1.0",
      "--timeout",
      "5000",
      "--json",
      "--cwd",
      "app",
    ]);

    expect(parsed.command).toBe("ci");
    expect(parsed.ci).toMatchObject({
      cwd: "app",
      token: "vdc_x",
      endpoint: "https://collector.test",
      url: "https://example.com/pricing",
      ua: "ClaudeBot/1.0",
      verify: true,
      timeoutMs: 5000,
      json: true,
    });
  });

  it("rejects relative URLs and out-of-range timeouts", () => {
    expect(() => parseCliArgs(["ci", "--url", "example.com"])).toThrow(/--url/);
    expect(() =>
      parseCliArgs([
        "ci",
        "--url",
        "https://example.com/",
        "--token",
        "vdc_x",
        "--endpoint",
        "https://collector.test",
        "--timeout",
        "10",
      ]),
    ).toThrow(/between 50 and 30000/);
  });
});

describe("agent-watch ci", () => {
  it("passes with a fake self-hosted collector", async () => {
    const root = await wiredProject();
    const calls: string[] = [];
    const { io, stdout } = capture({
      fetch: collectorFetch(
        [{ site: "vdc_ci_token", ua: "GPTBot/1.1", agent: "GPTBot", path: "/" }],
        calls,
      ),
    });

    const code = await runCi(ciOptions(root, { json: true }), io);

    expect(code).toBe(0);
    const payload = JSON.parse(stdout());
    expect(payload.ok).toBe(true);
    expect(payload.checks).toContainEqual({
      name: "delivery",
      status: "pass",
      detail: "event observed in GET /api/events (GPTBot/1.1)",
    });
    expect(calls).toContain("https://example.com/");
  });

  it("fails when no matching event arrives before the timeout", async () => {
    const root = await wiredProject();
    const { io, stdout, stderr } = capture({
      fetch: collectorFetch([{ site: "vdc_other", ua: "GPTBot/1.1", agent: "GPTBot" }]),
    });

    const code = await runCi(ciOptions(root, { timeoutMs: 60 }), io);

    expect(code).toBe(1);
    expect(stdout()).toContain("✗ delivery: no matching event in 60ms");
    expect(stdout()).not.toContain("vdc_ci_token");
    expect(stderr()).not.toContain("vdc_ci_token");
  });

  it("exits 2 without the three required flags and never calls fetch", async () => {
    const root = await wiredProject();
    let called = false;
    const { io, stderr } = capture({
      env: { VISDENDA_TOKEN: "vdc_env", VISDENDA_ENDPOINT: "https://collector.test" },
      fetch: (async () => {
        called = true;
        return jsonResponse({});
      }) as typeof fetch,
    });

    const code = await runCi(ciOptions(root, { token: undefined }), io);

    expect(code).toBe(2);
    expect(stderr()).toContain("--token");
    expect(called).toBe(false);
  });

  it("does not take the token or endpoint from the environment", async () => {
    const root = await wiredProject();
    const { io, stderr } = capture({
      env: {
        VISDENDA_TOKEN: "vdc_env",
        VISDENDA_ENDPOINT: "https://collector.test",
      },
      fetch: collectorFetch([]),
    });

    const code = await runCi(ciOptions(root, { token: undefined, endpoint: undefined }), io);

    expect(code).toBe(2);
    expect(stderr()).toContain("--token, --endpoint");
  });
});
