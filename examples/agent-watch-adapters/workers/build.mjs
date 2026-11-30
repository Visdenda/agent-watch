#!/usr/bin/env node
/**
 * Bundle the Worker the way wrangler does (esbuild, ESM, no externals), so miniflare
 * runs the tarball's code and never a workspace symlink. The package ships zero
 * dependencies, so the output is one self-contained file.
 */
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

await build({
  entryPoints: [fileURLToPath(new URL("./worker.mjs", import.meta.url))],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  outfile: fileURLToPath(new URL("./dist/worker.mjs", import.meta.url)),
  logLevel: "warning",
});
