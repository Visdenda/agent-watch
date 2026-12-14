// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  runDoctor,
  runInit,
  type CliIO,
  type DoctorOptions,
  type InitOptions,
} from "@visdenda/agent-watch/cli";

const TMP_ROOT = tmpdir();
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const makeRoot = async (): Promise<string> => {
  const root = await mkdtemp(join(TMP_ROOT, "agent-watch-doctor-"));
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

/** 用 init 写一个真实接线的 Astro 工程，doctor 只读重算计划应得到 unchanged。 */
const wiredProject = async (): Promise<string> => {
  const root = await makeRoot();
  await writeJson(root, "package.json", { dependencies: { astro: "5.0.0" } });
  const code = await runInit(initOptions(root), capture().io);
  expect(code).toBe(0);
  return root;
};

const doctorOptions = (root: string, overrides: Partial<DoctorOptions> = {}): DoctorOptions => ({
  cwd: root,
  token: "vdc_test_token",
  endpoint: "https://collector.test",
  verify: false,
  json: false,
  verbose: false,
  ...overrides,
});

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

type CapturedCall = { url: string; init: RequestInit | undefined };

const fakeFetch = (
  calls: CapturedCall[],
  routes: (url: string, init?: RequestInit) => Response | Promise<Response>,
): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return routes(url, init);
  }) as typeof fetch;

const checkRoutes =
  (events: () => Response = () => jsonResponse({ data: { valid: true } })) =>
  (url: string): Response => {
    if (url.endsWith("/v1/probe/check")) return events();
    if (url.endsWith("/api/events")) return jsonResponse([]);
    return jsonResponse({});
  };

