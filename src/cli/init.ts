import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

import { doctorHuman, runDoctorChecks } from "./doctor";
import {
  PACKAGE_NAME,
  dependenciesOf,
  detectProject,
  labelFor,
  majorOf,
  readPackageJsonAt,
} from "./profile";
import type {
  CliIO,
  FrameworkId,
  InitFilePlan,
  InitOptions,
  InitPlan,
  ProjectDetection,
  WorkerEntry,
} from "./types";

const TOKEN_ENV = "VISDENDA_TOKEN";
const TOKEN_PLACEHOLDER = "vdc_your_token";
/** 控制台里站点令牌的位置（导航 2026-11 改为 Signals → Traffic）。 */
const TOKEN_PATH = "Signals → Traffic";
const MARKER_START = "// agent-watch:start";
const MARKER_END = "// agent-watch:end";

type PackageManager = ProjectDetection["packageManager"];

const INSTALL_COMMANDS: Record<PackageManager, string> = {
  npm: `npm install ${PACKAGE_NAME}`,
  pnpm: `pnpm add ${PACKAGE_NAME}`,
  yarn: `yarn add ${PACKAGE_NAME}`,
  bun: `bun add ${PACKAGE_NAME}`,
  deno: `deno add npm:${PACKAGE_NAME}`,
};

const READY_FRAMEWORKS: ReadonlySet<FrameworkId> = new Set<FrameworkId>([
  "next",
  "astro",
  "sveltekit",
  "nuxt",
]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const errorCode = (error: unknown): string | null =>
  isObject(error) && typeof error.code === "string" ? error.code : null;

const isMissing = (error: unknown): boolean => {
  const code = errorCode(error);
  return code === "ENOENT" || code === "ENOTDIR";
};

const markerBlock = (snippet: string): string => `${MARKER_START}\n${snippet}\n${MARKER_END}\n`;

const replaceMarkerBlock = (existing: string, block: string): string | null => {
  const start = existing.indexOf(MARKER_START);
  if (start === -1) return null;
  const end = existing.indexOf(MARKER_END, start + MARKER_START.length);
  if (end === -1) return null;

  const beforeRaw = existing.slice(0, start);
  const afterRaw = existing.slice(end + MARKER_END.length);
  const before = beforeRaw.length === 0 || beforeRaw.endsWith("\n") ? beforeRaw : `${beforeRaw}\n`;
  const after = afterRaw.startsWith("\r\n")
    ? afterRaw.slice(2)
    : afterRaw.startsWith("\n")
      ? afterRaw.slice(1)
      : afterRaw;
  return `${before}${block}${after}`;
};

/**
 * 在片段的第一个 `token` 属性后插入 endpoint 配置。
 * 生成片段都是 `token: <单行表达式>,` 或 `{ token }` 简写，插完仍是合法对象字面量；
 * URL 用 JSON.stringify 转义，引号/反斜杠不会破坏语法。没有 token 的片段原样返回。
 */
const withEndpoint = (content: string, endpoint: string): string => {
  const json = JSON.stringify(endpoint);
  const propertyAt = /(\btoken:\s*[^,\r\n}]+?)(,|\s*\})/;
  const match = propertyAt.exec(content);
  if (match === null) {
    const shorthand = /\{\s*token\s*\}/;
    return shorthand.test(content)
      ? content.replace(shorthand, `{ token, endpoint: ${json} }`)
      : content;
  }

  const [, value = "", terminator = ""] = match;
  if (terminator !== ",") {
    // 单行对象字面量（Hono / 手动接线）：`{ token: "x" }` → `{ token: "x", endpoint: "..." }`
    const inline = `${value}, endpoint: ${json}${terminator}`;
    return `${content.slice(0, match.index)}${inline}${content.slice(match.index + match[0].length)}`;
  }

  // 行内对象（如 Workers 的 wrapFetch 配置）保持单行；多行配置沿用 token 行的缩进。
  const lineStart = content.lastIndexOf("\n", match.index) + 1;
  const linePrefix = content.slice(lineStart, match.index);
  const inserted = /^[ \t]*$/.test(linePrefix)
    ? `${value},\n${linePrefix}endpoint: ${json},`
    : `${value}, endpoint: ${json},`;
  return `${content.slice(0, match.index)}${inserted}${content.slice(match.index + match[0].length)}`;
};

