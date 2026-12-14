/**
 * `agent-watch report` / `explain`：只读账户 API 的 AI 流量摘要。
 *
 * 读面是 `GET /v1/seo/me/sites/:id/traffic?view=agents&days=...`，成功信封为
 * `{ code, message, data }`（data 是 SiteTrafficAgentsView 的形状）。本包零依赖且
 * 是公开包，不能 import `@seowatch/contracts`，所以这里只声明本命令用到的窄类型，
 * 并在运行时校验（信封缺失/形状无效按退出码 1）。
 *
 * 退出码契约见 help.ts：0 正常；1 key 被拒/站点不存在/信封无效；2 用法或缺凭证；
 * 3 网络错误、超时或其他非 2xx。API key 永远不写进任何输出（成功、失败、verbose）。
 */
import type { CliIO, ExplainOptions, ReportOptions } from "./types";

/** 与 probe.ts 的缺省采集端一致；只用于展示与错误提示。 */
const DEFAULT_ENDPOINT = "https://visdenda.com";

type CrawlerPath = {
  path: string;
  hits: number;
};

type CrawlerAgent = {
  token: string;
  hits: number;
  originVerdict: string | null;
};

type DemandRow = {
  path: string;
  agent: string;
  hits: number;
  kind: string;
  lastSeen: string | null;
  /** GSC 90 天缓存；无缓存是 null，不虚构 0。 */
  impressions: number | null;
  clicks: number | null;
};

type RobotsViolation = {
  agent: string;
  violations: number;
};

const NEXT_ACTION_KINDS = [
  "fix_crawler_error",
  "unblock_crawler",
  "create_or_redirect_page",
  "improve_answerability",
] as const;

type NextActionKind = (typeof NEXT_ACTION_KINDS)[number];

/** `nextActions[]` 的窄类型：结论行只需要动作、路径、命中与证据。 */
type NextAction = {
  kind: NextActionKind;
  path: string;
  hits: number;
  agents: string[];
  lastSeen: string | null;
  /** 仅 improve_answerability：同窗采样答案数（分母）；其余为 null。 */
  samples: number | null;
};

/** 首屏一句话结论；`unserved`/`unservedPct` 为 null 表示窗口内没有状态来源。 */
type AiAccessSummary = {
  hits: number;
  unserved: number | null;
  unservedPct: number | null;
};

/** `SiteTrafficAgentsView` 中本命令实际读取的字段（窄类型，不是完整契约）。 */
type TrafficData = {
  range: { days: number; from: string; to: string };
  answer: {
    na: boolean;
    reason: string | null;
    total: number;
    prevTotal: number;
    deltaPct: number | null;
  };
  demand: {
    na: boolean;
    reason: string | null;
    total: number;
    prevTotal: number;
    deltaPct: number | null;
    rows: DemandRow[];
    robotsViolations: RobotsViolation[] | null;
  };
  crawlers: {
    source: string | null;
    na: boolean;
    reason: string | null;
    agents: CrawlerAgent[];
    topPaths: CrawlerPath[];
  };
  /** traffic 响应里的 referrals 块；旧后端没有时为 null。 */
  referrals: ReferralsData | null;
  /** AI access 结论（2026-12-14 起）；旧后端缺失时为 null，报表仍要能出。 */
  summary: AiAccessSummary | null;
  /** 至多 3 条下一步；缺失/无效一律为空数组（附加字段不能把命令变成失败）。 */
  nextActions: NextAction[];
};

type ReferralHost = { host: string; hits: number };

type ReferralsData = {
  na: boolean;
  reason: string | null;
  /** Referrer-observed clicks（头条）。 */
  total: number;
  prevTotal: number;
  deltaPct: number | null;
  /** UTM-only clicks；自称来源，不并入 total。 */
  claimedTotal: number;
  /** via 上线前的历史行；不并入 total。 */
  unclassifiedTotal: number;
  byHost: ReferralHost[];
  claimedByHost: ReferralHost[];
  series: Array<{ day: string; hits: number }>;
};

type Credentials = {
  apiKey: string;
  site: string;
  endpoint: string;
};

type CitedPage = {
  url: string;
  domain: string;
  ownDomain: boolean;
  citations: number;
};

/** `GET /v1/seo/me/sites/:id/geo` 的 ledger 中本命令实际读取的字段（窄类型）。 */
type CitationData = {
  pages: CitedPage[];
  pageCount: number;
  answers: number;
};

/** JSON 输出形状：GEO 不可用时归零并用 note 说明原因（fail-soft，不阻断流量报表）。 */
type CitationsOutput = CitationData & { note: string | null };

// ---------- 响应校验（只覆盖本命令用到的字段） ----------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

const isNullableNumber = (value: unknown): value is number | null =>
  value === null || isFiniteNumber(value);

