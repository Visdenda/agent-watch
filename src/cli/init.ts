import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

import type {
  CliIO,
  FrameworkId,
  InitFilePlan,
  InitOptions,
  InitPlan,
  ProjectDetection,
} from "./types";

const PACKAGE_NAME = "@visdenda/agent-watch";
const TOKEN_ENV = "VISDENDA_TOKEN";
const TOKEN_PLACEHOLDER = "vdc_your_token";
const MARKER_START = "// agent-watch:start";
const MARKER_END = "// agent-watch:end";

type PackageManager = ProjectDetection["packageManager"];

type PackageJson = {
  packageManager?: unknown;
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
};

type FrameworkMatch = {
  framework: FrameworkId;
  version: string | null;
  reason: string;
};

const FRAMEWORK_LABELS: Record<FrameworkId, string> = {
  workers: "Cloudflare Workers",
  next: "Next.js",
  astro: "Astro",
  sveltekit: "SvelteKit",
  nuxt: "Nuxt",
  "react-router": "React Router",
  hono: "Hono",
  express: "Express",
  fastify: "Fastify",
  koa: "Koa",
  bun: "Bun",
  deno: "Deno",
  manual: "Unknown project",
};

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

const readText = async (path: string): Promise<string | null> => {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
};

const pathExists = async (path: string): Promise<boolean> => {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
};

/** 缺失/不可读的 package.json 不是错误：项目可以完全手动接线。 */
const readPackageJson = async (
  root: string,
): Promise<{ pkg: PackageJson | null; problem: string | null }> => {
  const text = await readText(join(root, "package.json"));
  if (text === null) return { pkg: null, problem: "package.json not found" };
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isObject(parsed)) return { pkg: null, problem: "package.json is not an object" };
    return { pkg: parsed as PackageJson, problem: null };
  } catch {
    return { pkg: null, problem: "package.json is not valid JSON" };
  }
};

/** dependencies 优先于 devDependencies：同名时保留第一条。 */
const dependenciesOf = (pkg: PackageJson | null): Map<string, string> => {
  const dependencies = new Map<string, string>();
  if (pkg === null) return dependencies;
  for (const field of [pkg.dependencies, pkg.devDependencies]) {
    if (!isObject(field)) continue;
    for (const [name, raw] of Object.entries(field)) {
      if (dependencies.has(name)) continue;
      dependencies.set(name, typeof raw === "string" ? raw : "");
    }
  }
  return dependencies;
};

const isPackageManager = (value: string): value is PackageManager =>
  value === "npm" || value === "pnpm" || value === "yarn" || value === "bun" || value === "deno";

/**
 * packageManager 字段优先，其次按锁文件出现顺序；都没有时回落到 npm。
 * 顺序是规格的一部分：bun 在 deno 之前，package-lock.json 最后。
 */
const detectPackageManager = async (
  root: string,
  pkg: PackageJson | null,
  reasons: string[],
): Promise<PackageManager> => {
  const declared = typeof pkg?.packageManager === "string" ? pkg.packageManager : null;
  if (declared !== null) {
    const name = declared.split("@")[0]?.trim() ?? "";
    if (isPackageManager(name)) {
      reasons.push(`packageManager ${declared}`);
      return name;
    }
    reasons.push(`unrecognized packageManager ${declared}`);
  }

  const lockfiles: ReadonlyArray<readonly [string, PackageManager]> = [
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["bun.lockb", "bun"],
    ["bun.lock", "bun"],
    ["deno.lock", "deno"],
    ["package-lock.json", "npm"],
  ];
  for (const [file, manager] of lockfiles) {
    if (await pathExists(join(root, file))) {
      reasons.push(file);
      return manager;
    }
  }
  reasons.push("no lockfile; defaulting to npm");
  return "npm";
};

const majorOf = (version: string | null): number | null => {
  if (version === null) return null;
  const match = /(\d+)/.exec(version);
  return match === null ? null : Number(match[1]);
};

const labelFor = (framework: FrameworkId, version: string | null): string => {
  const name = FRAMEWORK_LABELS[framework];
  if (
    framework === "workers" ||
    framework === "bun" ||
    framework === "deno" ||
    framework === "manual"
  ) {
    return name;
  }
  const major = majorOf(version);
  return major === null ? name : `${name} ${major}`;
};

const frameworkMatch = (
  dependencies: Map<string, string>,
  name: string,
  framework: FrameworkId,
): FrameworkMatch | null => {
  if (!dependencies.has(name)) return null;
  const version = dependencies.get(name) ?? "";
  return {
    framework,
    version: version.length === 0 ? null : version,
    reason: version.length === 0 ? `dependency ${name}` : `dependency ${name}@${version}`,
  };
};

