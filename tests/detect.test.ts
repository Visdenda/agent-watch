import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  detectProjectProfile,
  parseCliArgs,
  runCli,
  type CliIO,
  type ProjectProfile,
} from "@visdenda/agent-watch/cli";

const TMP_ROOT = tmpdir();
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const makeRoot = async (): Promise<string> => {
  const root = await mkdtemp(join(TMP_ROOT, "agent-watch-detect-"));
  roots.push(root);
  return root;
};

const writeText = async (root: string, name: string, content: string): Promise<void> => {
  const target = join(root, name);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
};

const writeJson = async (root: string, name: string, value: unknown): Promise<void> => {
  await writeText(root, name, `${JSON.stringify(value, null, 2)}\n`);
};

const capture = (overrides: Partial<CliIO> = {}) => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io: Partial<CliIO> = {
    stdout: (text) => stdout.push(text),
    stderr: (text) => stderr.push(text),
    env: {},
    isTTY: false,
    cwd: TMP_ROOT,
    fetch: globalThis.fetch,
    random: () => 0.5,
    confirm: async () => false,
    ...overrides,
  };
  return { io, stdout: () => stdout.join(""), stderr: () => stderr.join("") };
};

const PROFILE_KEYS = [
  "framework",
  "frameworkVersion",
  "router",
  "entry",
  "packageManager",
  "agentWatch",
  "markdownNegotiation",
  "contentConventions",
  "confidence",
  "reasons",
  "detectedAt",
] as const;

const expectProfileShape = (value: unknown): ProjectProfile => {
  expect(value).toBeTypeOf("object");
  const profile = value as Record<string, unknown>;
  expect(Object.keys(profile).sort()).toEqual([...PROFILE_KEYS].sort());
  expect(profile.framework).toBeTypeOf("string");
  expect((profile.framework as string).length).toBeGreaterThan(0);
  expect(profile.frameworkVersion === null || typeof profile.frameworkVersion === "string").toBe(
    true,
  );
  expect(profile.router === null || typeof profile.router === "string").toBe(true);
  expect(profile.entry === null || typeof profile.entry === "string").toBe(true);
  expect(["npm", "pnpm", "yarn", "bun", "deno", "unknown"]).toContain(profile.packageManager);

  const agentWatch = profile.agentWatch as Record<string, unknown>;
  expect(Object.keys(agentWatch).sort()).toEqual([
    "installed",
    "markdownNegotiation",
    "probePath",
    "version",
  ]);
  expect(typeof agentWatch.installed).toBe("boolean");
  expect(agentWatch.version === null || typeof agentWatch.version === "string").toBe(true);
  expect(agentWatch.probePath === null || typeof agentWatch.probePath === "string").toBe(true);
  expect(
    agentWatch.markdownNegotiation === null || typeof agentWatch.markdownNegotiation === "boolean",
  ).toBe(true);

  expect(
    profile.markdownNegotiation === null || typeof profile.markdownNegotiation === "boolean",
  ).toBe(true);
  const conventions = profile.contentConventions as Record<string, unknown>;
  expect(Object.keys(conventions).sort()).toEqual([
    "contentRoot",
    "fileExtensions",
    "frontmatterFields",
    "imagePathPattern",
    "routePattern",
    "usesDataArray",
  ]);
  expect(conventions.contentRoot === null || typeof conventions.contentRoot === "string").toBe(
    true,
  );
  expect(conventions.routePattern === null || typeof conventions.routePattern === "string").toBe(
    true,
  );
  expect(Array.isArray(conventions.fileExtensions)).toBe(true);
  expect(Array.isArray(conventions.frontmatterFields)).toBe(true);
  expect(conventions.usesDataArray === null || typeof conventions.usesDataArray === "boolean").toBe(
    true,
  );
  expect(
    conventions.imagePathPattern === null || typeof conventions.imagePathPattern === "string",
  ).toBe(true);

  expect(["high", "medium", "low"]).toContain(profile.confidence);
  expect(Array.isArray(profile.reasons)).toBe(true);
  expect((profile.reasons as unknown[]).every((reason) => typeof reason === "string")).toBe(true);
  expect((profile.reasons as string[]).length).toBeLessThanOrEqual(20);
  expect(typeof profile.detectedAt).toBe("string");
  expect(new Date(profile.detectedAt as string).toISOString()).toBe(profile.detectedAt);
  return profile as unknown as ProjectProfile;
};