/** 告警里只展示 origin：--endpoint 允许带路径，但探针按原样拼接 /v1/probe*。 */
const endpointOrigin = (endpoint: string): string => {
  try {
    return new URL(endpoint).origin;
  } catch {
    return endpoint;
  }
};

/**
 * 只规划、不写盘。已有文件没有标记时绝不覆盖（除非 --force），
 * 标记块内容完全一致时返回 unchanged，保证重复执行不追加第二份代码。
 */
const planGeneratedFile = async (
  root: string,
  relativePath: string,
  snippet: string,
  force: boolean,
): Promise<InitFilePlan> => {
  const block = markerBlock(snippet);
  let existing: string;
  try {
    existing = await readFile(resolve(root, relativePath), "utf8");
  } catch (error) {
    if (isMissing(error)) return { path: relativePath, action: "create", content: block };
    const code = errorCode(error);
    return {
      path: relativePath,
      action: "manual",
      reason: `${relativePath} could not be read${code === null ? "" : ` (${code})`}.`,
    };
  }

  if (existing.includes(MARKER_START)) {
    if (existing.includes(block)) return { path: relativePath, action: "unchanged" };
    const replaced = replaceMarkerBlock(existing, block);
    if (replaced === null) {
      return {
        path: relativePath,
        action: "manual",
        reason: `${relativePath} has an incomplete agent-watch marker block.`,
      };
    }
    return { path: relativePath, action: "update", content: replaced };
  }

  if (force) return { path: relativePath, action: "update", content: block };
  return {
    path: relativePath,
    action: "manual",
    reason: `${relativePath} exists without agent-watch markers; merge the generated block manually or re-run with --force.`,
  };
};

const nextSnippet = (
  exportName: "proxy" | "middleware",
): string => `// Set ${TOKEN_ENV}, or replace ${TOKEN_PLACEHOLDER} as a last resort (${TOKEN_PATH}).
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { requestMiddleware } from "${PACKAGE_NAME}/next";

const probe = requestMiddleware({
  token: process.env.${TOKEN_ENV} ?? "${TOKEN_PLACEHOLDER}",
});

export function ${exportName}(request: NextRequest, event: NextFetchEvent) {
  probe(request, (task) => event.waitUntil(task));
  return NextResponse.next();
}`;

const astroSnippet = (cloudflare: boolean): string => {
  if (cloudflare) {
    return `// Set ${TOKEN_ENV}, or replace ${TOKEN_PLACEHOLDER} as a last resort (${TOKEN_PATH}).
import { defineMiddleware } from "astro:middleware";
import { createAgentWatch } from "${PACKAGE_NAME}";

export const onRequest = defineMiddleware(async (context, next) => {
  // @astrojs/cloudflare binds env per request; it does not exist at module load.
  const token =
    (context.locals.runtime?.env as { ${TOKEN_ENV}?: string } | undefined)?.${TOKEN_ENV} ??
    "${TOKEN_PLACEHOLDER}";
  const watch = createAgentWatch({ token });

  const response = await next(); // MiddlewareNext returns a Response
  watch.probe({
    ua: context.request.headers.get("user-agent"),
    path: new URL(context.request.url).pathname,
    status: response.status,
    ip: context.clientAddress,
  });
  return response;
});`;
  }

  return `// Set ${TOKEN_ENV}, or replace ${TOKEN_PLACEHOLDER} as a last resort (${TOKEN_PATH}).
import { defineMiddleware } from "astro:middleware";
import { createAgentWatch } from "${PACKAGE_NAME}";

const watch = createAgentWatch({
  token: process.env.${TOKEN_ENV} ?? "${TOKEN_PLACEHOLDER}",
});

export const onRequest = defineMiddleware(async (context, next) => {
  const response = await next(); // MiddlewareNext returns a Response
  watch.probe({
    ua: context.request.headers.get("user-agent"),
    path: new URL(context.request.url).pathname,
    status: response.status,
    ip: context.clientAddress,
  });
  return response;
});`;
};

