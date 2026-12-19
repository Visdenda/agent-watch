import { parseArgs } from "node:util";

import type {
  CheckOptions,
  CiOptions,
  DetectOptions,
  DoctorOptions,
  ExplainOptions,
  FrameworkId,
  InitOptions,
  MockOptions,
  ReportOptions,
} from "./types";

/** 参数错误统一走这里：`runCli` 捕获后输出到 stderr 并退出 2。 */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export type CliCommand =
  | "init"
  | "detect"
  | "check"
  | "doctor"
  | "ci"
  | "mock"
  | "report"
  | "explain"
  | "help";

export type ParsedCli = {
  command: CliCommand;
  help: boolean;
  version: boolean;
  json: boolean;
  verbose: boolean;
  check: CheckOptions;
  doctor: DoctorOptions;
  ci: CiOptions;
  mock: MockOptions;
  init: InitOptions;
  detect: DetectOptions;
  report: ReportOptions;
  explain: ExplainOptions;
};

const FRAMEWORKS: ReadonlyArray<FrameworkId> = [
  "workers",
  "next",
  "astro",
  "sveltekit",
  "nuxt",
  "react-router",
  "hono",
  "express",
  "fastify",
  "koa",
  "bun",
  "deno",
  "vite",
  "manual",
];

const GLOBAL_OPTIONS = new Set(["help", "version", "json", "verbose"]);
const COMMAND_OPTIONS: Record<Exclude<CliCommand, "help">, ReadonlySet<string>> = {
  init: new Set([
    ...GLOBAL_OPTIONS,
    "cwd",
    "framework",
    "yes",
    "dry-run",
    "force",
    "endpoint",
    "verify",
  ]),
  detect: new Set([...GLOBAL_OPTIONS, "cwd", "framework"]),
  check: new Set([...GLOBAL_OPTIONS, "token", "endpoint", "timeout"]),
  doctor: new Set([
    ...GLOBAL_OPTIONS,
    "cwd",
    "token",
    "endpoint",
    "url",
    "ua",
    "verify",
    "timeout",
  ]),
  ci: new Set([...GLOBAL_OPTIONS, "cwd", "token", "endpoint", "url", "ua", "verify", "timeout"]),
  mock: new Set([
    ...GLOBAL_OPTIONS,
    "token",
    "host",
    "port",
    "once",
    "quiet",
    "allow-remote",
    "explain",
  ]),
  report: new Set([
    ...GLOBAL_OPTIONS,
    "api-key",
    "site",
    "days",
    "endpoint",
    "with-citations",
    "with-referrals",
  ]),
  explain: new Set([...GLOBAL_OPTIONS, "api-key", "site", "days", "endpoint", "with-citations"]),
};

const OPTIONS = {
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
  json: { type: "boolean" },
  verbose: { type: "boolean" },
  token: { type: "string" },
  endpoint: { type: "string" },
  url: { type: "string" },
  ua: { type: "string" },
  verify: { type: "boolean" },
  timeout: { type: "string" },
  cwd: { type: "string" },
  framework: { type: "string" },
  yes: { type: "boolean", short: "y" },
  "dry-run": { type: "boolean" },
  force: { type: "boolean" },
  host: { type: "string" },
  port: { type: "string" },
  once: { type: "boolean" },
  quiet: { type: "boolean" },
  "allow-remote": { type: "boolean" },
  "api-key": { type: "string" },
  site: { type: "string" },
  days: { type: "string" },
  "with-citations": { type: "boolean" },
  "with-referrals": { type: "boolean" },
  explain: { type: "boolean" },
} as const;

const valueOf = (
  values: Record<string, string | boolean | undefined>,
  name: string,
): string | undefined => {
  const value = values[name];
  return typeof value === "string" ? value : undefined;
};

const boolOf = (values: Record<string, string | boolean | undefined>, name: string): boolean =>
  values[name] === true;

