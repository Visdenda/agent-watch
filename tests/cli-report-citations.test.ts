// @vitest-environment node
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

/** SiteTrafficAgentsView 中报告命令会读取的最小形状。 */
const trafficFixture = () => ({
  range: { days: 28, from: "2026-11-17", to: "2026-12-14", custom: false },
  answer: {
    na: false,
    reason: null,
    total: 503,
    prevTotal: 710,
    deltaPct: -29.2,
  },
  demand: {
    na: false,
    reason: null,
    total: 11,
    prevTotal: 1,
    deltaPct: 1000,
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
    robotsViolations: null,
  },
  crawlers: {
    source: "probe",
    na: false,
    reason: null,
    agents: [{ token: "GPTBot", hits: 120, originVerdict: "verified" }],
    topPaths: [
      { path: "/Offline-Fallback/?utm=1", hits: 11 },
      { path: "/pricing", hits: 4 },
    ],
  },
});

const trafficEnvelope = (): string =>
  JSON.stringify({ code: "OK", message: "Success", data: trafficFixture() });

type GeoLedger = {
  pageCount: number;
  answers: number;
  pages: Array<{ url: string; domain: string; ownDomain: boolean; citations: number }>;
};

const geoLedger = (overrides: Partial<GeoLedger> = {}): GeoLedger => ({
  pageCount: 1,
  answers: 4,
  pages: [
    {
      url: "https://example.com/offline-fallback",
      domain: "example.com",
      ownDomain: true,
      citations: 2,
    },
    {
      url: "https://competitor.example/pricing",
      domain: "competitor.example",
      ownDomain: false,
      citations: 9,
    },
  ],
  ...overrides,
});

const geoEnvelope = (overrides: Partial<GeoLedger> = {}): string =>
  JSON.stringify({
    code: "OK",
    message: "Success",
    data: { ledger: geoLedger(overrides) },
  });

type CapturedCall = { url: string; init: RequestInit | undefined };

const jsonResponse = (body: string, status = 200): Response =>
  new Response(body, { status, headers: { "content-type": "application/json" } });

const routedFetch = (
  calls: CapturedCall[],
  options: { geoStatus?: number; geoBody?: string } = {},
): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.includes(`/v1/seo/me/sites/${SITE}/geo?`)) {
      return jsonResponse(options.geoBody ?? geoEnvelope(), options.geoStatus ?? 200);
    }
    if (url.includes(`/v1/seo/me/sites/${SITE}/traffic?`)) {
      return jsonResponse(trafficEnvelope());
    }
    throw new Error(`unexpected fetch: ${url}`);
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
    fetch: routedFetch([]),
    random: () => 0.5,
    confirm: async () => false,
    ...overrides,
  };
  return { io, out, err };
};

const reportOptions = (overrides: Partial<ReportOptions> = {}): ReportOptions => ({
  days: 28,
  withCitations: true,
  json: false,
  verbose: false,
  ...overrides,
});

const explainOptions = (path: string, overrides: Partial<ExplainOptions> = {}): ExplainOptions => ({
  ...reportOptions(),
  path,
  ...overrides,
});