const SVELTEKIT_SNIPPET = `// Set ${TOKEN_ENV}, or replace ${TOKEN_PLACEHOLDER} as a last resort (${TOKEN_PATH}).
import { env } from "$env/dynamic/private";
import { createAgentWatch } from "${PACKAGE_NAME}";

const watch = createAgentWatch({
  token: env.${TOKEN_ENV} ?? "${TOKEN_PLACEHOLDER}",
});

export const handle = async ({ event, resolve }) => {
  const response = await resolve(event);
  watch.probe({
    ua: event.request.headers.get("user-agent"),
    path: event.url.pathname,
    status: response.status,
    ip: event.getClientAddress(),
  });
  return response;
};`;

const NUXT_SNIPPET = `// Set ${TOKEN_ENV}, or replace ${TOKEN_PLACEHOLDER} as a last resort (${TOKEN_PATH}).
import { createAgentWatch } from "${PACKAGE_NAME}";

const watch = createAgentWatch({
  token: process.env.${TOKEN_ENV} ?? "${TOKEN_PLACEHOLDER}",
});

export default defineEventHandler((event) => {
  watch.probe({
    ua: getRequestHeader(event, "user-agent"),
    path: getRequestURL(event).pathname,
    ip: getRequestIP(event), // behind your own proxy: getRequestIP(event, { xForwardedFor: true })
  });
});`;

const HONO_SNIPPET = `// Replace ${TOKEN_PLACEHOLDER} with your site token (${TOKEN_PATH}).
import { contextMiddleware } from "${PACKAGE_NAME}/hono";

export const agentWatch = contextMiddleware({ token: "${TOKEN_PLACEHOLDER}" });`;

const EXPRESS_SNIPPET = `// Set ${TOKEN_ENV}, or replace the ${TOKEN_PLACEHOLDER} fallback (${TOKEN_PATH}).
import { nodeMiddleware } from "${PACKAGE_NAME}/node";

export const agentWatch = nodeMiddleware({
  token: process.env.${TOKEN_ENV} ?? "${TOKEN_PLACEHOLDER}",
});`;

const KOA_SNIPPET = EXPRESS_SNIPPET;

const FASTIFY_SNIPPET = `// Set ${TOKEN_ENV}, or replace the ${TOKEN_PLACEHOLDER} fallback (${TOKEN_PATH}).
import { nodeMiddleware } from "${PACKAGE_NAME}/node";
import type { FastifyInstance } from "fastify";

const probe = nodeMiddleware({
  token: process.env.${TOKEN_ENV} ?? "${TOKEN_PLACEHOLDER}",
});

export function registerAgentWatch(app: FastifyInstance): void {
  app.addHook("onRequest", (request, reply, done) => {
    probe(request.raw, reply.raw, done);
  });
}`;

const WORKERS_WIRING = `import { wrapFetch } from "${PACKAGE_NAME}/workers";

interface Env {
  VISDENDA_TOKEN: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const app = {
  // Hono: use app.fetch here instead of env.ASSETS.fetch.
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => env.ASSETS.fetch(request),
};

export default {
  fetch: wrapFetch(
    { token: (env: Env) => env.VISDENDA_TOKEN, tokenName: "VISDENDA_TOKEN" },
    (request, env: Env, ctx: ExecutionContext) => app.fetch(request, env, ctx),
  ),
  // Keep queue(), scheduled() and alarm() outside the wrapper.
} satisfies ExportedHandler<Env>;`;

const fetchWiring = (runtime: "bun" | "deno"): string => {
  const token = runtime === "deno" ? `Deno.env.get("${TOKEN_ENV}")` : `process.env.${TOKEN_ENV}`;
  return `import { wrapFetch } from "${PACKAGE_NAME}/workers";

export default {
  fetch: wrapFetch(
    { token: ${token} ?? "${TOKEN_PLACEHOLDER}" },
    (request) => fetch(request),
  ),
};`;
};

