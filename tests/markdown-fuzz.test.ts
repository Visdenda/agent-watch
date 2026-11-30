import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { buildMarkdownDocument, stripChrome } from "@visdenda/agent-watch/markdown";

import { DOC_CORPUS_FIXTURE } from "./fixtures/docs-corpus";

/**
 * Markdown 转换器 fuzz（1.0 路线 0.6.0「Markdown fuzz」）。
 *
 * 三类种子与各自的不变量：
 * a) 随机嵌套结构（任意标签顺序、同名标签嵌套、void 标签、自闭合、属性顺序打乱）：
 *    不抛异常；标记子树内的可识别文本不出现在输出；未标记兄弟的文本必须出现；
 *    `<script>`/`<style>`/`<template>`/`<svg>` 内容不泄漏。
 * b) 未闭合标签：普通容器未闭合时正文仍能转出；`data-copy-ignore` 根未闭合时
 *    删到文末是预期行为 —— 断言标记前缀正文保留、标记子树内容（含其后的文本）
 *    不再出现。
 * c) 属性名字面量出现在正文文本 / 注释 / 已闭合标签之后：外层元素与前后文本
 *    都不得被误删。
 *
 * 每组固定 200 次；`seed` 写死在 `fc.assert` 里，fast-check 失败报告会打印种子，
 * 复制种子与 counterexample 即可复现。语料取 `tests/backend/fixtures/docs-corpus.ts`
 * （线上 docs 页真实 .md 文本块，只读），转义后嵌入 HTML 骨架作为真实内容负载，
 * 断言单次转换落在 `MARKDOWN_TIMEOUT_MS`（2s）之内并验证 chrome 不被带出。
 */

const PAGE_URL = "https://visdenda.com/docs/fuzz";
const FUZZ_RUNS = 200;
/** 每组独立种子，改生成器时保持可复现。 */
const BASE_SEED = 20_261_130;
/** 与 `MARKDOWN_TIMEOUT_MS` 同值：真实 docs 语料必须落在协商层单次转换预算内。 */
const CORPUS_CONVERSION_LIMIT_MS = 2_000;

const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");

const tokenArb = (
  prefix: "KEEP" | "HIDE" | "SCRIPT" | "STYLE" | "TEMPLATE" | "SVG",
): fc.Arbitrary<string> =>
  fc
    .array(fc.constantFrom(...ALNUM), { minLength: 6, maxLength: 12 })
    .map((chars) => `${prefix}${chars.join("")}`);

type Fragment = { html: string; tokens: string[] };
type Attr = [name: string, value: string | null];

/** 只生成转换器作用域内的属性值：不含引号与裸 `>`（模块头注释的既有假设）。 */
const attrValueArb: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz0123456789-_".split("")), {
    minLength: 0,
    maxLength: 12,
  })
  .map((chars) => chars.join(""));

const attrsArb: fc.Arbitrary<Attr[]> = fc.array(
  fc.tuple(
    fc.constantFrom("class", "id", "title", "data-x", "aria-label", "role", "lang"),
    attrValueArb,
  ),
  { maxLength: 4 },
);

const renderAttrs = (attrs: readonly Attr[]): string =>
  attrs.map(([name, value]) => (value === null ? ` ${name}` : ` ${name}="${value}"`)).join("");

const withMarker = (attrs: readonly Attr[], at: number): Attr[] => {
  const copy = attrs.map((attr): Attr => [attr[0], attr[1]]);
  copy.splice(Math.min(at, copy.length), 0, ["data-copy-ignore", null]);
  return copy;
};

/**
 * 不含 `main`（contentRoot 会截断）、不含 `header/footer/nav/button/select/textarea/
 * label`（stripChrome 会剥除）、不含表格与 `pre` 的容器/行内标签池 —— 保证文本
 * token 走的是「透明标签」路径，兄弟文本不变量不被别的剥离规则吞掉。
 */
const CONTAINER_TAGS = [
  "div",
  "section",
  "article",
  "p",
  "span",
  "strong",
  "em",
  "b",
  "i",
  "code",
  "s",
  "blockquote",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "figure",
  "figcaption",
  "dl",
  "dt",
  "dd",
  "details",
  "summary",
  "aside",
  "a",
  "x-widget",
];

const VOID_TAGS = ["br", "hr", "input", "wbr"];

const textLeaf = (prefix: "KEEP" | "HIDE"): fc.Arbitrary<Fragment> =>
  tokenArb(prefix).map((token) => ({ html: token, tokens: [token] }));

