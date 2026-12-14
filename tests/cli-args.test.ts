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

  it("accepts a self-hosted collector endpoint for init", () => {
    const parsed = parseCliArgs(["init", "--endpoint", "https://collector.example.com"]);
    expect(parsed.init.endpoint).toBe("https://collector.example.com");
    expect(() => parseCliArgs(["init", "--endpoint", "collector.example.com"])).toThrow(
      /absolute http\(s\) URL/,
    );
  });

  it("parses init --verify without a URL", () => {
    expect(parseCliArgs(["init"]).init.verify).toBe(false);
    expect(parseCliArgs(["init", "--verify"]).init.verify).toBe(true);
    expect(() => parseCliArgs(["init", "--verify", "--url", "https://example.com"])).toThrow(
      /Unknown option/,
    );
  });

  it("sets mock crawler-name decoding from --explain", () => {
    expect(parseCliArgs(["mock", "--explain"]).mock.explain).toBe(true);
    expect(parseCliArgs(["mock"]).mock.explain).toBe(false);
  });

  it("defaults report to 7 days and parses its options", () => {
    const parsed = parseCliArgs(["report"]);
    expect(parsed.command).toBe("report");
    expect(parsed.report).toMatchObject({ days: 7, json: false, verbose: false });
    expect(parsed.report.apiKey).toBeUndefined();
    expect(parsed.report.site).toBeUndefined();
    expect(parsed.report.endpoint).toBeUndefined();

    const flagged = parseCliArgs([
      "report",
      "--api-key",
      "sk_test",
      "--site",
      "example.com",
      "--days",
      "28",
      "--endpoint",
      "https://collector.example.com",
      "--json",
      "--verbose",
    ]);
    expect(flagged.report).toMatchObject({
      apiKey: "sk_test",
      site: "example.com",
      days: 28,
      endpoint: "https://collector.example.com",
      json: true,
      verbose: true,
    });
  });

  it("parses --with-citations for report and explain", () => {
    expect(parseCliArgs(["report"]).report.withCitations).toBe(false);
    expect(parseCliArgs(["report", "--with-citations"]).report.withCitations).toBe(true);
    expect(parseCliArgs(["explain", "/pricing", "--with-citations"]).explain.withCitations).toBe(
      true,
    );
  });

  it("parses --with-referrals for report only", () => {
    expect(parseCliArgs(["report"]).report.withReferrals).toBe(false);
    expect(parseCliArgs(["report", "--with-referrals"]).report.withReferrals).toBe(true);
    expect(() => parseCliArgs(["explain", "/pricing", "--with-referrals"])).toThrow(UsageError);
  });

  it("rejects report windows other than 7/28/30 and extra positionals", () => {
    expect(parseCliArgs(["report", "--days", "30"]).report.days).toBe(30);
    expect(() => parseCliArgs(["report", "--days", "90"])).toThrow(/--days/);
    expect(() => parseCliArgs(["report", "--days", "14"])).toThrow(/--days/);
    expect(() => parseCliArgs(["report", "--days", "7.5"])).toThrow(/integer/);
    expect(() => parseCliArgs(["report", "extra"])).toThrow(/positional/);
  });

  it("requires exactly one path for explain", () => {
    const parsed = parseCliArgs(["explain", "/docs/missing", "--days", "28"]);
    expect(parsed.command).toBe("explain");
    expect(parsed.explain.path).toBe("/docs/missing");
    expect(parsed.explain.days).toBe(28);

    expect(() => parseCliArgs(["explain"])).toThrow(/path/);
    expect(() => parseCliArgs(["explain", "/a", "/b"])).toThrow(/path/);
  });

  it("validates check timeout and mock port bounds", () => {
    expect(parseCliArgs(["check", "--timeout", "50"]).check.timeoutMs).toBe(50);
    expect(() => parseCliArgs(["check", "--timeout", "49"])).toThrow(/between 50 and 30000/);
    expect(parseCliArgs(["mock", "--port", "0"]).mock.port).toBe(0);
    expect(() => parseCliArgs(["mock", "--port", "70000"])).toThrow(/between 0 and 65535/);
    expect(() => parseCliArgs(["mock", "--port", "1.5"])).toThrow(/integer/);
  });

  it("defaults doctor to the current directory and odd verify flags", () => {
    const parsed = parseCliArgs(["doctor"]);
    expect(parsed.command).toBe("doctor");
    expect(parsed.doctor).toMatchObject({
      cwd: process.cwd(),
      verify: false,
      json: false,
      verbose: false,
    });
    expect(parsed.doctor.token).toBeUndefined();
    expect(parsed.doctor.url).toBeUndefined();

    const flagged = parseCliArgs([
      "doctor",
      "--cwd",
      "app",
      "--token",
      "vdc_test",
      "--endpoint",
      "https://collector.example.com",
      "--verify",
      "--url",
      "https://example.com/",
      "--ua",
      "ClaudeBot/1.0",
      "--timeout",
      "5000",
      "--json",
    ]);
    expect(flagged.doctor).toMatchObject({
      cwd: "app",
      token: "vdc_test",
      endpoint: "https://collector.example.com",
      verify: true,
      url: "https://example.com/",
      ua: "ClaudeBot/1.0",
      timeoutMs: 5000,
      json: true,
    });
  });

  it("requires --url when doctor --verify is set", () => {
    expect(() => parseCliArgs(["doctor", "--verify"])).toThrow(/--url/);
    expect(() => parseCliArgs(["doctor", "--url", "example.com"])).toThrow(/--url/);
    expect(() => parseCliArgs(["doctor", "--ua", " "])).toThrow(/--ua/);
    expect(() => parseCliArgs(["doctor", "--timeout", "10"])).toThrow(/between 50 and 30000/);
  });

  it("parses ci and forces verify", () => {
    const parsed = parseCliArgs([
      "ci",
      "--url",
      "https://example.com/",
      "--token",
      "vdc_test",
      "--endpoint",
      "https://collector.example.com",
    ]);
    expect(parsed.command).toBe("ci");
    expect(parsed.ci).toMatchObject({
      url: "https://example.com/",
      token: "vdc_test",
      endpoint: "https://collector.example.com",
      verify: true,
    });

    expect(() => parseCliArgs(["ci"])).toThrow(/--url, --token, --endpoint/);
    expect(() =>
      parseCliArgs(["ci", "--url", "https://example.com/", "--endpoint", "https://c.test"]),
    ).toThrow(/--token/);
    expect(() => parseCliArgs(["ci", "--url", "https://example.com/", "--token", "vdc_x"])).toThrow(
      /--endpoint/,
    );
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
    expect(readStdout()).toContain("doctor");
    expect(readStdout()).toContain("ci");
    expect(readStderr()).toBe("");
  });

  it("supports the help command and its topics", async () => {
    expect(parseCliArgs(["help"]).command).toBe("help");
    expect(parseCliArgs(["help", "check"])).toMatchObject({ command: "check", help: true });
    expect(parseCliArgs(["help", "report"])).toMatchObject({ command: "report", help: true });
    expect(parseCliArgs(["help", "doctor"])).toMatchObject({ command: "doctor", help: true });
    expect(parseCliArgs(["help", "ci"])).toMatchObject({ command: "ci", help: true });
    expect(() => parseCliArgs(["help", "bogus"])).toThrow(/Unknown help topic/);
  });

  it("documents doctor and ci, including the hosted read-back limit", async () => {
    const doctor = capture();
    await expect(runCli(["doctor", "--help"], doctor.io)).resolves.toBe(0);
    expect(doctor.readStdout()).toContain("agent-watch doctor [options]");
    expect(doctor.readStdout()).toContain("--verify");
    expect(doctor.readStdout()).toContain("GET /api/events");
    expect(doctor.readStdout()).toContain("Hosted collectors");

    const ci = capture();
    await expect(runCli(["ci", "--help"], ci.io)).resolves.toBe(0);
    expect(ci.readStdout()).toContain("agent-watch ci --url");
    expect(ci.readStdout()).toContain("Site token (required)");
    expect(ci.readStdout()).toContain("Exit codes");
  });

  it("documents init --verify and report --with-citations/--with-referrals", async () => {
    const init = capture();
    await expect(runCli(["init", "--help"], init.io)).resolves.toBe(0);
    expect(init.readStdout()).toContain("--verify");

    const report = capture();
    await expect(runCli(["report", "--help"], report.io)).resolves.toBe(0);
    expect(report.readStdout()).toContain("--with-citations");
    expect(report.readStdout()).toContain("--with-referrals");
  });

  it("documents report and explain in root help and their own topics", async () => {
    const root = capture();
    await expect(runCli(["--help"], root.io)).resolves.toBe(0);
    expect(root.readStdout()).toMatch(/^ {2}report\s+Summarize/m);
    expect(root.readStdout()).toMatch(/^ {2}explain <path>\s+Explain/m);
    expect(root.readStdout()).toContain("VISDENDA_API_KEY");

    const report = capture();
    await expect(runCli(["report", "--help"], report.io)).resolves.toBe(0);
    expect(report.readStdout()).toContain("agent-watch report [options]");
    expect(report.readStdout()).toContain("--days <7|28|30>");
    expect(report.readStdout()).toContain("Exit codes");

    const explain = capture();
    await expect(runCli(["help", "explain"], explain.io)).resolves.toBe(0);
    expect(explain.readStdout()).toContain("agent-watch explain <path> [options]");
    expect(explain.readStdout()).toContain("--site <id>");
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
