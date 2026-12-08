import { describe, expect, it } from "vitest";

import { parseCliArgs, runCli, UsageError, type CliIO } from "@visdenda/agent-watch/cli";

/** CLI 参数与帮助契约：help/version 必须离线、退出 0；未知输入退出 2。 */

const capture = (overrides: Partial<CliIO> = {}) => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io: Partial<CliIO> = {
    stdout: (text) => stdout.push(text),
    stderr: (text) => stderr.push(text),
    env: {},
    isTTY: false,
    cwd: "/tmp/agent-watch-cli-test",
    confirm: async () => false,
    ...overrides,
  };
  return {
    io,
    readStdout: () => stdout.join(""),
    readStderr: () => stderr.join(""),
  };
};

describe("agent-watch CLI arguments", () => {
  it("defaults init to the current directory and keeps flags explicit", () => {
    const parsed = parseCliArgs(["init"]);
    expect(parsed.command).toBe("init");
    expect(parsed.init.cwd).toBe(process.cwd());
    expect(parsed.init.yes).toBe(false);
    expect(parsed.init.dryRun).toBe(false);

    const flagged = parseCliArgs([
      "init",
      "app",
      "--yes",
      "--dry-run",
      "--force",
      "--framework",
      "next",
      "--json",
    ]);
    expect(flagged.init.cwd).toBe("app");
    expect(flagged.init.yes).toBe(true);
    expect(flagged.init.dryRun).toBe(true);
    expect(flagged.init.force).toBe(true);
    expect(flagged.init.framework).toBe("next");
    expect(flagged.json).toBe(true);
  });

  it("rejects both --cwd and a positional directory", () => {
    expect(() => parseCliArgs(["init", "app", "--cwd", "other"])).toThrow(UsageError);
  });

  it("rejects an unknown framework", () => {
    expect(() => parseCliArgs(["init", "--framework", "svelte"])).toThrow(/--framework/);
  });

  it("validates check timeout and mock port bounds", () => {
    expect(parseCliArgs(["check", "--timeout", "50"]).check.timeoutMs).toBe(50);
    expect(() => parseCliArgs(["check", "--timeout", "49"])).toThrow(/between 50 and 30000/);
    expect(parseCliArgs(["mock", "--port", "0"]).mock.port).toBe(0);
    expect(() => parseCliArgs(["mock", "--port", "70000"])).toThrow(/between 0 and 65535/);
    expect(() => parseCliArgs(["mock", "--port", "1.5"])).toThrow(/integer/);
  });

  it("rejects options that do not belong to the command", () => {
    expect(() => parseCliArgs(["check", "--port", "4319"])).toThrow(/Unknown option/);
    expect(() => parseCliArgs(["mock", "--timeout", "100"])).toThrow(/Unknown option/);
  });

  it("rejects unknown commands and extra positionals", () => {
    expect(() => parseCliArgs(["deploy"])).toThrow(/Unknown command/);
    expect(() => parseCliArgs(["check", "extra"])).toThrow(/positional/);
    expect(() => parseCliArgs(["init", "a", "b"])).toThrow(/at most one directory/);
  });
});

describe("agent-watch CLI help and version", () => {
  it("prints root help to stdout and exits 0", async () => {
    const { io, readStdout, readStderr } = capture();
    await expect(runCli(["--help"], io)).resolves.toBe(0);
    expect(readStdout()).toContain("agent-watch <command> [options]");
    expect(readStdout()).toContain("init [dir]");
    expect(readStderr()).toBe("");
  });

  it("supports the help command and its topics", async () => {
    expect(parseCliArgs(["help"]).command).toBe("help");
    expect(parseCliArgs(["help", "check"])).toMatchObject({ command: "check", help: true });
    expect(() => parseCliArgs(["help", "bogus"])).toThrow(/Unknown help topic/);
  });

  it("prints command help at any depth and wins over version", async () => {
    const { io, readStdout } = capture();
    await expect(runCli(["check", "--help", "--version"], io)).resolves.toBe(0);
    expect(readStdout()).toContain("agent-watch check [options]");
    expect(readStdout()).toContain("Exit codes");
    expect(readStdout()).not.toMatch(/^0\.\d+\.\d+/);
  });

  it("lets help and version bypass an unknown command or option", () => {
    expect(parseCliArgs(["deploy", "--help"]).help).toBe(true);
    expect(parseCliArgs(["check", "--bogus", "--help"]).help).toBe(true);
    expect(parseCliArgs(["deploy", "--version"]).version).toBe(true);
  });

  it("prints only the version, or JSON when asked", async () => {
    const plain = capture();
    await expect(runCli(["--version"], plain.io)).resolves.toBe(0);
    expect(plain.readStdout().trim()).toMatch(/^\d+\.\d+\.\d+/);

    const json = capture();
    await expect(runCli(["--version", "--json"], json.io)).resolves.toBe(0);
    expect(JSON.parse(json.readStdout())).toEqual({ version: expect.any(String) });
  });

  it("returns 2 for usage errors and writes only to stderr", async () => {
    const { io, readStdout, readStderr } = capture();
    await expect(runCli(["deploy"], io)).resolves.toBe(2);
    expect(readStdout()).toBe("");
    expect(readStderr()).toContain("Unknown command");
  });

  it("accepts JSON before the command and after it", () => {
    expect(parseCliArgs(["--json", "check"]).check.json).toBe(true);
    expect(parseCliArgs(["check", "--json"]).check.json).toBe(true);
  });
});
