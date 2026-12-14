import { describe, expect, it } from "vitest";

import {
  runExplain,
  runReport,
  type CliIO,
  type ExplainOptions,
  type ReportOptions,
} from "@visdenda/agent-watch/cli";

const SITE = "example.com";
const API_KEY = "vdr_test_read_key";

/** SiteTrafficAgentsView 的读面替身：只保留命令会读取的字段，外加真实块的外壳。 */
const fixture = () => ({
  siteId: SITE,
  range: { days: 28, from: "2026-11-17", to: "2026-12-14", custom: false },
  previous: { status: "ok", from: "2026-10-20", to: "2026-11-16" },
  updatedAt: { probe: "2026-12-14T06:00:00.000Z", ga4: null },
  truncated: { probe: false },
  crawlers: {
    source: "probe",
    na: false,
    reason: null,
    agents: [
      {
        token: "GPTBot",
        hits: 120,
        lastDay: "2026-12-13",
        originVerdict: "verified",
        originDays: { verified: 28, unverified: 0, notChecked: 0 },
        originEvidence: null,
        firstSeenDay: "2026-11-17",
        avgDurationMs: 42,
        notModifiedRate: 0.1,
        errorStats: null,
        series: [],
        prevHits: 100,
      },
    ],
    pathsNa: false,
    pathTotal: 2,
    topPaths: [
      { path: "/offline-fallback", hits: 11 },
      { path: "/pricing", hits: 4 },
    ],
    byCountry: [],
    byColo: [],
    markdownShare: 0.2,
    overflowHits: 0,
    budget: null,
  },
  answer: {
    na: false,
    reason: null,
    total: 503,
    prevTotal: 710,
    deltaPct: -29.2,
    source: "probe",
    series: [],
  },
  demand: {
    na: false,
    reason: null,
    total: 36,
    prevTotal: 1,
    deltaPct: 3500,
    series: [],
    seriesByKind: { contentGap: [], blocked: [], error: [] },
    rows: [
      {
        path: "/offline-fallback",
        agent: "ClaudeBot",
        hits: 11,
        kind: "content-gap",
        lastSeen: "2026-12-13",
        impressions: 120,
        clicks: 3,
      },
    ],
    agents: [],
    scanner: { total: 0, rows: [] },
    robotsViolations: [{ agent: "ClaudeBot", violations: 3 }],
    robotsNa: false,
  },
  machine: {
    na: true,
    reason: "no data",
    total: 0,
    rows: [],
    agents: [],
    paths: [],
    series: [],
  },
  referrals: {
    na: true,
    reason: "no data",
    total: 0,
    prevTotal: 0,
    deltaPct: null,
    source: "probe",
    claimedTotal: 0,
    unclassifiedTotal: 0,
    byHost: [],
    claimedByHost: [],
    series: [],
  },
});

/** referrals 读面：referrer-observed / UTM-only / 历史 unknown 三档。 */
const referralsFixture = (overrides: Record<string, unknown> = {}) => ({
  na: false,
  reason: null,
  total: 5,
  prevTotal: 4,
  deltaPct: 25,
  source: "probe",
  claimedTotal: 2,
  unclassifiedTotal: 1,
  byHost: [{ host: "chatgpt.com", hits: 5 }],
  claimedByHost: [{ host: "chatgpt.com", hits: 2 }],
  series: [{ day: "2026-12-13", hits: 5 }],
  ...overrides,
});

/** 2026-12-14 起的顶层结论块；base fixture 没有它，等价于旧后端。 */
const aiAccessFixture = () => ({
  summary: { hits: 120, unserved: 36, unservedPct: 0.3 },
  nextActions: [
    {
      kind: "fix_crawler_error",
      path: "/checkout",
      hits: 12,
      agents: ["GPTBot", "ClaudeBot", "PerplexityBot", "OAI-SearchBot"],
      lastSeen: "2026-12-13",
      samples: null,
    },
    {
      kind: "unblock_crawler",
      path: "/pricing",
      hits: 1,
      agents: ["GPTBot"],
      lastSeen: "2026-12-12",
      samples: null,
    },
    {
      kind: "create_or_redirect_page",
      path: "/docs/missing",
      hits: 1,
      agents: [],
      lastSeen: null,
      samples: null,
    },
  ],
});

const envelope = (data: unknown = fixture()): string =>
  JSON.stringify({ code: "OK", message: "Success", data });

type CapturedCall = { url: string; init: RequestInit | undefined };