describe("agent-watch report --with-citations", () => {
  it("requests the same window as the traffic report and joins by pathname", async () => {
    const calls: CapturedCall[] = [];
    const { io, out, err } = ioWith({ fetch: routedFetch(calls) });

    const code = await runReport(reportOptions({ verbose: true }), io);

    expect(code).toBe(0);
    const markdown = out.join("");
    expect(markdown).toContain("GEO citations: 1 pages cited in the window (1 shown).");
    expect(markdown).toContain(
      "- /offline-fallback  11 hits  content-gap  last 2026-12-13  GSC 120 impressions / 3 clicks  cited 2",
    );
    expect(markdown).toContain("## Top paths");
    expect(markdown).toContain("| /Offline-Fallback/?utm=1 | 11 | cited 2 |");
    expect(markdown).toContain("| /pricing | 4 | — |");
    // 竞品同名路径不并入本站引用。
    expect(markdown).not.toContain("cited 9");
    expect(err.join("")).toContain("endpoint: https://visdenda.com");
    expect(err.join("")).not.toContain(API_KEY);

    const geoCall = calls.find((call) => call.url.includes("/geo?"));
    expect(geoCall).toBeDefined();
    const url = new URL(geoCall?.url ?? "");
    expect(url.pathname).toBe(`/v1/seo/me/sites/${SITE}/geo`);
    expect(url.searchParams.get("from")).toBe("2026-11-17T00:00:00.000Z");
    expect(url.searchParams.get("to")).toBe("2026-12-14T23:59:59.999Z");
    expect(url.searchParams.get("window")).toBeNull();
    expect(geoCall?.init?.headers).toMatchObject({
      Authorization: `Bearer ${API_KEY}`,
      Accept: "application/json",
    });
  });

  it("keeps the citation summary without the per-row tables by default", async () => {
    const { io, out } = ioWith({ fetch: routedFetch([]) });

    expect(await runReport(reportOptions(), io)).toBe(0);

    const markdown = out.join("");
    expect(markdown).toContain("GEO citations: 1 pages cited in the window.");
    // 没打印 Top paths 表时不能说「1 shown」。
    expect(markdown).not.toContain("(1 shown)");
    expect(markdown).not.toContain("## Top paths");
    expect(markdown).not.toContain("## Demand rows");
  });

  it("fails soft on a 403 GEO response and keeps the traffic report", async () => {
    const calls: CapturedCall[] = [];
    const { io, out, err } = ioWith({
      fetch: routedFetch(calls, { geoStatus: 403, geoBody: "{}" }),
    });

    const code = await runReport(reportOptions(), io);

    expect(code).toBe(0);
    expect(out.join("")).toContain("# AI traffic — example.com");
    expect(out.join("")).toContain(
      "GEO citations unavailable (HTTP 403); the key may lack the GEO read scope.",
    );
    expect(err).toEqual([]);
  });

  it("prints citations.note in JSON and still exits 0", async () => {
    const calls: CapturedCall[] = [];
    const { io, out } = ioWith({
      fetch: routedFetch(calls, { geoStatus: 403, geoBody: "{}" }),
    });

    expect(await runReport(reportOptions({ json: true }), io)).toBe(0);

    const payload = JSON.parse(out.join(""));
    expect(payload.citations).toEqual({
      pages: [],
      pageCount: 0,
      answers: 0,
      note: "GEO citations unavailable (HTTP 403); the key may lack the GEO read scope.",
    });
    expect(payload.range).toEqual({ days: 28, from: "2026-11-17", to: "2026-12-14" });
  });

  it("prints the GEO ledger in JSON when the read succeeds", async () => {
    const { io, out } = ioWith({ fetch: routedFetch([]) });

    expect(await runReport(reportOptions({ json: true }), io)).toBe(0);

    const payload = JSON.parse(out.join(""));
    expect(payload.citations).toEqual({
      pages: geoLedger().pages,
      pageCount: 1,
      answers: 4,
      note: null,
    });
  });

  it("marks a window with no GEO sampling", async () => {
    const { io, out } = ioWith({
      fetch: routedFetch([], {
        geoBody: geoEnvelope({ pageCount: 0, answers: 0, pages: [] }),
      }),
    });

    expect(await runReport(reportOptions(), io)).toBe(0);

    expect(out.join("")).toContain("no sampling");
  });

  it("does not call the GEO endpoint without --with-citations", async () => {
    const calls: CapturedCall[] = [];
    const { io, out } = ioWith({ fetch: routedFetch(calls) });

    expect(await runReport(reportOptions({ withCitations: false, json: true }), io)).toBe(0);

    expect(calls.map((call) => call.url).some((url) => url.includes("/geo?"))).toBe(false);
    expect(JSON.parse(out.join("")).citations).toBeNull();
  });
});

describe("agent-watch explain --with-citations", () => {
  it("prints the citation count for a cited path", async () => {
    const { io, out } = ioWith({ fetch: routedFetch([]) });

    expect(await runExplain(explainOptions("/offline-fallback"), io)).toBe(0);

    expect(out.join("")).toContain("cited 2 times");
  });

  it("normalizes case and trailing slashes when matching", async () => {
    const { io, out } = ioWith({ fetch: routedFetch([]) });

    expect(await runExplain(explainOptions("/Offline-Fallback/"), io)).toBe(0);

    expect(out.join("")).toContain("cited 2 times");
  });

  it("says when the path is not in the top cited pages", async () => {
    const { io, out } = ioWith({ fetch: routedFetch([]) });

    expect(await runExplain(explainOptions("/missing"), io)).toBe(0);

    expect(out.join("")).toContain("not in the top cited pages (1 total)");
  });

  it("says when there is no GEO sampling in the window", async () => {
    const { io, out } = ioWith({
      fetch: routedFetch([], {
        geoBody: geoEnvelope({ pageCount: 0, answers: 0, pages: [] }),
      }),
    });

    expect(await runExplain(explainOptions("/offline-fallback"), io)).toBe(0);

    expect(out.join("")).toContain("no GEO sampling in this window");
  });

  it("adds citations to the JSON document", async () => {
    const { io, out } = ioWith({ fetch: routedFetch([]) });

    expect(await runExplain(explainOptions("/offline-fallback", { json: true }), io)).toBe(0);

    const payload = JSON.parse(out.join(""));
    expect(payload.path).toBe("/offline-fallback");
    expect(payload.citations).toEqual({
      pages: geoLedger().pages,
      pageCount: 1,
      answers: 4,
      note: null,
    });
  });

  it("does not add a citation line without --with-citations", async () => {
    const { io, out } = ioWith({ fetch: routedFetch([]) });

    expect(
      await runExplain(explainOptions("/offline-fallback", { withCitations: false }), io),
    ).toBe(0);

    expect(out.join("")).not.toContain("cited 2 times");
    expect(out.join("").trim().endsWith("GSC: 120 impressions, 3 clicks")).toBe(true);
  });
});
