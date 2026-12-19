/**
 * Shared project detection / canonical ProjectProfile builder (Node-only; used by the
 * CLI `detect` + `init` commands, never imported by library entries).
 *
 * Framework detection is extracted from `init.ts` so `init` and `detect --json`
 * cannot drift: both consume the same analysis (`detectProject` / `detectProjectProfile`).
 * Scanning is strictly read-only and bounded (file/directory/byte limits; ignored dirs
 * such as node_modules, .git, dist and build are never descended into).
 */
import { readdir, readFile, stat } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { dirname, join, posix } from "node:path";

import type {
  ProjectAgentWatch,
  ProjectConfidence,
  ProjectContentConventions,
  ProjectFramework,
  ProjectPackageManager,
  ProjectProfile,
} from "../project-profile";
import type { PackageManager, ProjectDetection, WorkerEntry } from "./types";

export const PACKAGE_NAME = "@visdenda/agent-watch";

/** wrangler 配置按这个顺序读；只认第一个存在的文件。 */
const WRANGLER_CONFIGS = ["wrangler.jsonc", "wrangler.json", "wrangler.toml"] as const;
/** `main` 落在这些目录时是 adapter/构建生成的入口，不是用户自己的 Worker。 */
const GENERATED_ENTRY_DIRS = [
  "dist",
  "build",
  ".output",
  ".open-next",
  ".next",
  ".vercel",
  ".wrangler",
  "node_modules",
] as const;

const FRAMEWORK_LABELS: Record<ProjectFramework, string> = {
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
  vite: "Vite",
  manual: "Unknown project",
};

type PackageJson = {
  packageManager?: unknown;
  main?: unknown;
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
};

type FrameworkMatch = {
  framework: ProjectFramework;
  version: string | null;
  reason: string;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const errorCode = (error: unknown): string | null =>
  isObject(error) && typeof error.code === "string" ? error.code : null;

const isMissing = (error: unknown): boolean => {
  const code = errorCode(error);
  return code === "ENOENT" || code === "ENOTDIR";
};

const MAX_CONFIG_READ_BYTES = 512_000;

const readText = async (path: string, maxBytes = MAX_CONFIG_READ_BYTES): Promise<string | null> => {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > maxBytes) return null;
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
export const readPackageJsonAt = async (
  dir: string,
): Promise<{ pkg: PackageJson | null; problem: string | null }> => {
  const text = await readText(join(dir, "package.json"));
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
export const dependenciesOf = (pkg: PackageJson | null): Map<string, string> => {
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

type PackageManagerEvidence = {
  manager: ProjectPackageManager;
  /** 除了「没有证据」之外的检测依据（按既有顺序）。 */
  reasons: string[];
};

/**
 * packageManager 字段优先，其次按锁文件出现顺序；都没有时返回 unknown
 * （`detectProject` 为兼容旧 init 计划再回落到 npm）。
 *
 * monorepo 的子目录（如 apps/site）通常没有自己的锁文件，所以向上找到仓库根：
 * 每层先看 packageManager，再看锁文件，最近的一层胜出；遇到含 .git 的目录后停止。
 */
const detectPackageManager = async (
  root: string,
  pkg: PackageJson | null,
): Promise<PackageManagerEvidence> => {
  const lockfiles: ReadonlyArray<readonly [string, PackageManager]> = [
    ["pnpm-lock.yaml", "pnpm"],
    ["pnpm-workspace.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["bun.lockb", "bun"],
    ["bun.lock", "bun"],
    ["deno.lock", "deno"],
    ["package-lock.json", "npm"],
  ];

  const reasons: string[] = [];
  let dir = root;
  let depth = 0;
  while (depth < 10) {
    const candidate = depth === 0 ? pkg : (await readPackageJsonAt(dir)).pkg;
    const declared =
      typeof candidate?.packageManager === "string" ? candidate.packageManager : null;
    const where = depth === 0 ? "" : " (workspace root)";
    if (declared !== null) {
      const name = declared.split("@")[0]?.trim() ?? "";
      if (isPackageManager(name)) {
        reasons.push(`packageManager ${declared}${where}`);
        return { manager: name, reasons };
      }
      reasons.push(`unrecognized packageManager ${declared}${where}`);
    }

    for (const [file, manager] of lockfiles) {
      if (await pathExists(join(dir, file))) {
        reasons.push(`${file}${where}`);
        return { manager, reasons };
      }
    }

    if (await pathExists(join(dir, ".git"))) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
    depth += 1;
  }

  return { manager: "unknown", reasons };
};

export const majorOf = (version: string | null): number | null => {
  if (version === null) return null;
  const match = /(\d+)/.exec(version);
  return match === null ? null : Number(match[1]);
};

export const labelFor = (framework: ProjectFramework, version: string | null): string => {
  const name = FRAMEWORK_LABELS[framework] ?? FRAMEWORK_LABELS.manual;
  if (
    framework === "workers" ||
    framework === "bun" ||
    framework === "deno" ||
    framework === "vite" ||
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
  framework: ProjectFramework,
): FrameworkMatch | null => {
  if (!dependencies.has(name)) return null;
  const version = dependencies.get(name) ?? "";
  return {
    framework,
    version: version.length === 0 ? null : version,
    reason: version.length === 0 ? `dependency ${name}` : `dependency ${name}@${version}`,
  };
};

const isGeneratedEntry = (path: string): boolean => {
  const normalized = path.replace(/\\/g, "/");
  if (normalized.includes("_worker")) return true;
  return GENERATED_ENTRY_DIRS.some((dir) => normalized === dir || normalized.startsWith(`${dir}/`));
};

/**
 * wrangler `main` 指向用户自己的源文件时，这个入口包住整个应用。
 * 生成物（dist/_worker.js、.open-next/...、.wrangler/...）不算：那不是用户能改的入口。
 */
const detectWorkerEntry = async (root: string): Promise<WorkerEntry | null> => {
  for (const config of WRANGLER_CONFIGS) {
    const text = await readText(join(root, config));
    if (text === null) continue;
    const rawMain = config.endsWith(".toml")
      ? /^\s*main\s*=\s*"([^"]+)"/m.exec(text)?.[1]
      : /"main"\s*:\s*"([^"]+)"/.exec(text)?.[1];
    const main = rawMain?.trim();
    if (!main) return null;
    const path = main.replace(/\\/g, "/").replace(/^\.\//, "");
    if (isGeneratedEntry(path)) return null;
    if (!(await pathExists(join(root, path)))) return null;
    const source = (await readText(join(root, path))) ?? "";
    return { config, path, wired: source.includes(PACKAGE_NAME) };
  }
  return null;
};

type FrameworkDetection = {
  match: FrameworkMatch;
  workerEntry: WorkerEntry | null;
};

const detectFramework = async (
  root: string,
  dependencies: Map<string, string>,
  packageManager: ProjectPackageManager,
): Promise<FrameworkDetection> => {
  const orderedDependencies: ReadonlyArray<readonly [string, ProjectFramework]> = [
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
    ["vite", "vite"],
  ];
  let match: FrameworkMatch | null = null;
  for (const [name, framework] of orderedDependencies) {
    match = frameworkMatch(dependencies, name, framework);
    if (match !== null) break;
  }

  const workerEntry = await detectWorkerEntry(root);

  // Astro on Cloudflare with a user-owned Worker entry: the entry sees /v1, /api and
  // cached HTML that Astro middleware never sees, and wiring both counts twice.
  if (
    match !== null &&
    workerEntry !== null &&
    match.framework === "astro" &&
    dependencies.has("@astrojs/cloudflare")
  ) {
    return {
      workerEntry,
      match: {
        framework: "workers",
        version: null,
        reason: `${workerEntry.config} main ${workerEntry.path}: the Worker entry wraps the Astro handler; report there instead of adding middleware`,
      },
    };
  }

  if (match !== null) return { match, workerEntry };

  for (const file of ["wrangler.jsonc", "wrangler.toml", "wrangler.json"]) {
    if (await pathExists(join(root, file))) {
      return { match: { framework: "workers", version: null, reason: file }, workerEntry };
    }
  }

  for (const file of ["bun.lockb", "bun.lock"]) {
    if (await pathExists(join(root, file))) {
      return { match: { framework: "bun", version: null, reason: file }, workerEntry };
    }
  }
  if (packageManager === "bun") {
    return { match: { framework: "bun", version: null, reason: "Bun-only project" }, workerEntry };
  }

  for (const file of ["deno.json", "deno.jsonc", "deno.lock"]) {
    if (await pathExists(join(root, file))) {
      return { match: { framework: "deno", version: null, reason: file }, workerEntry };
    }
  }

  return {
    workerEntry,
    match: {
      framework: "manual",
      version: null,
      reason: "no framework dependency or config file matched",
    },
  };
};

// —— bounded read-only project scan ——

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".output",
  ".svelte-kit",
  ".astro",
  ".vercel",
  ".wrangler",
  ".turbo",
  "coverage",
  ".cache",
  ".pnpm-store",
  ".yarn",
  "out",
  "tmp",
  "temp",
]);