/** 第一个匹配的框架胜出；文件类证据只用于 Workers / Bun / Deno。 */
const detectFramework = async (
  root: string,
  dependencies: Map<string, string>,
  packageManager: PackageManager,
): Promise<FrameworkMatch> => {
  const orderedDependencies: ReadonlyArray<readonly [string, FrameworkId]> = [
    ["next", "next"],
    ["astro", "astro"],
    ["@sveltejs/kit", "sveltekit"],
    ["nuxt", "nuxt"],
    ["react-router", "react-router"],
    ["@react-router/dev", "react-router"],
    ["hono", "hono"],
    ["express", "express"],
    ["fastify", "fastify"],
    ["koa", "koa"],
    ["wrangler", "workers"],
    ["@cloudflare/workers-types", "workers"],
  ];
  for (const [name, framework] of orderedDependencies) {
    const match = frameworkMatch(dependencies, name, framework);
    if (match !== null) return match;
  }

  for (const file of ["wrangler.jsonc", "wrangler.toml", "wrangler.json"]) {
    if (await pathExists(join(root, file))) {
      return { framework: "workers", version: null, reason: file };
    }
  }

  for (const file of ["bun.lockb", "bun.lock"]) {
    if (await pathExists(join(root, file))) {
      return { framework: "bun", version: null, reason: file };
    }
  }
  if (packageManager === "bun") {
    return { framework: "bun", version: null, reason: "Bun-only project" };
  }

  for (const file of ["deno.json", "deno.jsonc", "deno.lock"]) {
    if (await pathExists(join(root, file))) {
      return { framework: "deno", version: null, reason: file };
    }
  }

  return {
    framework: "manual",
    version: null,
    reason: "no framework dependency or config file matched",
  };
};

export const detectProject = async (root: string): Promise<ProjectDetection> => {
  const reasons: string[] = [];
  try {
    const { pkg, problem } = await readPackageJson(root);
    if (problem !== null) reasons.push(problem);
    const packageManager = await detectPackageManager(root, pkg, reasons);
    const match = await detectFramework(root, dependenciesOf(pkg), packageManager);
    if (!reasons.includes(match.reason)) reasons.push(match.reason);
    return {
      root,
      framework: match.framework,
      label: labelFor(match.framework, match.version),
      version: match.version,
      packageManager,
      reasons,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      root,
      framework: "manual",
      label: FRAMEWORK_LABELS.manual,
      version: null,
      packageManager: "npm",
      reasons: [...reasons, `detection failed: ${message}`],
    };
  }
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
): string => `// Replace ${TOKEN_PLACEHOLDER} with your site token (Search → Sessions → Traffic).
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { requestMiddleware } from "${PACKAGE_NAME}/next";

const probe = requestMiddleware({ token: "${TOKEN_PLACEHOLDER}" });

export function ${exportName}(request: NextRequest, event: NextFetchEvent) {
  probe(request, (task) => event.waitUntil(task));
  return NextResponse.next();
}`;

const ASTRO_SNIPPET = `// Replace ${TOKEN_PLACEHOLDER} with your site token (Search → Sessions → Traffic).
import { defineMiddleware } from "astro:middleware";
import { createAgentWatch } from "${PACKAGE_NAME}";

const watch = createAgentWatch({ token: "${TOKEN_PLACEHOLDER}" });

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

const SVELTEKIT_SNIPPET = `// Replace ${TOKEN_PLACEHOLDER} with your site token (Search → Sessions → Traffic).
import { createAgentWatch } from "${PACKAGE_NAME}";

const watch = createAgentWatch({ token: "${TOKEN_PLACEHOLDER}" });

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

const NUXT_SNIPPET = `// Replace ${TOKEN_PLACEHOLDER} with your site token (Search → Sessions → Traffic).
import { createAgentWatch } from "${PACKAGE_NAME}";

const watch = createAgentWatch({ token: "${TOKEN_PLACEHOLDER}" });

export default defineEventHandler((event) => {
  watch.probe({
    ua: getRequestHeader(event, "user-agent"),
    path: getRequestURL(event).pathname,
    ip: getRequestIP(event), // behind your own proxy: getRequestIP(event, { xForwardedFor: true })
  });
});`;

const HONO_SNIPPET = `// Replace ${TOKEN_PLACEHOLDER} with your site token (Search → Sessions → Traffic).
import { contextMiddleware } from "${PACKAGE_NAME}/hono";

export const agentWatch = contextMiddleware({ token: "${TOKEN_PLACEHOLDER}" });`;

const EXPRESS_SNIPPET = `// Set ${TOKEN_ENV}, or replace the ${TOKEN_PLACEHOLDER} fallback (Search → Sessions → Traffic).
import { nodeMiddleware } from "${PACKAGE_NAME}/node";

export const agentWatch = nodeMiddleware({ token: process.env.${TOKEN_ENV} ?? "${TOKEN_PLACEHOLDER}" });`;

