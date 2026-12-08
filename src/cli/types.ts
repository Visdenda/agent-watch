/**
 * CLI 内部类型。`src/cli.ts` 是 bin 入口，`src/cli/*` 不是包的公开导出：
 * 发布产物只有 `dist/cli.mjs`，库入口（index/workers/...）绝不能 import 这些
 * 文件，否则 Node 内置模块会进 Workers bundle。
 */

export type FrameworkId =
  | "workers"
  | "next"
  | "astro"
  | "sveltekit"
  | "nuxt"
  | "react-router"
  | "hono"
  | "express"
  | "fastify"
  | "koa"
  | "bun"
  | "deno"
  | "manual";

export type ProjectDetection = {
  root: string;
  framework: FrameworkId;
  label: string;
  version: string | null;
  packageManager: "npm" | "pnpm" | "yarn" | "bun" | "deno";
  /** 检测依据（给 --verbose / 故障排查用，不是承诺）。 */
  reasons: string[];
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
};

export type InitOptions = {
  cwd: string;
  framework?: FrameworkId;
  yes: boolean;
  dryRun: boolean;
  force: boolean;
  json: boolean;
  verbose: boolean;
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
