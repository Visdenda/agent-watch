import { describe, expect, it } from "vitest";

import { buildMarkdownDocument, stripChrome } from "@visdenda/agent-watch/markdown";

/**
 * stripChrome 的 data-copy-ignore 子树摘除（.md 面搜索控件噪声修复，2026-11-29）。
 *
 * 背景：docs 侧栏/搜索弹窗/移动 TOC/页头 eyebrow 在组件根上都带 data-copy-ignore
 * （站点侧 Copy page 的 stripCopyChrome 已遵守），但服务端 `.md` 转换此前不认这个
 * 属性——隐藏标记（kbd 提示 "Esc"、"No matching pages or sections"、↑↓ 提示、
 * 侧栏组标签）漏进正文并被 ingestion 分词进索引。本组测试钉住：子树平衡删除、
 * 自闭合/未闭合容错、非属性出现的属性串跳过、端到端转换噪声为零。
 */

describe("stripChrome data-copy-ignore subtree removal", () => {
  it("removes the whole marked subtree when the attribute is not the first attr", () => {
    const html = `<main><p>keep</p><aside class="x" data-copy-ignore aria-label="rail"><p>noise</p></aside><p>tail</p></main>`;
    expect(stripChrome(html)).toContain("keep");
    expect(stripChrome(html)).toContain("tail");
    expect(stripChrome(html)).not.toContain("noise");
    expect(stripChrome(html)).not.toContain("aside");
  });

  it("respects same-tag nesting: removal ends at the matching closing tag", () => {
    const html =
      `<div><div data-copy-ignore><div>inner</div>hidden</div>after-mark</div>` + `<p>tail</p>`;
    const result = stripChrome(html);
    expect(result).not.toContain("inner");
    expect(result).not.toContain("hidden");
    expect(result).toContain("tail");
    // 标记子树闭合后的兄弟内容保留（平衡扫描没有在第一个内层 </div> 提前截断）。
    expect(result).toContain("after-mark");
  });

  it("drops self-closing and void marked elements inline", () => {
    expect(stripChrome(`<p>a</p><hr data-copy-ignore><p>b</p>`)).toBe("<p>a</p><p>b</p>");
    expect(stripChrome(`<p>a</p><div data-copy-ignore/><p>b</p>`)).toBe("<p>a</p><p>b</p>");
  });

  it("removes to end of document when the marked tag is never closed (tolerant)", () => {
    const html = `<p>keep</p><div data-copy-ignore><span>never closed`;
    const result = stripChrome(html);
    expect(result).toContain("keep");
    expect(result).not.toContain("never closed");
  });

  it("does not treat the attribute literal appearing in plain text as a marker", () => {
    // 属性名出现在正文文本（文档在讲这个约定）时：不得把外层元素误判成标记根。
    const html = `<main><p>docs mention data-copy-ignore as a convention</p><p>tail</p></main>`;
    const result = stripChrome(html);
    expect(result).toContain("docs mention data-copy-ignore as a convention");
    expect(result).toContain("tail");
  });

  it("keeps marked subtrees out of the form/nav stripping interplay", () => {
    // 标记子树内的 button 随子树消失；标记外的 button 走原有 button 剥除。
    const html =
      `<aside data-copy-ignore><button>dialog</button>noise</aside>` +
      `<button>standalone</button><p>keep</p>`;
    const result = stripChrome(html);
    expect(result).not.toContain("dialog");
    expect(result).not.toContain("noise");
    expect(result).not.toContain("standalone");
    expect(result).toContain("keep");
  });
});

describe("buildMarkdownDocument end-to-end chrome hygiene", () => {
  it("emits no interactive chrome from a docs-page-shaped document", () => {
    // 与预渲染 docs 页同形：标记侧栏（含 dialog/kbd/空态文案）+ 标记页头 eyebrow + 正文。
    const html =
      `<!doctype html><html><head><title>Quickstart · Visdenda</title>` +
      `<meta name="description" content="six copy-paste steps"></head><body>` +
      `<main id="main"><div data-docs><aside data-copy-ignore aria-label="sidebar">` +
      `<div data-docs-search><button type="button"><kbd>Esc</kbd></button>` +
      `<dialog><p>No matching pages or sections</p></dialog></div>` +
      `<p class="uppercase">Start</p></aside>` +
      `<div class="order-1"><div data-copy-ignore><p>Start</p>` +
      `<p><time>Updated 2026-11-08</time></p></div>` +
      `<h1>Run the whole flow in six steps</h1>` +
      `<p>Create a site, verify ownership, run audits.</p></div>` +
      `</div></main></body></html>`;
    const doc = buildMarkdownDocument(html, "https://visdenda.com/docs/quickstart");
    expect(doc).not.toBeNull();
    const md = doc?.markdown ?? "";
    for (const noise of ["Esc", "No matching pages", "Start", "Updated 2026-11-08"]) {
      expect(md).not.toContain(noise);
    }
    expect(md).toContain("# Run the whole flow in six steps");
    expect(md).toContain("Create a site, verify ownership, run audits.");
    expect(md).toContain("title: Quickstart · Visdenda");
  });
});