const IGNORED_FILES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "deno.lock",
]);

const MAX_SCAN_FILES = 240;
const MAX_SCAN_DIRECTORIES = 160;
const MAX_SCAN_DEPTH = 5;
const MAX_SCAN_ENTRIES_PER_DIR = 120;
const MAX_SCAN_FILE_BYTES = 128_000;
const MAX_SCAN_TOTAL_BYTES = 1_000_000;

const TEXT_EXTENSIONS = new Set([
  ".json",
  ".jsonc",
  ".toml",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
  ".md",
  ".mdx",
  ".markdown",
  ".astro",
  ".svelte",
  ".vue",
  ".html",
  ".htm",
  ".yaml",
  ".yml",
  ".txt",
]);

const DIR_PRIORITY = new Map([
  ["content", 0],
  ["src", 1],
  ["app", 2],
  ["pages", 3],
  ["posts", 4],
  ["blog", 5],
  ["server", 6],
  ["data", 7],
  ["public", 8],
  ["articles", 9],
  ["docs", 10],
  ["config", 11],
]);

type ProjectScan = {
  root: string;
  files: Map<string, string>;
  directories: Set<string>;
  truncated: boolean;
};

const extLower = (path: string): string => {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot).toLowerCase();
};

const stemLower = (path: string): string => {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return (dot <= 0 ? base : base.slice(0, dot)).toLowerCase();
};

const isIgnoredFile = (name: string): boolean => {
  if (IGNORED_FILES.has(name)) return true;
  const lower = name.toLowerCase();
  if (/(?:^|\.)min\.(?:js|mjs|cjs|css)$/.test(lower)) return true;
  if (lower.endsWith(".d.ts")) return true;
  if (lower.endsWith(".tsbuildinfo")) return true;
  return false;
};

const compareDirents = (a: Dirent, b: Dirent): number => {
  const aDir = a.isDirectory();
  const bDir = b.isDirectory();
  if (aDir !== bDir) return aDir ? 1 : -1; // root/config files first
  if (aDir) {
    const pa = DIR_PRIORITY.get(a.name.toLowerCase()) ?? 100;
    const pb = DIR_PRIORITY.get(b.name.toLowerCase()) ?? 100;
    if (pa !== pb) return pa - pb;
  }
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
};

