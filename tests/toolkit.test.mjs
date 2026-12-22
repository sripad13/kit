// Run with: node --test
// Site tools: pure builders first, then one full pass against mocked pages (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractPage, suggestTitle, suggestMeta, siteName, buildLlmsTxt, buildSitemapXml, robotsSuggestion, missingPages, trimToWords } from "../worker/toolkit.js";
import { auditSiteTools } from "../worker/kit-worker.js";

test("extractPage reads title, description, H1, the first real paragraph and noindex", () => {
  const p = extractPage('<html><head><title>Acme &amp; Co | Home</title><meta name="description" content="Tools for teams."><meta name="robots" content="noindex"></head><body><nav><p>Skip me in the nav here please now</p></nav><h1>Tools for small teams</h1><p>Short.</p><p>Acme builds tools that small teams use every day to ship faster and track work.</p></body></html>', "https://a.test/");
  assert.equal(p.title, "Acme & Co | Home");
  assert.equal(p.description, "Tools for teams.");
  assert.equal(p.h1, "Tools for small teams");
  assert.match(p.firstParagraph, /^Acme builds tools/);
  assert.equal(p.indexable, false);
});

test("trimToWords cuts at a word boundary and never past the limit", () => {
  assert.equal(trimToWords("short", 60), "short");
  const cut = trimToWords("one two three four five six seven eight nine ten eleven twelve thirteen", 30);
  assert.ok(cut.length <= 30);
  assert.ok(!cut.endsWith(" "));
  assert.ok("one two three four five six seven eight nine ten eleven twelve thirteen".startsWith(cut));
});

test("title suggestions: a good title gets none; a short one takes the H1 and the site name when it fits; a long one is shortened", () => {
  assert.equal(suggestTitle({ title: "x".repeat(50) }, "Acme"), null);
  const short = suggestTitle({ title: "Short", h1: "Pricing for small teams" }, "Acme");
  assert.equal(short.suggested, "Pricing for small teams | Acme");
  const long = suggestTitle({ title: "This title is far too long because it keeps going and going well past the limit of sixty characters", h1: "" }, "Acme");
  assert.ok(long.suggested.length <= 60 && long.suggested.length >= 40);
  assert.match(long.reason, /shortened/);
});

test("meta suggestions are drafted from the opening sentences only when the description is missing", () => {
  assert.equal(suggestMeta({ description: "Already here." }), null);
  const m = suggestMeta({ description: "", firstParagraph: "Acme builds tools for small teams. They track work and ship faster. " + "x".repeat(200) });
  assert.ok(m.suggested.length <= 155);
  assert.equal(m.suggested, "Acme builds tools for small teams. They track work and ship faster.");
  assert.match(suggestMeta({ description: "", firstParagraph: "" }).reason, /No meta description/);
});

test("llms.txt follows the llmstxt.org layout, and the site name comes from the homepage title", () => {
  assert.equal(siteName("Acme Tools | Home", "acme.test"), "Acme Tools");
  assert.equal(siteName("", "acme.test"), "acme.test");
  const text = buildLlmsTxt({ name: "Acme", summary: "Tools  for\nteams.", pages: [{ title: "Pricing [new]", url: "https://acme.test/pricing", description: "Plans." }, { title: "", url: "https://acme.test/a" }] });
  assert.equal(text, "# Acme\n\n> Tools for teams.\n\n## Pages\n\n- [Pricing new](https://acme.test/pricing): Plans.\n- [https://acme.test/a](https://acme.test/a)\n");
});

test("sitemap.xml escapes markup, lists each URL once and is valid when empty", () => {
  const xml = buildSitemapXml(["https://a.test/?x=1&y=2", "https://a.test/?x=1&y=2", "https://a.test/"]);
  assert.equal(xml.match(/<url>/g).length, 2);
  assert.match(xml, /\?x=1&amp;y=2/);
  assert.match(buildSitemapXml([]), /<urlset[^>]*>\n<\/urlset>/);
});