const parseArray = <T>(value: unknown, parse: (item: unknown) => T | null): T[] | null => {
  if (!Array.isArray(value)) return null;
  const items: T[] = [];
  for (const raw of value) {
    const item = parse(raw);
    if (item === null) return null;
    items.push(item);
  }
  return items;
};

const parseRange = (value: unknown): TrafficData["range"] | null => {
  if (!isRecord(value)) return null;
  if (!isFiniteNumber(value.days) || typeof value.from !== "string") return null;
  if (typeof value.to !== "string") return null;
  return { days: value.days, from: value.from, to: value.to };
};

const parseAnswer = (value: unknown): TrafficData["answer"] | null => {
  if (!isRecord(value)) return null;
  if (typeof value.na !== "boolean") return null;
  if (!isNullableString(value.reason)) return null;
  if (!isFiniteNumber(value.total) || !isFiniteNumber(value.prevTotal)) return null;
  if (!isNullableNumber(value.deltaPct)) return null;
  return {
    na: value.na,
    reason: value.reason,
    total: value.total,
    prevTotal: value.prevTotal,
    deltaPct: value.deltaPct,
  };
};

const parseDemandRow = (value: unknown): DemandRow | null => {
  if (!isRecord(value)) return null;
  if (typeof value.path !== "string" || typeof value.agent !== "string") return null;
  if (!isFiniteNumber(value.hits) || typeof value.kind !== "string") return null;
  if (!isNullableString(value.lastSeen)) return null;
  if (!isNullableNumber(value.impressions) || !isNullableNumber(value.clicks)) return null;
  return {
    path: value.path,
    agent: value.agent,
    hits: value.hits,
    kind: value.kind,
    lastSeen: value.lastSeen,
    impressions: value.impressions,
    clicks: value.clicks,
  };
};

const parseRobotsViolation = (value: unknown): RobotsViolation | null => {
  if (!isRecord(value)) return null;
  if (typeof value.agent !== "string" || !isFiniteNumber(value.violations)) return null;
  return { agent: value.agent, violations: value.violations };
};

const parseDemand = (value: unknown): TrafficData["demand"] | null => {
  if (!isRecord(value)) return null;
  if (typeof value.na !== "boolean") return null;
  if (!isNullableString(value.reason)) return null;
  if (!isFiniteNumber(value.total) || !isFiniteNumber(value.prevTotal)) return null;
  if (!isNullableNumber(value.deltaPct)) return null;
  const rows = parseArray(value.rows, parseDemandRow);
  if (rows === null) return null;
  // robotsViolations 缺失快照时就是 null；缺失键也按 null 处理（宽容但不是虚构）。
  let robotsViolations: RobotsViolation[] | null = null;
  if (value.robotsViolations !== null && value.robotsViolations !== undefined) {
    robotsViolations = parseArray(value.robotsViolations, parseRobotsViolation);
    if (robotsViolations === null) return null;
  }
  return {
    na: value.na,
    reason: value.reason,
    total: value.total,
    prevTotal: value.prevTotal,
    deltaPct: value.deltaPct,
    rows,
    robotsViolations,
  };
};

const parseCrawlerAgent = (value: unknown): CrawlerAgent | null => {
  if (!isRecord(value)) return null;
  if (typeof value.token !== "string" || !isFiniteNumber(value.hits)) return null;
  if (!isNullableString(value.originVerdict)) return null;
  return { token: value.token, hits: value.hits, originVerdict: value.originVerdict };
};

const parseCrawlerPath = (value: unknown): CrawlerPath | null => {
  if (!isRecord(value)) return null;
  if (typeof value.path !== "string" || !isFiniteNumber(value.hits)) return null;
  return { path: value.path, hits: value.hits };
};

const parseCrawlers = (value: unknown): TrafficData["crawlers"] | null => {
  if (!isRecord(value)) return null;
  const source = value.source === undefined ? null : value.source;
  if (!isNullableString(source)) return null;
  if (typeof value.na !== "boolean") return null;
  const reason = value.reason === undefined ? null : value.reason;
  if (!isNullableString(reason)) return null;
  const agents = parseArray(value.agents, parseCrawlerAgent);
  if (agents === null) return null;
  const topPaths = parseArray(value.topPaths, parseCrawlerPath);
  if (topPaths === null) return null;
  return { source, na: value.na, reason, agents, topPaths };
};

const parseReferralHosts = (value: unknown): ReferralHost[] | null => {
  if (!Array.isArray(value)) return null;
  const rows: ReferralHost[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.host !== "string" || !isFiniteNumber(item.hits)) return null;
    rows.push({ host: item.host, hits: item.hits });
  }
  return rows;
};

const parseReferralSeries = (value: unknown): Array<{ day: string; hits: number }> | null => {
  if (!Array.isArray(value)) return null;
  const rows: Array<{ day: string; hits: number }> = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.day !== "string" || !isFiniteNumber(item.hits)) return null;
    rows.push({ day: item.day, hits: item.hits });
  }
  return rows;
};