const REACT_ROUTER_WIRING = `import { createAgentWatch } from "${PACKAGE_NAME}";

const watch = createAgentWatch({
  token: process.env.${TOKEN_ENV} ?? "${TOKEN_PLACEHOLDER}",
});

// app/root.tsx — React Router 7.9+ with future.v8_middleware (default in v8).
export const middleware = [
  async ({ request }, next) => {
    const response = await next();
    watch.probe({
      ua: request.headers.get("user-agent"),
      path: new URL(request.url).pathname,
      status: response.status,
    });
    return response;
  },
];`;

const MANUAL_WIRING = `import { createAgentWatch } from "${PACKAGE_NAME}";

// Replace ${TOKEN_PLACEHOLDER} with your site token (${TOKEN_PATH}).
const watch = createAgentWatch({ token: "${TOKEN_PLACEHOLDER}" });

watch.probe({
  ua: request.headers["user-agent"],
  path: new URL(request.url, "http://localhost").pathname,
  status: 200,
  // ip: pass a hop you trust (socket address, or a header your own edge sets and
  // strips from inbound requests) — never the client's own x-forwarded-for.
});`;

const tokenStep = (framework: FrameworkId): string => {
  if (framework === "workers") {
    return `wrangler secret put ${TOKEN_ENV}\n# local: add ${TOKEN_ENV}=... to .dev.vars (never commit it)`;
  }
  if (framework === "hono") {
    return `Get the site token from ${TOKEN_PATH}, then replace ${TOKEN_PLACEHOLDER} in the generated helper (or read it from your runtime env before calling contextMiddleware); never commit the token.`;
  }
  if (framework !== "manual" && framework !== "vite") {
    return `Get the site token from ${TOKEN_PATH}, then set ${TOKEN_ENV} in your environment or secret store; the generated code reads it and falls back to ${TOKEN_PLACEHOLDER} only when it is absent (never commit the token).`;
  }
  return `Get the site token from ${TOKEN_PATH}, then replace ${TOKEN_PLACEHOLDER} in the generated code or snippet; never commit it.`;
};

const wiringStep = (framework: FrameworkId, entry: WorkerEntry | null): string | null => {
  switch (framework) {
    case "hono":
      return `Add the middleware to your Hono app:\napp.use("*", agentWatch);`;
    case "express":
      return `Add the middleware to your Express app:\napp.use(agentWatch);`;
    case "koa":
      return `Mount the helper on ctx.req / ctx.res (Koa's middleware signature differs from Node's):\napp.use((ctx, next) => {\n  agentWatch(ctx.req, ctx.res, () => {});\n  return next();\n});`;
    case "fastify":
      return `Register the hooks before your routes:\nregisterAgentWatch(app);`;
    case "workers":
      if (entry?.wired) {
        return `Worker entry ${entry.path} already imports ${PACKAGE_NAME}; keep the single wrap and do not add a second one.`;
      }
      return `Wrap your Worker entry${entry === null ? "" : ` (${entry.path})`} with wrapFetch:\n${WORKERS_WIRING}`;
    case "bun":
      return `Wrap your Bun fetch handler with wrapFetch:\n${fetchWiring("bun")}`;
    case "deno":
      return `Wrap your Deno fetch handler with wrapFetch:\n${fetchWiring("deno")}`;
    case "react-router":
      return `Add this middleware to app/root.tsx (React Router 7.9+ with future.v8_middleware):\n${REACT_ROUTER_WIRING}`;
    case "manual":
      return `Wire the probe manually with createAgentWatch:\n${MANUAL_WIRING}`;
    case "vite":
      return `Vite builds have no server hook by default; wire the probe manually in your preview/server entry or an edge observer:\n${MANUAL_WIRING}`;
    default:
      return null;
  }
};