describe("agent-watch doctor", () => {
  it("passes on a wired project with a valid token and reachable collector", async () => {
    const root = await wiredProject();
    const calls: CapturedCall[] = [];
    const { io, stdout, stderr } = capture({
      fetch: fakeFetch(calls, checkRoutes()),
    });

    const code = await runDoctor(doctorOptions(root), io);

    expect(code).toBe(0);
    const text = stdout();
    expect(text).toContain("✓ project: wired (astro)");
    expect(text).toContain("✓ token: present");
    expect(text).toContain("✓ endpoint: https://collector.test");
    expect(text).toContain("✓ check: token accepted; the site is verified");
    expect(text).not.toContain("vdc_test_token");
    expect(stderr()).toBe("");
    expect(calls.some((call) => call.url.endsWith("/v1/probe/check"))).toBe(true);
  });

  it("exits 2 when the token is missing and never calls fetch", async () => {
    const root = await wiredProject();
    const calls: CapturedCall[] = [];
    const { io, stdout } = capture({ fetch: fakeFetch(calls, checkRoutes()) });

    const code = await runDoctor(doctorOptions(root, { token: undefined }), io);

    expect(code).toBe(2);
    expect(stdout()).toContain("✗ token: missing");
    expect(stdout()).toContain("VISDENDA_TOKEN");
    expect(calls).toEqual([]);
  });

  it("exits 2 for an endpoint that is not an absolute http(s) URL", async () => {
    const root = await wiredProject();
    const calls: CapturedCall[] = [];
    const { io, stdout } = capture({ fetch: fakeFetch(calls, checkRoutes()) });

    const code = await runDoctor(doctorOptions(root, { endpoint: "collector.test" }), io);

    expect(code).toBe(2);
    expect(stdout()).toContain("✗ endpoint: invalid endpoint");
    expect(calls).toEqual([]);
  });

  it("exits 1 when the collector rejects the token", async () => {
    const root = await wiredProject();
    const calls: CapturedCall[] = [];
    const { io, stdout, stderr } = capture({
      fetch: fakeFetch(calls, () => new Response("{}", { status: 404 })),
    });

    const code = await runDoctor(doctorOptions(root), io);

    expect(code).toBe(1);
    expect(stdout()).toContain("✗ check: token rejected");
    expect(stdout()).not.toContain("vdc_test_token");
    expect(stderr()).not.toContain("vdc_test_token");
  });

  it("exits 3 when the collector cannot be reached", async () => {
    const root = await wiredProject();
    const { io, stdout } = capture({
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch,
    });

    const code = await runDoctor(doctorOptions(root), io);

    expect(code).toBe(3);
    expect(stdout()).toContain("✗ check: could not reach the collector");
  });

  it("prints one JSON document with the checks", async () => {
    const root = await wiredProject();
    const { io, stdout } = capture({
      fetch: fakeFetch([], checkRoutes()),
    });

    const code = await runDoctor(doctorOptions(root, { json: true }), io);

    expect(code).toBe(0);
    const payload = JSON.parse(stdout());
    expect(payload.ok).toBe(true);
    expect(payload.checks.map((check: { name: string }) => check.name)).toEqual([
      "project",
      "token",
      "endpoint",
      "check",
    ]);
    expect(payload.checks[0]).toEqual({
      name: "project",
      status: "pass",
      detail: "wired (astro)",
    });
    expect(stdout().trim().split("\n")).toHaveLength(1);
  });

  it("reports delivery as unverifiable against the hosted collector", async () => {
    const root = await wiredProject();
    const calls: CapturedCall[] = [];
    const { io, stdout } = capture({
      fetch: fakeFetch(calls, (url) => {
        if (url === "https://visdenda.com/v1/probe/check") {
          return jsonResponse({ data: { valid: true } });
        }
        if (url === "https://example.com/") {
          return new Response("<html>ok</html>", { status: 200 });
        }
        if (url === "https://visdenda.com/api/events") {
          return new Response("{}", { status: 404 });
        }
        return jsonResponse({});
      }),
    });

    const code = await runDoctor(
      doctorOptions(root, {
        endpoint: undefined,
        verify: true,
        url: "https://example.com/",
      }),
      io,
    );

    expect(code).toBe(1);
    expect(stdout()).toContain("✗ delivery: unverifiable (hosted collector has no read-back)");
    expect(calls.map((call) => call.url)).toContain("https://example.com/");
  });

  it("passes delivery against a self-hosted collector with an event read-back", async () => {
    const root = await wiredProject();
    const ua = "GPTBot/1.1";
    const calls: CapturedCall[] = [];
    const { io, stdout } = capture({
      fetch: fakeFetch(calls, (url) => {
        if (url === "https://collector.test/v1/probe/check") {
          return jsonResponse({ data: { valid: true } });
        }
        if (url === "https://example.com/pricing") {
          return new Response("<html>pricing</html>", { status: 200 });
        }
        if (url === "https://collector.test/api/events") {
          return jsonResponse([
            { site: "vdc_other", ua, agent: "GPTBot", path: "/" },
            { site: "vdc_test_token", ua, agent: "GPTBot", path: "/pricing" },
          ]);
        }
        return jsonResponse({});
      }),
    });

    const code = await runDoctor(
      doctorOptions(root, {
        verify: true,
        url: "https://example.com/pricing",
        ua,
      }),
      io,
    );

    expect(code).toBe(0);
    expect(stdout()).toContain("✓ delivery: event observed in GET /api/events (GPTBot/1.1)");
    const target = calls.find((call) => call.url === "https://example.com/pricing");
    expect(target?.init?.headers).toMatchObject({
      "User-Agent": ua,
      Accept: "text/html",
    });
  });

  it("does not print the token in human or JSON output", async () => {
    const root = await wiredProject();
    const token = "vdc_secret_should_not_leak";
    const { io, stdout, stderr } = capture({
      fetch: fakeFetch([], checkRoutes()),
    });

    await runDoctor(doctorOptions(root, { token, json: true, verbose: true }), io);

    expect(stdout()).not.toContain(token);
    expect(stderr()).not.toContain(token);
  });
});