/**
 * referrals 是 traffic 的可选附加块：缺失/形状不符返回 null（report 仍成功，
 * `--with-referrals` 会打印 unavailable）；claimed 字段缺省按 0，兼容旧后端。
 */
const parseReferrals = (value: unknown): ReferralsData | null => {
  if (!isRecord(value) || typeof value.na !== "boolean") return null;
  const reason = value.reason === undefined ? null : value.reason;
  if (!isNullableString(reason)) return null;
  if (!isFiniteNumber(value.total) || !isFiniteNumber(value.prevTotal)) return null;
  const deltaPct = value.deltaPct === undefined ? null : value.deltaPct;
  if (deltaPct !== null && !isFiniteNumber(deltaPct)) return null;
  const byHost = parseReferralHosts(value.byHost);
  if (byHost === null) return null;
  const claimedByHost =
    value.claimedByHost === undefined ? [] : parseReferralHosts(value.claimedByHost);
  if (claimedByHost === null) return null;
  const series = parseReferralSeries(value.series);
  if (series === null) return null;
  return {
    na: value.na,
    reason,
    total: value.total,
    prevTotal: value.prevTotal,
    deltaPct,
    claimedTotal: isFiniteNumber(value.claimedTotal) ? value.claimedTotal : 0,
    unclassifiedTotal: isFiniteNumber(value.unclassifiedTotal) ? value.unclassifiedTotal : 0,
    byHost,
    claimedByHost,
    series,
  };
};

/**
 * `summary` / `nextActions` 是 traffic 响应新增的顶层结论块。旧后端没有这两个字段，
 * 形状不符也只降级为 null / []：附加字段的缺席不能把已经拿到的报表判失败。
 */
const parseSummary = (value: unknown): AiAccessSummary | null => {
  if (!isRecord(value)) return null;
  if (!isFiniteNumber(value.hits) || value.hits < 0) return null;
  // 三个字段都必须显式存在：缺键是旧/坏形状，不当成「0 个未服务」。
  if (!isNullableNumber(value.unserved)) return null;
  if (!isNullableNumber(value.unservedPct)) return null;
  if (value.unservedPct !== null && (value.unservedPct < 0 || value.unservedPct > 1)) return null;
  return {
    hits: value.hits,
    unserved: value.unserved,
    unservedPct: value.unservedPct,
  };
};

const isNextActionKind = (value: unknown): value is NextActionKind =>
  typeof value === "string" && (NEXT_ACTION_KINDS as readonly string[]).includes(value);

const parseNextAction = (value: unknown): NextAction | null => {
  if (!isRecord(value)) return null;
  if (!isNextActionKind(value.kind)) return null;
  if (typeof value.path !== "string" || value.path === "") return null;
  if (!isFiniteNumber(value.hits) || value.hits < 0) return null;
  const agents = parseArray(value.agents, (item) => (typeof item === "string" ? item : null));
  if (agents === null) return null;
  if (!isNullableString(value.lastSeen)) return null;
  if (!isNullableNumber(value.samples)) return null;
  return {
    kind: value.kind,
    path: value.path,
    hits: value.hits,
    agents,
    lastSeen: value.lastSeen,
    samples: value.samples,
  };
};

/** 单个动作坏掉就整块降级：半份结论比没有结论更容易误导。服务端上限是 3。 */
const parseNextActions = (value: unknown): NextAction[] => {
  if (!Array.isArray(value)) return [];
  const actions = parseArray(value, parseNextAction);
  return actions === null ? [] : actions.slice(0, 3);
};

/** 信封无效（非 JSON、code 不是 OK、缺 data 或数据形状不对）一律返回 null → 退出 1。 */
const parseEnvelope = (text: string): TrafficData | null => {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(payload) || payload.code !== "OK" || !isRecord(payload.data)) return null;
  const range = parseRange(payload.data.range);
  const answer = parseAnswer(payload.data.answer);
  const demand = parseDemand(payload.data.demand);
  const crawlers = parseCrawlers(payload.data.crawlers);
  if (range === null || answer === null || demand === null || crawlers === null) return null;
  return {
    range,
    answer,
    demand,
    crawlers,
    referrals: parseReferrals(payload.data.referrals),
    summary: parseSummary(payload.data.summary),
    nextActions: parseNextActions(payload.data.nextActions),
  };
};

const parseCitedPage = (value: unknown): CitedPage | null => {
  if (!isRecord(value)) return null;
  if (typeof value.url !== "string" || typeof value.domain !== "string") return null;
  if (!isFiniteNumber(value.citations)) return null;
  return {
    url: value.url,
    domain: value.domain,
    // 旧/精简响应可能省略 ownDomain；未知不等于本站，缺省按外部处理，
    // 避免把竞品/第三方引用算进本站 citation 列。
    ownDomain: typeof value.ownDomain === "boolean" ? value.ownDomain : false,
    citations: value.citations,
  };
};

