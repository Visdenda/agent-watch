/**
 * `agent-watch mock`：loopback 上的假采集端（零依赖、无鉴权、不落盘）。
 *
 * 只实现 CLI 验线需要的三条写入路径与 `/health`：真正匹配在线上服务端发生，
 * 这里只把收到的报告打印出来，用于 `wrangler dev` / `astro dev` 时确认探针接好。
 * 本文件不注册信号处理（那是 runMock 的职责，startMockServer 只负责监听与关闭）。
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import { UsageError } from "./args";
import type { CliIO, MockEvent, MockOptions, MockServer, MockServerOptions } from "./types";

const MAX_BODY_BYTES = 64 * 1024;
/** 与服务端批量 schema 一致：>50 条整批 400。 */
const MAX_BATCH_EVENTS = 50;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

const isLoopback = (host: string): boolean => LOOPBACK_HOSTS.has(host.trim().toLowerCase());

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const nonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

type BodyResult = { ok: true; body: string } | { ok: false; status: 400 | 413 };

/**
 * 64 KiB 上限按实际字节数判断。超限后继续把剩余请求体读完再回 413：
 * 提前停读会让 Node 重置连接，客户端只看到网络错误而不是 413。
 */
const readBody = async (request: IncomingMessage): Promise<BodyResult> => {
  const chunks: Buffer[] = [];
  let size = 0;
  let tooLarge = false;
  try {
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
      size += buffer.byteLength;
      if (size > MAX_BODY_BYTES) tooLarge = true;
      else chunks.push(buffer);
    }
  } catch {
    return { ok: false, status: 400 };
  }
  if (tooLarge) return { ok: false, status: 413 };
  return { ok: true, body: Buffer.concat(chunks).toString("utf8") };
};

const parseObject = (raw: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
};

const sendJson = (response: ServerResponse, status: number, value: unknown): void => {
  const body = JSON.stringify(value);
  response.writeHead(status, { "content-type": "application/json" });
  response.end(body);
};

const sendText = (response: ServerResponse, status: number, text: string): void => {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  response.end(text);
};

const sendNotFound = (response: ServerResponse): void => sendText(response, 404, "not found");

const urlHost = (host: string): string => {
  const value = host.trim();
  // IPv6 字面量在 URL 里必须加方括号（::1 → [::1]）。
  return value.includes(":") && !value.startsWith("[") ? `[${value}]` : value;
};