const scanProject = async (root: string): Promise<ProjectScan> => {
  const files = new Map<string, string>();
  const directories = new Set<string>();
  let dirCount = 0;
  let bytesRead = 0;
  let truncated = false;
  let budgetExhausted = false;

  const walk = async (dirAbs: string, relDir: string, depth: number): Promise<void> => {
    if (budgetExhausted) return;
    if (dirCount >= MAX_SCAN_DIRECTORIES) {
      truncated = true;
      return;
    }
    dirCount += 1;
    if (relDir !== "") directories.add(relDir);

    let entries: Dirent[];
    try {
      entries = await readdir(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    const sorted = [...entries].sort(compareDirents);
    let seen = 0;

    for (const entry of sorted) {
      if (budgetExhausted) return;
      if (seen >= MAX_SCAN_ENTRIES_PER_DIR) {
        truncated = true;
        break;
      }
      if (entry.isSymbolicLink()) continue;
      const name = entry.name;
      const rel = relDir === "" ? name : `${relDir}/${name}`;
      const abs = join(dirAbs, name);

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(name) || name.startsWith(".")) continue;
        if (depth >= MAX_SCAN_DEPTH) {
          truncated = true;
          continue;
        }
        seen += 1;
        await walk(abs, rel, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      if (isIgnoredFile(name)) continue;
      const ext = extLower(name);
      if (!TEXT_EXTENSIONS.has(ext) && name !== "Dockerfile" && name !== "Makefile") continue;

      seen += 1;
      if (files.size >= MAX_SCAN_FILES) {
        truncated = true;
        budgetExhausted = true;
        return;
      }
      let info;
      try {
        info = await stat(abs);
      } catch {
        continue;
      }
      if (!info.isFile()) continue;
      if (info.size > MAX_SCAN_FILE_BYTES) {
        truncated = true;
        continue;
      }
      if (bytesRead + info.size > MAX_SCAN_TOTAL_BYTES) {
        truncated = true;
        budgetExhausted = true;
        return;
      }
      let content: string;
      try {
        content = await readFile(abs, "utf8");
      } catch {
        continue;
      }
      files.set(rel, content);
      bytesRead += info.size;
    }
  };

  await walk(root, "", 0);
  return { root, files, directories, truncated };
};

// —— content conventions ——

// 与后端 GitHub analyzer 的 KNOWN_CONTENT_PREFIXES 同序：具体栏目目录先于通用
// `content`/`src/content`，确保同一仓库两处输出同一 contentRoot（文章输出路径落回栏目目录）。
const CONTENT_ROOT_CANDIDATES = [
  "src/content/blog",
  "src/content/posts",
  "src/content/articles",
  "content/blog",
  "content/posts",
  "content/articles",
  "src/pages/blog",
  "src/pages/posts",
  "pages/blog",
  "pages/posts",
  "app/blog",
  "app/posts",
  "src/app/blog",
  "src/app/posts",
  "src/content",
  "content",
  "posts",
  "src/posts",
  "src/blog",
  "blog",
  "_posts",
  "src/data",
  "data",
  "articles",
  "src/articles",
  "news",
  "src/news",
  "docs",
  "src/docs",
] as const;

const MARKDOWN_EXTENSIONS = new Set([".md", ".mdx", ".markdown"]);
const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
  ".astro",
  ".svelte",
  ".vue",
]);
const DATA_NAME_PATTERN =
  /^(?:posts?|articles?|blogPosts?|blog_posts?|news|guides?|tutorials?|entries|items|stories|pages)$/i;

type DataArrayMatch = {
  path: string;
  name: string;
};

const isConfigLikeFile = (path: string): boolean => {
  const base = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (base === "package.json") return true;
  if (base.endsWith(".config.ts") || base.endsWith(".config.js") || base.endsWith(".config.mjs")) {
    return true;
  }
  return /^(?:vite|next|astro|nuxt|svelte|tailwind|postcss|eslint|prettier|react-router|wrangler|vitest|playwright|drizzle|tsup|rollup|webpack)\.config\./.test(
    base,
  );
};