/**
 * GEO 读面与 traffic 同信封。`pages` 缺失或个别行无效时按可读部分处理；
 * `pageCount` / `answers` 缺失时退回 `pages.length` / 0，避免把整份流量报表
 * 因为附加读面的形状漂移而判失败（fail-soft 的边界在 runReport）。
 */
const parseGeoEnvelope = (text: string): CitationData | null => {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(payload) || payload.code !== "OK" || !isRecord(payload.data)) return null;
  const ledger = payload.data.ledger;
  if (!isRecord(ledger)) return null;
  const pages = Array.isArray(ledger.pages)
    ? ledger.pages
        .map((page) => parseCitedPage(page))
        .filter((page): page is CitedPage => page !== null)
    : [];
  return {
    pages,
    pageCount: isFiniteNumber(ledger.pageCount) ? ledger.pageCount : pages.length,
    answers: isFiniteNumber(ledger.answers) ? ledger.answers : 0,
  };
};

// ---------- 凭证与端点 ----------

const absoluteHttpUrl = (raw: string): URL | null => {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
};

/** verbose/错误提示只展示 origin + pathname：不打印 query，更不打印 key。 */
const displayEndpoint = (endpoint: string): string => {
  const url = new URL(endpoint);
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}`;
};

const resolveCredentials = (
  options: ReportOptions,
  io: CliIO,
  command: "report" | "explain",
): Credentials | null => {
  const apiKey = (options.apiKey ?? io.env.VISDENDA_API_KEY ?? "").trim();
  const site = (options.site ?? io.env.VISDENDA_SITE ?? "").trim();
  if (apiKey === "") {
    io.stderr(
      `Missing read API key: pass --api-key or set VISDENDA_API_KEY. See "agent-watch ${command} --help".\n`,
    );
    return null;
  }
  if (site === "") {
    io.stderr(
      `Missing site id: pass --site or set VISDENDA_SITE. See "agent-watch ${command} --help".\n`,
    );
    return null;
  }

  // 与 check 同口径：`VISDENDA_ENDPOINT=` 视为未设置；非绝对 http(s) URL 是用法错误，
  // 不能静默回退到线上（否则用户会得到「key 无效」的假结论）。
  const rawEndpoint = (options.endpoint ?? io.env.VISDENDA_ENDPOINT ?? "").trim();
  const endpoint = rawEndpoint === "" ? DEFAULT_ENDPOINT : rawEndpoint.replace(/\/+$/, "");
  if (absoluteHttpUrl(endpoint) === null) {
    io.stderr(
      `Invalid endpoint "${rawEndpoint}": expected an absolute http(s) URL (for example ${DEFAULT_ENDPOINT}).\n`,
    );
    return null;
  }

  if (options.verbose) io.stderr(`endpoint: ${displayEndpoint(endpoint)}\nsite: ${site}\n`);
  return { apiKey, site, endpoint };
};

// ---------- 请求 ----------

type FetchOutcome = { kind: "data"; data: TrafficData } | { kind: "exit"; code: number };

const fetchTraffic = async (
  credentials: Credentials,
  days: ReportOptions["days"],
  io: CliIO,
): Promise<FetchOutcome> => {
  const url = `${credentials.endpoint}/v1/seo/me/sites/${encodeURIComponent(credentials.site)}/traffic?view=agents&days=${days}`;

  let response: Response;
  try {
    response = await io.fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${credentials.apiKey}`,
        Accept: "application/json",
      },
      // 读命令不该无限等：10s 后按不可达处理（退出 3）。
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    io.stderr(
      `Could not reach ${displayEndpoint(credentials.endpoint)} (network error or timeout).\n`,
    );
    return { kind: "exit", code: 3 };
  }

  if (response.status === 401 || response.status === 403) {
    io.stderr(
      `Read API key rejected (HTTP ${response.status}). Create a read-only key in the Visdenda dashboard and pass it with --api-key or VISDENDA_API_KEY.\n`,
    );
    return { kind: "exit", code: 1 };
  }
  if (response.status === 404) {
    io.stderr(`Site "${credentials.site}" not found (HTTP 404). Check --site or VISDENDA_SITE.\n`);
    return { kind: "exit", code: 1 };
  }
  if (!response.ok) {
    io.stderr(
      `Request failed with HTTP ${response.status} from ${displayEndpoint(credentials.endpoint)}.\n`,
    );
    return { kind: "exit", code: 3 };
  }

  let text: string;
  try {
    text = await response.text();
  } catch {
    io.stderr(
      `Could not read the response from ${displayEndpoint(credentials.endpoint)} (network error).\n`,
    );
    return { kind: "exit", code: 3 };
  }

  const data = parseEnvelope(text);
  if (data === null) {
    io.stderr("Invalid response: expected a success envelope with site traffic data.\n");
    return { kind: "exit", code: 1 };
  }
  return { kind: "data", data };
};