/** 随机嵌套树：任意标签顺序、同名嵌套、void、自闭合、属性顺序打乱。 */
const makeTree = (prefix: "KEEP" | "HIDE"): fc.Arbitrary<Fragment> =>
  fc.letrec<{ node: Fragment }>((tie) => ({
    node: fc.oneof(
      { maxDepth: 3, depthIdentifier: `tree-${prefix}` },
      { arbitrary: textLeaf(prefix), weight: 3 },
      {
        arbitrary: fc
          .tuple(
            fc.constantFrom(...CONTAINER_TAGS),
            attrsArb,
            fc.array(tie("node"), { maxLength: 3 }),
            fc.boolean(),
          )
          .map(([tag, attrs, children, selfClosing]): Fragment => {
            // 自闭合外壳丢弃子内容（浏览器/转换器同样看不到），token 列表随之清空。
            if (selfClosing) return { html: `<${tag}${renderAttrs(attrs)}/>`, tokens: [] };
            return {
              html: `<${tag}${renderAttrs(attrs)}>${children.map((child) => child.html).join("")}</${tag}>`,
              tokens: children.flatMap((child) => child.tokens),
            };
          }),
        weight: 7,
      },
      {
        arbitrary: fc
          .tuple(fc.constantFrom(...VOID_TAGS), attrsArb)
          .map(([tag, attrs]): Fragment => ({ html: `<${tag}${renderAttrs(attrs)}>`, tokens: [] })),
        weight: 1,
      },
    ),
  })).node;

/** 带标记根：标记属性插入随机位置；可强制同名标签嵌套以压测平衡扫描深度。 */
const markedBlock: fc.Arbitrary<Fragment> = fc
  .tuple(
    fc.constantFrom(...CONTAINER_TAGS),
    attrsArb,
    fc.nat({ max: 5 }),
    tokenArb("HIDE"),
    fc.array(makeTree("HIDE"), { maxLength: 3 }),
    fc.boolean(),
  )
  .map(([tag, attrs, markerAt, hideToken, children, sameTagNest]): Fragment => {
    const inner = `${hideToken}${children.map((child) => child.html).join("")}`;
    return {
      html: `<${tag}${renderAttrs(withMarker(attrs, markerAt))}>${
        sameTagNest ? `<${tag}>${inner}</${tag}>` : inner
      }</${tag}>`,
      tokens: [hideToken, ...children.flatMap((child) => child.tokens)],
    };
  });

const decodeText = (html: string): string => {
  const doc = buildMarkdownDocument(html, PAGE_URL);
  expect(doc, `converter returned null for: ${html.slice(0, 200)}`).not.toBeNull();
  return doc?.markdown ?? "";
};

describe("markdown fuzz: random nesting (seed class a)", () => {
  it("drops marked subtrees, keeps unmarked siblings, never throws or leaks raw text tags", () => {
    fc.assert(
      fc.property(
        fc.array(makeTree("KEEP"), { maxLength: 3 }),
        tokenArb("KEEP"),
        markedBlock,
        fc.array(makeTree("KEEP"), { maxLength: 3 }),
        tokenArb("SCRIPT"),
        tokenArb("STYLE"),
        tokenArb("TEMPLATE"),
        tokenArb("SVG"),
        fc.boolean(),
        (
          before,
          anchorToken,
          marked,
          after,
          scriptToken,
          styleToken,
          templateToken,
          svgToken,
          wrap,
        ) => {
          const body =
            before.map((fragment) => fragment.html).join("") +
            `<p>${anchorToken}</p>` +
            marked.html +
            after.map((fragment) => fragment.html).join("") +
            `<script>window.__fuzz = "${scriptToken}";</script>` +
            `<style>.fuzz::after { content: "${styleToken}"; }</style>` +
            `<template><p>${templateToken}</p></template>` +
            `<svg><text>${svgToken}</text></svg>`;
          const html = `<!doctype html><html><head><title>Fuzz</title></head><body><main>${
            wrap ? `<section>${body}</section>` : body
          }</main></body></html>`;

          // 不抛异常（stripChrome 与完整转换都要跑一遍）。
          const stripped = stripChrome(html);
          const markdown = decodeText(html);

          // 未标记兄弟（含显式 anchor）必须出现。
          expect(markdown).toContain(anchorToken);
          for (const fragment of [...before, ...after]) {
            for (const token of fragment.tokens) expect(markdown).toContain(token);
          }

          // 标记子树（含其内部嵌套）的可识别文本一个都不能漏。
          expect(marked.tokens.length).toBeGreaterThan(0);
          for (const token of marked.tokens) {
            expect(stripped).not.toContain(token);
            expect(markdown).not.toContain(token);
          }

          // 原始文本型标签整棵剥除，不留内容。
          for (const token of [scriptToken, styleToken, templateToken, svgToken]) {
            expect(markdown).not.toContain(token);
          }
        },
      ),
      { numRuns: FUZZ_RUNS, seed: BASE_SEED + 1 },
    );
  });

  it("handles same-tag nesting and self-closing decoys at arbitrary depth", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...CONTAINER_TAGS),
        fc.nat({ max: 4 }),
        fc.array(fc.constantFrom(...CONTAINER_TAGS), { minLength: 1, maxLength: 4 }),
        tokenArb("HIDE"),
        tokenArb("KEEP"),
        (tag, depth, others, hideToken, keepToken) => {
          const nested = others
            .slice(0, depth)
            .map((childTag) => `<${childTag}>`)
            .join("");
          const closed = others
            .slice(0, depth)
            .reverse()
            .map((childTag) => `</${childTag}>`)
            .join("");
          const html =
            `<main><${tag} data-copy-ignore><${tag}>${nested}${hideToken}</${tag}>${closed}` +
            `<span>${hideToken}2</span></${tag}><p>${keepToken}</p></main>`;
          const markdown = decodeText(html);
          expect(markdown).not.toContain(hideToken);
          expect(markdown).not.toContain(`${hideToken}2`);
          expect(markdown).toContain(keepToken);
        },
      ),
      { numRuns: FUZZ_RUNS, seed: BASE_SEED + 2 },
    );
  });
});