const dataArrayNameInContent = (content: string): string | null => {
  const declared =
    /\b(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]{0,80})?=\s*\[/g;
  for (const match of content.matchAll(declared)) {
    const name = match[1] ?? "";
    if (name === "") continue;
    if (DATA_NAME_PATTERN.test(name)) return name;
    const tail = content.slice(match.index + match[0].length, match.index + match[0].length + 600);
    if (/\b(?:slug|title)\s*:/.test(tail)) return name;
  }
  const bare = /\b([A-Za-z_$][\w$]*)\s*=\s*\[/g;
  for (const match of content.matchAll(bare)) {
    const name = match[1] ?? "";
    if (DATA_NAME_PATTERN.test(name)) return name;
  }
  return null;
};

const findDataArrays = (scan: ProjectScan): DataArrayMatch[] => {
  const matches: DataArrayMatch[] = [];
  const paths = [...scan.files.keys()].sort();
  for (const path of paths) {
    if (isConfigLikeFile(path)) continue;
    const content = scan.files.get(path) ?? "";
    const ext = extLower(path);
    if (CODE_EXTENSIONS.has(ext)) {
      const name = dataArrayNameInContent(content);
      if (name !== null) matches.push({ path, name });
      continue;
    }
    if (ext === ".json" && DATA_NAME_PATTERN.test(stemLower(path))) {
      const trimmed = content.trim();
      if (trimmed.startsWith("[") && /"(?:slug|title)"\s*:/.test(content)) {
        matches.push({ path, name: stemLower(path) });
      }
    }
  }
  return matches;
};

const parseFrontmatterFields = (content: string): string[] => {
  const normalized = content.replace(/^\uFEFF/, "");
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(normalized);
  if (match === null) return [];
  const fields: string[] = [];
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    if (/^\s*$/.test(line) || /^\s*#/.test(line)) continue;
    if (/^[ \t]/.test(line)) continue;
    const key = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:/.exec(line);
    if (key?.[1] !== undefined && !fields.includes(key[1])) fields.push(key[1]);
  }
  return fields;
};

const sectionForDataName = (name: string): string => {
  const lower = name.toLowerCase();
  if (lower.includes("blog")) return "blog";
  if (lower.includes("article")) return "articles";
  if (lower.includes("post")) return "posts";
  if (lower.includes("news")) return "news";
  if (lower.includes("guide") || lower.includes("tutorial")) return "guides";
  return lower.replace(/_/g, "-");
};

const cleanRouteSegments = (segments: string[]): string[] =>
  segments.filter((segment) => segment !== "" && !/^\(.*\)$/.test(segment));

const routeFromNextAppFile = (path: string): string | null => {
  const match = /^(?:src\/)?app\/(.*\/)?page\.(?:tsx|ts|jsx|js|mdx|md)$/.exec(path);
  if (match === null) return null;
  const dir = (match[1] ?? "").replace(/\/$/, "");
  const segments = cleanRouteSegments(dir.split("/"));
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
};

const routeFromNextPagesFile = (path: string): string | null => {
  const match = /^(?:src\/)?pages\/(.+)\.(?:tsx|ts|jsx|js|mdx|md)$/.exec(path);
  if (match === null) return null;
  const rel = (match[1] ?? "").replace(/\/index$/, "").replace(/^index$/, "");
  if (rel === "") return "/";
  const segments = cleanRouteSegments(rel.split("/"));
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
};

const routeFromOtherFrameworkFile = (path: string): string | null => {
  const astro = /^src\/pages\/(.+)\.(?:astro|md|mdx|md)$/.exec(path);
  if (astro !== null) {
    const rel = (astro[1] ?? "").replace(/\/index$/, "").replace(/^index$/, "");
    const segments = cleanRouteSegments(rel.split("/"));
    return segments.length === 0 ? "/" : `/${segments.join("/")}`;
  }
  const svelte = /^src\/routes\/(.*?)(?:\/\+page(?:\.server)?\.(?:svelte|ts|js|md|mdx))$/.exec(
    path,
  );
  if (svelte !== null) {
    const segments = cleanRouteSegments((svelte[1] ?? "").split("/"));
    return segments.length === 0 ? "/" : `/${segments.join("/")}`;
  }
  const nuxt = /^(?:app\/)?pages\/(.+)\.(?:vue|md|mdx|md)$/.exec(path);
  if (nuxt !== null) {
    const rel = (nuxt[1] ?? "").replace(/\/index$/, "").replace(/^index$/, "");
    const segments = cleanRouteSegments(rel.split("/"));
    return segments.length === 0 ? "/" : `/${segments.join("/")}`;
  }
  const reactRouter = /^app\/routes\/(.+)\.(?:tsx|ts|jsx|js)$/.exec(path);
  if (reactRouter !== null) {
    const raw = (reactRouter[1] ?? "").replace(/\/_?index$/, "").replace(/^_?index$/, "");
    if (raw === "") return "/";
    const segments = raw
      .split("/")
      .flatMap((segment) => segment.split("."))
      .filter((segment) => segment !== "")
      .filter((segment) => !/^\(.*\)$/.test(segment))
      .map((segment) => {
        if (segment.startsWith("$") && segment.length > 1) return `:${segment.slice(1)}`;
        if (segment.startsWith(":")) return segment;
        if (/^\[.+\]$/.test(segment)) return segment;
        return segment;
      });
    return segments.length === 0 ? "/" : `/${segments.join("/")}`;
  }
  return null;
};

const GENERIC_CONTENT_BASENAMES = new Set([
  "content",
  "src/content",
  "data",
  "src/data",
  "src",
  "app",
  "pages",
]);

/** 统一下游契约的动态段写法：`[slug]` / `[[slug]]` / `[post]` → `:slug`（与 ArticleStructureProfile 同源）。 */
const normalizeRoutePatternTokens = (pattern: string): string =>
  pattern
    .split("/")
    .map((segment) => {
      const match = /^\[\[?\.{0,3}([^\]]+)\]\]?$/.exec(segment);
      return match?.[1] ? `:${match[1].replace(/^\.+/, "")}` : segment;
    })
    .join("/");