/**
 * `--with-citations` 的 GEO 读面。任何失败都只返回带 note 的空集合：
 * 引用是附加值，不能把已经拿到的流量报表变成一次失败（fail-soft）。
 */
const fetchCitations = async (
  credentials: Credentials,
  range: TrafficData["range"],
  io: CliIO,
): Promise<CitationsOutput> => {
  const from = `${range.from}T00:00:00.000Z`;
  const to = `${range.to}T23:59:59.999Z`;
  const url = `${credentials.endpoint}/v1/seo/me/sites/${encodeURIComponent(credentials.site)}/geo?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

  let response: Response;
  try {
    response = await io.fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${credentials.apiKey}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return {
      pages: [],
      pageCount: 0,
      answers: 0,
      note: "GEO citations unavailable (network error); the report continues without citations.",
    };
  }

  if (!response.ok) {
    const note =
      response.status === 401 || response.status === 403
        ? `GEO citations unavailable (HTTP ${response.status}); the key may lack the GEO read scope.`
        : response.status === 404
          ? "GEO citations unavailable (HTTP 404); the GEO overview was not found for this site."
          : `GEO citations unavailable (HTTP ${response.status}); the report continues without citations.`;
    return { pages: [], pageCount: 0, answers: 0, note };
  }

  let text: string;
  try {
    text = await response.text();
  } catch {
    return {
      pages: [],
      pageCount: 0,
      answers: 0,
      note: "GEO citations unavailable (network error); the report continues without citations.",
    };
  }

  const data = parseGeoEnvelope(text);
  if (data === null) {
    return {
      pages: [],
      pageCount: 0,
      answers: 0,
      note: "GEO citations unavailable (invalid GEO response); the report continues without citations.",
    };
  }
  return { ...data, note: null };
};

// ---------- Markdown / JSON 输出 ----------

const percentText = (value: number | null): string => (value === null ? "n/a" : `${value}%`);

const countText = (count: number, singular: string): string =>
  `${count} ${count === 1 ? singular : `${singular}s`}`;

/**
 * 一条可执行结论：动词 + 路径 + 证据。agents 是佐证而不是主语，最多列 3 个；
 * 顺序完全沿用后端 severity 顺序（这里不再排序）。
 */
const nextActionLine = (action: NextAction): string => {
  let text: string;
  if (action.kind === "fix_crawler_error") {
    text = `Fix ${action.path} — ${countText(action.hits, "request")} failed with a server error`;
  } else if (action.kind === "unblock_crawler") {
    text = `Unblock ${action.path} — ${countText(action.hits, "request")} ${
      action.hits === 1 ? "was" : "were"
    } blocked`;
  } else if (action.kind === "create_or_redirect_page") {
    text = `Create or redirect ${action.path} — ${countText(action.hits, "request")} hit a 404`;
  } else {
    const evidence =
      action.samples === null
        ? "never cited in sampled answers"
        : `never cited in ${countText(action.samples, "sampled answer")}`;
    text = `Improve ${action.path} — fetched ${countText(action.hits, "time")}, ${evidence}`;
  }
  if (action.agents.length > 0) text += ` (${action.agents.slice(0, 3).join(", ")})`;
  return `- ${text}`;
};

const metricsLine = (label: string, block: TrafficData["answer"]): string => {
  if (block.na) return `${label}: na (${block.reason ?? "no data"})`;
  return `${label}: ${block.total} (prev ${block.prevTotal}, ${percentText(block.deltaPct)})`;
};

/** report 的 GSC 片段：`GSC 120 impressions / 3 clicks`（缺一侧时只写有的那只）。 */
const reportGscText = (row: DemandRow): string | null => {
  const parts: string[] = [];
  if (row.impressions !== null) parts.push(`${row.impressions} impressions`);
  if (row.clicks !== null) parts.push(`${row.clicks} clicks`);
  return parts.length === 0 ? null : `GSC ${parts.join(" / ")}`;
};

const demandRowLine = (row: DemandRow, cited: number | undefined): string => {
  const parts = [`- ${row.path}`, `${row.hits} hits`, row.kind];
  if (row.lastSeen !== null) parts.push(`last ${row.lastSeen}`);
  const gsc = reportGscText(row);
  if (gsc !== null) parts.push(gsc);
  if (cited !== undefined && cited > 0) parts.push(`cited ${cited}`);
  return parts.join("  ");
};

const crawlerAgentLine = (agent: CrawlerAgent, source: string | null): string => {
  const parts = [`- ${agent.token}`, `${agent.hits} hits`];
  if (source !== null) parts.push(source);
  if (agent.originVerdict !== null) parts.push(agent.originVerdict);
  return parts.join("  ");
};

/** "Top N" 按 hits 降序；同 hits 保持服务端顺序（Array#sort 稳定）。 */
const topByHits = <T extends { hits: number }>(rows: readonly T[], limit: number): T[] =>
  [...rows].sort((a, b) => b.hits - a.hits).slice(0, limit);

/** 路径归一化：取 pathname、小写、去 query/hash、去尾部斜杠（根除外）。 */
const normalizePathname = (raw: string): string | null => {
  let pathname: string;
  try {
    pathname = new URL(raw, "https://agent-watch.invalid").pathname;
  } catch {
    return null;
  }
  let path = pathname.toLowerCase();
  if (path === "") path = "/";
  if (path.length > 1) path = path.replace(/\/+$/, "");
  return path === "" ? "/" : path;
};

type CitationIndexEntry = { path: string; citations: number };

/** 同一站点内按 pathname 合并；只算 ownDomain，避免竞品同名路径串台。 */
const citationIndex = (citations: CitationsOutput | null): Map<string, CitationIndexEntry> => {
  const index = new Map<string, CitationIndexEntry>();
  if (citations === null) return index;
  for (const page of citations.pages) {
    if (!page.ownDomain) continue;
    const key = normalizePathname(page.url);
    if (key === null) continue;
    const path = new URL(page.url, "https://agent-watch.invalid").pathname;
    const previous = index.get(key);
    index.set(key, {
      path: previous?.path ?? path,
      citations: (previous?.citations ?? 0) + page.citations,
    });
  }
  return index;
};

const citationCell = (count: number | undefined): string =>
  count !== undefined && count > 0 ? `cited ${count}` : "—";

type PathRow = { path: string; hits: number | null; citations: number };

/** Top paths 表：crawler 的 topPaths 为主，补上只在引用账本里出现的页面。 */
const pathRows = (data: TrafficData, citations: CitationsOutput | null): PathRow[] => {
  const index = citationIndex(citations);
  const rows: PathRow[] = [];
  const seen = new Set<string>();
  for (const row of topByHits(data.crawlers.topPaths, 10)) {
    const key = normalizePathname(row.path);
    if (key === null || seen.has(key)) continue;
    seen.add(key);
    rows.push({ path: row.path, hits: row.hits, citations: index.get(key)?.citations ?? 0 });
  }
  const citedOnly = [...index.entries()]
    .filter(([key]) => !seen.has(key))
    .map(([, entry]) => ({ path: entry.path, hits: null, citations: entry.citations }))
    .sort((a, b) => b.citations - a.citations);
  for (const row of citedOnly) rows.push(row);
  return rows.slice(0, 10);
};

const citationSummaryLine = (
  citations: CitationsOutput,
  rows: PathRow[],
  showTable: boolean,
): string => {
  if (citations.note !== null) return citations.note;
  const shown = rows.filter((row) => row.citations > 0).length;
  // 默认不打印 Top paths 表，就不能说「N shown」——数字必须对应确实打印出来的行。
  const shownText = showTable ? ` (${shown} shown)` : "";
  const noSampling = citations.answers === 0 ? " no sampling." : "";
  return `GEO citations: ${citations.pageCount} pages cited in the window${shownText}.${noSampling}`;
};

/** 稳定 JSON：fail-soft 时保留 note，调用方仍拿到 traffic 的完整块。 */
const citationsJson = (citations: CitationsOutput | null) =>
  citations === null
    ? null
    : {
        pages: citations.pages,
        pageCount: citations.pageCount,
        answers: citations.answers,
        note: citations.note,
      };

const markdownReport = (
  site: string,
  data: TrafficData,
  citations: CitationsOutput | null,
  referrals: ReferralsData | null | undefined,
  verbose: boolean,
): string => {
  const lines: string[] = [
    `# AI traffic — ${site} (${data.range.days}d, ${data.range.from}..${data.range.to})`,
    "",
    "## Next actions",
  ];

  const actions = data.nextActions.slice(0, 3);
  if (actions.length > 0) {
    for (const action of actions) lines.push(nextActionLine(action));
  } else if (data.summary === null) {
    lines.push("Next actions unavailable (older backend).");
  } else if (data.summary.unserved === null) {
    // 没有状态来源时「没有动作」不能读成「一切正常」：两种空结论必须分开说。
    lines.push("No next action from the data available.");
  } else {
    lines.push("No action needed in this window.");
  }

  lines.push(
    "",
    metricsLine("Answer requests", data.answer),
    metricsLine("Demand signals", data.demand),
  );
  // 探针缺席时不能拿 summary.hits=0 冒充「0 次请求」；na 是一句结论，不是数字。
  if (!data.crawlers.na && data.summary !== null) {
    lines.push(`Crawlers: ${countText(data.summary.hits, "request")}`);
  } else if (!verbose && data.crawlers.na) {
    lines.push(`Crawlers: na (${data.crawlers.reason ?? "no data"})`);
  }

  const index = citationIndex(citations);
  const rows = citations === null ? [] : pathRows(data, citations);
  if (citations !== null) lines.push(citationSummaryLine(citations, rows, verbose));

  // 逐行明细是证据，不是结论：默认收在 --verbose 之后，结论行已经给出动作与计数。
  if (verbose) {
    const demandRows = topByHits(data.demand.rows, 10);
    if (demandRows.length > 0) {
      lines.push("", "## Demand rows");
      for (const row of demandRows) {
        const cited =
          citations === null ? undefined : index.get(normalizePathname(row.path) ?? "")?.citations;
        lines.push(demandRowLine(row, cited));
      }
    }

    if (rows.length > 0) {
      lines.push("", "## Top paths", "", "| Path | Hits | Citations |", "| --- | ---: | ---: |");
      for (const row of rows) {
        lines.push(
          `| ${row.path} | ${row.hits === null ? "—" : row.hits} | ${citationCell(row.citations)} |`,
        );
      }
    }

    const crawlerAgents = topByHits(data.crawlers.agents, 10);
    if (crawlerAgents.length > 0) {
      lines.push("", "## Crawlers");
      for (const agent of crawlerAgents) lines.push(crawlerAgentLine(agent, data.crawlers.source));
    } else if (data.crawlers.na) {
      lines.push("", `Crawlers: na (${data.crawlers.reason ?? "no data"})`);
    }
  }

  if (referrals !== undefined) {
    lines.push("", "## AI referrals");
    if (referrals === null) {
      lines.push("unavailable (traffic response has no referrals block)");
    } else if (referrals.na) {
      lines.push(`na (${referrals.reason ?? "no data"})`);
    } else {
      const delta =
        referrals.deltaPct === null
          ? ""
          : ` (${referrals.deltaPct >= 0 ? "+" : ""}${referrals.deltaPct.toFixed(1)}% vs prev)`;
      lines.push(`Referrer-observed: ${referrals.total}${delta}`);
      for (const row of referrals.byHost.slice(0, 10)) lines.push(`- ${row.host}  ${row.hits}`);
      if (referrals.claimedTotal > 0) {
        lines.push(
          `Claimed via utm_source: ${referrals.claimedTotal} (self-declared, not verified)`,
        );
        for (const row of referrals.claimedByHost.slice(0, 10)) {
          lines.push(`- ${row.host}  ${row.hits}`);
        }
      }
      if (referrals.unclassifiedTotal > 0) {
        lines.push(`Pre-provenance: ${referrals.unclassifiedTotal}`);
      }
    }
  }

  // robots 违规是逐 agent 的证据，不是下一步动作：与其余明细一起收进 --verbose。
  const violations = data.demand.robotsViolations;
  if (verbose && violations !== null && violations.length > 0) {
    lines.push("", "## Robots violations");
    for (const violation of violations) {
      lines.push(`- ${violation.agent}  ${violation.violations} violations`);
    }
  }

  return `${lines.join("\n")}\n`;
};