export const startMockServer = async (options: MockServerOptions): Promise<MockServer> => {
  const expectedToken = options.token?.trim() || undefined;
  let settleDone: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    settleDone = resolve;
  });

  /** 观察者抛错不能反过来打断 mock server；事件发出即点亮 done。 */
  const emit = (event: MockEvent): void => {
    try {
      options.onEvent?.(event);
    } catch {
      // 忽略观察者异常。
    }
    settleDone();
  };

  const probeAnswer = (
    response: ServerResponse,
    payload: Record<string, unknown>,
    receivedAt: string,
  ): void => {
    response.writeHead(204);
    // 先让 204 真正刷出去，再 emit：--once 的 close() 不会抢在响应之前。
    response.end(() => emit({ type: "probe", payload, receivedAt }));
  };

  const handleProbe = (response: ServerResponse, parsed: Record<string, unknown>): void => {
    if (!nonEmptyString(parsed.site) || !nonEmptyString(parsed.ua)) {
      sendText(response, 400, "invalid probe payload: site and ua are required");
      return;
    }
    if (expectedToken !== undefined && parsed.site !== expectedToken) {
      sendNotFound(response);
      return;
    }
    probeAnswer(response, parsed, new Date().toISOString());
  };

  const handleBatch = (response: ServerResponse, parsed: Record<string, unknown>): void => {
    const rawEvents: unknown = parsed.events;
    if (
      !nonEmptyString(parsed.site) ||
      !Array.isArray(rawEvents) ||
      rawEvents.length < 1 ||
      rawEvents.length > MAX_BATCH_EVENTS
    ) {
      sendText(
        response,
        400,
        `invalid batch payload: site and 1-${MAX_BATCH_EVENTS} events are required`,
      );
      return;
    }
    if (expectedToken !== undefined && parsed.site !== expectedToken) {
      sendNotFound(response);
      return;
    }
    const events = rawEvents as unknown[];
    const receivedAt = new Date().toISOString();
    response.writeHead(204);
    response.end(() => {
      for (const event of events) {
        emit({
          type: "batch",
          payload: isRecord(event) ? event : { event },
          receivedAt,
        });
      }
    });
  };

  const handleCheck = (response: ServerResponse, parsed: Record<string, unknown>): void => {
    if (!nonEmptyString(parsed.site)) {
      sendText(response, 400, "invalid check payload: site is required");
      return;
    }
    const site = parsed.site;
    // 未配置 --token 时任何非空 site 都算有效（help.ts 的默认行为）。
    const valid = expectedToken === undefined || site === expectedToken;
    try {
      options.onCheck?.(valid, site);
    } catch {
      // 同上：观察者异常不影响响应。
    }
    if (!valid) {
      sendNotFound(response);
      return;
    }
    sendJson(response, 200, { code: "OK", message: "Success", data: { valid: true } });
  };

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const pathname = new URL(request.url ?? "/", "http://mock.local").pathname;
    const method = request.method ?? "GET";

    if (method === "GET" && pathname === "/health") {
      sendText(response, 200, "ok");
      return;
    }

    if (
      method === "POST" &&
      (pathname === "/v1/probe" || pathname === "/v1/probe/batch" || pathname === "/v1/probe/check")
    ) {
      const body = await readBody(request);
      if (!body.ok) {
        sendText(
          response,
          body.status,
          body.status === 413 ? "payload too large" : "could not read request body",
        );
        return;
      }
      const parsed = parseObject(body.body);
      if (parsed === null) {
        sendText(response, 400, "invalid JSON body");
        return;
      }
      if (pathname === "/v1/probe") handleProbe(response, parsed);
      else if (pathname === "/v1/probe/batch") handleBatch(response, parsed);
      else handleCheck(response, parsed);
      return;
    }

    sendNotFound(response);
  };

  const server = createServer((request, response) => {
    // 客户端中途断开时写响应会触发 error 事件；mock 开发工具不该为此崩进程。
    response.on("error", () => {});
    void handle(request, response).catch(() => {
      try {
        if (!response.headersSent) sendText(response, 500, "internal server error");
        else response.end();
      } catch {
        response.destroy();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(options.port, options.host);
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("mock server did not bind a TCP port");
  }

  let closing: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closing) return closing;
    closing = new Promise<void>((resolve) => {
      server.close(() => resolve());
      // 测试里 keep-alive 连接会让 close() 一直等；开发工具不需要优雅等待。
      (server as { closeAllConnections?: () => void }).closeAllConnections?.();
    });
    return closing;
  };

  return {
    url: `http://${urlHost(options.host)}:${address.port}`,
    done,
    close,
  };
};

/**
 * `--explain` 的目录包是可选的：缺包时 CLI 仍要能跑，只退回原始 UA。
 * 展示只取 agent + category，目录里的其余字段不进输出。
 */
export type CrawlerMatch = { agent: string; category: string };

type CrawlerDecoder = (userAgent: string) => CrawlerMatch | null;

/** 变量说明符：esbuild 无法静态解析，包留给运行期 import（不随 CLI 打包）。 */
const CRAWLER_DIRECTORY_MODULE = "@visdenda/ai-crawler-directory";

const runtimeImport = (specifier: string): Promise<unknown> => import(specifier);

const asCrawlerMatch = (value: unknown): CrawlerMatch | null =>
  isRecord(value) && typeof value.agent === "string" && typeof value.category === "string"
    ? { agent: value.agent, category: value.category }
    : null;

/**
 * 加载目录包的 `matchCrawlerEntry`；缺包、导出形状不对或 matcher 抛错都退化为 null。
 * `importer` 只给单测注入，生产路径固定用运行期 import 包名。
 */
export const loadCrawlerDecoder = async (
  importer: (specifier: string) => Promise<unknown> = runtimeImport,
): Promise<CrawlerDecoder | null> => {
  try {
    const mod = await importer(CRAWLER_DIRECTORY_MODULE);
    const matcher = isRecord(mod) ? mod.matchCrawlerEntry : undefined;
    if (typeof matcher !== "function") return null;
    const match = matcher as (userAgent: string) => unknown;
    return (userAgent) => {
      try {
        return asCrawlerMatch(match(userAgent));
      } catch {
        return null;
      }
    };
  } catch {
    return null;
  }
};

/** 解码一条 UA；decoder 不存在或匹配失败都返回 null（调用方回退原始 UA）。 */
export const decodeUa = (
  decoder: CrawlerDecoder | null,
  userAgent: string,
): CrawlerMatch | null => {
  if (decoder === null) return null;
  try {
    return decoder(userAgent);
  } catch {
    return null;
  }
};

const CRAWLER_DECODER_HINT =
  "Install @visdenda/ai-crawler-directory to decode crawler names; printing raw UA.";

const describeEvent = (event: MockEvent, match: CrawlerMatch | null): string => {
  const ua = typeof event.payload.ua === "string" ? event.payload.ua : "unknown UA";
  const path = typeof event.payload.path === "string" ? event.payload.path : "/";
  const status = typeof event.payload.status === "number" ? `  ${event.payload.status}` : "";
  const neg =
    event.payload.neg === "html" || event.payload.neg === "markdown"
      ? `  neg=${event.payload.neg}`
      : "";
  if (match !== null) return `${match.agent} (${match.category})  ${path}${status}${neg}`;
  return `${path}${status}${neg}  ${ua}`;
};

/** 终端/日志里不回显完整 site token；前缀足够确认是哪一把。 */
const redactSite = (payload: Record<string, unknown>): Record<string, unknown> => {
  const { site, ...rest } = payload;
  return typeof site === "string" ? { ...rest, site: `${site.slice(0, 4)}…` } : payload;
};

/** 等待 Ctrl-C / SIGTERM，并按约定返回 130 / 143；监听器在结算时移除。 */
const waitForShutdown = (): Promise<number> =>
  new Promise<number>((resolve) => {
    const onSigint = (): void => finish(130);
    const onSigterm = (): void => finish(143);
    const cleanup = (): void => {
      process.off("SIGINT", onSigint);
      process.off("SIGTERM", onSigterm);
    };
    const finish = (code: number): void => {
      cleanup();
      resolve(code);
    };
    process.on("SIGINT", onSigint);
    process.on("SIGTERM", onSigterm);
  });

export const runMock = async (options: MockOptions, io: CliIO): Promise<number> => {
  if (!options.allowRemote && !isLoopback(options.host)) {
    throw new UsageError(
      `Refusing to bind ${options.host}: mock is a dev tool with no authentication. ` +
        "Use a loopback host (127.0.0.1, ::1, localhost) or pass --allow-remote only on a trusted network.",
    );
  }
  if (options.verbose) {
    io.stderr(
      `agent-watch: mock host=${options.host} port=${options.port} token=${
        options.token === undefined ? "any non-empty" : "required"
      }\n`,
    );
  }

  const decoder = options.explain ? await loadCrawlerDecoder() : null;
  if (options.explain && decoder === null) {
    // 只提示一次：缺包是可选项缺失，不是每次事件都值得刷屏。
    io.stderr(`${CRAWLER_DECODER_HINT}\n`);
  }

  const server = await startMockServer({
    host: options.host,
    port: options.port,
    token: options.token,
    onEvent: (event) => {
      const ua = typeof event.payload.ua === "string" ? event.payload.ua : "";
      const match = decodeUa(decoder, ua);
      if (options.verbose) {
        // stderr keeps stdout parseable; the site token is redacted like JSON mode.
        io.stderr(
          `${JSON.stringify({ kind: event.type, payload: redactSite(event.payload), receivedAt: event.receivedAt })}\n`,
        );
      }
      if (options.quiet) return;
      if (options.json) {
        // 事件种类放 kind：外层 type 已用于行类型（listening/event/check）。
        // agent/category 只在解出时出现；payload 仍是收到的原样（过滤 site）。
        io.stdout(
          `${JSON.stringify({
            type: "event",
            kind: event.type,
            ...(match === null ? {} : { agent: match.agent, category: match.category }),
            payload: redactSite(event.payload),
            receivedAt: event.receivedAt,
          })}\n`,
        );
      } else {
        io.stdout(`${event.type}  ${describeEvent(event, match)}\n`);
      }
    },
    // check 不是「报告」：--quiet 不静默它，JSON 消费者也需要这一行。
    onCheck: (valid) => {
      if (options.json) {
        io.stdout(`${JSON.stringify({ type: "check", valid })}\n`);
      } else {
        io.stdout(`check  ${valid ? "valid" : "invalid"}\n`);
      }
    },
  });

  try {
    io.stdout(
      options.json
        ? `${JSON.stringify({ type: "listening", url: server.url })}\n`
        : `Listening on ${server.url}\n`,
    );

    if (options.once) {
      await server.done;
      return 0;
    }
    return await waitForShutdown();
  } finally {
    await server.close();
  }
};
