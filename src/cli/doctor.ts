/**
 * `agent-watch doctor` / `ci`：把「装了、没报错、没数据」拆成可判定的检查。
 *
 * 检查面（顺序固定）：
 *   project  项目是否已经接线（只读 init 计划，不写文件）
 *   token    站点 token 是否存在（--token 或 VISDENDA_TOKEN；永不打印）
 *   endpoint 采集端 origin 是否合法（--endpoint / VISDENDA_ENDPOINT / 线上缺省）
 *   check    POST /v1/probe/check 是否接受 token（区分无效与不可达）
 *   delivery 仅 --verify：GET 目标 URL，再轮询采集端 GET /api/events 找到事件
 *
 * 退出码契约见 help.ts：0 全过；1 有检查失败；2 用法/缺输入；3 采集端不可达。
 * `ci` 与 `doctor --verify` 同形，但要求显式 --url / --token / --endpoint，且不提示。
 */
import { resolve } from "node:path";

import { checkProbe } from "../probe";
import { buildInitPlan } from "./init";
import { detectProject } from "./profile";
import type {
  CiOptions,
  CliIO,
  DoctorOptions,
  InitOptions,
  InitPlan,
  ProjectDetection,
} from "./types";

/** 与 probe.ts / check.ts 的缺省采集端一致；只用于展示与 hosted 读回判定。 */
const DEFAULT_ENDPOINT = "https://visdenda.com";
/** 真实投递验证缺省的 UA：GPTBot 是站点最常看到、也最常被 robots 放行的爬虫。 */
const DEFAULT_UA = "GPTBot/1.1";
const DELIVERY_POLL_MS = 500;
const DELIVERY_TIMEOUT_MS = 10_000;

export type DoctorCheck = {
  name: string;
  status: "pass" | "fail";
  detail: string;
};

export type DoctorResult = {
  ok: boolean;
  checks: DoctorCheck[];
  exitCode: number;
};

type DoctorState = {
  checks: DoctorCheck[];
  usageError: boolean;
  unreachable: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const absoluteHttpUrl = (raw: string): URL | null => {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
};

const record = (state: DoctorState, name: string, ok: boolean, detail: string): void => {
  state.checks.push({ name, status: ok ? "pass" : "fail", detail });
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });

/** Worker 入口的 wired 标记优先；其余框架以 init 计划里的 unchanged 为「已接线」。 */
const wiringCheck = (
  detection: ProjectDetection,
  plan: InitPlan,
): { ok: boolean; detail: string } => {
  const framework = detection.framework;
  const entry = detection.workerEntry ?? null;

  if (framework === "workers") {
    if (entry === null) {
      return {
        ok: false,
        detail: "no Worker entry (wrangler main) detected; wrap your fetch handler with wrapFetch",
      };
    }
    return entry.wired
      ? { ok: true, detail: `wired through ${entry.path}` }
      : {
          ok: false,
          detail: `${entry.path} does not import @visdenda/agent-watch; run agent-watch init`,
        };
  }

  if (framework === "manual") {
    return {
      ok: false,
      detail: "no framework detected; run agent-watch init --framework <name>",
    };
  }

  const manual = plan.files.filter((file) => file.action === "manual");
  if (manual.length > 0) {
    return {
      ok: false,
      detail: `${manual.map((file) => file.path).join(", ")} left untouched (no agent-watch markers); re-run agent-watch init --force or merge manually`,
    };
  }
  const pending = plan.files.filter((file) => file.action === "create" || file.action === "update");
  if (pending.length > 0) {
    return {
      ok: false,
      detail: `not wired: ${pending.map((file) => `${file.action} ${file.path}`).join(", ")}; run agent-watch init`,
    };
  }
  if (plan.files.length === 0) {
    return {
      ok: false,
      detail: `${framework} has no generated file to verify; wire the probe manually`,
    };
  }
  return { ok: true, detail: `wired (${framework})` };
};

const eventUaMatches = (value: unknown, ua: string): boolean =>
  typeof value === "string" && value.toLowerCase().includes(ua.toLowerCase());

/** collector 的 `agent` 是目录里的爬虫名（GPTBot），不是完整 UA；按产品名也认。 */
const eventAgentMatches = (value: unknown, ua: string): boolean => {
  if (typeof value !== "string") return false;
  const agent = value.toLowerCase();
  const product = ua.split(/[\s/]/)[0]?.trim().toLowerCase() ?? "";
  return product !== "" && (agent === product || agent.includes(product));
};

