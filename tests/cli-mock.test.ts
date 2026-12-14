import { describe, expect, it, vi } from "vitest";

import {
  decodeUa,
  loadCrawlerDecoder,
  runMock,
  startMockServer,
  UsageError,
  type CliIO,
  type MockEvent,
  type MockOptions,
  type MockServer,
  type MockServerOptions,
} from "@visdenda/agent-watch/cli";

/**
 * 目录包对 agent-watch 是可选运行期依赖（不写进 package.json），测试里用 mock 顶替；
 * 真实匹配逻辑由 @visdenda/ai-crawler-directory 自己的测试覆盖。
 */
const crawlerModule = vi.hoisted(() => {
  const matchCrawlerEntry = (userAgent: string): { agent: string; category: string } | null => {
    if (userAgent.includes("ThrowBot")) throw new Error("matcher exploded");
    return userAgent.includes("GPTBot") ? { agent: "GPTBot", category: "answer-fetch" } : null;
  };
  return { matchCrawlerEntry };
});

vi.mock("@visdenda/ai-crawler-directory", () => crawlerModule);

const ioWith = (overrides: Partial<CliIO> = {}): { io: CliIO } => {
  const io: CliIO = {
    stdout: () => {},
    stderr: () => {},
    env: {},
    isTTY: false,
    cwd: process.cwd(),
    fetch,
    random: () => 0.5,
    confirm: async () => false,
    ...overrides,
  };
  return { io };
};

/** 每个用例都走 finally close：mock server 的 keep-alive 连接不能把测试挂住。 */
const withServer = async (
  options: Partial<MockServerOptions>,
  run: (server: MockServer, events: MockEvent[]) => Promise<void>,
): Promise<void> => {
  const events: MockEvent[] = [];
  const server = await startMockServer({
    host: "127.0.0.1",
    port: 0,
    onEvent: (event) => events.push(event),
    ...options,
  });
  try {
    await run(server, events);
  } finally {
    await server.close();
  }
};

const post = (url: string, body: unknown): Promise<Response> =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

/** JSON 模式逐行 parse：listening / event / check 各占一行。 */
const stdoutLines = (stdout: string[]): Array<Record<string, unknown>> =>
  stdout
    .join("")
    .trim()
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe("agent-watch mock server", () => {
  it("binds port 0, answers 204 and emits one probe event", async () => {
    await withServer({}, async (server, events) => {
      expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(new URL(server.url).port).not.toBe("0");

      const payload = {
        v: 2,
        site: "vdc_mock",
        ua: "GPTBot/1.2",
        path: "/pricing",
        status: 200,
      };
      const response = await post(`${server.url}/v1/probe`, payload);

      expect(response.status).toBe(204);
      expect(await response.text()).toBe("");
      await server.done;

      expect(events).toHaveLength(1);
      expect(events[0]?.type).toBe("probe");
      expect(events[0]?.payload).toEqual(payload);
      expect(Number.isNaN(Date.parse(events[0]?.receivedAt ?? ""))).toBe(false);
    });
  });

  it("rejects a probe payload without site or ua", async () => {
    await withServer({}, async (server, events) => {
      expect((await post(`${server.url}/v1/probe`, { site: "vdc_mock" })).status).toBe(400);
      expect((await post(`${server.url}/v1/probe`, { ua: "GPTBot" })).status).toBe(400);
      expect((await post(`${server.url}/v1/probe`, { site: "   ", ua: "GPTBot" })).status).toBe(
        400,
      );
      expect(events).toEqual([]);
    });
  });

  it("answers 404 for a mismatched probe token without emitting", async () => {
    await withServer({ token: "vdc_expected" }, async (server, events) => {
      const response = await post(`${server.url}/v1/probe`, {
        site: "vdc_other",
        ua: "GPTBot",
        path: "/",
      });

      expect(response.status).toBe(404);
      expect(events).toEqual([]);
    });
  });

  it("emits one batch event per contained event and resolves done once", async () => {
    await withServer({ token: "vdc_batch" }, async (server, events) => {
      const batch = [
        { v: 2, site: "vdc_batch", ua: "A", path: "/" },
        { v: 2, site: "vdc_batch", ua: "B", path: "/x" },
      ];
      const response = await post(`${server.url}/v1/probe/batch`, {
        site: "vdc_batch",
        events: batch,
      });

      expect(response.status).toBe(204);
      await server.done;

      expect(events).toHaveLength(2);
      expect(events.map((event) => event.type)).toEqual(["batch", "batch"]);
      expect(events.map((event) => event.payload)).toEqual(batch);
    });
  });

  it("rejects an empty or oversized batch", async () => {
    await withServer({}, async (server) => {
      expect(
        (await post(`${server.url}/v1/probe/batch`, { site: "vdc_mock", events: [] })).status,
      ).toBe(400);

      const events = Array.from({ length: 51 }, (_, index) => ({
        ua: `bot-${index}`,
        path: "/",
      }));
      expect(
        (await post(`${server.url}/v1/probe/batch`, { site: "vdc_mock", events })).status,
      ).toBe(400);
    });
  });

  it("answers the real envelope for a valid check and 404 for a wrong token", async () => {
    const checks: Array<{ valid: boolean; site: string }> = [];
    await withServer(
      { token: "vdc_ok", onCheck: (valid, site) => checks.push({ valid, site }) },
      async (server) => {
        const accepted = await post(`${server.url}/v1/probe/check`, { site: "vdc_ok" });

        expect(accepted.status).toBe(200);
        expect(accepted.headers.get("content-type")).toBe("application/json");
        expect(await accepted.json()).toEqual({
          code: "OK",
          message: "Success",
          data: { valid: true },
        });

        const rejected = await post(`${server.url}/v1/probe/check`, { site: "vdc_wrong" });

        expect(rejected.status).toBe(404);
        expect(checks).toEqual([
          { valid: true, site: "vdc_ok" },
          { valid: false, site: "vdc_wrong" },
        ]);

        // check 不是报告：done 只由 probe/batch 点亮。
        const state = await Promise.race<"resolved" | "pending">([
          server.done.then(() => "resolved"),
          new Promise<"pending">((resolve) => {
            setTimeout(() => resolve("pending"), 30);
          }),
        ]);
        expect(state).toBe("pending");
      },
    );
  });

  it("accepts any non-empty site when no token is configured", async () => {
    await withServer({}, async (server) => {
      const response = await post(`${server.url}/v1/probe/check`, { site: "anything" });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        code: "OK",
        message: "Success",
        data: { valid: true },
      });
    });
  });

  it("requires a non-empty site on check", async () => {
    await withServer({}, async (server) => {
      expect((await post(`${server.url}/v1/probe/check`, {})).status).toBe(400);
      expect((await post(`${server.url}/v1/probe/check`, { site: "  " })).status).toBe(400);
    });
  });

  it("serves /health and 404s everything else", async () => {
    await withServer({}, async (server) => {
      const health = await fetch(`${server.url}/health`);

      expect(health.status).toBe(200);
      expect(await health.text()).toBe("ok");
      expect((await fetch(`${server.url}/nope`)).status).toBe(404);
      expect((await fetch(`${server.url}/v1/probe`)).status).toBe(404);
    });
  });

  it("answers 400 for invalid JSON", async () => {
    await withServer({}, async (server, events) => {
      const response = await post(`${server.url}/v1/probe`, "{not json");

      expect(response.status).toBe(400);
      expect(events).toEqual([]);
    });
  });

  it("answers 413 for a body over 64 KiB", async () => {
    await withServer({}, async (server, events) => {
      const response = await post(`${server.url}/v1/probe`, {
        site: "vdc_mock",
        ua: "x".repeat(70 * 1024),
        path: "/",
      });

      expect(response.status).toBe(413);
      expect(events).toEqual([]);
    });
  });
});