const routePatternFor = (params: {
  framework: ProjectFramework;
  contentRoot: string | null;
  mdFiles: string[];
  dataArrays: DataArrayMatch[];
  scan: ProjectScan;
}): string | null => {
  const { framework, contentRoot, mdFiles, dataArrays, scan } = params;
  const filesUnderRoot =
    contentRoot === null ? [] : mdFiles.filter((file) => file.startsWith(`${contentRoot}/`));

  if (framework === "next") {
    const routeFiles = mdFiles.filter(
      (file) =>
        file.startsWith("app/") ||
        file.startsWith("src/app/") ||
        file.startsWith("pages/") ||
        file.startsWith("src/pages/"),
    );
    const routeFromFile = routeFiles
      .map((file) => routeFromNextAppFile(file) ?? routeFromNextPagesFile(file))
      .find((route): route is string => route !== null);
    if (routeFromFile !== undefined && routeFromFile !== null)
      return normalizeRoutePatternTokens(routeFromFile);
  }

  if (filesUnderRoot.length > 0) {
    const nonIndex = filesUnderRoot.filter(
      (file) => !/(?:^|\/)(?:index|readme|page)\.(?:md|mdx|markdown)$/i.test(file),
    );
    const sample = nonIndex[0] ?? filesUnderRoot[0] ?? "";
    if (sample !== "") {
      const rel = sample.slice(contentRoot!.length + 1);
      const dir = posix.dirname(rel);
      const segments = dir === "." ? [] : dir.split("/").filter(Boolean);
      const dynamic = segments.some(
        (segment) => /^\[.+\]$/.test(segment) || segment.startsWith(":"),
      );
      if (dynamic) {
        return normalizeRoutePatternTokens(`/${segments.join("/")}`).slice(0, 200);
      }
      const rootBase = contentRoot === null ? "" : posix.basename(contentRoot);
      const prefix =
        segments.length > 0
          ? segments
          : rootBase !== "" && !GENERIC_CONTENT_BASENAMES.has(rootBase)
            ? [rootBase]
            : [];
      const pattern = prefix.length === 0 ? "/:slug" : `/${prefix.join("/")}/:slug`;
      return normalizeRoutePatternTokens(pattern).slice(0, 200);
    }
  }

  if (dataArrays.length > 0) {
    const first = dataArrays[0]!;
    const section = sectionForDataName(first.name);
    return `/${section}/:slug`.slice(0, 200);
  }

  // Route files without markdown content: use a dynamic route if one exists.
  const sorted = [...scan.files.keys()].sort();
  for (const file of sorted) {
    const route =
      framework === "next"
        ? (routeFromNextAppFile(file) ?? routeFromNextPagesFile(file))
        : routeFromOtherFrameworkFile(file);
    if (route !== null && (/\[[^\]/]+\]/.test(route) || /:[A-Za-z]/.test(route))) {
      return normalizeRoutePatternTokens(route).slice(0, 200);
    }
  }
  return null;
};

const IMAGE_EXTENSIONS = /\.(?:png|jpe?g|webp|avif|gif|svg)(?:[?#].*)?$/i;

const cleanImageRef = (raw: string): string | null => {
  let ref = raw.trim();
  const space = ref.search(/\s/);
  if (space > 0) ref = ref.slice(0, space);
  ref = ref.replace(/^<|>$/g, "");
  if (ref === "") return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ref)) return null;
  ref = ref.split("#")[0]!.split("?")[0]!;
  if (!IMAGE_EXTENSIONS.test(ref)) return null;
  return ref.replace(/\\/g, "/");
};