const intOf = (
  raw: string | undefined,
  name: string,
  min: number,
  max: number,
): number | undefined => {
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) throw new UsageError(`--${name} must be an integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new UsageError(`--${name} must be between ${min} and ${max}`);
  }
  return value;
};

/** report/explain 的窗口只接受 7/28/30，与后端 trafficRangeQuerySchema 同源。 */
const daysOf = (raw: string | undefined): ReportOptions["days"] => {
  if (raw === undefined) return 7;
  if (!/^\d+$/.test(raw)) throw new UsageError("--days must be an integer");
  const value = Number(raw);
  if (value === 7 || value === 28 || value === 30) return value;
  throw new UsageError("--days must be one of 7, 28, 30");
};

const endpointOf = (raw: string | undefined): string | undefined => {
  if (raw === undefined) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UsageError("--endpoint must be an absolute http(s) URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UsageError("--endpoint must be an absolute http(s) URL");
  }
  return raw.trim();
};

const urlOf = (raw: string | undefined): string | undefined => {
  if (raw === undefined) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UsageError("--url must be an absolute http(s) URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UsageError("--url must be an absolute http(s) URL");
  }
  return raw.trim();
};

const uaOf = (raw: string | undefined): string | undefined => {
  if (raw === undefined) return undefined;
  const ua = raw.trim();
  if (ua === "") throw new UsageError("--ua must not be empty");
  return ua;
};

const HELP_TOPICS = [
  "init",
  "detect",
  "check",
  "doctor",
  "ci",
  "mock",
  "report",
  "explain",
] as const;
type CommandTopic = (typeof HELP_TOPICS)[number];

const isCommandTopic = (value: string | undefined): value is CommandTopic =>
  value !== undefined && (HELP_TOPICS as readonly string[]).includes(value);

const commandOf = (positionals: string[]): { command: CliCommand; rest: string[] } => {
  const [raw, ...rest] = positionals;
  if (!raw) return { command: "help", rest };
  if (raw === "help" || isCommandTopic(raw)) return { command: raw, rest };
  throw new UsageError(`Unknown command "${raw}". Run agent-watch --help.`);
};

/** 只填当前命令的格子，其余命令保持离线缺省值，避免每个返回点都抄一遍。 */
const blank = (): Omit<ParsedCli, "command" | "help" | "version" | "json" | "verbose"> => ({
  check: { json: false, verbose: false },
  doctor: {
    cwd: process.cwd(),
    verify: false,
    json: false,
    verbose: false,
  },
  ci: {
    cwd: process.cwd(),
    verify: true,
    json: false,
    verbose: false,
  },
  mock: {
    host: "127.0.0.1",
    port: 4319,
    json: false,
    once: false,
    quiet: false,
    verbose: false,
    allowRemote: false,
    explain: false,
  },
  init: {
    cwd: process.cwd(),
    yes: false,
    dryRun: false,
    force: false,
    verify: false,
    json: false,
    verbose: false,
  },
  detect: {
    cwd: process.cwd(),
    json: false,
    verbose: false,
  },
  report: { days: 7, json: false, verbose: false },
  explain: { days: 7, json: false, verbose: false, path: "" },
});

/**
 * 一条 parseArgs 覆盖所有命令，再按命令校验选项。
 *
 * 这样 `--help` 可以在任意位置短路（Vercel 的规则：help 一旦被识别就不再校验），
 * 未知选项仍然由 strict 模式报错；命令不接受的选项（如 `check --port`）在这里
 * 明确拒绝，而不是静默忽略。
 */
export const parseCliArgs = (argv: string[]): ParsedCli => {
  // help/version 一旦出现就短路：它们必须离线可用，不能被一个拼错的 flag 或
  // 未知命令挡住（Vercel/clig.dev 的共同规则）。位置参数只用于选择帮助主题。
  const wantsHelp = argv.some((arg) => arg === "--help" || arg === "-h");
  const wantsVersion = argv.some((arg) => arg === "--version" || arg === "-v");
  if (wantsHelp || wantsVersion) {
    const topic = argv.find(isCommandTopic);
    return {
      ...blank(),
      command: topic ?? "help",
      help: wantsHelp,
      version: wantsVersion,
      json: argv.includes("--json"),
      verbose: argv.includes("--verbose"),
    };
  }

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      options: OPTIONS,
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }

  const values = parsed.values as Record<string, string | boolean | undefined>;
  const help = boolOf(values, "help");
  const version = boolOf(values, "version");
  const { command, rest } = commandOf(parsed.positionals);

  if (help || version) {
    return {
      ...blank(),
      command,
      help,
      version,
      json: boolOf(values, "json"),
      verbose: boolOf(values, "verbose"),
    };
  }

  if (command === "help") {
    const topic = rest[0];
    if (isCommandTopic(topic)) {
      return {
        ...blank(),
        command: topic,
        help: true,
        version: false,
        json: false,
        verbose: false,
      };
    }
    if (rest.length > 0) throw new UsageError(`Unknown help topic "${rest[0]}".`);
    return {
      ...blank(),
      command,
      help: false,
      version: false,
      json: boolOf(values, "json"),
      verbose: boolOf(values, "verbose"),
    };
  }

  const allowed = COMMAND_OPTIONS[command];
  for (const key of Object.keys(values)) {
    if (!allowed.has(key)) throw new UsageError(`Unknown option "--${key}" for "${command}".`);
  }

  if (command === "explain") {
    if (rest.length !== 1) {
      throw new UsageError(
        "explain requires exactly one path (for example: explain /docs/missing).",
      );
    }
  } else if (rest.length > (command === "init" || command === "detect" ? 1 : 0)) {
    throw new UsageError(
      command === "init" || command === "detect"
        ? `${command} accepts at most one directory.`
        : `${command} does not accept positional arguments.`,
    );
  }

  const json = boolOf(values, "json");
  const verbose = boolOf(values, "verbose");
  const token = valueOf(values, "token");
  const endpoint = endpointOf(valueOf(values, "endpoint"));

  if (command === "check") {
    return {
      ...blank(),
      command,
      help: false,
      version: false,
      json,
      verbose,
      check: {
        token,
        endpoint,
        timeoutMs: intOf(valueOf(values, "timeout"), "timeout", 50, 30_000),
        json,
        verbose,
      },
    };
  }

  if (command === "doctor" || command === "ci") {
    const verify = command === "ci" ? true : boolOf(values, "verify");
    const url = urlOf(valueOf(values, "url"));
    const ua = uaOf(valueOf(values, "ua"));
    const timeoutMs = intOf(valueOf(values, "timeout"), "timeout", 50, 30_000);
    if (command === "ci") {
      const missing: string[] = [];
      if (url === undefined) missing.push("--url");
      if (token === undefined || token.trim() === "") missing.push("--token");
      if (endpoint === undefined) missing.push("--endpoint");
      if (missing.length > 0) {
        throw new UsageError(`ci requires ${missing.join(", ")} (non-interactive delivery check).`);
      }
    }
    if (verify && url === undefined) {
      throw new UsageError("doctor --verify requires --url <url> (the page to probe).");
    }
    const cwd = valueOf(values, "cwd") ?? process.cwd();
    return {
      ...blank(),
      command,
      help: false,
      version: false,
      json,
      verbose,
      doctor: {
        cwd,
        token,
        endpoint,
        url,
        ua,
        verify,
        timeoutMs,
        json,
        verbose,
      },
      ci: {
        cwd,
        token,
        endpoint,
        url,
        ua,
        verify,
        timeoutMs,
        json,
        verbose,
      },
    };
  }

  if (command === "mock") {
    return {
      ...blank(),
      command,
      help: false,
      version: false,
      json,
      verbose,
      mock: {
        host: valueOf(values, "host") ?? "127.0.0.1",
        port: intOf(valueOf(values, "port"), "port", 0, 65_535) ?? 4319,
        token,
        json,
        once: boolOf(values, "once"),
        quiet: boolOf(values, "quiet"),
        verbose,
        allowRemote: boolOf(values, "allow-remote"),
        explain: boolOf(values, "explain"),
      },
    };
  }

  if (command === "report" || command === "explain") {
    const report: ReportOptions = {
      apiKey: valueOf(values, "api-key"),
      site: valueOf(values, "site"),
      days: daysOf(valueOf(values, "days")),
      endpoint,
      withCitations: boolOf(values, "with-citations"),
      withReferrals: boolOf(values, "with-referrals"),
      json,
      verbose,
    };
    return {
      ...blank(),
      command,
      help: false,
      version: false,
      json,
      verbose,
      report,
      explain: { ...report, path: command === "explain" ? rest[0] : "" },
    };
  }

  const framework = valueOf(values, "framework");
  if (framework !== undefined && !FRAMEWORKS.includes(framework as FrameworkId)) {
    throw new UsageError(
      `--framework must be one of: ${FRAMEWORKS.join(", ")} (or let detection choose).`,
    );
  }
  const cwdOption = valueOf(values, "cwd");
  if (cwdOption !== undefined && rest.length > 0) {
    throw new UsageError("Pass either --cwd or a directory, not both.");
  }

  if (command === "detect") {
    return {
      ...blank(),
      command,
      help: false,
      version: false,
      json,
      verbose,
      detect: {
        cwd: cwdOption ?? rest[0] ?? process.cwd(),
        framework: framework as FrameworkId | undefined,
        json,
        verbose,
      },
    };
  }

  return {
    ...blank(),
    command,
    help: false,
    version: false,
    json,
    verbose,
    init: {
      cwd: cwdOption ?? rest[0] ?? process.cwd(),
      framework: framework as FrameworkId | undefined,
      endpoint,
      yes: boolOf(values, "yes"),
      dryRun: boolOf(values, "dry-run"),
      force: boolOf(values, "force"),
      verify: boolOf(values, "verify"),
      json,
      verbose,
    },
  };
};