describe("markdown fuzz: unclosed tags (seed class b)", () => {
  it("tolerates unclosed containers and drops everything after an unclosed marker root", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...CONTAINER_TAGS), { minLength: 1, maxLength: 5 }),
        tokenArb("KEEP"),
        fc.constantFrom(...CONTAINER_TAGS),
        attrsArb,
        fc.nat({ max: 5 }),
        tokenArb("HIDE"),
        fc.array(fc.constantFrom(...CONTAINER_TAGS), { maxLength: 3 }),
        tokenArb("HIDE"),
        (openTags, keepToken, rootTag, attrs, markerAt, hideToken, nestedOpen, tailToken) => {
          // b1：普通容器未闭合 —— 正文仍能转出，不抛异常。
          const plainHtml = `<main>${openTags.map((tag) => `<${tag}>`).join("")}${keepToken}</main>`;
          expect(stripChrome(plainHtml)).toContain(keepToken);
          expect(decodeText(plainHtml)).toContain(keepToken);

          // b2：标记根未闭合 —— 删到文末是预期行为；此前完整正文保留，标记子树
          // 与其后文本都不得再出现。
          const html =
            `<main><p>${keepToken}</p>` +
            `<${rootTag}${renderAttrs(withMarker(attrs, markerAt))}>` +
            nestedOpen.map((tag) => `<${tag}>`).join("") +
            `${hideToken}${tailToken}</main>`;
          const stripped = stripChrome(html);
          const markdown = decodeText(html);
          expect(stripped).toContain(keepToken);
          expect(markdown).toContain(keepToken);
          for (const token of [hideToken, tailToken]) {
            expect(stripped).not.toContain(token);
            expect(markdown).not.toContain(token);
          }
        },
      ),
      { numRuns: FUZZ_RUNS, seed: BASE_SEED + 3 },
    );
  });
});

describe("markdown fuzz: attribute literal in body text (seed class c)", () => {
  it("never treats a literal in text, comments or after a closed tag as a marker", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...CONTAINER_TAGS),
        tokenArb("KEEP"),
        tokenArb("KEEP"),
        tokenArb("KEEP"),
        fc.constantFrom("text", "comment", "after-close", "after-void"),
        (outerTag, before, middle, after, variant) => {
          let body: string;
          if (variant === "text") {
            body = `<p>${before} data-copy-ignore ${middle}</p><p>${after}</p>`;
          } else if (variant === "comment") {
            body = `<p>${before}</p><!-- data-copy-ignore --><p>${middle}</p><p>${after}</p>`;
          } else if (variant === "after-close") {
            body = `<div><p>${before}</p></div>data-copy-ignore<p>${middle}</p><p>${after}</p>`;
          } else {
            body = `<br/>data-copy-ignore<p>${before}</p><p>${middle}</p><p>${after}</p>`;
          }
          const html = `<main><${outerTag}>${body}</${outerTag}></main>`;
          const stripped = stripChrome(html);
          const markdown = decodeText(html);

          // 外层元素没有被当成标记根删掉。
          expect(stripped).toContain(`<${outerTag}`);
          expect(stripped).toContain(`</${outerTag}>`);
          for (const token of [before, middle, after]) {
            expect(stripped).toContain(token);
            expect(markdown).toContain(token);
          }
        },
      ),
      { numRuns: FUZZ_RUNS, seed: BASE_SEED + 4 },
    );
  });
});