const matchesDelivery = (event: unknown, token: string, ua: string): boolean => {
  if (!isRecord(event)) return false;
  if (event.site !== token) return false;
  return eventUaMatches(event.ua, ua) || eventAgentMatches(event.agent, ua);
};

/**
 * GET 目标 URL 后轮询采集端读回。hosted 采集端没有 GET /api/events（404），
 * 这种「无法验证」与「验证失败」分开措辞，但都算失败检查（退出 1）。
 */
const verifyDelivery = async (
  state: DoctorState,
  options: DoctorOptions,
  io: CliIO,
  token: string,
  endpointBase: string,
): Promise<void> => {
  const rawUrl = options.url?.trim() ?? "";
  if (rawUrl === "") {
    state.usageError = true;
    record(state, "delivery", false, "missing --url (doctor --verify requires --url)");
    return;
  }
  const target = absoluteHttpUrl(rawUrl);
  if (target === null) {
    state.usageError = true;
    record(state, "delivery", false, "--url must be an absolute http(s) URL");
    return;
  }

  const ua = (options.ua ?? DEFAULT_UA).trim() || DEFAULT_UA;
  if (options.verbose) {
    io.stderr(`agent-watch: GET ${target.origin}${target.pathname} as ${ua}\n`);
  }

  try {
    const response = await io.fetch(rawUrl, {
      method: "GET",
      headers: { "User-Agent": ua, Accept: "text/html" },
      signal: AbortSignal.timeout(options.timeoutMs ?? DELIVERY_TIMEOUT_MS),
    });
    // 读掉 body，避免连接悬着；目标页状态不影响探针是否上报。
    await response.text().catch((): string => "");
  } catch {
    record(
      state,
      "delivery",
      false,
      `could not fetch ${target.origin}${target.pathname} (network error); no probe was sent`,
    );
    return;
  }

  const eventsUrl = `${endpointBase}/api/events`;
  const timeoutMs = options.timeoutMs ?? DELIVERY_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    let response: Response;
    try {
      response = await io.fetch(eventsUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(Math.max(250, Math.min(2_000, deadline - Date.now()))),
      });
    } catch {
      record(state, "delivery", false, `could not read ${endpointBase}/api/events (network error)`);
      return;
    }

    if (response.status === 404) {
      record(
        state,
        "delivery",
        false,
        endpointBase === DEFAULT_ENDPOINT
          ? "unverifiable (hosted collector has no read-back)"
          : "unverifiable (collector does not expose GET /api/events)",
      );
      return;
    }
    if (!response.ok) {
      record(state, "delivery", false, `GET /api/events returned HTTP ${response.status}`);
      return;
    }

    let events: unknown;
    try {
      events = await response.json();
    } catch {
      record(state, "delivery", false, "GET /api/events did not return JSON");
      return;
    }
    if (!Array.isArray(events)) {
      record(state, "delivery", false, "GET /api/events did not return a JSON array");
      return;
    }
    if (events.some((event) => matchesDelivery(event, token, ua))) {
      record(state, "delivery", true, `event observed in GET /api/events (${ua})`);
      return;
    }

    if (Date.now() >= deadline) {
      record(
        state,
        "delivery",
        false,
        `no matching event in ${timeoutMs}ms (GET /api/events); the probe did not arrive`,
      );
      return;
    }
    await sleep(Math.max(10, Math.min(DELIVERY_POLL_MS, deadline - Date.now())));
  }
};

const initOptionsFor = (root: string, endpoint?: string): InitOptions => ({
  cwd: root,
  endpoint,
  yes: true,
  dryRun: true,
  force: false,
  verify: false,
  json: false,
  verbose: false,
});

