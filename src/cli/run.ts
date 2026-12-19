import { parseCliArgs, UsageError } from "./args";
import { runCheck } from "./check";
import { runDetect } from "./detect";
import { runCi, runDoctor } from "./doctor";
import { helpText, versionText } from "./help";
import { runInit } from "./init";
import { runMock } from "./mock";
import { runExplain, runReport } from "./report";
import type { CliIO } from "./types";

export type { CliIO } from "./types";

const defaultConfirm = async (question: string): Promise<boolean> => {
  // 只有真正需要确认时才加载 readline；--yes / --dry-run / 非 TTY 都不会到这里。
  const { createInterface } = await import("node:readline/promises");
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await readline.question(question);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    readline.close();
  }
};

const defaultIO = (): CliIO => ({
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  env: process.env,
  isTTY: process.stdin.isTTY === true,
  cwd: process.cwd(),
  fetch,
  random: Math.random,
  confirm: defaultConfirm,
});

/**
 * CLI 的程序化入口：返回退出码而不是直接 `process.exit`，测试可以注入 IO 与 fetch。
 * `src/cli.ts` 只负责把返回值写进 `process.exitCode`。
 */
export const runCli = async (argv: string[], overrides: Partial<CliIO> = {}): Promise<number> => {
  const io: CliIO = { ...defaultIO(), ...overrides };
  try {
    const parsed = parseCliArgs(argv);

    // help 优先于 version（Vercel 规则）；两者都不联网、不写文件、退出 0。
    if (parsed.help) {
      io.stdout(helpText(parsed.command));
      return 0;
    }
    if (parsed.version) {
      io.stdout(versionText(parsed.json));
      return 0;
    }

    if (parsed.command === "help") {
      io.stdout(helpText());
      return 0;
    }
    if (parsed.command === "check") return await runCheck(parsed.check, io);
    if (parsed.command === "doctor") return await runDoctor(parsed.doctor, io);
    if (parsed.command === "ci") return await runCi(parsed.ci, io);
    if (parsed.command === "init") return await runInit(parsed.init, io);
    if (parsed.command === "detect") return await runDetect(parsed.detect, io);
    if (parsed.command === "report") return await runReport(parsed.report, io);
    if (parsed.command === "explain") return await runExplain(parsed.explain, io);
    return await runMock(parsed.mock, io);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`agent-watch: ${error.message}\n`);
      return 2;
    }
    const message = error instanceof Error ? error.message : String(error);
    io.stderr(`agent-watch: ${message}\n`);
    return 1;
  }
};