describe("markdown fuzz: arbitrary input never throws", () => {
  it("converts arbitrary text without throwing", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 400 }), (raw) => {
        expect(() => stripChrome(raw)).not.toThrow();
        expect(() => buildMarkdownDocument(raw, PAGE_URL)).not.toThrow();
      }),
      { numRuns: FUZZ_RUNS, seed: BASE_SEED + 5 },
    );
  });
});

describe("markdown fuzz: regressions found by this suite", () => {
  it("does not let a self-closing stateful tag or an unclosed <a> swallow the rest of the page", () => {
    // 最小复现（seed class a/b）：`<a/>` 曾按开标签建立 linkBuf 且永不弹出，
    // 其后正文全部消失（无标题时 buildMarkdownDocument 直接返回 null）。
    for (const html of [
      `<main><a/><p>KEEP_SELF_CLOSING</p></main>`,
      `<main><a href="/docs"/><p>KEEP_SELF_CLOSING</p></main>`,
      `<main><a><p>KEEP_UNCLOSED</p></main>`,
    ]) {
      const doc = buildMarkdownDocument(html, PAGE_URL);
      expect(doc, `lost all content for: ${html}`).not.toBeNull();
      expect(doc?.markdown).toContain(
        html.includes("UNCLOSED") ? "KEEP_UNCLOSED" : "KEEP_SELF_CLOSING",
      );
    }

    // `<pre/>` 曾把其后整篇正文包进代码块。
    const pre = buildMarkdownDocument(`<main><pre/><p>KEEP_AFTER_PRE</p></main>`, PAGE_URL);
    expect(pre?.markdown).toContain("KEEP_AFTER_PRE");
    expect(pre?.markdown).not.toContain("```");

    // 其余状态型标签的自闭合写法同样不得影响兄弟正文。
    for (const tag of ["ul", "ol", "table", "blockquote", "tr", "td"]) {
      const doc = buildMarkdownDocument(
        `<main><${tag}/><p>KEEP_${tag.toUpperCase()}</p></main>`,
        PAGE_URL,
      );
      expect(doc?.markdown, `<${tag}/> swallowed siblings`).toContain(`KEEP_${tag.toUpperCase()}`);
    }
  });
});

describe("markdown fuzz: real docs corpus stays inside the conversion budget", () => {
  const escapeText = (text: string): string =>
    text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // 语料只读：线上 docs 页 .md 文本块按页嵌进 <section>，转义后当纯文本正文。
  const corpusHtml =
    `<!doctype html><html><head><title>Docs corpus</title>` +
    `<meta name="description" content="fuzz corpus"></head><body><main>` +
    `<aside data-copy-ignore aria-label="sidebar"><kbd>Esc</kbd>` +
    `<dialog><p>No matching pages or sections</p></dialog></aside>` +
    DOC_CORPUS_FIXTURE.map(
      (page) =>
        `<section data-page="${page.slug}">` +
        page.chunks.map((chunk) => `<p>${escapeText(chunk)}</p>`).join("") +
        `</section>`,
    ).join("") +
    `<script>window.__corpus = 1;</script><style>.corpus { color: #000; }</style>` +
    `</main></body></html>`;

  it("converts every corpus chunk within MARKDOWN_TIMEOUT_MS", () => {
    // 冷启动一次（JIT/正则编译），计时只算后续轮次。
    const warmup = buildMarkdownDocument(corpusHtml, PAGE_URL);
    expect(warmup).not.toBeNull();

    for (let run = 0; run < 3; run++) {
      const startedAt = performance.now();
      const doc = buildMarkdownDocument(corpusHtml, PAGE_URL);
      const elapsedMs = performance.now() - startedAt;
      expect(doc, `corpus conversion failed on run ${run + 1}`).not.toBeNull();
      expect(
        elapsedMs,
        `corpus conversion run ${run + 1} took ${elapsedMs.toFixed(1)}ms`,
      ).toBeLessThan(CORPUS_CONVERSION_LIMIT_MS);
    }
  });

  it("keeps corpus content and drops docs chrome end to end", () => {
    const markdown = decodeText(corpusHtml);
    expect(markdown).toContain("Run the whole flow in six steps");
    expect(markdown).toContain("Plug an agent in");
    expect(markdown).not.toContain("No matching pages or sections");
    expect(markdown).not.toContain("window.__corpus");
  });
});
