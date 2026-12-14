import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  buildInitPlan,
  detectProject,
  runInit,
  type CliIO,
  type InitOptions,
} from "@visdenda/agent-watch/cli";

const TMP_ROOT = tmpdir();
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const makeRoot = async (): Promise<string> => {
  const root = await mkdtemp(join(TMP_ROOT, "agent-watch-init-"));
  roots.push(root);
  return root;
};

const writeJson = async (root: string, name: string, value: unknown): Promise<void> => {
  await writeText(root, name, `${JSON.stringify(value, null, 2)}\n`);
};

const writeText = async (root: string, name: string, content: string): Promise<void> => {
  const target = join(root, name);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
};

const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
};

const options = (overrides: Partial<InitOptions> = {}): InitOptions => ({
  cwd: ".",
  yes: true,
  dryRun: false,
  force: false,
  json: false,
  verbose: false,
  ...overrides,
});

const capture = (overrides: Partial<CliIO> = {}) => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io: CliIO = {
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

const nextProject = async (root: string, version: string): Promise<void> => {
  await writeJson(root, "package.json", { dependencies: { next: version } });
};

describe("detectProject", () => {
  it("detects Next.js 16 with a pnpm lockfile", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    await writeText(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");

    const detection = await detectProject(root);

    expect(detection.framework).toBe("next");
    expect(detection.label).toBe("Next.js 16");
    expect(detection.version).toBe("16.0.0");
    expect(detection.packageManager).toBe("pnpm");
    expect(detection.reasons).toContain("dependency next@16.0.0");
    expect(detection.reasons).toContain("pnpm-lock.yaml");
  });

  it("detects Astro with an npm lockfile", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { astro: "^5.1.0" } });
    await writeText(root, "package-lock.json", "{}\n");

    const detection = await detectProject(root);

    expect(detection.framework).toBe("astro");
    expect(detection.label).toBe("Astro 5");
    expect(detection.packageManager).toBe("npm");
    expect(detection.reasons).toContain("package-lock.json");
  });

  it("detects Cloudflare Workers from wrangler.jsonc", async () => {
    const root = await makeRoot();
    await writeText(root, "wrangler.jsonc", "{}\n");

    const detection = await detectProject(root);

    expect(detection.framework).toBe("workers");
    expect(detection.label).toBe("Cloudflare Workers");
    expect(detection.reasons).toContain("wrangler.jsonc");
  });

  it("detects Hono from its dependency", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { hono: "4.6.0" } });

    const detection = await detectProject(root);

    expect(detection.framework).toBe("hono");
    expect(detection.label).toBe("Hono 4");
    expect(detection.version).toBe("4.6.0");
  });

  it("returns a manual plan for an unknown directory", async () => {
    const root = await makeRoot();

    const detection = await detectProject(root);

    expect(detection.framework).toBe("manual");
    expect(detection.label).toBe("Unknown project");
    expect(detection.reasons).toContain("package.json not found");
  });

  it("does not throw when package.json is missing", async () => {
    const root = await makeRoot();
    await writeText(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");

    const detection = await detectProject(root);

    expect(detection.framework).toBe("manual");
    expect(detection.packageManager).toBe("pnpm");
    expect(detection.reasons).toContain("package.json not found");
  });

  it("finds the package manager at the workspace root", async () => {
    const workspace = await makeRoot();
    await writeJson(workspace, "package.json", { packageManager: "pnpm@10.0.0" });
    await writeText(workspace, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
    await writeText(workspace, "pnpm-workspace.yaml", "packages:\n  - apps/*\n");
    const app = join(workspace, "apps", "web");
    await mkdir(app, { recursive: true });
    await writeJson(app, "package.json", { dependencies: { next: "16.0.0" } });

    const detection = await detectProject(app);

    expect(detection.packageManager).toBe("pnpm");
    expect(detection.reasons).toContain("packageManager pnpm@10.0.0 (workspace root)");
    const plan = await buildInitPlan(detection, options());
    expect(plan.steps[0]).toBe("pnpm add @visdenda/agent-watch");
  });

  it("treats pnpm-workspace.yaml as pnpm evidence", async () => {
    const workspace = await makeRoot();
    await writeText(workspace, "pnpm-workspace.yaml", "packages:\n  - apps/*\n");
    const app = join(workspace, "apps", "web");
    await mkdir(app, { recursive: true });
    await writeJson(app, "package.json", { dependencies: { express: "4.21.0" } });

    const detection = await detectProject(app);

    expect(detection.packageManager).toBe("pnpm");
    expect(detection.reasons).toContain("pnpm-workspace.yaml (workspace root)");
  });
});

