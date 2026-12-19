/**
 * CLI 内部类型。`src/cli.ts` 是 bin 入口，`src/cli/*` 不是包的公开导出：
 * 发布产物只有 `dist/cli.mjs`，库入口（index/workers/...）绝不能 import 这些
 * 文件，否则 Node 内置模块会进 Workers bundle。
 */

import type { ProjectFramework, ProjectPackageManager } from "../project-profile";

export type FrameworkId = ProjectFramework;

export type PackageManager = Exclude<ProjectPackageManager, "unknown">;

/** 用户自己的 Worker 入口（wrangler `main` 指向的源文件），不是 adapter 生成物。 */
export type WorkerEntry = {
  /** wrangler 配置文件名（wrangler.jsonc / wrangler.json / wrangler.toml）。 */
  config: string;
  /** 入口文件，相对项目根。 */
  path: string;
  /** 入口已经 import 了探针包，再包一层会双计。 */
  wired: boolean;
};

export type ProjectDetection = {
  root: string;
  framework: FrameworkId;
  label: string;
  version: string | null;
  packageManager: PackageManager;
  /** 检测依据（给 --verbose / 故障排查用，不是承诺）。 */
  reasons: string[];
  /** 检测到用户自有的 Worker 入口时存在：它包住了整个应用，优先在入口上报。 */
  workerEntry?: WorkerEntry | null;
};

/** `detect` 是只读命令：输出统一 ProjectProfile，不写盘、不联网。 */
export type DetectOptions = {
  cwd: string;
  framework?: FrameworkId;
  json: boolean;
  verbose: boolean;
};

export type InitFileAction = "create" | "update" | "unchanged" | "manual";

export type InitFilePlan = {
  /** 相对项目根的路径。 */
  path: string;
  action: InitFileAction;
  /** 计划写入的完整内容；`manual` 时为空。 */
  content?: string;
  /** 为什么需要手动接线，或为什么跳过。 */
  reason?: string;
};

export type InitPlan = {
  framework: FrameworkId;
  label: string;
  packageManager: ProjectDetection["packageManager"];
  /** 这个请求形状能看到的最终状态。 */
  visibility: "status" | "request-only" | "none";
  /** ready = 生成的文件已足够自动生效；manual = 仍需用户改入口。 */
  status: "ready" | "manual";
  root: string;
  files: InitFilePlan[];
  steps: string[];
  warnings: string[];
};

export type CliIO = {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: Record<string, string | undefined>;
  /** 只有 stdin 是 TTY 才允许确认提示。 */
  isTTY: boolean;
  cwd: string;
  fetch: typeof fetch;
  random: () => number;
  confirm: (question: string) => Promise<boolean>;
};

export type CheckOptions = {
  token?: string;
  endpoint?: string;
  timeoutMs?: number;
  json: boolean;
  verbose: boolean;
};

export type MockOptions = {
  host: string;
  port: number;
  token?: string;
  json: boolean;
  once: boolean;
  quiet: boolean;
  verbose: boolean;
  allowRemote: boolean;
  /** 用 @visdenda/ai-crawler-directory 把 UA 匹配到的爬虫名解码成人可读的名字。 */
  explain?: boolean;
};

export type InitOptions = {
  cwd: string;
  framework?: FrameworkId;
  /** 自建采集端：生成物指向它，而不是线上缺省采集端。 */
  endpoint?: string;
  yes: boolean;
  dryRun: boolean;
  force: boolean;
  /** 写完后跑 doctor 的静态检查（接线 + token + 采集端），不做 delivery 验证。 */
  verify?: boolean;
  json: boolean;
  verbose: boolean;
};

/**
 * `doctor` / `ci` 的检查选项：项目接线 + 站点 token + 采集端可达性，
 * `--verify` 时再验证一次真实投递（GET 目标 URL，然后轮询采集端读回）。
 */
export type DoctorOptions = {
  cwd: string;
  token?: string;
  endpoint?: string;
  /** 验证投递的目标页 URL；只有 `verify` 时为必填。 */
  url?: string;
  /** 验证投递使用的 User-Agent（缺省 GPTBot/1.1）。 */
  ua?: string;
  verify: boolean;
  /** 探针与投递轮询的超时（毫秒）。 */
  timeoutMs?: number;
  json: boolean;
  verbose: boolean;
};

/** `ci` 与 `doctor` 同形：CI 强制 verify，并要求显式传入 URL/token/endpoint。 */
export type CiOptions = DoctorOptions;

/**
 * `report` / `explain` 的读面选项：只读的账户 API key + 站点 id。
 * 站点 token（init/check/mock）是只写摄取凭证，不能读报表。
 */
export type ReportOptions = {
  apiKey?: string;
  site?: string;
  /** 窗口天数，只允许 7/28/30（与后端 trafficRangeQuerySchema 同源）。 */
  days: 7 | 28 | 30;
  endpoint?: string;
  /** 同时拉取同一窗口的 GEO 引用账本（读 key 需要 GEO 读权限；失败不阻断报表）。 */
  withCitations?: boolean;
  /** 打印同一窗口的 AI 引荐块（referrer / UTM 分档；traffic 已返回，无需额外请求）。 */
  withReferrals?: boolean;
  json: boolean;
  verbose: boolean;
};

export type ExplainOptions = ReportOptions & {
  /** 单个 URL 路径（如 /docs/missing），把需求行过滤到这一页。 */
  path: string;
};

export type MockEvent = {
  type: "probe" | "batch";
  payload: Record<string, unknown>;
  receivedAt: string;
};

export type MockServer = {
  url: string;
  /** 收到第一条事件（或 --once 触发）时 resolve。 */
  done: Promise<void>;
  close: () => Promise<void>;
};

export type MockServerOptions = {
  host: string;
  port: number;
  token?: string;
  onEvent?: (event: MockEvent) => void;
  onCheck?: (valid: boolean, site: string) => void;
};