/** 稳定 JSON：固定键序，只投影本命令用到的字段。 */
const referralsJson = (referrals: ReferralsData | null) =>
  referrals === null
    ? null
    : {
        na: referrals.na,
        reason: referrals.reason,
        total: referrals.total,
        prevTotal: referrals.prevTotal,
        deltaPct: referrals.deltaPct,
        claimedTotal: referrals.claimedTotal,
        unclassifiedTotal: referrals.unclassifiedTotal,
        byHost: referrals.byHost,
        claimedByHost: referrals.claimedByHost,
      };

const reportJson = (
  data: TrafficData,
  citations: CitationsOutput | null,
  referrals: ReferralsData | null | undefined,
): string =>
  JSON.stringify({
    range: { days: data.range.days, from: data.range.from, to: data.range.to },
    // 结论块紧跟 range：机器面与面板同序，原始块仍在下方当证据。
    summary: data.summary,
    nextActions: data.nextActions,
    answer: {
      total: data.answer.total,
      prevTotal: data.answer.prevTotal,
      deltaPct: data.answer.deltaPct,
      na: data.answer.na,
      reason: data.answer.reason,
    },
    demand: {
      total: data.demand.total,
      prevTotal: data.demand.prevTotal,
      deltaPct: data.demand.deltaPct,
      na: data.demand.na,
      reason: data.demand.reason,
      rows: data.demand.rows,
    },
    crawlers: {
      source: data.crawlers.source,
      na: data.crawlers.na,
      reason: data.crawlers.reason,
      agents: data.crawlers.agents,
    },
    robotsViolations: data.demand.robotsViolations,
    citations: citationsJson(citations),
    referrals: referrals === undefined ? null : referralsJson(referrals),
  });