describe("buildInitPlan", () => {
  it("creates proxy.ts for Next.js 16", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options());

    expect(plan.files).toHaveLength(1);
    expect(plan.files[0]).toMatchObject({ path: "proxy.ts", action: "create" });
    expect(plan.files[0].content).toContain("// agent-watch:start");
    expect(plan.files[0].content).toContain("// agent-watch:end");
    expect(plan.files[0].content).toContain("export function proxy");
    expect(plan.files[0].content).toContain("@visdenda/agent-watch/next");
    expect(plan.files[0].content).toContain('process.env.VISDENDA_TOKEN ?? "vdc_your_token"');
    expect(plan.visibility).toBe("request-only");
    expect(plan.status).toBe("ready");
    expect(plan.steps[0]).toBe("npm install @visdenda/agent-watch");
    expect(plan.steps.some((step) => step.includes("npx @visdenda/agent-watch check"))).toBe(true);
    expect(plan.warnings.some((warning) => warning.includes("request-only"))).toBe(true);
  });

  it("creates middleware.ts for Next.js 15", async () => {
    const root = await makeRoot();
    await nextProject(root, "15.1.0");
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options());

    expect(plan.files[0]).toMatchObject({ path: "middleware.ts", action: "create" });
    expect(plan.files[0].content).toContain("export function middleware");
    expect(plan.files[0].content).not.toContain("export function proxy");
  });

  it("creates src/middleware.ts for Astro", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { astro: "5.0.0" } });
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options());

    expect(plan.files[0]).toMatchObject({ path: "src/middleware.ts", action: "create" });
    expect(plan.files[0].content).toContain("astro:middleware");
    expect(plan.files[0].content).toContain('process.env.VISDENDA_TOKEN ?? "vdc_your_token"');
    expect(plan.visibility).toBe("status");
    expect(plan.status).toBe("ready");
  });

  it("reads the runtime env for Astro on Cloudflare without a custom entry", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", {
      dependencies: { astro: "7.0.0", "@astrojs/cloudflare": "14.0.0" },
    });
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options());

    expect(detection.framework).toBe("astro");
    expect(plan.files[0]?.content).toContain("context.locals.runtime?.env");
    expect(plan.files[0]?.content).toContain('"vdc_your_token"');
  });

  it("prefers a user-owned Worker entry over Astro middleware", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", {
      dependencies: { astro: "7.0.0", "@astrojs/cloudflare": "14.0.0" },
    });
    await writeText(root, "wrangler.jsonc", '{\n  "main": "./src/worker.ts"\n}\n');
    await writeText(root, "src/worker.ts", "export default { fetch: () => new Response('ok') };\n");

    const detection = await detectProject(root);

    expect(detection.framework).toBe("workers");
    expect(detection.workerEntry).toMatchObject({
      config: "wrangler.jsonc",
      path: "src/worker.ts",
      wired: false,
    });

    const plan = await buildInitPlan(detection, options());
    expect(plan.files).toEqual([]);
    expect(plan.steps.some((step) => step.includes("wrapFetch"))).toBe(true);
    expect(
      plan.warnings.some((warning) => warning.includes("do not also add Astro middleware")),
    ).toBe(true);
  });

  it("does not tell an already wired Worker entry to wrap twice", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", {
      dependencies: { astro: "7.0.0", "@astrojs/cloudflare": "14.0.0" },
    });
    await writeText(root, "wrangler.jsonc", '{"main":"src/worker.ts"}\n');
    await writeText(
      root,
      "src/worker.ts",
      'import { wrapFetch } from "@visdenda/agent-watch/workers";\nexport default { fetch: wrapFetch({ token: "x" }, (request) => fetch(request)) };\n',
    );

    const detection = await detectProject(root);

    expect(detection.workerEntry?.wired).toBe(true);
    const plan = await buildInitPlan(detection, options());
    expect(plan.warnings.some((warning) => warning.includes("already imports"))).toBe(true);
    expect(plan.steps.some((step) => step.includes("do not add a second one"))).toBe(true);
  });

  it("creates server/middleware/agent-watch.ts for Nuxt", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { nuxt: "3.14.0" } });
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options());

    expect(plan.files[0]).toMatchObject({
      path: "server/middleware/agent-watch.ts",
      action: "create",
    });
    expect(plan.files[0].content).toContain("defineEventHandler");
    expect(plan.visibility).toBe("request-only");
    expect(plan.status).toBe("ready");
  });

  it("creates a Node helper for Express and stays manual", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { express: "4.21.0" } });
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options());

    expect(plan.files[0]).toMatchObject({ path: "src/agent-watch.ts", action: "create" });
    expect(plan.files[0].content).toContain("nodeMiddleware");
    expect(plan.files[0].content).toContain('process.env.VISDENDA_TOKEN ?? "vdc_your_token"');
    expect(plan.status).toBe("manual");
    expect(plan.steps).toContain("Add the middleware to your Express app:\napp.use(agentWatch);");
  });

  it("leaves an existing file without markers manual", async () => {
    const root = await makeRoot();
    await nextProject(root, "15.0.0");
    await writeText(root, "middleware.ts", "export function middleware() {}\n");
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options());

    expect(plan.files[0].action).toBe("manual");
    expect(plan.files[0].content).toBeUndefined();
    expect(plan.files[0].reason).toContain("markers");
    expect(plan.status).toBe("manual");
  });

  it("replaces only the marker block in an existing file", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    await writeText(
      root,
      "proxy.ts",
      "const header = 1;\n// agent-watch:start\nconst old = true;\n// agent-watch:end\n\nexport const keep = 2;\n",
    );
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options());

    const content = plan.files[0].content ?? "";
    expect(plan.files[0].action).toBe("update");
    expect(content).toContain("const header = 1;");
    expect(content).toContain("export function proxy");
    expect(content).toContain("export const keep = 2;");
    expect(content).not.toContain("const old = true;");
    expect(content.match(/\/\/ agent-watch:start/g)).toHaveLength(1);
  });

  it("reports an identical marker block as unchanged", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    const first = await buildInitPlan(await detectProject(root), options());
    await writeText(root, "proxy.ts", first.files[0].content ?? "");

    const second = await buildInitPlan(await detectProject(root), options());

    expect(second.files[0].action).toBe("unchanged");
    expect(second.files[0].content).toBeUndefined();
    expect(second.status).toBe("ready");
  });

  it("overwrites an existing file when forced", async () => {
    const root = await makeRoot();
    await nextProject(root, "15.0.0");
    await writeText(root, "middleware.ts", "export function middleware() {}\n");
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options({ force: true }));

    expect(plan.files[0].action).toBe("update");
    expect(plan.files[0].content).toContain("// agent-watch:start");
    expect(plan.files[0].content).toContain("export function middleware");
  });
});

