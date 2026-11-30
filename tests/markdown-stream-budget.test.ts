import { describe, expect, it, vi } from "vitest";

import { markdownNegotiation, toMarkdownResponse } from "@visdenda/agent-watch/markdown";

/**
 * Markdown 协商的预算 / 流式硬化（1.0 路线 0.6.0「预算 / 流式硬化」）。
 *
 * `readWithinBudget` 不对外导出，这里全部经 `toMarkdownResponse` / `markdownNegotiation`
 * 的可观测行为驱动：自造 `ReadableStream`（不联网、不 mock 模块），钉住
 * - 声明 `Content-Length` 超预算：不读体、直接回退；
 * - 无 `Content-Length` 的 chunked 响应：累计超预算即 cancel 并回退；
 * - 恰好等于预算：通过（边界是 `>` 不是 `>=`）；
 * - 读体超时：中间件回退**原 HTML 响应**（body 完整、状态码不变）；
 * - 读体报错 / 声明长度撒谎 / 多字节 UTF-8 跨 chunk：分别回退与正常解码。
 */

const PAGE_URL = "https://example.com/docs/stream";
const encoder = new TextEncoder();

const page = (body: string): string =>
  `<html><head><title>Stream</title></head><body><p>${body}</p></body></html>`;

type StreamOptions = {
  headers?: Record<string, string>;
  onPull?: () => void;
  onCancel?: () => void;
  /** 第 N 次 pull 时让流报错（0 = 首次 pull 就报错）。 */
  errorOnPull?: number;
};

const chunkedResponse = (chunks: Uint8Array[], options: StreamOptions = {}): Response => {
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      options.onPull?.();
      if (options.errorOnPull !== undefined && pulls >= options.errorOnPull) {
        controller.error(new Error("stream broke"));
        return;
      }
      const chunk = chunks[pulls];
      pulls += 1;
      if (chunk === undefined) controller.close();
      else controller.enqueue(chunk);
    },
    cancel() {
      options.onCancel?.();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", ...(options.headers ?? {}) },
  });
};