// ---------- explain ----------

type PathMatch = {
  matched: DemandRow[];
  okHits: CrawlerPath[];
};

/** 精确匹配优先，其次前缀匹配；需求行没有命中时才看 crawlers.topPaths。 */
const matchPath = (path: string, data: TrafficData): PathMatch => {
  const rows = data.demand.rows;
  let matched = rows.filter((row) => row.path === path);
  if (matched.length === 0) matched = rows.filter((row) => row.path.startsWith(path));
  if (matched.length > 0) return { matched, okHits: [] };

  const topPaths = data.crawlers.topPaths;
  let okHits = topPaths.filter((row) => row.path === path);
  if (okHits.length === 0) okHits = topPaths.filter((row) => row.path.startsWith(path));
  return { matched: [], okHits };
};

const explainGscText = (row: DemandRow): string | null => {
  const parts: string[] = [];
  if (row.impressions !== null) parts.push(`${row.impressions} impressions`);
  if (row.clicks !== null) parts.push(`${row.clicks} clicks`);
  return parts.length === 0 ? null : parts.join(", ");
};

const explainText = (path: string, match: PathMatch, data: TrafficData): string => {
  const lines: string[] = [];
  if (match.matched.length > 0) {
    lines.push(path);
    for (const row of match.matched) {
      const parts = [`asked by ${row.agent}: ${row.hits} hits`, row.kind];
      if (row.lastSeen !== null) parts.push(`last ${row.lastSeen}`);
      lines.push(`  ${parts.join(", ")}`);
      const gsc = explainGscText(row);
      if (gsc !== null) lines.push(`  GSC: ${gsc}`);
    }
  } else if (match.okHits.length > 0) {
    lines.push(path);
    for (const hit of match.okHits) {
      const label = hit.path === path ? "fetched OK" : `${hit.path} fetched OK`;
      lines.push(`  ${label}: ${hit.hits} hits`);
    }
  } else {
    lines.push(`No demand signal for ${path} in the last ${data.range.days} days.`);
  }
  return `${lines.join("\n")}\n`;
};

