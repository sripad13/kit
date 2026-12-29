// Run with: node --test
// AIO: a page Google may not index, crawl or quote scores 0. SXO: what a visitor meets after the click.
import { test } from "node:test";
import assert from "node:assert/strict";
import { aioChecks, aioScore, sxoChecks } from "../worker/experience.js";
import { auditSeoPublicUrl } from "../worker/kit-worker.js";

const words = n => Array.from({ length: n }, (_, i) => "word" + i).join(" ");
const good = `<html><head><title>Family dentist in Leeds | Bright Dental</title><meta name="viewport" content="width=device-width, initial-scale=1"><script src="/a.js" defer></script></head><body><nav><a href="/contact/">Contact</a></nav><main>
<h1>Family dentist in Leeds</h1><p>Bright Dental is a family dentist in Leeds. A check-up costs £45, takes 30 minutes and is open to new patients six days a week, with same-day visits.</p><a href="/book/">Book a visit</a>
<h2>What does it cost?</h2><p>${words(30)} from £45 in 2026.</p><h2>How long does it take?</h2><p>${words(30)} about 30 minutes.</p><img src="a.webp" width="10" height="10"></main></body></html>`;
const imgs = h => h.match(/<img\b[^>]*>/gi) || [];
const aio = (o = {}) => aioChecks({ html: good, wordCount: 200, ...o });
const sxo = (html = good, o = {}) => sxoChecks({ html, title: "Family dentist in Leeds | Bright Dental", h1: "Family dentist in Leeds", images: imgs(html), responseMs: 200, wordCount: 200, ...o });
const failed = list => list.filter(c => !c.ok).map(c => c.name);

test("a good page passes every AIO and SXO check", () => {
  assert.deepEqual(failed(aio()), []);
  assert.equal(aioScore(aio()), 100);
  assert.deepEqual(failed(sxo()), []);
});

test("AIO is 0 when Google may not index, quote or crawl the page", () => {
  for (const o of [{ robotsMeta: "noindex,follow" }, { robotsMeta: "none" }, { robotsHeader: "googlebot: nosnippet" }, { robotsMeta: "max-snippet: 0" }, { googlebotAllowed: false },
    { html: good.replace("<main>", '<main><div data-nosnippet>') }]) assert.equal(aioScore(aio(o)), 0, JSON.stringify(o).slice(0, 60));
});

test("settings that only look like a block do not count", () => {
  for (const o of [{ robotsMeta: "index,follow,max-image-preview:none" }, { robotsHeader: "bingbot: noindex" }, { robotsMeta: "max-snippet:-1" }, { robotsMeta: "max-snippet:050" },
    { html: good.replace("</main>", '<div data-nosnippet>Cookie notice</div></main>') }]) assert.equal(aioScore(aio(o)), 100, JSON.stringify(o).slice(0, 60));
});

test("each SXO check catches its own problem", () => {
  const only = (html, name, o) => assert.ok(failed(sxo(html, o)).includes(name), name);
  only(good.replace(/<meta name="viewport"[^>]*>/, ""), "Works on phones");
  only(good.replace("initial-scale=1", "maximum-scale=1.0"), "Works on phones");
  assert.ok(!failed(sxo(good.replace("initial-scale=1", "maximum-scale=10"))).includes("Works on phones"));
  only(good.replace(/(<\/h1>)<p>[\s\S]*?<\/p>/, "$1").replace(/<a href="\/book\/">.*?<\/a>/, ""), "Clear opening");
  only(good, "Page keeps the title's promise", { title: "Cheap flights to Paris" });
  only(good.replace("Book a visit", "Our story"), "Next step is clear");
  only(good.replace("/contact/", "/x/"), "Easy to get in touch");
  only(good, "Server answers quickly", { responseMs: 2400 });
  only(good.replace("<head>", "<head>" + '<script src="/x.js"></script>'.repeat(4)), "Scripts do not hold up the page");
  only(good.replace(' width="10"', ""), "Layout stays still while loading");
  only(good.replace(words(30), words(130)), "Easy to scan");
});

test("titles in other scripts are compared too", () => {
  const hindi = "<body><main><h1>बेंगलुरु में दंत चिकित्सक</h1><p>बेंगलुरु में परिवार के लिए दंत चिकित्सक</p></main></body>";
  assert.ok(!failed(sxo(hindi, { title: "बेंगलुरु में दंत चिकित्सक", h1: "" })).includes("Page keeps the title's promise"));
});

test("the page check returns both scores, and an X-Robots-Tag header zeroes AIO", async () => {
  const real = globalThis.fetch;
  try {
    const world = header => async i => new URL(typeof i === "string" ? i : i.url ?? i.href).pathname === "/" ? new Response(good, { headers: { "content-type": "text/html", ...header } }) : new Response("nf", { status: 404 });
    globalThis.fetch = world({});
    const a = await auditSeoPublicUrl("https://shop.example.com/");
    assert.equal(a.scores.sxo, 100); assert.ok(a.scores.aio > 80); assert.equal(a.checks.aio.length, 7);
    globalThis.fetch = world({ "x-robots-tag": "nosnippet" });
    const b = await auditSeoPublicUrl("https://shop.example.com/");
    assert.equal(b.scores.aio, 0); assert.equal(b.categoryScores.aio, 0);
    assert.ok(b.priorityFixes.some(f => f.name === "Google may quote this page" && f.tier === "fatal"));
  } finally { globalThis.fetch = real; }
});