/** 跑全部检查但不打印；`init --verify` 复用它，避免把输出写两遍。 */
export const runDoctorChecks = async (options: DoctorOptions, io: CliIO): Promise<DoctorResult> => {
  const state: DoctorState = { checks: [], usageError: false, unreachable: false };
  const root = resolve(io.cwd, options.cwd ?? io.cwd);
  const detection = await detectProject(root);
  // `--endpoint` 是检查用的采集端，不一定是 init 写进生成物的上报地址。
  // 两种接线都算已接线：缺省上报地址，或本项目自建采集端（init --endpoint）。
  const defaultPlan = await buildInitPlan(detection, initOptionsFor(root));
  const configuredEndpoint = options.endpoint?.trim() || undefined;
  const endpointPlan =
    configuredEndpoint === undefined
      ? null
      : await buildInitPlan(detection, initOptionsFor(root, configuredEndpoint));
  const wiring =
    [defaultPlan, ...(endpointPlan === null ? [] : [endpointPlan])]
      .map((plan) => wiringCheck(detection, plan))
      .find((check) => check.ok) ?? wiringCheck(detection, defaultPlan);

  if (options.verbose) {
    io.stderr(`agent-watch: root ${root}\n`);
    for (const reason of detection.reasons) io.stderr(`agent-watch: ${reason}\n`);
  }

  record(state, "project", wiring.ok, wiring.detail);

  // token 只判断存在，绝不打印；空字符串与未设置同义（shell 里 VISDENDA_TOKEN= 很常见）。
  const token = (options.token ?? io.env.VISDENDA_TOKEN ?? "").trim();
  if (token === "") {
    state.usageError = true;
    record(
      state,
      "token",
      false,
      "missing: pass --token or set VISDENDA_TOKEN (copy it from Signals → Traffic)",
    );
  } else {
    record(state, "token", true, "present");
  }

  const rawEndpoint = (options.endpoint ?? io.env.VISDENDA_ENDPOINT ?? "").trim();
  const endpointUrl = rawEndpoint === "" ? new URL(DEFAULT_ENDPOINT) : absoluteHttpUrl(rawEndpoint);
  if (endpointUrl === null) {
    state.usageError = true;
    record(
      state,
      "endpoint",
      false,
      `invalid endpoint: expected an absolute http(s) URL (for example ${DEFAULT_ENDPOINT})`,
    );
  } else {
    record(
      state,
      "endpoint",
      true,
      rawEndpoint === "" ? `${DEFAULT_ENDPOINT} (default)` : endpointUrl.origin,
    );
    if (options.verbose) io.stderr(`agent-watch: endpoint ${endpointUrl.origin}\n`);
  }

  const endpointBase =
    endpointUrl === null
      ? null
      : `${endpointUrl.origin}${endpointUrl.pathname.replace(/\/+$/, "")}`;

  let probePassed = false;
  if (token !== "" && endpointUrl !== null) {
    const result = await checkProbe({
      token,
      endpoint: rawEndpoint === "" ? undefined : rawEndpoint,
      timeoutMs: options.timeoutMs,
      fetch: io.fetch,
    });
    if (result.valid) {
      probePassed = true;
      record(state, "check", true, "token accepted; the site is verified");
    } else if (result.reason === "invalid") {
      record(
        state,
        "check",
        false,
        "token rejected or the site is not verified yet (HTTP 404); copy a fresh token from Signals → Traffic",
      );
    } else {
      state.unreachable = true;
      record(
        state,
        "check",
        false,
        `could not reach the collector at ${endpointUrl.origin} (network error, timeout, or non-2xx other than 404)`,
      );
    }
  }

  if (options.verify) {
    if (probePassed && endpointBase !== null) {
      await verifyDelivery(state, options, io, token, endpointBase);
    } else {
      record(state, "delivery", false, "not attempted (the check did not pass)");
    }
  }

  const ok = state.checks.every((check) => check.status === "pass");
  const exitCode = state.usageError ? 2 : state.unreachable ? 3 : ok ? 0 : 1;
  return { ok, checks: state.checks, exitCode };
};

/** 人类输出固定一行一个检查；`✓/✗` 只是视觉前缀，JSON 里用 status。 */
export const doctorHuman = (result: DoctorResult): string =>
  `${result.checks
    .map((check) => `${check.status === "pass" ? "✓" : "✗"} ${check.name}: ${check.detail}`)
    .join("\n")}\n`;

export const runDoctor = async (options: DoctorOptions, io: CliIO): Promise<number> => {
  const result = await runDoctorChecks(options, io);
  io.stdout(
    options.json
      ? `${JSON.stringify({ ok: result.ok, checks: result.checks })}\n`
      : doctorHuman(result),
  );
  return result.exitCode;
};

/**
 * CI 入口：与 doctor --verify 同一实现，但三个参数必须显式给出（不读环境、
 * 不提示、不依赖 TTY），这样流水线里漏配会在解析阶段就退出 2。
 */
export const runCi = async (options: CiOptions, io: CliIO): Promise<number> => {
  const missing: string[] = [];
  if ((options.url ?? "").trim() === "") missing.push("--url");
  if ((options.token ?? "").trim() === "") missing.push("--token");
  if ((options.endpoint ?? "").trim() === "") missing.push("--endpoint");
  if (missing.length > 0) {
    io.stderr(`agent-watch ci requires ${missing.join(", ")} (non-interactive delivery check).\n`);
    return 2;
  }
  return runDoctor({ ...options, verify: true }, io);
};