const collectImageRefs = (
  scan: ProjectScan,
  mdFiles: string[],
  dataArrays: DataArrayMatch[],
): string[] => {
  const refs: string[] = [];
  const mdSamples = mdFiles.slice(0, 12);
  for (const path of mdSamples) {
    const content = scan.files.get(path) ?? "";
    for (const match of content.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
      const ref = cleanImageRef(match[1] ?? "");
      if (ref !== null) refs.push(ref);
    }
    for (const match of content.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
      const ref = cleanImageRef(match[1] ?? "");
      if (ref !== null) refs.push(ref);
    }
    for (const match of content.matchAll(
      /^\s*(?:image|coverImage|cover_image|ogImage|og_image|heroImage|thumbnail)\s*:\s*["']?([^"'\n#]+)["']?/gim,
    )) {
      const ref = cleanImageRef(match[1] ?? "");
      if (ref !== null) refs.push(ref);
    }
  }
  for (const data of dataArrays.slice(0, 8)) {
    const content = scan.files.get(data.path) ?? "";
    for (const match of content.matchAll(
      /["'`]((?:\.\.?\/|\/)?(?:public\/|static\/)?(?:images|img|uploads|media|assets)\/[^"'`\s)]+\.(?:png|jpe?g|webp|avif|gif|svg))["'`]/gi,
    )) {
      const ref = cleanImageRef(match[1] ?? "");
      if (ref !== null) refs.push(ref);
    }
  }
  return refs;
};

const imagePathPatternFor = (params: {
  scan: ProjectScan;
  mdFiles: string[];
  dataArrays: DataArrayMatch[];
}): string | null => {
  const { scan, mdFiles, dataArrays } = params;
  const refs = collectImageRefs(scan, mdFiles, dataArrays);
  if (refs.length > 0) {
    const counts = new Map<string, number>();
    for (const ref of refs) {
      const dir = posix.dirname(ref);
      const normalized = dir === "." ? "." : dir.replace(/\/+$/, "") || "/";
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
    }
    const ranked = [...counts.entries()].sort(
      (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
    );
    const dir = ranked[0]?.[0];
    if (dir !== undefined) {
      const pattern = dir === "/" ? "/:filename" : `${dir}/:filename`;
      return normalizeRoutePatternTokens(pattern).slice(0, 200);
    }
  }

  const staticDirs = [...scan.directories]
    .filter((dir) => /^(?:public|static)\/(?:images|img|uploads)(?:\/[^/]+)?$/.test(dir))
    .sort((a, b) => {
      const depthDiff = b.split("/").length - a.split("/").length;
      return depthDiff !== 0 ? depthDiff : a < b ? -1 : a > b ? 1 : 0;
    });
  const dir = staticDirs[0];
  if (dir !== undefined) {
    const withoutPrefix = dir.replace(/^(?:public|static)\//, "");
    return `/${withoutPrefix}/:filename`.slice(0, 200);
  }
  return null;
};

const detectContentConventions = (
  scan: ProjectScan,
  framework: ProjectFramework,
  dataArrays: DataArrayMatch[],
): { conventions: ProjectContentConventions; reasons: string[] } => {
  const mdFiles = [...scan.files.keys()]
    .filter((path) => MARKDOWN_EXTENSIONS.has(extLower(path)))
    .sort();

  const hasContentBelow = (dir: string): boolean =>
    mdFiles.some((file) => file.startsWith(`${dir}/`)) ||
    dataArrays.some((entry) => entry.path.startsWith(`${dir}/`));

  let contentRoot: string | null = null;
  for (const candidate of CONTENT_ROOT_CANDIDATES) {
    if (hasContentBelow(candidate)) {
      contentRoot = candidate;
      break;
    }
  }
  if (contentRoot === null) {
    const mdWithDir = mdFiles.find((file) => file.includes("/"));
    if (mdWithDir !== undefined) {
      contentRoot = posix.dirname(mdWithDir);
    } else if (dataArrays.length > 0) {
      const dir = posix.dirname(dataArrays[0]!.path);
      contentRoot = dir === "." ? null : dir;
    }
  }

  const mdUnderRoot =
    contentRoot === null ? [] : mdFiles.filter((file) => file.startsWith(`${contentRoot}/`));
  const dataUnderRoot =
    contentRoot === null
      ? []
      : dataArrays.filter((entry) => entry.path.startsWith(`${contentRoot}/`));

  const fileExtensions = [
    ...new Set(
      mdUnderRoot.map((file) => extLower(file)).filter((ext) => ext !== "" && ext.length <= 16),
    ),
  ]
    .sort()
    .slice(0, 12);

  const frontmatterFields: string[] = [];
  for (const file of mdUnderRoot.slice(0, 8)) {
    const content = scan.files.get(file) ?? "";
    for (const field of parseFrontmatterFields(content)) {
      if (frontmatterFields.length >= 40) break;
      const safe = field.slice(0, 64);
      if (!frontmatterFields.includes(safe)) frontmatterFields.push(safe);
    }
    if (frontmatterFields.length >= 40) break;
  }

  const usesDataArray = dataArrays.length > 0;
  const routePattern = routePatternFor({
    framework,
    contentRoot,
    mdFiles,
    dataArrays,
    scan,
  });
  const imagePathPattern = imagePathPatternFor({ scan, mdFiles, dataArrays });

  const conventions: ProjectContentConventions = {
    contentRoot: contentRoot === null ? null : contentRoot.slice(0, 256),
    routePattern: routePattern === null ? null : routePattern.slice(0, 200),
    fileExtensions,
    frontmatterFields,
    usesDataArray,
    imagePathPattern: imagePathPattern === null ? null : imagePathPattern.slice(0, 200),
  };

  const reasons: string[] = [];
  if (contentRoot !== null) {
    const mdCount = mdUnderRoot.length;
    const dataCount = dataUnderRoot.length;
    if (mdCount > 0) {
      reasons.push(
        `content root ${contentRoot} (${mdCount} markdown file${mdCount === 1 ? "" : "s"})`,
      );
    } else if (dataCount > 0) {
      reasons.push(
        `content root ${contentRoot} (${dataCount} data file${dataCount === 1 ? "" : "s"})`,
      );
    }
  }
  if (fileExtensions.length > 0) reasons.push(`content extensions ${fileExtensions.join(", ")}`);
  if (frontmatterFields.length > 0) {
    reasons.push(`frontmatter fields ${frontmatterFields.join(", ")}`);
  }
  if (routePattern !== null) reasons.push(`route pattern ${routePattern}`);
  if (usesDataArray) {
    const first = dataArrays[0]!;
    reasons.push(`data array ${first.name} in ${first.path}`);
  }
  if (imagePathPattern !== null) reasons.push(`image path pattern ${imagePathPattern}`);

  return { conventions, reasons };
};

// —— agent-watch wiring ——

const PROBE_IMPORT =
  /(?:\bfrom\s+|\brequire\(\s*|\bimport\(\s*)["']@visdenda\/agent-watch(?:\/(?:workers|node|hono|next))?["']/;
const MARKDOWN_IMPORT =
  /(?:\bfrom\s+|\brequire\(\s*|\bimport\(\s*)["']@visdenda\/agent-watch\/markdown["']/;
const MARKDOWN_CALL = /\bmarkdownNegotiation\s*\(/;
const AGENT_WATCH_MARKER = /\/\/\s*agent-watch:start\b/;

const PROBE_CANDIDATE_PATHS = [
  "proxy.ts",
  "middleware.ts",
  "src/proxy.ts",
  "src/middleware.ts",
  "src/hooks.server.ts",
  "server/middleware/agent-watch.ts",
  "src/agent-watch.ts",
  "src/worker.ts",
  "worker.ts",
  "src/index.ts",
  "index.ts",
  "src/server.ts",
  "server.ts",
  "src/app.ts",
  "app.ts",
];

type AgentWatchDetection = {
  agentWatch: ProjectAgentWatch;
  markdownNegotiation: boolean;
  reasons: string[];
};

const detectAgentWatch = (
  scan: ProjectScan,
  dependencies: Map<string, string>,
  workerEntry: WorkerEntry | null,
): AgentWatchDetection => {
  const packageInstalled = dependencies.has(PACKAGE_NAME);
  const rawVersion = dependencies.get(PACKAGE_NAME) ?? "";
  const trimmedVersion = rawVersion.trim();
  const version = packageInstalled && trimmedVersion !== "" ? trimmedVersion.slice(0, 32) : null;

  const codeFiles = [...scan.files.keys()]
    .filter((path) => CODE_EXTENSIONS.has(extLower(path)))
    .sort();
  const ordered = [...(workerEntry !== null ? [workerEntry.path] : []), ...PROBE_CANDIDATE_PATHS];
  const seenOrdered = new Set<string>();
  const orderedFiles: string[] = [];
  for (const path of ordered) {
    if (seenOrdered.has(path)) continue;
    seenOrdered.add(path);
    if (codeFiles.includes(path)) orderedFiles.push(path);
  }
  for (const path of codeFiles) {
    if (!seenOrdered.has(path)) orderedFiles.push(path);
  }

  let probePath: string | null = null;
  let markdownPath: string | null = null;
  let markdownNegotiation = false;

  if (workerEntry?.wired) probePath = workerEntry.path;

  for (const path of orderedFiles) {
    const content = scan.files.get(path) ?? "";
    if (probePath === null && (PROBE_IMPORT.test(content) || AGENT_WATCH_MARKER.test(content))) {
      probePath = path;
    }
    if (MARKDOWN_IMPORT.test(content) || MARKDOWN_CALL.test(content)) {
      markdownNegotiation = true;
      if (markdownPath === null) markdownPath = path;
    }
  }

  // `installed` 与 wiring 判定一致：仅 package.json 声明依赖但没有任何 probe/markdown
  // 接线不算 installed（缺接线要生成独立 PR）；同时保留 dependency 证据与 version。
  const wired = probePath !== null || markdownNegotiation;
  const installed = packageInstalled && wired;
  const agentWatch: ProjectAgentWatch = {
    installed,
    version: packageInstalled ? version : null,
    probePath: probePath === null ? null : probePath.slice(0, 256),
    markdownNegotiation: wired ? markdownNegotiation : false,
  };
  markdownNegotiation = wired ? markdownNegotiation : false;

  const reasons: string[] = [];
  if (packageInstalled) {
    reasons.push(
      version === null
        ? `dependency ${PACKAGE_NAME}`
        : `dependency ${PACKAGE_NAME}@${trimmedVersion}`,
    );
  } else {
    reasons.push(`${PACKAGE_NAME} not declared in package.json`);
  }
  if (probePath !== null) reasons.push(`probe wiring in ${probePath}`);
  if (markdownNegotiation && markdownPath !== null) {
    reasons.push(`markdown negotiation wiring in ${markdownPath}`);
  }
  return { agentWatch, markdownNegotiation, reasons };
};

// —— router / entry ——

const hasDir = (scan: ProjectScan, dir: string): boolean => {
  if (scan.directories.has(dir)) return true;
  for (const existing of scan.directories) {
    if (existing.startsWith(`${dir}/`)) return true;
  }
  return false;
};

const detectRouter = (
  scan: ProjectScan,
  framework: ProjectFramework,
  dependencies: Map<string, string>,
  version: string | null,
): string | null => {
  switch (framework) {
    case "next": {
      if (hasDir(scan, "app") || hasDir(scan, "src/app")) return "app-router";
      if (hasDir(scan, "pages") || hasDir(scan, "src/pages")) return "pages-router";
      const major = majorOf(version);
      return major === null || major >= 13 ? "app-router" : "pages-router";
    }
    case "astro":
    case "sveltekit":
    case "nuxt":
      return "file-based";
    case "react-router": {
      if (dependencies.has("@react-router/dev")) return "framework-mode";
      let code = "";
      for (const [path, content] of scan.files) {
        if (CODE_EXTENSIONS.has(extLower(path))) code += `\n${content}`;
      }
      if (
        /\b(?:createBrowserRouter|createHashRouter|createMemoryRouter|RouterProvider)\b/.test(code)
      ) {
        return "data-mode";
      }
      return "declarative-mode";
    }
    default:
      return null;
  }
};

const firstExisting = (scan: ProjectScan, candidates: readonly string[]): string | null => {
  for (const candidate of candidates) {
    if (scan.files.has(candidate)) return candidate;
  }
  return null;
};

const NODE_ENTRY_CANDIDATES = [
  "src/index.ts",
  "src/index.tsx",
  "src/index.js",
  "src/index.mjs",
  "src/server.ts",
  "src/server.tsx",
  "src/server.js",
  "src/server.mjs",
  "src/app.ts",
  "src/app.tsx",
  "src/app.js",
  "src/main.ts",
  "index.ts",
  "index.js",
  "index.mjs",
  "server.ts",
  "server.js",
  "server.mjs",
  "app.ts",
  "app.js",
  "main.ts",
  "main.js",
] as const;

const detectEntry = (
  scan: ProjectScan,
  framework: ProjectFramework,
  workerEntry: WorkerEntry | null,
  pkg: PackageJson | null,
): string | null => {
  const packageMain =
    typeof pkg?.main === "string" && pkg.main.trim() !== ""
      ? pkg.main.trim().replace(/\\/g, "/").replace(/^\.\//, "")
      : null;

  let entry: string | null = null;
  switch (framework) {
    case "workers":
      entry =
        workerEntry?.path ??
        firstExisting(scan, ["src/worker.ts", "worker.ts", "src/index.ts", "index.ts"]);
      break;
    case "next":
      entry = firstExisting(scan, [
        "proxy.ts",
        "src/proxy.ts",
        "middleware.ts",
        "src/middleware.ts",
      ]);
      break;
    case "astro":
      entry = firstExisting(scan, ["src/middleware.ts"]);
      break;
    case "sveltekit":
      entry = firstExisting(scan, ["src/hooks.server.ts"]);
      break;
    case "nuxt":
      entry = firstExisting(scan, ["server/middleware/agent-watch.ts"]);
      break;
    case "react-router":
      entry = firstExisting(scan, ["app/root.tsx", "app/root.ts", "app/root.jsx", "src/root.tsx"]);
      break;
    case "vite":
      entry = firstExisting(scan, [
        "index.html",
        "src/main.tsx",
        "src/main.ts",
        "src/main.jsx",
        "src/main.js",
      ]);
      break;
    case "hono":
    case "express":
    case "fastify":
    case "koa":
    case "bun":
    case "deno":
    case "manual": {
      if (packageMain !== null && scan.files.has(packageMain)) {
        entry = packageMain;
      } else {
        entry = firstExisting(scan, NODE_ENTRY_CANDIDATES);
      }
      break;
    }
    default:
      entry = null;
  }
  return entry === null ? null : entry.slice(0, 256);
};

// —— analysis / public API ——

const trimReason = (reason: string): string => {
  const trimmed = reason.trim();
  return trimmed.length <= 200 ? trimmed : trimmed.slice(0, 200);
};

const finalizeReasons = (reasons: readonly string[]): string[] => {
  const result: string[] = [];
  for (const raw of reasons) {
    const reason = trimReason(raw);
    if (reason === "" || result.includes(reason)) continue;
    result.push(reason);
    if (result.length >= 20) break;
  }
  return result;
};

const emptyConventions = (): ProjectContentConventions => ({
  contentRoot: null,
  routePattern: null,
  fileExtensions: [],
  frontmatterFields: [],
  usesDataArray: false,
  imagePathPattern: null,
});

const emptyAgentWatch = (): ProjectAgentWatch => ({
  installed: false,
  version: null,
  probePath: null,
  markdownNegotiation: false,
});

export type AnalyzeProjectOptions = {
  framework?: ProjectFramework;
  now?: Date;
};

export type ProjectAnalysis = {
  root: string;
  profile: ProjectProfile;
  detection: ProjectDetection;
};

const detectedAtOf = (now: Date | undefined): string => (now ?? new Date()).toISOString();

const defaultProfile = (params: {
  framework: ProjectFramework;
  reasons: string[];
  detectedAt: string;
  confidence: ProjectConfidence;
}): ProjectProfile => ({
  framework: params.framework,
  frameworkVersion: null,
  router: null,
  entry: null,
  packageManager: "unknown",
  agentWatch: emptyAgentWatch(),
  markdownNegotiation: false,
  contentConventions: emptyConventions(),
  confidence: params.confidence,
  reasons: finalizeReasons(params.reasons),
  detectedAt: params.detectedAt,
});

/** Single shared analysis: both `detectProject` (init/doctor) and `detectProjectProfile` use it. */
export const analyzeProject = async (
  root: string,
  options: AnalyzeProjectOptions = {},
): Promise<ProjectAnalysis> => {
  const detectedAt = detectedAtOf(options.now);
  try {
    const initialReasons: string[] = [];
    const { pkg, problem } = await readPackageJsonAt(root);
    if (problem !== null) initialReasons.push(problem);
    const dependencies = dependenciesOf(pkg);
    const pm = await detectPackageManager(root, pkg);
    initialReasons.push(...pm.reasons);
    const { match, workerEntry } = await detectFramework(root, dependencies, pm.manager);
    if (!initialReasons.includes(match.reason)) initialReasons.push(match.reason);

    const override = options.framework;
    const overridden = override !== undefined && override !== match.framework;
    const effectiveFramework = override ?? match.framework;
    const version = overridden ? null : match.version;

    const detectionPm: PackageManager = pm.manager === "unknown" ? "npm" : pm.manager;
    const detectionReasons = finalizeReasons(
      pm.manager === "unknown"
        ? [
            ...initialReasons.slice(0, initialReasons.length - 1),
            "no package manager or lockfile found; defaulting to npm",
            match.reason,
          ]
        : initialReasons,
    );
    const detection: ProjectDetection = {
      root,
      framework: effectiveFramework,
      label: labelFor(effectiveFramework, version),
      version,
      packageManager: detectionPm,
      reasons: detectionReasons,
      workerEntry,
    };

    const profileReasons: string[] = [];
    if (problem !== null) profileReasons.push(problem);
    profileReasons.push(...pm.reasons);
    if (pm.manager === "unknown") profileReasons.push("no package manager or lockfile found");
    if (!profileReasons.includes(match.reason)) profileReasons.push(match.reason);
    if (overridden) profileReasons.push("overridden by --framework");

    const scan = await scanProject(root);
    const dataArrays = findDataArrays(scan);
    const content = detectContentConventions(scan, effectiveFramework, dataArrays);
    const agent = detectAgentWatch(scan, dependencies, workerEntry);

    const router = detectRouter(scan, effectiveFramework, dependencies, version);
    const entry = detectEntry(scan, effectiveFramework, workerEntry, pkg);

    profileReasons.push(...content.reasons, ...agent.reasons);

    let confidence: ProjectConfidence;
    if (overridden) {
      confidence = "medium";
    } else if (match.framework === "manual") {
      confidence = "low";
    } else {
      confidence = "high";
    }

    const profile: ProjectProfile = {
      framework: effectiveFramework,
      frameworkVersion: version === null ? null : version.slice(0, 32),
      router,
      entry,
      packageManager: pm.manager,
      agentWatch: agent.agentWatch,
      markdownNegotiation: agent.markdownNegotiation,
      contentConventions: content.conventions,
      confidence,
      reasons: finalizeReasons(profileReasons),
      detectedAt,
    };

    return { root, profile, detection };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const reason = `detection failed: ${message}`;
    return {
      root,
      profile: defaultProfile({
        framework: options.framework ?? "manual",
        reasons: [reason],
        detectedAt,
        confidence: "low",
      }),
      detection: {
        root,
        framework: options.framework ?? "manual",
        label: labelFor(options.framework ?? "manual", null),
        version: null,
        packageManager: "npm",
        reasons: [reason],
        workerEntry: null,
      },
    };
  }
};

/** Current shape consumed by `init`/`doctor`. */
export const detectProject = async (root: string): Promise<ProjectDetection> => {
  const analysis = await analyzeProject(root);
  return analysis.detection;
};

/** Canonical ProjectProfile consumed by `detect --json` and reusable by other analyzers. */
export const detectProjectProfile = async (
  root: string,
  options: AnalyzeProjectOptions = {},
): Promise<ProjectProfile> => {
  const analysis = await analyzeProject(root, options);
  return analysis.profile;
};

export { isMissing };