describe("markdown negotiation stream budget", () => {
  it("falls back without reading the body when Content-Length declares over-budget", async () => {
    // Response 构造器自己会碰一次流（undici 内部建立 reader），所以用「武装后计数 +
    // 永不 close 的流」证明 readWithinBudget 没有再读：一旦读体，这个响应永远不结束。
    let armed = false;
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull() {
        if (armed) pulls += 1;
        // 故意不 enqueue、不 close：任何真实读取都会挂住。
      },
      cancel() {
        cancelled = true;
      },
    });
    const response = new Response(body, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "content-length": "201" },
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    armed = true;

    await expect(toMarkdownResponse(response, PAGE_URL, { budgetBytes: 200 })).resolves.toBeNull();
    // 只看声明值就回退：body 一个 chunk 都没被拉取。
    expect(pulls).toBe(0);
    expect(cancelled).toBe(false);
  });

  it("cancels a chunked body once the running total exceeds the budget", async () => {
    const chunk = encoder.encode("x".repeat(32));
    let pulls = 0;
    let cancelled = false;
    const response = chunkedResponse([chunk, chunk, chunk, chunk], {
      onPull: () => {
        pulls += 1;
      },
      onCancel: () => {
        cancelled = true;
      },
    });

    await expect(toMarkdownResponse(response, PAGE_URL, { budgetBytes: 100 })).resolves.toBeNull();
    // 32 * 4 = 128 > 100：第 4 个 chunk 后 cancel，不会把流读干。
    expect(pulls).toBe(4);
    expect(cancelled).toBe(true);
  });

  it("accepts a body exactly equal to the budget (boundary is strict >)", async () => {
    const budget = 256;
    const prefix = "<html><head><title>B</title></head><body><p>";
    const suffix = "</p></body></html>";
    const html = `${prefix}${"x".repeat(budget - prefix.length - suffix.length)}${suffix}`;
    const bytes = encoder.encode(html);
    expect(bytes.byteLength).toBe(budget);

    // 声明长度 = 预算：通过。
    const declared = chunkedResponse([bytes], { headers: { "content-length": String(budget) } });
    const declaredResult = await toMarkdownResponse(declared, PAGE_URL, { budgetBytes: budget });
    expect(declaredResult).not.toBeNull();
    expect(await declaredResult?.text()).toContain("title: B");

    // 无 Content-Length、chunked 累计恰好 = 预算：同样通过。
    const half = Math.ceil(bytes.byteLength / 2);
    const chunked = chunkedResponse([bytes.slice(0, half), bytes.slice(half)]);
    const chunkedResult = await toMarkdownResponse(chunked, PAGE_URL, { budgetBytes: budget });
    expect(chunkedResult).not.toBeNull();
    expect(await chunkedResult?.text()).toContain("title: B");
  });

  it("still enforces the budget when a declared Content-Length understates the body", async () => {
    const chunk = encoder.encode("x".repeat(64));
    let cancelled = false;
    const response = chunkedResponse([chunk, chunk, chunk], {
      headers: { "content-length": "10" },
      onCancel: () => {
        cancelled = true;
      },
    });

    await expect(toMarkdownResponse(response, PAGE_URL, { budgetBytes: 100 })).resolves.toBeNull();
    expect(cancelled).toBe(true);
  });

  it("returns null when the body stream errors mid-read", async () => {
    let pulls = 0;
    const response = chunkedResponse([encoder.encode(page("partial"))], {
      errorOnPull: 1,
      onPull: () => {
        pulls += 1;
      },
    });

    // errored stream 的 cancel 不会回调底层 cancel（规范行为），只要求安全回退。
    await expect(
      toMarkdownResponse(response, PAGE_URL, { budgetBytes: 10_000 }),
    ).resolves.toBeNull();
    expect(pulls).toBeGreaterThanOrEqual(1);
  });

  it("decodes multi-byte UTF-8 split across chunk boundaries", async () => {
    const html = `<html><head><title>Café — 你好</title></head><body><p>café — 你好 👋</p></body></html>`;
    const bytes = encoder.encode(html);
    // 每 3 字节切一刀：必然落在 2/4 字节字符中间。
    const chunks: Uint8Array[] = [];
    for (let offset = 0; offset < bytes.byteLength; offset += 3) {
      chunks.push(bytes.slice(offset, offset + 3));
    }

    const result = await toMarkdownResponse(chunkedResponse(chunks), PAGE_URL, {
      budgetBytes: 10_000,
    });
    expect(result).not.toBeNull();
    const markdown = (await result?.text()) ?? "";
    expect(markdown).toContain("Café — 你好");
    expect(markdown).toContain("café — 你好 👋");
  });
});

describe("markdown negotiation timeout fallback", () => {
  it("serves the original HTML untouched when the body read exceeds timeoutMs", async () => {
    const originalHtml = page("slow body");
    // 中间件每个实例只 warn 一次；把噪声吞掉，但仍然验证回退行为。
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const handler = markdownNegotiation({ timeoutMs: 20 });
      const slowBody = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(originalHtml));
          // 首块已经来了，但流迟迟不 close：读取侧会卡在 done 上，触发超时。
          setTimeout(() => controller.close(), 120);
        },
      });
      const htmlResponse = new Response(slowBody, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
      const request = new Request(PAGE_URL, { headers: { accept: "text/markdown" } });

      const result = await handler(request, async () => htmlResponse);

      // 同一个原响应对象、原 content-type、未加 markdown 头、body 完整可读。
      expect(result).toBe(htmlResponse);
      expect(result.status).toBe(200);
      expect(result.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(result.headers.has("x-markdown-tokens")).toBe(false);
      await expect(result.text()).resolves.toBe(originalHtml);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("does not wait for a slow body when a later chunk would also be over budget", async () => {
    // 超时与预算共同作用：慢流 + 预算足够大时仍按超时回退，不把请求挂到 origin 上。
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const handler = markdownNegotiation({ timeoutMs: 20 });
      const slowBody = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(page("first")));
          setTimeout(() => {
            controller.enqueue(encoder.encode(page("second")));
            controller.close();
          }, 300);
        },
      });
      const htmlResponse = new Response(slowBody, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
      const request = new Request(PAGE_URL, { headers: { accept: "text/markdown" } });

      const startedAt = performance.now();
      const result = await handler(request, async () => htmlResponse);
      const elapsedMs = performance.now() - startedAt;

      expect(result).toBe(htmlResponse);
      expect(elapsedMs).toBeLessThan(200); // 远小于 300ms 的第二块延迟
      await expect(result.text()).resolves.toContain("first");
    } finally {
      warn.mockRestore();
    }
  });
});
