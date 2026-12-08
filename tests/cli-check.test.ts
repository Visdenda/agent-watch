import { describe, expect, it } from "vitest";

import { runCheck, type CheckOptions, type CliIO } from "@visdenda/agent-watch/cli";

const VALID_BODY = JSON.stringify({ code: "OK", message: "Success", data: { valid: true } });

type CapturedCall = { url: string; init: RequestInit | undefined };

const ioWith = (overrides: Partial<CliIO> = {}): { io: CliIO; out: string[]; err: string[] } => {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIO = {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    env: {},
    isTTY: false,
    cwd: process.cwd(),
    fetch,
    random: () => 0.5,
    confirm: async () => false,
    ...overrides,
  };
  return { io, out, err };
};

const options = (overrides: Partial<CheckOptions> = {}): CheckOptions => ({
  json: false,
  verbose: false,
  ...overrides,
});

/** 采集端替身：记录 URL/请求体，回固定状态码。 */
const collector = (status: number, body: string | null, calls: CapturedCall[] = []): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(body, {
      status,
      ...(body === null ? {} : { headers: { "content-type": "application/json" } }),
    });
  }) as typeof fetch;

const unreachable = (error: unknown = new TypeError("fetch failed")): typeof fetch =>
  (async () => {
    throw error;
  }) as unknown as typeof fetch;

describe("agent-watch check", () => {
  it("exits 0 with the human success line for a valid token", async () => {
    const { io, out, err } = ioWith({ fetch: collector(200, VALID_BODY) });

    const code = await runCheck(options({ token: "vdc_test" }), io);

    expect(code).toBe(0);
    expect(out.join("")).toBe("✓ token valid — the site is verified\n");
    expect(err).toEqual([]);
  });

  it("posts the trimmed token to /v1/probe/check on the default endpoint", async () => {
    const calls: CapturedCall[] = [];
    const { io } = ioWith({ fetch: collector(200, VALID_BODY, calls) });

    await runCheck(options({ token: "  vdc_test  " }), io);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://visdenda.com/v1/probe/check");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ site: "vdc_test" });
  });

  it("maps HTTP 404 to invalid with exit 1", async () => {
    const { io, out, err } = ioWith({ fetch: collector(404, null) });

    const code = await runCheck(options({ token: "vdc_revoked" }), io);

    expect(code).toBe(1);
    expect(out).toEqual([]);
    const stderr = err.join("");
    expect(stderr).toContain("404");
    expect(stderr).toMatch(/invalid or revoked/i);
    expect(stderr).toMatch(/not verified/i);
    expect(stderr).toContain("Visdenda dashboard");
  });

  it("maps a throwing fetch to unreachable with exit 3", async () => {
    const { io, out, err } = ioWith({ fetch: unreachable() });

    const code = await runCheck(options({ token: "vdc_test" }), io);

    expect(code).toBe(3);
    expect(out).toEqual([]);
    const stderr = err.join("");
    expect(stderr).toContain("https://visdenda.com");
    expect(stderr).toMatch(/network error, timeout/i);
    expect(stderr).toContain("--endpoint");
  });

  it("maps a non-404 error status to unreachable", async () => {
    const { io } = ioWith({ fetch: collector(503, null) });

    const code = await runCheck(options({ token: "vdc_test" }), io);

    expect(code).toBe(3);
  });

  it("exits 2 when the token is missing and never echoes a token", async () => {
    const { io, out, err } = ioWith({ env: {} });

    const code = await runCheck(options(), io);

    expect(code).toBe(2);
    expect(out).toEqual([]);
    expect(err.join("")).toBe("Missing --token or VISDENDA_TOKEN.\n");
    expect(err.join("")).not.toContain("vdc_");
  });

  it("treats a whitespace-only token as missing", async () => {
    const calls: CapturedCall[] = [];
    const { io } = ioWith({
      env: { VISDENDA_TOKEN: "   " },
      fetch: collector(200, VALID_BODY, calls),
    });

    const code = await runCheck(options(), io);

    expect(code).toBe(2);
    expect(calls).toEqual([]);
  });

  it("falls back to VISDENDA_TOKEN and trims it", async () => {
    const calls: CapturedCall[] = [];
    const { io } = ioWith({
      env: { VISDENDA_TOKEN: "  vdc_from_env  " },
      fetch: collector(200, VALID_BODY, calls),
    });

    const code = await runCheck(options(), io);

    expect(code).toBe(0);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ site: "vdc_from_env" });
  });

  it("uses VISDENDA_ENDPOINT when --endpoint is absent", async () => {
    const calls: CapturedCall[] = [];
    const { io } = ioWith({
      env: {
        VISDENDA_TOKEN: "vdc_env",
        VISDENDA_ENDPOINT: "https://collector.example:8443/",
      },
      fetch: collector(200, VALID_BODY, calls),
    });

    const code = await runCheck(options(), io);

    expect(code).toBe(0);
    expect(calls[0]?.url).toBe("https://collector.example:8443/v1/probe/check");
  });

  it("rejects a malformed env endpoint with exit 2 before any request", async () => {
    const calls: CapturedCall[] = [];
    const { io, out, err } = ioWith({
      env: { VISDENDA_TOKEN: "vdc_env", VISDENDA_ENDPOINT: "collector.example" },
      fetch: collector(200, VALID_BODY, calls),
    });

    const code = await runCheck(options(), io);

    expect(code).toBe(2);
    expect(out).toEqual([]);
    expect(err.join("")).toMatch(/absolute http\(s\) URL/);
    expect(calls).toEqual([]);
  });

  it("lets --endpoint override a malformed env endpoint", async () => {
    const calls: CapturedCall[] = [];
    const { io } = ioWith({
      env: { VISDENDA_TOKEN: "vdc_env", VISDENDA_ENDPOINT: "not-a-url" },
      fetch: collector(200, VALID_BODY, calls),
    });

    const code = await runCheck(options({ endpoint: "http://127.0.0.1:4319" }), io);

    expect(code).toBe(0);
    expect(calls[0]?.url).toBe("http://127.0.0.1:4319/v1/probe/check");
  });

  it("prints exactly one JSON document on stdout for each outcome", async () => {
    const valid = ioWith({ fetch: collector(200, VALID_BODY) });
    expect(await runCheck(options({ token: "vdc_test", json: true }), valid.io)).toBe(0);
    expect(valid.out.join("")).toBe('{"valid":true}\n');
    expect(valid.err).toEqual([]);

    const invalid = ioWith({ fetch: collector(404, null) });
    expect(await runCheck(options({ token: "vdc_test", json: true }), invalid.io)).toBe(1);
    expect(invalid.out.join("")).toBe('{"valid":false,"reason":"invalid"}\n');

    const down = ioWith({ fetch: unreachable() });
    expect(await runCheck(options({ token: "vdc_test", json: true }), down.io)).toBe(3);
    expect(down.out.join("")).toBe('{"valid":false,"reason":"unreachable"}\n');
  });

  it("prints the endpoint origin but never the token in verbose mode", async () => {
    const token = "vdc_secret_do_not_echo";
    const { io, out, err } = ioWith({
      fetch: collector(200, VALID_BODY),
    });

    const code = await runCheck(
      options({ token, endpoint: "https://collector.example/base?token=hidden", verbose: true }),
      io,
    );

    expect(code).toBe(0);
    const stderr = err.join("");
    expect(stderr).toBe("endpoint: https://collector.example\n");
    expect(stderr).not.toContain(token);
    expect(stderr).not.toContain("vdc_");
    expect(out.join("")).not.toContain(token);
  });
});
