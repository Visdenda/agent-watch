/**
 * bin 入口：`agent-watch`。build.mjs 会把它单独打成 `dist/cli.mjs`（ESM + shebang），
 * 不参与库入口的 ESM/CJS 双构建，也不进 Workers bundle。
 */
import { runCli } from "./cli/run";

void runCli(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  },
);
