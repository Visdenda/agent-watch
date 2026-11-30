import { describe, expect, it } from "vitest";

import { createAgentWatch } from "@visdenda/agent-watch";

/**
 * 「跳过浏览器导航」路径的行为断言（配套 bench/probe-navigation.mjs，不测时间）。
 *
 * 基准脚本只能在开发者机器上跑；CI 里用这里的 stub 计数器证明同一件事：
 * 默认 `skipBrowserNavigations: true` 时，浏览器文档导航不产生任何 fetch、
 * 不进入批量缓冲、显式关闭时才上报。这样 bench 的时间阈值抖动不会影响单测，
 * 而「快路径真的没做 I/O」始终有回归保护。
 */

type Call = { url: string; init: RequestInit | undefined };

const countingFetch = (): { calls: Call[]; fetch: typeof fetch } => {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  return { calls, fetch: fetchImpl };
};

const navigationHeaders: Record<string, string> = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
  "sec-fetch-mode": "navigate",
  "sec-fetch-dest": "document",
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
};

const navigationRequest = (path = "/docs/quickstart"): Request =>
  new Request(`https://example.com${path}`, { headers: navigationHeaders });

describe("probe skipBrowserNavigations fast path", () => {
  it("performs zero fetch calls for repeated document navigations (plain object and Headers)", async () => {
    const { calls, fetch } = countingFetch();
    const watch = createAgentWatch({ token: "vdc_bench", fetch });

    for (let index = 0; index < 100; index++) {
      watch.probe({ ua: navigationHeaders["user-agent"], headers: { ...navigationHeaders } });
      watch.probe({ ua: navigationHeaders["user-agent"], headers: new Headers(navigationHeaders) });
    }
    await watch.flush();

    expect(calls).toHaveLength(0);
  });

  it("performs zero fetch calls through fromRequest and wrapFetch", async () => {
    const { calls, fetch } = countingFetch();
    const watch = createAgentWatch({ token: "vdc_bench", fetch });

    watch.fromRequest(navigationRequest());
    const wrapped = watch.wrapFetch(
      async (_request: Request) => new Response("ok", { status: 200 }),
    );
    const response = await wrapped(navigationRequest("/docs/mcp"));
    await watch.flush();

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(0);
  });

  it("does not enqueue skipped navigations into the batch buffer", async () => {
    const { calls, fetch } = countingFetch();
    const watch = createAgentWatch({
      token: "vdc_bench",
      batch: { maxEvents: 2, flushMs: 50 },
      fetch,
    });

    for (let index = 0; index < 10; index++) {
      watch.probe({ ua: navigationHeaders["user-agent"], headers: navigationHeaders });
    }
    await watch.flush();

    expect(calls).toHaveLength(0);
  });

  it("control: the same navigation reports once when skipBrowserNavigations is false", async () => {
    const { calls, fetch } = countingFetch();
    const watch = createAgentWatch({
      token: "vdc_bench",
      skipBrowserNavigations: false,
      fetch,
    });

    watch.probe({ ua: navigationHeaders["user-agent"], headers: navigationHeaders });
    await watch.flush();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://visdenda.com/v1/probe");
    expect(JSON.parse(String(calls[0]?.init?.body))).toMatchObject({
      v: 2,
      site: "vdc_bench",
      path: "/",
    });
  });

  it("control: a non-navigation request on the same headers still reports", async () => {
    const { calls, fetch } = countingFetch();
    const watch = createAgentWatch({ token: "vdc_bench", fetch });

    watch.probe({
      ua: "GPTBot/1.2",
      headers: { ...navigationHeaders, accept: "*/*" },
    });
    await watch.flush();

    expect(calls).toHaveLength(1);
  });
});