describe("agent-watch runMock", () => {
  /** 启动 `--once` server，等 listening 行拿到端口后再发请求。 */
  const runMockOnce = async (
    overrides: Partial<MockOptions> = {},
  ): Promise<{
    url: string;
    run: Promise<number>;
    stdout: string[];
    stderr: string[];
  }> => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    let resolveUrl!: (url: string) => void;
    const listening = new Promise<string>((resolve) => {
      resolveUrl = resolve;
    });
    const { io } = ioWith({
      stdout: (text) => {
        stdout.push(text);
        // 人类模式是 "Listening on URL"，--json 模式是 {"type":"listening","url":...}。
        const match =
          /Listening on (http:\/\/\S+)/.exec(text) ?? /"url":"(http:\/\/[^"]+)"/.exec(text);
        if (match?.[1]) resolveUrl(match[1]);
      },
      stderr: (text) => stderr.push(text),
    });
    const options: MockOptions = {
      host: "127.0.0.1",
      port: 0,
      json: false,
      once: true,
      quiet: false,
      verbose: false,
      allowRemote: false,
      explain: false,
      ...overrides,
    };
    const run = runMock(options, io);
    return { url: await listening, run, stdout, stderr };
  };

  it("prints path, status and neg in the human event line", async () => {
    const { url, run, stdout } = await runMockOnce();

    await post(`${url}/v1/probe`, {
      site: "vdc_mock",
      ua: "GPTBot",
      path: "/pricing",
      status: 200,
      neg: "markdown",
    });

    await expect(run).resolves.toBe(0);
    expect(stdout.join("")).toContain("/pricing  200  neg=markdown  GPTBot");
  });

  it("prints the decoded agent and category with --explain", async () => {
    const { url, run, stdout, stderr } = await runMockOnce({ explain: true });

    await post(`${url}/v1/probe`, {
      site: "vdc_mock",
      ua: "GPTBot/1.2",
      path: "/pricing",
      status: 404,
      neg: "html",
    });

    await expect(run).resolves.toBe(0);
    expect(stdout.join("")).toContain("GPTBot (answer-fetch)  /pricing  404  neg=html");
    // 模块可用时不打安装提示。
    expect(stderr.join("")).not.toContain("Install @visdenda/ai-crawler-directory");
  });

  it("adds agent and category to the JSON event with --explain", async () => {
    const { url, run, stdout } = await runMockOnce({ explain: true, json: true });

    await post(`${url}/v1/probe`, {
      site: "vdc_mock",
      ua: "GPTBot/1.2",
      path: "/pricing",
      status: 404,
    });

    await expect(run).resolves.toBe(0);
    const event = stdoutLines(stdout).find((line) => line.type === "event");
    expect(event).toMatchObject({
      type: "event",
      kind: "probe",
      agent: "GPTBot",
      category: "answer-fetch",
      payload: { ua: "GPTBot/1.2", path: "/pricing" },
    });
  });

  it("falls back to the raw UA when --explain finds no crawler", async () => {
    const { url, run, stdout } = await runMockOnce({ explain: true, json: true });

    await post(`${url}/v1/probe`, {
      site: "vdc_mock",
      ua: "MysteryBot/9",
      path: "/",
      status: 200,
    });

    await expect(run).resolves.toBe(0);
    const event = stdoutLines(stdout).find((line) => line.type === "event");
    expect(event).toBeDefined();
    expect(event).not.toHaveProperty("agent");
    expect(event).not.toHaveProperty("category");
    expect(event?.payload).toMatchObject({ ua: "MysteryBot/9" });
  });

  it("does not crash when the crawler matcher throws", async () => {
    const { url, run, stdout } = await runMockOnce({ explain: true });

    await post(`${url}/v1/probe`, {
      site: "vdc_mock",
      ua: "ThrowBot/1.0",
      path: "/",
      status: 200,
    });

    await expect(run).resolves.toBe(0);
    expect(stdout.join("")).toContain("/  200  ThrowBot/1.0");
  });

  it("prints the full redacted payload with --verbose", async () => {
    const { url, run, stderr } = await runMockOnce({ verbose: true });

    await post(`${url}/v1/probe`, {
      site: "vdc_secret_value",
      ua: "ClaudeBot",
      path: "/docs",
      status: 304,
      neg: "html",
      ref: "https://example.com/guide",
    });

    await expect(run).resolves.toBe(0);
    const output = stderr.join("");
    expect(output).toContain('"status":304');
    expect(output).toContain('"neg":"html"');
    expect(output).toContain('"ref":"https://example.com/guide"');
    expect(output).toContain('"site":"vdc_…"');
    expect(output).not.toContain("vdc_secret_value");
  });

  it("refuses a non-loopback host without --allow-remote", async () => {
    const { io } = ioWith();
    const options: MockOptions = {
      host: "0.0.0.0",
      port: 0,
      json: false,
      once: true,
      quiet: true,
      verbose: false,
      allowRemote: false,
      explain: false,
    };

    const error: unknown = await runMock(options, io).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UsageError);
    expect((error as Error).message).toContain("0.0.0.0");
    expect((error as Error).message).toContain("no authentication");
    expect((error as Error).message).toContain("--allow-remote");
  });
});