/** 读取已有目标文件，但只返回规划；调用方负责真正的写入。 */
const planFiles = async (
  framework: FrameworkId,
  version: string | null,
  root: string,
  force: boolean,
  dependencies: Map<string, string>,
  endpoint: string | undefined,
): Promise<InitFilePlan[]> => {
  const prepare = (snippet: string): string =>
    endpoint === undefined ? snippet : withEndpoint(snippet, endpoint);

  switch (framework) {
    case "next": {
      const major = majorOf(version);
      const useProxy = major === null || major >= 16;
      return [
        await planGeneratedFile(
          root,
          useProxy ? "proxy.ts" : "middleware.ts",
          prepare(nextSnippet(useProxy ? "proxy" : "middleware")),
          force,
        ),
      ];
    }
    case "astro":
      return [
        await planGeneratedFile(
          root,
          "src/middleware.ts",
          prepare(astroSnippet(dependencies.has("@astrojs/cloudflare"))),
          force,
        ),
      ];
    case "sveltekit":
      return [
        await planGeneratedFile(root, "src/hooks.server.ts", prepare(SVELTEKIT_SNIPPET), force),
      ];
    case "nuxt":
      return [
        await planGeneratedFile(
          root,
          "server/middleware/agent-watch.ts",
          prepare(NUXT_SNIPPET),
          force,
        ),
      ];
    case "hono":
      return [await planGeneratedFile(root, "src/agent-watch.ts", prepare(HONO_SNIPPET), force)];
    case "express":
      return [await planGeneratedFile(root, "src/agent-watch.ts", prepare(EXPRESS_SNIPPET), force)];
    case "koa":
      return [await planGeneratedFile(root, "src/agent-watch.ts", prepare(KOA_SNIPPET), force)];
    case "fastify":
      return [await planGeneratedFile(root, "src/agent-watch.ts", prepare(FASTIFY_SNIPPET), force)];
    default:
      return [];
  }
};

export const buildInitPlan = async (
  detection: ProjectDetection,
  options: InitOptions,
): Promise<InitPlan> => {
  const overridden = options.framework !== undefined && options.framework !== detection.framework;
  if (overridden) {
    // reasons 只用于 --verbose / 故障排查；不参与 JSON 计划形状。
    if (!detection.reasons.includes("overridden by --framework")) {
      detection.reasons.push("overridden by --framework");
    }
  }

  const framework = options.framework ?? detection.framework;
  const version = framework === detection.framework ? detection.version : null;
  const rawEndpoint = options.endpoint?.trim() ?? "";
  const endpoint = rawEndpoint.length > 0 ? rawEndpoint : undefined;
  const { pkg } = await readPackageJsonAt(detection.root);
  const dependencies = dependenciesOf(pkg);
  const files = await planFiles(
    framework,
    version,
    detection.root,
    options.force,
    dependencies,
    endpoint,
  );
  const installed = dependencies.has(PACKAGE_NAME);
  const entry = detection.workerEntry ?? null;

  const steps: string[] = [];
  if (!installed) steps.push(INSTALL_COMMANDS[detection.packageManager]);
  steps.push(tokenStep(framework));

  for (const file of files) {
    if (file.action === "manual") {
      steps.push(
        `Existing ${file.path} was left untouched (${file.reason ?? "no agent-watch markers"}); merge the generated block manually or re-run with --force.`,
      );
    }
  }

  const wiring = wiringStep(framework, entry);
  if (wiring !== null) {
    steps.push(endpoint === undefined ? wiring : withEndpoint(wiring, endpoint));
  }

  steps.push(`Run npx ${PACKAGE_NAME} check after deploy.`);
  steps.push(`Run npx ${PACKAGE_NAME} mock for local verification.`);

  const visibility: InitPlan["visibility"] =
    framework === "next" || framework === "nuxt"
      ? "request-only"
      : framework === "manual" || framework === "vite"
        ? "none"
        : "status";

  const status: InitPlan["status"] =
    READY_FRAMEWORKS.has(framework) && files.every((file) => file.action !== "manual")
      ? "ready"
      : "manual";

  const warnings: string[] = [];
  if (framework === "next") {
    warnings.push(
      "Next.js middleware is request-only: the response does not exist yet, so these hits report without a status.",
    );
  }
  if (framework === "workers" && entry !== null) {
    const astroOnCloudflare = dependencies.has("astro") && dependencies.has("@astrojs/cloudflare");
    warnings.push(
      astroOnCloudflare
        ? `Detected an existing Worker entry (${entry.config} → ${entry.path}). Wrap that entry with wrapFetch and do not also add Astro middleware: middleware runs inside Astro, misses routes handled before it and cached HTML, and both lanes count every hit twice.`
        : `Detected an existing Worker entry (${entry.config} → ${entry.path}). Wrap that entry with wrapFetch once and keep queue(), scheduled() and alarm() outside the wrapper.`,
    );
    if (entry.wired) {
      warnings.push(
        `${entry.path} already imports ${PACKAGE_NAME}; keep the existing wrap and do not add a second one.`,
      );
    }
  }
  if (endpoint !== undefined) {
    warnings.push(
      `Reports go to ${endpointOrigin(endpoint)}; make sure it implements POST /v1/probe, /v1/probe/batch and /v1/probe/check.`,
    );
  }
  for (const file of files) {
    if (file.action === "manual") {
      warnings.push(
        `Existing ${file.path} was left untouched: ${file.reason ?? "no agent-watch markers"}.`,
      );
    }
  }
  const plannedText = [...files.map((file) => file.content ?? ""), ...steps].join("\n");
  if (plannedText.includes(TOKEN_PLACEHOLDER)) {
    warnings.push(
      framework === "manual" || framework === "hono" || framework === "vite"
        ? `Generated code contains the placeholder token ${TOKEN_PLACEHOLDER}; replace it with your site token before deploying.`
        : `Generated code falls back to the placeholder token ${TOKEN_PLACEHOLDER} when ${TOKEN_ENV} is absent; set ${TOKEN_ENV} (or replace the placeholder) before deploying.`,
    );
  }
  if (framework === "manual") {
    warnings.push(
      "No framework was detected; follow the manual wiring steps or pass --framework explicitly.",
    );
  }

  return {
    framework,
    label: labelFor(framework, version),
    packageManager: detection.packageManager,
    visibility,
    status,
    root: detection.root,
    files,
    steps,
    warnings,
  };
};

