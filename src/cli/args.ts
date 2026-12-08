import { parseArgs } from "node:util";

import type { CheckOptions, FrameworkId, InitOptions, MockOptions } from "./types";

/** 参数错误统一走这里：`runCli` 捕获后输出到 stderr 并退出 2。 */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export type CliCommand = "init" | "check" | "mock" | "help";

export type ParsedCli = {
  command: CliCommand;
  help: boolean;
  version: boolean;
  json: boolean;
  verbose: boolean;
  check: CheckOptions;
  mock: MockOptions;
  init: InitOptions;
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
  "manual",
];

const GLOBAL_OPTIONS = new Set(["help", "version", "json", "verbose"]);
const COMMAND_OPTIONS: Record<Exclude<CliCommand, "help">, ReadonlySet<string>> = {
  init: new Set([...GLOBAL_OPTIONS, "cwd", "framework", "yes", "dry-run", "force"]),
  check: new Set([...GLOBAL_OPTIONS, "token", "endpoint", "timeout"]),
  mock: new Set([...GLOBAL_OPTIONS, "token", "host", "port", "once", "quiet", "allow-remote"]),
};

const OPTIONS = {
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
  json: { type: "boolean" },
  verbose: { type: "boolean" },
  token: { type: "string" },
  endpoint: { type: "string" },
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

const commandOf = (positionals: string[]): { command: CliCommand; rest: string[] } => {
  const [raw, ...rest] = positionals;
  if (!raw) return { command: "help", rest };
  if (raw === "help" || raw === "init" || raw === "check" || raw === "mock") {
    return { command: raw, rest };
  }
  throw new UsageError(`Unknown command "${raw}". Run agent-watch --help.`);
};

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
    const topic = argv.find((arg) => arg === "init" || arg === "check" || arg === "mock");
    return {
      command: (topic ?? "help") as CliCommand,
      help: wantsHelp,
      version: wantsVersion,
      json: argv.includes("--json"),
      verbose: argv.includes("--verbose"),
      check: { json: false, verbose: false },
      mock: {
        host: "127.0.0.1",
        port: 4319,
        json: false,
        once: false,
        quiet: false,
        verbose: false,
        allowRemote: false,
      },
      init: {
        cwd: process.cwd(),
        yes: false,
        dryRun: false,
        force: false,
        json: false,
        verbose: false,
      },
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
      command,
      help,
      version,
      json: boolOf(values, "json"),
      verbose: boolOf(values, "verbose"),
      check: { json: false, verbose: false },
      mock: {
        host: "127.0.0.1",
        port: 4319,
        json: false,
        once: false,
        quiet: false,
        verbose: false,
        allowRemote: false,
      },
      init: {
        cwd: process.cwd(),
        yes: false,
        dryRun: false,
        force: false,
        json: false,
        verbose: false,
      },
    };
  }

  if (command === "help") {
    const topic = rest[0];
    if (topic === "init" || topic === "check" || topic === "mock") {
      return {
        command: topic,
        help: true,
        version: false,
        json: false,
        verbose: false,
        check: { json: false, verbose: false },
        mock: {
          host: "127.0.0.1",
          port: 4319,
          json: false,
          once: false,
          quiet: false,
          verbose: false,
          allowRemote: false,
        },
        init: {
          cwd: process.cwd(),
          yes: false,
          dryRun: false,
          force: false,
          json: false,
          verbose: false,
        },
      };
    }
    if (rest.length > 0) throw new UsageError(`Unknown help topic "${rest[0]}".`);
    return {
      command,
      help: false,
      version: false,
      json: boolOf(values, "json"),
      verbose: boolOf(values, "verbose"),
      check: { json: false, verbose: false },
      mock: {
        host: "127.0.0.1",
        port: 4319,
        json: false,
        once: false,
        quiet: false,
        verbose: false,
        allowRemote: false,
      },
      init: {
        cwd: process.cwd(),
        yes: false,
        dryRun: false,
        force: false,
        json: false,
        verbose: false,
      },
    };
  }

  const allowed = COMMAND_OPTIONS[command];
  for (const key of Object.keys(values)) {
    if (!allowed.has(key)) throw new UsageError(`Unknown option "--${key}" for "${command}".`);
  }

  const maxPositionals = command === "init" ? 1 : 0;
  if (rest.length > maxPositionals) {
    throw new UsageError(
      command === "init"
        ? "init accepts at most one directory."
        : `${command} does not accept positional arguments.`,
    );
  }

  const json = boolOf(values, "json");
  const verbose = boolOf(values, "verbose");
  const token = valueOf(values, "token");
  const endpoint = endpointOf(valueOf(values, "endpoint"));

  if (command === "check") {
    return {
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
      mock: {
        host: "127.0.0.1",
        port: 4319,
        json: false,
        once: false,
        quiet: false,
        verbose: false,
        allowRemote: false,
      },
      init: {
        cwd: process.cwd(),
        yes: false,
        dryRun: false,
        force: false,
        json: false,
        verbose: false,
      },
    };
  }

  if (command === "mock") {
    return {
      command,
      help: false,
      version: false,
      json,
      verbose,
      check: { json: false, verbose: false },
      mock: {
        host: valueOf(values, "host") ?? "127.0.0.1",
        port: intOf(valueOf(values, "port"), "port", 0, 65_535) ?? 4319,
        token,
        json,
        once: boolOf(values, "once"),
        quiet: boolOf(values, "quiet"),
        verbose,
        allowRemote: boolOf(values, "allow-remote"),
      },
      init: {
        cwd: process.cwd(),
        yes: false,
        dryRun: false,
        force: false,
        json: false,
        verbose: false,
      },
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

  return {
    command,
    help: false,
    version: false,
    json,
    verbose,
    check: { json: false, verbose: false },
    mock: {
      host: "127.0.0.1",
      port: 4319,
      json: false,
      once: false,
      quiet: false,
      verbose: false,
      allowRemote: false,
    },
    init: {
      cwd: cwdOption ?? rest[0] ?? process.cwd(),
      framework: framework as FrameworkId | undefined,
      yes: boolOf(values, "yes"),
      dryRun: boolOf(values, "dry-run"),
      force: boolOf(values, "force"),
      json,
      verbose,
    },
  };
};