const fakeFetch = (calls: CapturedCall[], status: number, body: string): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(body, {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

const failingFetch = (error: unknown): typeof fetch =>
  (async () => {
    throw error;
  }) as unknown as typeof fetch;

const ioWith = (overrides: Partial<CliIO> = {}) => {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIO = {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    env: { VISDENDA_API_KEY: API_KEY, VISDENDA_SITE: SITE },
    isTTY: false,
    cwd: process.cwd(),
    fetch: fakeFetch([], 200, envelope()),
    random: () => 0.5,
    confirm: async () => false,
    ...overrides,
  };
  return { io, out, err };
};

const reportOptions = (overrides: Partial<ReportOptions> = {}): ReportOptions => ({
  days: 28,
  json: false,
  verbose: false,
  ...overrides,
});

const explainOptions = (overrides: Partial<ExplainOptions> = {}): ExplainOptions => ({
  ...reportOptions(),
  path: "/offline-fallback",
  ...overrides,
});

describe("agent-watch report", () => {
  it("prints the Markdown summary and tables with --verbose", async () => {
    const calls: CapturedCall[] = [];
    const { io, out, err } = ioWith({ fetch: fakeFetch(calls, 200, envelope()) });

    const code = await runReport(reportOptions({ verbose: true }), io);

    expect(code).toBe(0);
    const markdown = out.join("");
    expect(markdown).toContain("# AI traffic — example.com (28d, 2026-11-17..2026-12-14)");
    expect(markdown).toContain("Answer requests: 503 (prev 710, -29.2%)");
    expect(markdown).toContain("Demand signals: 36 (prev 1, 3500%)");
    expect(markdown).toContain("## Demand rows");
    expect(markdown).toContain(
      "- /offline-fallback  11 hits  content-gap  last 2026-12-13  GSC 120 impressions / 3 clicks",
    );
    expect(markdown).toContain("## Crawlers");
    expect(markdown).toContain("- GPTBot  120 hits  probe  verified");
    expect(markdown).toContain("- ClaudeBot  3 violations");
    // --verbose 同时保留端点诊断（stderr），但绝不打印 key。
    expect(err.join("")).toContain("endpoint: https://visdenda.com");
    expect(err.join("")).not.toContain(API_KEY);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "https://visdenda.com/v1/seo/me/sites/example.com/traffic?view=agents&days=28",
    );
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      headers: { Authorization: `Bearer ${API_KEY}`, Accept: "application/json" },
    });
  });

  it("leads with the next actions and hides the per-row tables by default", async () => {
    const data = { ...fixture(), ...aiAccessFixture() };
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope(data)) });

    expect(await runReport(reportOptions(), io)).toBe(0);

    const markdown = out.join("");
    expect(markdown).toContain("## Next actions");
    expect(markdown).toContain(
      "- Fix /checkout — 12 requests failed with a server error (GPTBot, ClaudeBot, PerplexityBot)",
    );
    expect(markdown).not.toContain("OAI-SearchBot");
    expect(markdown).toContain("- Unblock /pricing — 1 request was blocked (GPTBot)");
    expect(markdown).toContain("- Create or redirect /docs/missing — 1 request hit a 404");
    // 顺序即 severity，不在客户端重排。
    const fix = markdown.indexOf("Fix /checkout");
    const unblock = markdown.indexOf("Unblock /pricing");
    const create = markdown.indexOf("Create or redirect /docs/missing");
    expect(fix).toBeGreaterThan(-1);
    expect(unblock).toBeGreaterThan(fix);
    expect(create).toBeGreaterThan(unblock);
    // 结论行之后才是计数，Crawlers 一行来自 summary。
    expect(markdown.indexOf("## Next actions")).toBeLessThan(
      markdown.indexOf("Answer requests: 503"),
    );
    expect(markdown).toContain("Answer requests: 503 (prev 710, -29.2%)");
    expect(markdown).toContain("Demand signals: 36 (prev 1, 3500%)");
    expect(markdown).toContain("Crawlers: 120 requests");
    // 明细表是 --verbose 的事。
    expect(markdown).not.toContain("## Demand rows");
    expect(markdown).not.toContain("## Top paths");
    expect(markdown).not.toContain("## Crawlers");
  });

  it("renders improve_answerability with the sampling denominator", async () => {
    const data = {
      ...fixture(),
      summary: { hits: 9, unserved: 2, unservedPct: 0.22 },
      nextActions: [
        {
          kind: "improve_answerability",
          path: "/guides/start",
          hits: 9,
          agents: ["GPTBot"],
          lastSeen: "2026-12-13",
          samples: 4,
        },
      ],
    };
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope(data)) });

    expect(await runReport(reportOptions(), io)).toBe(0);

    expect(out.join("")).toContain(
      "- Improve /guides/start — fetched 9 times, never cited in 4 sampled answers (GPTBot)",
    );
  });

  it("says no action is needed when the summary has an empty action list", async () => {
    const data = {
      ...fixture(),
      summary: { hits: 0, unserved: 0, unservedPct: null },
      nextActions: [],
    };
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope(data)) });

    expect(await runReport(reportOptions(), io)).toBe(0);

    expect(out.join("")).toContain("No action needed in this window.");
    expect(out.join("")).toContain("Crawlers: 0 requests");
  });

  it("does not turn a missing status source into a clean zero", async () => {
    const base = fixture();
    const data = {
      ...base,
      crawlers: { ...base.crawlers, na: true, reason: "no-probe", agents: [] },
      demand: { ...base.demand, na: true, reason: "no-probe", total: 0, rows: [] },
      summary: { hits: 0, unserved: null, unservedPct: null },
      nextActions: [],
    };
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope(data)) });

    expect(await runReport(reportOptions(), io)).toBe(0);

    const markdown = out.join("");
    expect(markdown).toContain("No next action from the data available.");
    expect(markdown).toContain("Crawlers: na (no-probe)");
    expect(markdown).not.toContain("No action needed in this window.");
    expect(markdown).not.toContain("Crawlers: 0 requests");
  });

  it("keeps reporting against a backend without summary and nextActions", async () => {
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope()) });

    expect(await runReport(reportOptions(), io)).toBe(0);

    expect(out.join("")).toContain("Next actions unavailable (older backend).");
    expect(out.join("")).toContain("Answer requests: 503 (prev 710, -29.2%)");
    expect(out.join("")).not.toContain("Crawlers:");
  });

  it("falls back to env credentials and strips endpoint trailing slashes", async () => {
    const calls: CapturedCall[] = [];
    const { io } = ioWith({
      env: {
        VISDENDA_API_KEY: API_KEY,
        VISDENDA_SITE: SITE,
        VISDENDA_ENDPOINT: "https://collector.example/base///",
      },
      fetch: fakeFetch(calls, 200, envelope()),
    });

    expect(await runReport(reportOptions(), io)).toBe(0);
    expect(calls[0]?.url).toBe(
      "https://collector.example/base/v1/seo/me/sites/example.com/traffic?view=agents&days=28",
    );
  });

  it("lets --endpoint win and encodes the site id", async () => {
    const calls: CapturedCall[] = [];
    const { io } = ioWith({ env: {}, fetch: fakeFetch(calls, 200, envelope()) });

    const code = await runReport(
      reportOptions({
        apiKey: API_KEY,
        site: "site/with space",
        endpoint: "https://collector.example/base/",
      }),
      io,
    );

    expect(code).toBe(0);
    expect(calls[0]?.url).toBe(
      "https://collector.example/base/v1/seo/me/sites/site%2Fwith%20space/traffic?view=agents&days=28",
    );
  });

  it("prints one stable JSON document with only the fields used", async () => {
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope()) });

    expect(await runReport(reportOptions({ json: true }), io)).toBe(0);

    const payload = JSON.parse(out.join(""));
    expect(Object.keys(payload)).toEqual([
      "range",
      "summary",
      "nextActions",
      "answer",
      "demand",
      "crawlers",
      "robotsViolations",
      "citations",
      "referrals",
    ]);
    expect(payload.range).toEqual({ days: 28, from: "2026-11-17", to: "2026-12-14" });
    // 旧后端没有附加块：JSON 仍是稳定形状（null / []），不报错。
    expect(payload.summary).toBeNull();
    expect(payload.nextActions).toEqual([]);
    expect(payload.answer).toEqual({
      total: 503,
      prevTotal: 710,
      deltaPct: -29.2,
      na: false,
      reason: null,
    });
    expect(payload.demand).toEqual({
      total: 36,
      prevTotal: 1,
      deltaPct: 3500,
      na: false,
      reason: null,
      rows: [
        {
          path: "/offline-fallback",
          agent: "ClaudeBot",
          hits: 11,
          kind: "content-gap",
          lastSeen: "2026-12-13",
          impressions: 120,
          clicks: 3,
        },
      ],
    });
    expect(payload.crawlers).toEqual({
      source: "probe",
      na: false,
      reason: null,
      agents: [{ token: "GPTBot", hits: 120, originVerdict: "verified" }],
    });
    expect(payload.robotsViolations).toEqual([{ agent: "ClaudeBot", violations: 3 }]);
    expect(payload.citations).toBeNull();
    // 没带 --with-referrals：不把 referrals 混进默认输出。
    expect(payload.referrals).toBeNull();
  });

  it("adds summary and nextActions to the JSON document", async () => {
    const data = { ...fixture(), ...aiAccessFixture() };
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope(data)) });

    expect(await runReport(reportOptions({ json: true }), io)).toBe(0);

    const payload = JSON.parse(out.join(""));
    expect(payload.summary).toEqual({ hits: 120, unserved: 36, unservedPct: 0.3 });
    expect(payload.nextActions).toEqual(aiAccessFixture().nextActions);
    // additive：原有键仍在。
    expect(payload.answer.total).toBe(503);
    expect(payload.crawlers.agents).toEqual([
      { token: "GPTBot", hits: 120, originVerdict: "verified" },
    ]);
  });

  it("fails soft on an invalid summary or nextActions shape", async () => {
    const data = {
      ...fixture(),
      summary: { hits: "many" },
      nextActions: [{ kind: "delete_everything", path: "/", hits: 1, agents: [] }],
    };
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope(data)) });

    expect(await runReport(reportOptions({ json: true }), io)).toBe(0);

    const payload = JSON.parse(out.join(""));
    expect(payload.summary).toBeNull();
    expect(payload.nextActions).toEqual([]);
  });

  it("prints the referral split only when --with-referrals is set", async () => {
    const data = { ...fixture(), referrals: referralsFixture() };
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope(data)) });

    expect(await runReport(reportOptions({ withReferrals: true }), io)).toBe(0);
    const markdown = out.join("");
    expect(markdown).toContain("## AI referrals");
    expect(markdown).toContain("Referrer-observed: 5 (+25.0% vs prev)");
    expect(markdown).toContain("- chatgpt.com  5");
    expect(markdown).toContain("Claimed via utm_source: 2 (self-declared, not verified)");
    expect(markdown).toContain("Pre-provenance: 1");
    expect(markdown).not.toContain("Referrer-observed: 7");
  });

  it("emits the referral block as JSON with --with-referrals", async () => {
    const data = { ...fixture(), referrals: referralsFixture() };
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope(data)) });

    expect(await runReport(reportOptions({ withReferrals: true, json: true }), io)).toBe(0);
    const payload = JSON.parse(out.join(""));
    expect(payload.referrals).toEqual({
      na: false,
      reason: null,
      total: 5,
      prevTotal: 4,
      deltaPct: 25,
      claimedTotal: 2,
      unclassifiedTotal: 1,
      byHost: [{ host: "chatgpt.com", hits: 5 }],
      claimedByHost: [{ host: "chatgpt.com", hits: 2 }],
    });
  });

  it("reports an unavailable referral block without failing the report", async () => {
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope()) });
    // fixture 的 referrals 是 na（旧后端也可能没有块）：flag 打开时如实说不可用/na。
    expect(await runReport(reportOptions({ withReferrals: true }), io)).toBe(0);
    expect(out.join("")).toContain("## AI referrals");
    expect(out.join("")).toContain("na (no data)");
  });

  it("exits 2 when the API key is missing and never calls fetch", async () => {
    const calls: CapturedCall[] = [];
    const { io, out, err } = ioWith({
      env: { VISDENDA_SITE: SITE },
      fetch: fakeFetch(calls, 200, envelope()),
    });

    expect(await runReport(reportOptions(), io)).toBe(2);

    expect(out).toEqual([]);
    expect(calls).toEqual([]);
    expect(err.join("")).toContain("VISDENDA_API_KEY");
    expect(err.join("")).toContain("--api-key");
  });

  it("exits 2 when the site is missing and never echoes the key", async () => {
    const calls: CapturedCall[] = [];
    const { io, out, err } = ioWith({
      env: { VISDENDA_API_KEY: API_KEY },
      fetch: fakeFetch(calls, 200, envelope()),
    });

    expect(await runReport(reportOptions(), io)).toBe(2);

    expect(out).toEqual([]);
    expect(calls).toEqual([]);
    expect(err.join("")).toContain("VISDENDA_SITE");
    expect(err.join("")).toContain("--site");
    expect(err.join("")).not.toContain(API_KEY);
  });

  it("maps 401, 403 and 404 to exit 1", async () => {
    for (const status of [401, 403, 404]) {
      const { io, out, err } = ioWith({ fetch: fakeFetch([], status, "{}") });

      expect(await runReport(reportOptions(), io)).toBe(1);

      expect(out).toEqual([]);
      expect(err.join("")).toContain(String(status));
      expect(err.join("")).not.toContain(API_KEY);
    }
  });

  it("maps network errors and unexpected statuses to exit 3", async () => {
    const down = ioWith({ fetch: failingFetch(new TypeError("fetch failed")) });
    expect(await runReport(reportOptions(), down.io)).toBe(3);
    expect(down.out).toEqual([]);
    expect(down.err.join("")).toMatch(/network error or timeout/i);

    const serverError = ioWith({ fetch: fakeFetch([], 503, "{}") });
    expect(await runReport(reportOptions(), serverError.io)).toBe(3);
    expect(serverError.out).toEqual([]);
  });

  it("exits 1 when the success envelope is missing or invalid", async () => {
    const missingData = ioWith({
      fetch: fakeFetch([], 200, JSON.stringify({ code: "OK", message: "Success" })),
    });
    expect(await runReport(reportOptions(), missingData.io)).toBe(1);
    expect(missingData.out).toEqual([]);

    const broken = ioWith({ fetch: fakeFetch([], 200, "not json") });
    expect(await runReport(reportOptions(), broken.io)).toBe(1);
    expect(broken.out).toEqual([]);
  });

  it("prints the endpoint and site but never the key with --verbose", async () => {
    const { io, err } = ioWith({ fetch: fakeFetch([], 200, envelope()) });

    expect(await runReport(reportOptions({ verbose: true }), io)).toBe(0);

    expect(err.join("")).toContain("endpoint: https://visdenda.com");
    expect(err.join("")).toContain(`site: ${SITE}`);
    expect(err.join("")).not.toContain(API_KEY);
  });
});