/** explain 的引用结论：命中 / 未命中 / 窗口内没有采样，三种说法不混用。 */
const explainCitationsText = (path: string, citations: CitationsOutput | null): string | null => {
  if (citations === null) return null;
  if (citations.note !== null) return citations.note;
  if (citations.answers === 0) return "no GEO sampling in this window";
  const key = normalizePathname(path);
  const cited = key === null ? undefined : citationIndex(citations).get(key)?.citations;
  if (cited !== undefined && cited > 0) return `cited ${cited} times`;
  return `not in the top cited pages (${citations.pageCount} total)`;
};

// ---------- 命令入口 ----------

export const runReport = async (options: ReportOptions, io: CliIO): Promise<number> => {
  const credentials = resolveCredentials(options, io, "report");
  if (credentials === null) return 2;

  const outcome = await fetchTraffic(credentials, options.days, io);
  if (outcome.kind === "exit") return outcome.code;

  // GEO 是附加读面：失败只落 note，不改变 traffic 的退出码。
  const citations =
    options.withCitations === true
      ? await fetchCitations(credentials, outcome.data.range, io)
      : null;
  // referrals 已在 traffic 响应里：flag 只决定是否输出，不额外请求。
  const referrals = options.withReferrals === true ? outcome.data.referrals : undefined;

  io.stdout(
    options.json
      ? `${reportJson(outcome.data, citations, referrals)}\n`
      : markdownReport(credentials.site, outcome.data, citations, referrals, options.verbose),
  );
  return 0;
};

export const runExplain = async (options: ExplainOptions, io: CliIO): Promise<number> => {
  if (options.path.trim() === "") {
    io.stderr(`Missing path: pass one URL path (for example: explain /docs/missing).\n`);
    return 2;
  }

  const credentials = resolveCredentials(options, io, "explain");
  if (credentials === null) return 2;

  const outcome = await fetchTraffic(credentials, options.days, io);
  if (outcome.kind === "exit") return outcome.code;

  const citations =
    options.withCitations === true
      ? await fetchCitations(credentials, outcome.data.range, io)
      : null;
  const match = matchPath(options.path, outcome.data);
  if (options.json) {
    io.stdout(
      `${JSON.stringify({
        path: options.path,
        matched: match.matched,
        okHits: match.okHits,
        citations: citationsJson(citations),
      })}\n`,
    );
  } else {
    const citationLine = explainCitationsText(options.path, citations);
    io.stdout(
      `${explainText(options.path, match, outcome.data)}${
        citationLine === null ? "" : `${citationLine}\n`
      }`,
    );
  }
  // 无匹配不是错误：报告「没有信号」并退出 0（与 help 的措辞不同，任务契约优先）。
  return 0;
};