const planAsJson = (plan: InitPlan): Record<string, unknown> => ({
  framework: plan.framework,
  label: plan.label,
  packageManager: plan.packageManager,
  visibility: plan.visibility,
  status: plan.status,
  root: plan.root,
  files: plan.files.map((file) =>
    file.reason === undefined
      ? { path: file.path, action: file.action }
      : { path: file.path, action: file.action, reason: file.reason },
  ),
  steps: plan.steps,
  warnings: plan.warnings,
});

const renderHuman = (plan: InitPlan): string => {
  const lines: string[] = [
    "agent-watch init",
    `Framework: ${plan.label} (${plan.framework})`,
    `Package manager: ${plan.packageManager}`,
    `Visibility: ${plan.visibility}`,
    `Status: ${plan.status}`,
    "",
    "Files:",
  ];

  if (plan.files.length === 0) {
    lines.push("  (no files; follow the steps below)");
  }
  for (const file of plan.files) {
    if (file.action === "manual") {
      lines.push(`  manual ${file.path}`);
      if (file.reason !== undefined) lines.push(`    ${file.reason}`);
    } else {
      lines.push(`  ${file.action} ${file.path}`);
    }
  }

  for (const file of plan.files) {
    if (file.action !== "create" && file.action !== "update") continue;
    lines.push("", `${file.path} (${file.action}):`);
    const content = file.content ?? "";
    const body = content.endsWith("\n") ? content.slice(0, -1) : content;
    for (const line of body.split("\n")) lines.push(`  ${line}`);
  }

  if (plan.steps.length > 0) {
    lines.push("", "Steps:");
    plan.steps.forEach((step, index) => {
      const [first = "", ...rest] = step.split("\n");
      lines.push(`  ${index + 1}. ${first}`);
      for (const line of rest) lines.push(`     ${line}`);
    });
  }

  if (plan.warnings.length > 0) {
    lines.push("", "Warnings:");
    for (const warning of plan.warnings) lines.push(`  - ${warning}`);
  }

  return `${lines.join("\n")}\n`;
};

const confirmationQuestion = (count: number): string =>
  `Write ${count} file${count === 1 ? "" : "s"}? (y/N) `;