describe("agent-watch explain", () => {
  it("finds demand rows for a path", async () => {
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope()) });

    expect(await runExplain(explainOptions(), io)).toBe(0);

    const text = out.join("");
    expect(text).toContain("/offline-fallback");
    expect(text).toContain("  asked by ClaudeBot: 11 hits, content-gap, last 2026-12-13");
    expect(text).toContain("  GSC: 120 impressions, 3 clicks");
  });

  it("falls back to prefix matches before crawler topPaths", async () => {
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope()) });

    expect(await runExplain(explainOptions({ path: "/offline" }), io)).toBe(0);

    expect(out.join("")).toContain("  asked by ClaudeBot: 11 hits, content-gap");
  });

  it("reports an OK crawler fetch when no demand row matches", async () => {
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope()) });

    expect(await runExplain(explainOptions({ path: "/pricing" }), io)).toBe(0);

    expect(out.join("")).toContain("  fetched OK: 4 hits");
  });

  it("prints no-signal and exits 0 when nothing matches", async () => {
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope()) });

    expect(await runExplain(explainOptions({ path: "/missing" }), io)).toBe(0);

    expect(out.join("")).toBe("No demand signal for /missing in the last 28 days.\n");
  });

  it("prints matched rows and okHits as JSON", async () => {
    const { io, out } = ioWith({ fetch: fakeFetch([], 200, envelope()) });

    expect(await runExplain(explainOptions({ json: true }), io)).toBe(0);

    const payload = JSON.parse(out.join(""));
    expect(payload.path).toBe("/offline-fallback");
    expect(payload.matched).toEqual([
      {
        path: "/offline-fallback",
        agent: "ClaudeBot",
        hits: 11,
        kind: "content-gap",
        lastSeen: "2026-12-13",
        impressions: 120,
        clicks: 3,
      },
    ]);
    expect(payload.okHits).toEqual([]);
  });

  it("exits 2 without credentials and never calls fetch", async () => {
    const calls: CapturedCall[] = [];
    const { io } = ioWith({ env: {}, fetch: fakeFetch(calls, 200, envelope()) });

    expect(await runExplain(explainOptions({ path: "/offline-fallback" }), io)).toBe(2);
    expect(calls).toEqual([]);
  });

  it("maps a rejected key to exit 1 and a network error to exit 3", async () => {
    const rejected = ioWith({ fetch: fakeFetch([], 401, "{}") });
    expect(await runExplain(explainOptions(), rejected.io)).toBe(1);

    const down = ioWith({ fetch: failingFetch(new Error("socket hang up")) });
    expect(await runExplain(explainOptions(), down.io)).toBe(3);
  });
});
