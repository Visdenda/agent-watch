#!/usr/bin/env node
/**
 * Build the artifact a real consumer installs, once, for every adapter example.
 *
 * `npm pack` inside `packages/agent-watch` would ship the repo manifest, whose
 * `exports` point at `src/*.ts` (in-repo consumers compile source; the tarball only
 * carries `dist`). The publish-shaped manifest is owned by `packages/agent-watch/publish.mjs`,
 * so this script runs its `--check` mode (build + publint + attw + install smoke) and
 * collects the tarball it packs into a known temp root instead of duplicating the manifest.
 *
 * Output: `examples/agent-watch-adapters/.artifacts/agent-watch.tgz`, installed by each
 * example through `"@visdenda/agent-watch": "file:../.artifacts/agent-watch.tgz"`.
 *
 * Usage: node examples/agent-watch-adapters/pack.mjs
 * Prereq: `pnpm install` at the repo root (the package build uses esbuild + tsc).
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Same budget as `packages/agent-watch/publish.mjs` (60 KiB since 0.7 raised it for
 * the CLI). Keep the two in step: publish.mjs builds and rejects the tarball first,
 * and this gate asserts the artifact every adapter example installs.
 */
const MAX_TARBALL_BYTES = 60 * 1024;

const here = dirname(fileURLToPath(import.meta.url));
// 两种布局都要能跑：私有 monorepo（本文件在 examples/agent-watch-adapters/，
// 包在 ../../packages/agent-watch）与公开镜像仓（仓根就是包根，examples/ 在它下面）。
const repoRoot = join(here, "..", "..");
const packageDir = existsSync(join(repoRoot, "packages", "agent-watch", "publish.mjs"))
  ? join(repoRoot, "packages", "agent-watch")
  : repoRoot;
const artifactsDir = join(here, ".artifacts");
const tarball = join(artifactsDir, "agent-watch.tgz");

// Must live outside the repo: publish.mjs runs `tsc` in the temp consumer, and a
// tsconfig.json anywhere above it makes TS7 reject command-line files (TS5112).
const tempRoot = mkdtempSync(join(tmpdir(), "agent-watch-adapters-"));
mkdirSync(artifactsDir, { recursive: true });

console.log("[adapters] pack: building the publish artifact (publish.mjs --check)");
try {
  execFileSync(process.execPath, ["publish.mjs", "--check"], {
    cwd: packageDir,
    stdio: "inherit",
    // publish.mjs uses os.tmpdir() for its staging + consumer smoke; redirect it so the
    // tarball it packs is discoverable (and its scratch space is cleaned up below).
    env: { ...process.env, TMPDIR: tempRoot },
  });
} catch (error) {
  rmSync(tempRoot, { recursive: true, force: true });
  console.error("[adapters] pack failed. Run `pnpm install` at the repo root first, then retry.");
  throw error;
}

const tarballs = readdirSync(tempRoot, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".tgz"))
  .map((file) => join(tempRoot, file))
  .sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs);

const packed = tarballs[0];
if (!packed) throw new Error(`publish.mjs --check produced no tarball under ${tempRoot}`);
if (!packed.includes("agent-watch")) {
  throw new Error(`unexpected tarball name: ${packed}`);
}

copyFileSync(packed, tarball);
const bytes = statSync(tarball).size;
if (bytes > MAX_TARBALL_BYTES) {
  throw new Error(`tarball is ${bytes} bytes, over the ${MAX_TARBALL_BYTES}-byte budget`);
}
rmSync(tempRoot, { recursive: true, force: true });

console.log(`[adapters] pack: ${tarball} (${(bytes / 1024).toFixed(1)} KB)`);