const nonInteractiveRefusal = (): string =>
  "Refusing to write in a non-interactive shell. Re-run with --yes or --dry-run.\n";

const applyFiles = async (plan: InitPlan): Promise<void> => {
  const root = resolve(plan.root);
  const rootPrefix = root.endsWith(sep) ? root : `${root}${sep}`;
  for (const file of plan.files) {
    if (file.action !== "create" && file.action !== "update") continue;
    const target = resolve(root, file.path);
    if (target !== root && !target.startsWith(rootPrefix)) {
      throw new Error(`Refusing to write outside ${root}: ${file.path}`);
    }
    if (typeof file.content !== "string") {
      throw new Error(`No content planned for ${file.path}.`);
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.content, "utf8");
  }
};

const writeResults = (plan: InitPlan): string[] => {
  const lines: string[] = [];
  for (const file of plan.files) {
    if (file.action === "create") lines.push(`Created ${file.path}`);
    else if (file.action === "update") lines.push(`Updated ${file.path}`);
    else if (file.action === "unchanged") lines.push(`Unchanged ${file.path}`);
  }
  return lines;
};

/**
 * `init --verify` 的收尾：写完后跑 doctor 的静态/check 路径（没有 URL，不做 delivery）。
 * token 只从 VISDENDA_TOKEN 读；init 不接受 --token，避免把令牌写进命令历史。
 */
const verifyAfterWrite = (options: InitOptions, io: CliIO) =>
  runDoctorChecks(
    {
      cwd: options.cwd,
      endpoint: options.endpoint,
      verify: false,
      json: options.json,
      verbose: options.verbose,
    },
    io,
  );

export const runInit = async (options: InitOptions, io: CliIO): Promise<number> => {
  const root = resolve(io.cwd, options.cwd);
  const detection = await detectProject(root);
  const plan = await buildInitPlan(detection, options);

  if (options.verbose) {
    io.stderr(`agent-watch: root ${plan.root}\n`);
    for (const reason of detection.reasons) io.stderr(`agent-watch: ${reason}\n`);
  }

  const writes = plan.files.filter((file) => file.action === "create" || file.action === "update");

  if (options.dryRun) {
    if (options.json) {
      io.stdout(`${JSON.stringify(planAsJson(plan), null, 2)}\n`);
    } else {
      io.stdout(renderHuman(plan));
      io.stdout("Dry run: no files written.\n");
      if (options.verify) io.stdout("Verification runs only after writing; dry run skipped it.\n");
    }
    return 0;
  }

  if (options.json) {
    // --json 是非交互格式：不弹确认（提示会污染 stdout 的单文档契约）。
    // 没有 --yes 时先输出计划，再在 stderr 说明如何继续。
    if (writes.length > 0 && !options.yes) {
      io.stdout(`${JSON.stringify(planAsJson(plan), null, 2)}\n`);
      io.stderr(
        "Refusing to write in JSON mode without --yes. Re-run with --yes, or use --dry-run to inspect only.\n",
      );
      return 2;
    }
    await applyFiles(plan);
    const verification = options.verify === true ? await verifyAfterWrite(options, io) : null;
    const payload =
      verification === null
        ? planAsJson(plan)
        : { ...planAsJson(plan), verification: verification.checks };
    io.stdout(`${JSON.stringify(payload, null, 2)}\n`);
    return verification?.exitCode ?? 0;
  }

  io.stdout(renderHuman(plan));

  if (writes.length > 0 && !options.yes) {
    if (!io.isTTY) {
      io.stderr(nonInteractiveRefusal());
      return 2;
    }
    const confirmed = await io.confirm(confirmationQuestion(writes.length));
    if (!confirmed) {
      io.stdout("No files written.\n");
      return 130;
    }
  }

  await applyFiles(plan);
  const results = writeResults(plan);
  if (results.length > 0) io.stdout(`\n${results.join("\n")}\n`);

  if (options.verify === true) {
    io.stdout("\nVerification:\n");
    const verification = await verifyAfterWrite(options, io);
    io.stdout(doctorHuman(verification));
    return verification.exitCode;
  }

  return 0;
};