describe("detectProjectProfile", () => {
  it("detects Next.js app router, content conventions and agent-watch wiring", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", {
      dependencies: { next: "16.0.0", "@visdenda/agent-watch": "^0.10.0" },
    });
    await writeText(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
    await writeText(
      root,
      "app/blog/[slug]/page.mdx",
      [
        "---",
        "title: Hello",
        "description: A post",
        "date: 2026-01-01",
        "image: /images/blog/hero.png",
        "---",
        "",
        "![cover](/images/blog/cover.png)",
        "",
      ].join("\n"),
    );
    await writeText(
      root,
      "proxy.ts",
      [
        'import { requestMiddleware } from "@visdenda/agent-watch/next";',
        'const probe = requestMiddleware({ token: process.env.VISDENDA_TOKEN ?? "vdc_your_token" });',
        "export function proxy() { probe; }",
        "",
      ].join("\n"),
    );

    const profile = await detectProjectProfile(root);

    expect(profile.framework).toBe("next");
    expect(profile.frameworkVersion).toBe("16.0.0");
    expect(profile.router).toBe("app-router");
    expect(profile.entry).toBe("proxy.ts");
    expect(profile.packageManager).toBe("pnpm");
    expect(profile.agentWatch).toEqual({
      installed: true,
      version: "^0.10.0",
      probePath: "proxy.ts",
      markdownNegotiation: false,
    });
    expect(profile.markdownNegotiation).toBe(false);
    expect(profile.contentConventions).toEqual({
      contentRoot: "app/blog",
      routePattern: "/blog/:slug",
      fileExtensions: [".mdx"],
      frontmatterFields: ["title", "description", "date", "image"],
      usesDataArray: false,
      imagePathPattern: "/images/blog/:filename",
    });
    expect(profile.confidence).toBe("high");
    expect(profile.reasons).toContain("dependency next@16.0.0");
    expect(profile.reasons).toContain("pnpm-lock.yaml");
    expect(profile.reasons).toContain("dependency @visdenda/agent-watch@^0.10.0");
    expect(profile.reasons).toContain("probe wiring in proxy.ts");
    expect(profile.reasons).toContain("route pattern /blog/:slug");
    expect(profile.reasons).toContain("image path pattern /images/blog/:filename");
  });

  it("detects Astro content collections and markdown negotiation wiring", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", {
      dependencies: { astro: "^5.1.0", "@visdenda/agent-watch": "0.10.0" },
    });
    await writeText(
      root,
      "src/content/blog/hello.mdx",
      [
        "---",
        "title: Hello",
        "description: World",
        "pubDate: 2026-02-01",
        "---",
        "",
        "Body",
        "",
      ].join("\n"),
    );
    await writeText(
      root,
      "src/markdown-middleware.ts",
      [
        'import { markdownNegotiation } from "@visdenda/agent-watch/markdown";',
        "export const middleware = markdownNegotiation();",
        "",
      ].join("\n"),
    );

    const profile = await detectProjectProfile(root);

    expect(profile.framework).toBe("astro");
    expect(profile.frameworkVersion).toBe("^5.1.0");
    expect(profile.router).toBe("file-based");
    expect(profile.packageManager).toBe("unknown");
    expect(profile.agentWatch.installed).toBe(true);
    expect(profile.agentWatch.probePath).toBeNull();
    expect(profile.agentWatch.markdownNegotiation).toBe(true);
    expect(profile.markdownNegotiation).toBe(true);
    expect(profile.contentConventions.contentRoot).toBe("src/content/blog");
    expect(profile.contentConventions.routePattern).toBe("/blog/:slug");
    expect(profile.contentConventions.fileExtensions).toEqual([".mdx"]);
    expect(profile.contentConventions.frontmatterFields).toEqual([
      "title",
      "description",
      "pubDate",
    ]);
    expect(profile.reasons).toContain("markdown negotiation wiring in src/markdown-middleware.ts");
    expect(profile.confidence).toBe("high");
  });

  it("detects data-array content instead of marking markdown conventions", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { hono: "4.6.0" } });
    await writeText(
      root,
      "src/data/posts.ts",
      [
        "export const posts = [",
        '  { slug: "hello", title: "Hello", image: "/images/blog/hello.jpg" },',
        '  { slug: "world", title: "World", image: "/images/blog/world.jpg" },',
        "];",
        "",
      ].join("\n"),
    );

    const profile = await detectProjectProfile(root);

    expect(profile.framework).toBe("hono");
    expect(profile.frameworkVersion).toBe("4.6.0");
    expect(profile.router).toBeNull();
    expect(profile.contentConventions).toEqual({
      contentRoot: "src/data",
      routePattern: "/posts/:slug",
      fileExtensions: [],
      frontmatterFields: [],
      usesDataArray: true,
      imagePathPattern: "/images/blog/:filename",
    });
    expect(profile.reasons).toContain("data array posts in src/data/posts.ts");
    expect(profile.confidence).toBe("high");
  });

  it("detects markdown files with plain extensions and frontmatter", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { astro: "5.0.0" } });
    await writeText(
      root,
      "content/posts/first.md",
      ["---", "title: First", "slug: first", "draft: false", "---", "", "Hello", ""].join("\n"),
    );
    await writeText(root, "README.md", "# Not content\n");

    const profile = await detectProjectProfile(root);

    expect(profile.contentConventions.contentRoot).toBe("content/posts");
    expect(profile.contentConventions.routePattern).toBe("/posts/:slug");
    expect(profile.contentConventions.fileExtensions).toEqual([".md"]);
    expect(profile.contentConventions.frontmatterFields).toEqual(["title", "slug", "draft"]);
    expect(profile.contentConventions.usesDataArray).toBe(false);
  });

  it.each([
    ["next", { dependencies: { next: "15.1.0" } }, "next", "high"],
    ["astro", { dependencies: { astro: "5.0.0" } }, "astro", "high"],
    ["sveltekit", { dependencies: { "@sveltejs/kit": "^2.3.0" } }, "sveltekit", "high"],
    ["nuxt", { dependencies: { nuxt: "3.14.0" } }, "nuxt", "high"],
    [
      "react-router",
      { dependencies: { "react-router": "7.8.0", "@react-router/dev": "7.8.0" } },
      "react-router",
      "high",
    ],
    ["hono", { dependencies: { hono: "4.6.0" } }, "hono", "high"],
    ["express", { dependencies: { express: "4.21.0" } }, "express", "high"],
    ["fastify", { dependencies: { fastify: "5.0.0" } }, "fastify", "high"],
    ["koa", { dependencies: { koa: "2.15.0" } }, "koa", "high"],
    ["vite", { devDependencies: { vite: "^7.0.0" } }, "vite", "high"],
  ] as const)("detects framework %s", async (_name, pkg, expected, confidence) => {
    const root = await makeRoot();
    await writeJson(root, "package.json", pkg);

    const profile = await detectProjectProfile(root);

    expect(profile.framework).toBe(expected);
    expect(profile.confidence).toBe(confidence);
  });

  it("detects Cloudflare Workers from wrangler config and probe wiring", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", {
      dependencies: { wrangler: "^4.0.0", "@visdenda/agent-watch": "^0.10.0" },
    });
    await writeText(root, "wrangler.jsonc", '{\n  "main": "./src/worker.ts"\n}\n');
    await writeText(
      root,
      "src/worker.ts",
      [
        'import { wrapFetch } from "@visdenda/agent-watch/workers";',
        "export default { fetch: wrapFetch({ token: 'vdc_test' }, (request) => fetch(request)) };",
        "",
      ].join("\n"),
    );

    const profile = await detectProjectProfile(root);

    expect(profile.framework).toBe("workers");
    expect(profile.frameworkVersion).toBe("^4.0.0");
    expect(profile.entry).toBe("src/worker.ts");
    expect(profile.agentWatch).toMatchObject({
      installed: true,
      version: "^0.10.0",
      probePath: "src/worker.ts",
    });
    expect(profile.reasons).toContain("probe wiring in src/worker.ts");
    expect(profile.confidence).toBe("high");
  });

  it("detects React Router data and declarative modes from source", async () => {
    const dataRoot = await makeRoot();
    await writeJson(dataRoot, "package.json", { dependencies: { "react-router": "7.8.0" } });
    await writeText(
      dataRoot,
      "src/app.tsx",
      'import { createBrowserRouter } from "react-router";\nexport const router = createBrowserRouter([]);\n',
    );
    const dataProfile = await detectProjectProfile(dataRoot);
    expect(dataProfile.framework).toBe("react-router");
    expect(dataProfile.router).toBe("data-mode");

    const declarativeRoot = await makeRoot();
    await writeJson(declarativeRoot, "package.json", {
      dependencies: { "react-router": "7.8.0" },
    });
    const declarativeProfile = await detectProjectProfile(declarativeRoot);
    expect(declarativeProfile.router).toBe("declarative-mode");
  });

  it("does not treat a lockfile mention as installed", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { next: "16.0.0" } });
    await writeText(
      root,
      "pnpm-lock.yaml",
      "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      '@visdenda/agent-watch': 0.10.0\n",
    );

    const profile = await detectProjectProfile(root);

    expect(profile.agentWatch).toEqual({
      installed: false,
      version: null,
      probePath: null,
      markdownNegotiation: false,
    });
    expect(profile.reasons).toContain("@visdenda/agent-watch not declared in package.json");
    expect(profile.confidence).toBe("high");
  });

  it("reports declared dependency version but requires wiring for installed", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", {
      devDependencies: { "@visdenda/agent-watch": "0.10.0" },
    });

    const unwired = await detectProjectProfile(root);
    expect(unwired.agentWatch).toMatchObject({
      installed: false,
      version: "0.10.0",
      probePath: null,
    });
    expect(unwired.framework).toBe("manual");
    expect(unwired.confidence).toBe("low");

    await writeText(
      root,
      "src/agent-watch.ts",
      'import { createAgentWatch } from "@visdenda/agent-watch";\nexport const watch = createAgentWatch({ token: process.env.VISDENDA_TOKEN ?? "" });\n',
    );
    const wired = await detectProjectProfile(root);
    expect(wired.agentWatch).toMatchObject({
      installed: true,
      version: "0.10.0",
      probePath: "src/agent-watch.ts",
    });
  });

  it("ignores node_modules, .git, dist and build during the bounded scan", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { next: "16.0.0" } });
    for (const dir of ["node_modules/evil", ".git/hooks", "dist", "build"]) {
      await writeText(
        root,
        `${dir}/noise.ts`,
        [
          'import { wrapFetch } from "@visdenda/agent-watch/workers";',
          'import { markdownNegotiation } from "@visdenda/agent-watch/markdown";',
          'export const posts = [{ slug: "x", title: "X", image: "/images/evil/x.png" }];',
          "export const probe = wrapFetch({ token: 'x' }, fetch);",
          "export const md = markdownNegotiation();",
          "",
        ].join("\n"),
      );
    }

    const profile = await detectProjectProfile(root);

    expect(profile.framework).toBe("next");
    expect(profile.agentWatch.installed).toBe(false);
    expect(profile.agentWatch.probePath).toBeNull();
    expect(profile.markdownNegotiation).toBe(false);
    expect(profile.contentConventions.contentRoot).toBeNull();
    expect(profile.contentConventions.usesDataArray).toBe(false);
    expect(profile.contentConventions.imagePathPattern).toBeNull();
  });

  it("skips oversized files in the bounded scan", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { next: "16.0.0" } });
    const padded = `${"// padding\n".repeat(12_000)}export const posts = [{ slug: "x", title: "X" }];\n`;
    await writeText(root, "src/data/posts.ts", padded);

    const profile = await detectProjectProfile(root);

    expect(profile.contentConventions.contentRoot).toBeNull();
    expect(profile.contentConventions.usesDataArray).toBe(false);
  });

  it("returns manual + low confidence for an unknown project", async () => {
    const root = await makeRoot();

    const profile = await detectProjectProfile(root);

    expect(profile.framework).toBe("manual");
    expect(profile.frameworkVersion).toBeNull();
    expect(profile.router).toBeNull();
    expect(profile.entry).toBeNull();
    expect(profile.packageManager).toBe("unknown");
    expect(profile.confidence).toBe("low");
    expect(profile.agentWatch).toEqual({
      installed: false,
      version: null,
      probePath: null,
      markdownNegotiation: false,
    });
    expect(profile.contentConventions).toEqual({
      contentRoot: null,
      routePattern: null,
      fileExtensions: [],
      frontmatterFields: [],
      usesDataArray: false,
      imagePathPattern: null,
    });
    expect(profile.reasons).toContain("package.json not found");
    expect(profile.reasons).toContain("no framework dependency or config file matched");
  });

  it("is deterministic for reasons and confidence across identical projects", async () => {
    const writeFixture = async (root: string): Promise<void> => {
      await writeJson(root, "package.json", {
        dependencies: { astro: "^5.1.0", "@visdenda/agent-watch": "0.10.0" },
      });
      await writeText(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
      await writeText(
        root,
        "src/content/blog/post.mdx",
        "---\ntitle: Post\ndescription: D\n---\n\n![x](/images/blog/x.png)\n",
      );
    };
    const firstRoot = await makeRoot();
    const secondRoot = await makeRoot();
    await writeFixture(firstRoot);
    await writeFixture(secondRoot);

    const first = await detectProjectProfile(firstRoot);
    const second = await detectProjectProfile(secondRoot);

    expect(first.confidence).toBe(second.confidence);
    expect(first.reasons).toEqual(second.reasons);
    expect(first.contentConventions).toEqual(second.contentConventions);
    expect(first.agentWatch).toEqual(second.agentWatch);
  });
});

