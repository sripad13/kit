// Run with: node --test
// Article-only checks run on articles and nowhere else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isArticlePage } from "../worker/page-type.js";
import { auditSeoPublicUrl, auditSiteUrl } from "../worker/kit-worker.js";

const is = (path, html = "", schemaTypes = []) => isArticlePage({ url: "https://a.example.com" + path, html, schemaTypes });

test("articles are recognised by date, markup or address", () => {
  assert.ok(is("/x/", '<meta property="article:published_time" content="2026-01-01">'));
  assert.ok(is("/x/", "<article>one</article>", ["NewsArticle"]));
  assert.ok(is("/blog/my-post/")); assert.ok(is("/2026/12/my-post/"));
  assert.ok(is("/x/", '<meta content="article" property="og:type"><time datetime="2026-01-01">'));
});

test("homepages, services, shops and blog front pages are not articles", () => {
  assert.ok(!is("/", '<meta property="article:published_time" content="2026-01-01">', ["Article"]));
  assert.ok(!is("/services/")); assert.ok(!is("/blog/")); assert.ok(!is("/products/shoe/", "", ["Product"]));
  assert.ok(!is("/about/", '<meta property="og:type" content="article">'));
  assert.ok(!is("/updates/", "<article>a</article><article>b</article>", ["BlogPosting"]));
});

test("both reports leave article checks out for a normal page and keep them for an article", async () => {
  const real = globalThis.fetch;
  const html = "<html><head><title>x</title></head><body><main><h1>x</h1><p>" + "word ".repeat(150) + "</p></main></body></html>";
  globalThis.fetch = async i => /\/(services|blog\/post)\/$/.test(new URL(typeof i === "string" ? i : i.url ?? i.href).pathname) ? new Response(html, { headers: { "content-type": "text/html" } }) : new Response("nf", { status: 404 });
  const only = ["Schema headline", "Schema publication date", "Author attribution", "Update transparency", "Temporal context", "External references"];
  try {
    const names = r => Object.values(r.checks).flat().map(c => c.name);
    const page = await auditSeoPublicUrl("https://a.example.com/services/"), post = await auditSeoPublicUrl("https://a.example.com/blog/post/");
    assert.equal(page.pageType, "page"); assert.equal(post.pageType, "article");
    for (const n of only) { assert.ok(!names(page).includes(n), n); assert.ok(names(post).includes(n), n); }
    const labels = async u => (await auditSiteUrl(u)).checks.map(c => c.label);
    const a = await labels("https://a.example.com/services/"), b = await labels("https://a.example.com/blog/post/");
    assert.ok(!a.includes("Publication and update dates") && a.includes("Publisher identity"));
    assert.ok(b.includes("Publication and update dates") && b.includes("Author and publisher identity"));
  } finally { globalThis.fetch = real; }
});