describe("agent-watch crawler decoder", () => {
  it("decodes agent and category through an injected importer", async () => {
    const decoder = await loadCrawlerDecoder(async () => ({
      matchCrawlerEntry: () => ({ agent: "GPTBot", category: "answer-fetch", provider: "OpenAI" }),
    }));

    expect(decodeUa(decoder, "GPTBot/1.2")).toEqual({
      agent: "GPTBot",
      category: "answer-fetch",
    });
  });

  it("returns null when the module is missing or has no matcher", async () => {
    const missing = await loadCrawlerDecoder(async () => {
      throw Object.assign(new Error("Cannot find package"), { code: "ERR_MODULE_NOT_FOUND" });
    });
    expect(missing).toBeNull();
    expect(decodeUa(missing, "GPTBot/1.2")).toBeNull();
    expect(decodeUa(null, "GPTBot/1.2")).toBeNull();

    expect(await loadCrawlerDecoder(async () => ({ somethingElse: true }))).toBeNull();
    expect(await loadCrawlerDecoder(async () => ({ matchCrawlerEntry: "nope" }))).toBeNull();
  });

  it("normalizes the entry shape and swallows matcher errors", async () => {
    const shaped = await loadCrawlerDecoder(async () => ({
      matchCrawlerEntry: () => ({ agent: "GPTBot", category: "answer-fetch", extra: 1 }),
    }));
    expect(decodeUa(shaped, "GPTBot/1.2")).toEqual({ agent: "GPTBot", category: "answer-fetch" });

    const incomplete = await loadCrawlerDecoder(async () => ({
      matchCrawlerEntry: () => ({ agent: "GPTBot" }),
    }));
    expect(decodeUa(incomplete, "GPTBot/1.2")).toBeNull();

    const throwing = await loadCrawlerDecoder(async () => ({
      matchCrawlerEntry: () => {
        throw new Error("matcher exploded");
      },
    }));
    expect(decodeUa(throwing, "GPTBot/1.2")).toBeNull();
  });
});