describe("buildInitPlan with --endpoint", () => {
  const ENDPOINT = "https://collector.example.com";

  it("injects the endpoint into the Next.js config and keeps the token", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options({ endpoint: ENDPOINT }));

    const content = plan.files[0].content ?? "";
    expect(content).toContain(`endpoint: "${ENDPOINT}"`);
    expect(content).toContain(
      `token: process.env.VISDENDA_TOKEN ?? "vdc_your_token",\n  endpoint: "${ENDPOINT}",`,
    );
  });

  it("injects the endpoint into the Workers wiring", async () => {
    const root = await makeRoot();
    await writeText(root, "wrangler.jsonc", "{}\n");
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options({ endpoint: ENDPOINT }));

    const steps = plan.steps.join("\n");
    expect(steps).toContain(`endpoint: "${ENDPOINT}"`);
    expect(steps).toContain("env.VISDENDA_TOKEN");
    expect(steps).toContain('tokenName: "VISDENDA_TOKEN"');
  });

  it("injects the endpoint into the Hono helper", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { hono: "4.6.0" } });
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options({ endpoint: ENDPOINT }));

    const content = plan.files[0].content ?? "";
    expect(content).toContain(
      `contextMiddleware({ token: "vdc_your_token", endpoint: "${ENDPOINT}" })`,
    );
  });

  it("injects the endpoint into the manual wiring", async () => {
    const root = await makeRoot();
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options({ endpoint: ENDPOINT }));

    const steps = plan.steps.join("\n");
    expect(steps).toContain(
      `createAgentWatch({ token: "vdc_your_token", endpoint: "${ENDPOINT}" })`,
    );
  });

  it("keeps the Astro Cloudflare token shorthand valid", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", {
      dependencies: { astro: "7.0.0", "@astrojs/cloudflare": "14.0.0" },
    });
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options({ endpoint: ENDPOINT }));

    expect(plan.files[0]?.content).toContain(
      `createAgentWatch({ token, endpoint: "${ENDPOINT}" })`,
    );
  });

  it("does not inject an endpoint without --endpoint", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options());

    expect(plan.files[0].content ?? "").not.toContain("endpoint:");
    expect(plan.steps.join("\n")).not.toContain("endpoint:");
    expect(plan.warnings.some((warning) => warning.includes("Reports go to"))).toBe(false);
  });

  it("does not inject into the Workers wiring without --endpoint", async () => {
    const root = await makeRoot();
    await writeText(root, "wrangler.jsonc", "{}\n");
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options());

    expect(plan.steps.join("\n")).not.toContain("endpoint:");
  });

  it("warns about the collector contract when --endpoint is set", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    const detection = await detectProject(root);

    const plan = await buildInitPlan(detection, options({ endpoint: ENDPOINT }));

    expect(
      plan.warnings.some(
        (warning) =>
          warning.includes(`Reports go to ${ENDPOINT}`) &&
          warning.includes("POST /v1/probe, /v1/probe/batch and /v1/probe/check"),
      ),
    ).toBe(true);
  });
});