describe("agent-watch detect CLI", () => {
  it("parses detect options and rejects extra positionals", () => {
    const parsed = parseCliArgs(["detect", "app", "--json", "--framework", "next"]);
    expect(parsed.command).toBe("detect");
    expect(parsed.detect).toMatchObject({
      cwd: "app",
      framework: "next",
      json: true,
      verbose: false,
    });
    expect(() => parseCliArgs(["detect", "a", "b"])).toThrow(/at most one directory/);
    expect(() => parseCliArgs(["detect", "app", "--cwd", "other"])).toThrow(/either --cwd/);
    expect(() => parseCliArgs(["detect", "--framework", "bogus"])).toThrow(/--framework/);
    expect(() => parseCliArgs(["detect", "--yes"])).toThrow(/Unknown option/);
  });

  it("prints one JSON document matching projectProfileSchema with --json", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", {
      dependencies: { astro: "5.0.0", "@visdenda/agent-watch": "^0.10.0" },
    });
    await writeText(
      root,
      "src/content/blog/post.mdx",
      "---\ntitle: Post\ndescription: D\n---\n\nBody\n",
    );
    const { io, stdout, stderr } = capture();

    const code = await runCli(["detect", root, "--json"], io);

    expect(code).toBe(0);
    expect(stderr()).toBe("");
    expect(stdout().endsWith("\n")).toBe(true);
    const parsed = JSON.parse(stdout()) as unknown;
    const profile = expectProfileShape(parsed);
    expect(profile.framework).toBe("astro");
    expect(profile.contentConventions.contentRoot).toBe("src/content/blog");
    expect(profile.reasons.length).toBeGreaterThan(0);
  });

  it("prints a human summary by default", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { next: "16.0.0" } });
    const { io, stdout, stderr } = capture();

    const code = await runCli(["detect", root], io);

    expect(code).toBe(0);
    expect(stderr()).toBe("");
    expect(stdout()).toContain("agent-watch detect");
    expect(stdout()).toContain("Framework: next (16.0.0)");
    expect(stdout()).toContain("Package manager: unknown");
    expect(stdout()).toContain("Confidence: high");
    expect(stdout()).toContain("Detected:");
  });

  it("applies --framework as an override like init", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { astro: "5.0.0" } });
    const { io, stdout } = capture();

    const code = await runCli(["detect", root, "--framework", "next", "--json"], io);

    expect(code).toBe(0);
    const profile = expectProfileShape(JSON.parse(stdout()));
    expect(profile.framework).toBe("next");
    expect(profile.frameworkVersion).toBeNull();
    expect(profile.confidence).toBe("medium");
    expect(profile.reasons).toContain("overridden by --framework");
  });

  it("returns 2 with a clean error for invalid directories", async () => {
    const root = await makeRoot();
    const missing = join(root, "does-not-exist");
    const missingCapture = capture();
    await expect(runCli(["detect", missing, "--json"], missingCapture.io)).resolves.toBe(2);
    expect(missingCapture.stdout()).toBe("");
    expect(missingCapture.stderr()).toContain(`directory not found: ${missing}`);

    await writeText(root, "file.txt", "not a directory\n");
    const fileCapture = capture();
    await expect(runCli(["detect", join(root, "file.txt")], fileCapture.io)).resolves.toBe(2);
    expect(fileCapture.stdout()).toBe("");
    expect(fileCapture.stderr()).toContain("not a directory");
  });

  it("prints detect help", async () => {
    const { io, stdout } = capture();
    await expect(runCli(["detect", "--help"], io)).resolves.toBe(0);
    expect(stdout()).toContain("agent-watch detect [dir] [options]");
    expect(stdout()).toContain("--framework");
    expect(stdout()).toContain("Exit codes");
  });
});