const KOA_SNIPPET = EXPRESS_SNIPPET;

const FASTIFY_SNIPPET = `// Set ${TOKEN_ENV}, or replace the ${TOKEN_PLACEHOLDER} fallback (Search → Sessions → Traffic).
import { nodeMiddleware } from "${PACKAGE_NAME}/node";
import type { FastifyInstance } from "fastify";

const probe = nodeMiddleware({ token: process.env.${TOKEN_ENV} ?? "${TOKEN_PLACEHOLDER}" });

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

const FETCH_LITERAL_WIRING = `import { wrapFetch } from "${PACKAGE_NAME}/workers";

export default {
  fetch: wrapFetch({ token: "${TOKEN_PLACEHOLDER}" }, (request) => fetch(request)),
};`;

const REACT_ROUTER_WIRING = `import { createAgentWatch } from "${PACKAGE_NAME}";

const watch = createAgentWatch({ token: "${TOKEN_PLACEHOLDER}" });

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
  if (framework === "express" || framework === "koa" || framework === "fastify") {
    return `Get the site token from Search → Sessions → Traffic, then set ${TOKEN_ENV} in your secret manager or environment; the generated helper reads it (never commit the token).`;
  }
  return `Get the site token from Search → Sessions → Traffic, then replace ${TOKEN_PLACEHOLDER} in the generated code or snippet (or load it from your platform's secret store); never commit it.`;
};

const wiringStep = (framework: FrameworkId): string | null => {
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
      return `Wrap your Worker entry with wrapFetch:\n${WORKERS_WIRING}`;
    case "bun":
      return `Wrap your Bun fetch handler with wrapFetch:\n${FETCH_LITERAL_WIRING}`;
    case "deno":
      return `Wrap your Deno fetch handler with wrapFetch:\n${FETCH_LITERAL_WIRING}`;
    case "react-router":
      return `Add this middleware to app/root.tsx (React Router 7.9+ with future.v8_middleware):\n${REACT_ROUTER_WIRING}`;
    case "manual":
      return `Wire the probe manually with createAgentWatch:\n${MANUAL_WIRING}`;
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
): Promise<InitFilePlan[]> => {
  switch (framework) {
    case "next": {
      const major = majorOf(version);
      const useProxy = major === null || major >= 16;
      return [
        await planGeneratedFile(
          root,
          useProxy ? "proxy.ts" : "middleware.ts",
          nextSnippet(useProxy ? "proxy" : "middleware"),
          force,
        ),
      ];
    }
    case "astro":
      return [await planGeneratedFile(root, "src/middleware.ts", ASTRO_SNIPPET, force)];
    case "sveltekit":
      return [await planGeneratedFile(root, "src/hooks.server.ts", SVELTEKIT_SNIPPET, force)];
    case "nuxt":
      return [
        await planGeneratedFile(root, "server/middleware/agent-watch.ts", NUXT_SNIPPET, force),
      ];
    case "hono":
      return [await planGeneratedFile(root, "src/agent-watch.ts", HONO_SNIPPET, force)];
    case "express":
      return [await planGeneratedFile(root, "src/agent-watch.ts", EXPRESS_SNIPPET, force)];
    case "koa":
      return [await planGeneratedFile(root, "src/agent-watch.ts", KOA_SNIPPET, force)];
    case "fastify":
      return [await planGeneratedFile(root, "src/agent-watch.ts", FASTIFY_SNIPPET, force)];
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
  const files = await planFiles(framework, version, detection.root, options.force);
  const { pkg } = await readPackageJson(detection.root);
  const installed = dependenciesOf(pkg).has(PACKAGE_NAME);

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

  const wiring = wiringStep(framework);
  if (wiring !== null) steps.push(wiring);

  steps.push(`Run npx ${PACKAGE_NAME} check after deploy.`);
  steps.push(`Run npx ${PACKAGE_NAME} mock for local verification.`);

  const visibility: InitPlan["visibility"] =
    framework === "next" || framework === "nuxt"
      ? "request-only"
      : framework === "manual"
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
      `Generated code contains the placeholder token ${TOKEN_PLACEHOLDER}; replace it with your site token before deploying.`,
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
    }
    return 0;
  }

  if (options.json) {
    // --json 是非交互格式：不弹确认（提示会污染 stdout 的单文档契约）。
    // 没有 --yes 时先输出计划，再在 stderr 说明如何继续。
    const document = `${JSON.stringify(planAsJson(plan), null, 2)}\n`;
    if (writes.length > 0 && !options.yes) {
      io.stdout(document);
      io.stderr(
        "Refusing to write in JSON mode without --yes. Re-run with --yes, or use --dry-run to inspect only.\n",
      );
      return 2;
    }
    await applyFiles(plan);
    io.stdout(document);
    return 0;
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
  return 0;
};