describe("runInit", () => {
  it("writes nothing on --dry-run", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    const { io, stdout } = capture();

    const code = await runInit(options({ cwd: root, dryRun: true, yes: false }), io);

    expect(code).toBe(0);
    expect(await exists(join(root, "proxy.ts"))).toBe(false);
    expect(stdout()).toContain("export function proxy");
    expect(stdout()).toContain("Dry run: no files written.");
  });

  it("writes with --yes and reports unchanged on a re-run", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");

    await expect(runInit(options({ cwd: root }), capture().io)).resolves.toBe(0);
    const content = await readFile(join(root, "proxy.ts"), "utf8");
    expect(content.match(/\/\/ agent-watch:start/g)).toHaveLength(1);

    const second = capture();
    await expect(runInit(options({ cwd: root }), second.io)).resolves.toBe(0);
    expect(second.stdout()).toContain("Unchanged proxy.ts");
    expect(await readFile(join(root, "proxy.ts"), "utf8")).toBe(content);
  });

  it("refuses to write in a non-interactive shell without --yes", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    const { io, stderr } = capture({ isTTY: false });

    const code = await runInit(options({ cwd: root, yes: false }), io);

    expect(code).toBe(2);
    expect(stderr()).toContain(
      "Refusing to write in a non-interactive shell. Re-run with --yes or --dry-run.",
    );
    expect(await exists(join(root, "proxy.ts"))).toBe(false);
  });

  it("prints one JSON document without file content", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    const { io, stdout } = capture();

    const code = await runInit(options({ cwd: root, json: true }), io);

    expect(code).toBe(0);
    const parsed = JSON.parse(stdout()) as {
      framework: string;
      files: Array<Record<string, unknown>>;
    };
    expect(parsed.framework).toBe("next");
    expect(parsed.files[0]).toMatchObject({ path: "proxy.ts", action: "create" });
    expect(Object.hasOwn(parsed.files[0], "content")).toBe(false);
    expect(stdout().endsWith("\n")).toBe(true);
  });

  it("prints the JSON plan but refuses to write without --yes", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    const { io, stdout, stderr } = capture({ isTTY: true });

    const code = await runInit(options({ cwd: root, json: true, yes: false }), io);

    expect(code).toBe(2);
    const parsed = JSON.parse(stdout()) as { files: Array<{ action: string }> };
    expect(parsed.files[0]?.action).toBe("create");
    expect(stderr()).toContain("JSON mode without --yes");
    expect(await exists(join(root, "proxy.ts"))).toBe(false);
  });

  it("honors --framework over detection", async () => {
    const root = await makeRoot();
    await writeJson(root, "package.json", { dependencies: { astro: "5.0.0" } });
    const { io, stdout } = capture();

    const code = await runInit(
      options({ cwd: root, framework: "next", json: true, dryRun: true }),
      io,
    );

    expect(code).toBe(0);
    const parsed = JSON.parse(stdout()) as {
      framework: string;
      label: string;
      visibility: string;
      files: Array<{ path: string }>;
    };
    expect(parsed.framework).toBe("next");
    expect(parsed.label).toBe("Next.js");
    expect(parsed.visibility).toBe("request-only");
    expect(parsed.files[0].path).toBe("proxy.ts");
  });

  it("leaves an existing file without markers untouched", async () => {
    const root = await makeRoot();
    await nextProject(root, "15.0.0");
    const original = "export function middleware() {}\n";
    await writeText(root, "middleware.ts", original);
    const { io, stdout } = capture();

    const code = await runInit(options({ cwd: root, json: true }), io);

    expect(code).toBe(0);
    const parsed = JSON.parse(stdout()) as {
      status: string;
      files: Array<{ action: string; reason?: string }>;
    };
    expect(parsed.status).toBe("manual");
    expect(parsed.files[0].action).toBe("manual");
    expect(parsed.files[0].reason).toContain("markers");
    expect(await readFile(join(root, "middleware.ts"), "utf8")).toBe(original);
  });

  it("returns 130 when the user declines", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    const { io, stdout } = capture({ isTTY: true, confirm: async () => false });

    const code = await runInit(options({ cwd: root, yes: false }), io);

    expect(code).toBe(130);
    expect(stdout()).toContain("No files written.");
    expect(await exists(join(root, "proxy.ts"))).toBe(false);
  });

  it("runs the doctor checks after writing with --verify", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    const { io, stdout } = capture({
      env: { VISDENDA_TOKEN: "vdc_verify_token" },
      fetch: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/v1/probe/check")) {
          return new Response(JSON.stringify({ data: { valid: true } }), { status: 200 });
        }
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
    });

    const code = await runInit(options({ cwd: root, verify: true }), io);

    expect(code).toBe(0);
    expect(await exists(join(root, "proxy.ts"))).toBe(true);
    expect(stdout()).toContain("Verification:");
    expect(stdout()).toContain("✓ project: wired (next)");
    expect(stdout()).toContain("✓ check: token accepted");
    expect(stdout()).not.toContain("vdc_verify_token");
  });

  it("keeps the written files and returns 2 when --verify has no token", async () => {
    const root = await makeRoot();
    await nextProject(root, "16.0.0");
    const { io, stdout } = capture({ env: {} });

    const code = await runInit(options({ cwd: root, verify: true }), io);

    expect(code).toBe(2);
    expect(await exists(join(root, "proxy.ts"))).toBe(true);
    expect(stdout()).toContain("✗ token: missing");
  });
});