test("robots.txt advice only adds lines: a missing file gets a sitemap line, an existing file keeps its rules", () => {
  const missing = robotsSuggestion({ robotsText: "", sitemapUrl: "https://a.test/sitemap.xml" });
  assert.equal(missing.status, "missing");
  assert.match(missing.text, /Sitemap: https:\/\/a\.test\/sitemap\.xml/);
  const existing = robotsSuggestion({ robotsText: "User-agent: *\nDisallow: /private/\n", sitemapUrl: "https://a.test/sitemap.xml" });
  assert.equal(existing.status, "no-sitemap-line");
  assert.match(existing.text, /^User-agent: \*\nDisallow: \/private\/\n/);
  assert.equal(robotsSuggestion({ robotsText: "Sitemap: https://a.test/s.xml\n", sitemapUrl: "https://a.test/sitemap.xml" }).text, null);
});

test("missing pages: 404, 410, server errors and unreachable pages are listed; 200 is not", () => {
  const rows = missingPages([{ url: "https://a.test/1", status: 404, source: "sitemap" }, { url: "https://a.test/2", status: 200 }, { url: "https://a.test/3", status: 0, source: "homepage link" }, { url: "https://a.test/4", status: 503 }]);
  assert.deepEqual(rows.map(r => r.problem), ["Not found (404)", "Could not be reached", "Server error (503)"]);
});

// One full pass over a small mocked site: a sitemap page that is gone, a homepage link that is gone,
// a noindex page that must stay out of llms.txt and the sitemap, and a page with no description.
test("site tools: one pass finds missing pages, drafts llms.txt and sitemap, and suggests titles and meta", async () => {
  const html = (body, head = "") => new Response(`<html><head>${head}</head><body>${body}</body></html>`, { headers: { "content-type": "text/html" } });
  const xml = urls => new Response(`<urlset>${urls.map(u => `<url><loc>${u}</loc></url>`).join("")}</urlset>`, { headers: { "content-type": "application/xml" } });
  globalThis.fetch = async input => {
    const u = new URL(typeof input === "string" ? input : input.url);
    switch (u.pathname) {
      case "/": return html('<a href="/a">A</a><a href="/old">Old</a><h1>Home</h1><p>Welcome.</p>', '<title>Acme Tools | Home</title><meta name="description" content="Tools for small teams that need to ship.">');
      case "/sitemap.xml": return xml(["https://acme.test/", "https://acme.test/a", "https://acme.test/b", "https://acme.test/gone", "https://acme.test/hidden"]);
      case "/a": return html("<h1>Acme tools for teams</h1><p>Plain.</p>", '<title>Tools for teams that ship work faster and track it</title><meta name="description" content="A page about tools.">');
      case "/b": return html("<h1>Pricing for small teams</h1><p>Acme builds tools that small teams use every day to ship faster and track work.</p>", "<title>Short</title>");
      case "/hidden": return html("<h1>Hidden</h1><p>Not for search.</p>", '<title>Hidden page for the test site only</title><meta name="robots" content="noindex">');
      case "/old": case "/gone": return new Response("nf", { status: 404 });
      default: return new Response("nf", { status: 404 });
    }
  };
  const r = await auditSiteTools("https://acme.test/");
  assert.equal(r.error, undefined);
  assert.equal(r.summary.sitemap_found, true);
  assert.deepEqual(r.missing_pages.map(m => [m.url, m.source, m.problem]).sort(), [
    ["https://acme.test/gone", "sitemap", "Not found (404)"],
    ["https://acme.test/old", "homepage link", "Not found (404)"]
  ]);
  assert.ok(r.sitemap_xml.includes("https://acme.test/a"));
  assert.ok(r.sitemap_xml.includes("https://acme.test/b"));
  assert.ok(!r.sitemap_xml.includes("/gone"));
  assert.ok(!r.sitemap_xml.includes("/hidden"));
  assert.ok(r.llms_txt.startsWith("# Acme Tools\n\n> Tools for small teams that need to ship.\n"));
  assert.ok(!r.llms_txt.includes("/hidden"));
  const b = r.suggestions.find(s => s.url === "https://acme.test/b");
  assert.equal(b.title.suggested, "Pricing for small teams | Acme Tools");
  assert.match(b.meta.suggested, /^Acme builds tools/);
  assert.equal(r.robots.status, "missing");
  assert.match(r.robots.text, /Sitemap: https:\/\/acme\.test\/sitemap\.xml/);
  assert.equal(r.limitations.length, 4);
});
