import { describe, expect, it } from "vitest";

import {
  buildMarkdownDocument,
  fragmentToMarkdown,
  stripChrome,
} from "@visdenda/agent-watch/markdown";

/**
 * 行内边界与隐藏内容的 .md 输出（agent-markdown-negotiation 噪声修复）。
 *
 * 背景：首页 `Accept: text/markdown` 曾输出 `# Fix the page.Prove it landed.`
 * （两个相邻 span 没有源空格）、两套响应式文案被拼成
 * `SEO workbench for studiosPage-level SEO workbench for studios`、JS 进度占位
 * `Scanning…0%` 进了正文。这里钉住三件事：内联元素边界补词间空格且绑定标点不补、
 * 块级（含 Tailwind 裸 `block` class）产生换行、默认不可见子树不进正文。
 */

const PAGE_URL = "https://visdenda.com/";
const md = (html: string): string => fragmentToMarkdown(html, PAGE_URL);

describe("fragmentToMarkdown inline boundaries", () => {
  it("keeps the word gap between adjacent inline spans", () => {
    expect(md("<h1><span>Fix the page.</span><span>Prove it landed.</span></h1>")).toContain(
      "# Fix the page. Prove it landed.",
    );
  });

  it("does not insert a space before binding punctuation", () => {
    const out = md("<p><span>see</span><span>, then</span> <span>(beta)</span></p>");
    expect(out).toContain("see, then (beta)");
    expect(out).not.toContain("see ,");
  });

  it("keeps the gap around link and emphasis markers", () => {
    expect(md('<p>Read<a href="/docs">docs</a></p>')).toContain("Read [docs](");
    expect(md("<p>Read<strong>this</strong>now</p>")).toContain("Read **this** now");
  });

  it("turns <br> into a real line break", () => {
    expect(md("<p>line one<br>line two</p>")).toContain("line one\nline two");
  });
});

describe("fragmentToMarkdown block boundaries", () => {
  it("joins Tailwind block-class spans inside a heading with a space", () => {
    // `<span class="block">` 只是把标题排成两行；语义仍是一个 H1。换行会把后半句
    // 踢出标题，`.md` 的 `# …` 就和 HTML H1 对不上（heading parity 判 warn）。
    const out = md(
      '<h1><span class="vd-slot"><span class="block">Fix the page.</span></span>' +
        '<span class="vd-slot"><span class="block">Prove it landed.</span></span></h1>',
    );
    expect(out).toContain("# Fix the page. Prove it landed.");
    expect(out).not.toContain("page.Prove");
  });

  it("still breaks block-class spans outside a heading", () => {
    expect(md('<span class="block">a</span><span class="block">b</span>')).toBe("a\n\nb");
  });

  it("separates nested block elements", () => {
    expect(md("<div><p>a</p><div>b</div><p>c</p></div>")).toBe("a\n\nb\n\nc");
  });
});

describe("hidden and decorative subtrees", () => {
  it("drops aria-hidden text from the body", () => {
    const html =
      '<main><p>visible <span aria-hidden="true">noise</span> text</p>' +
      "<p>bare <span aria-hidden>marks</span></p></main>";
    expect(stripChrome(html)).not.toContain("noise");
    expect(stripChrome(html)).not.toContain("marks");
    const doc = buildMarkdownDocument(html, PAGE_URL);
    expect(doc?.markdown).toContain("visible");
    expect(doc?.markdown).toContain("text");
    expect(doc?.markdown).not.toContain("noise");
    expect(doc?.markdown).not.toContain("marks");
  });

  it("drops the hidden JS progress placeholder", () => {
    const html =
      "<main><form><p>Scan</p><div data-scan-progress hidden>" +
      "<span>Scanning…</span><span>0%</span></div></form></main>";
    const body = buildMarkdownDocument(html, PAGE_URL)?.markdown ?? "";
    expect(body).toContain("Scan");
    expect(body).not.toContain("Scanning");
    expect(body).not.toContain("0%");
  });

  it("keeps the responsive mobile variant and drops the default-hidden desktop one", () => {
    const html =
      '<main><span class="sm:hidden">SEO workbench for studios</span>' +
      '<span class="hidden sm:inline">Page-level SEO workbench for studios</span></main>';
    const body = buildMarkdownDocument(html, PAGE_URL)?.markdown ?? "";
    expect(body).toContain("SEO workbench for studios");
    expect(body).not.toContain("Page-level SEO workbench for studios");
  });

  it('treats React\'s hidden="" boolean serialization as hidden', () => {
    const html = '<main><div hidden=""><span>Scanning…</span></div><p>keep</p></main>';
    const body = buildMarkdownDocument(html, PAGE_URL)?.markdown ?? "";
    expect(body).toContain("keep");
    expect(body).not.toContain("Scanning");
  });

  it("does not treat an attribute value literal as a hidden marker", () => {
    const html = '<main><p title="hidden">keep this</p></main>';
    expect(buildMarkdownDocument(html, PAGE_URL)?.markdown).toContain("keep this");
  });
});
