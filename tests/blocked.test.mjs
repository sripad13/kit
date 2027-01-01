import test from "node:test";
import assert from "node:assert/strict";
import kit from "../worker/kit-worker.js";

const PAGE = '<!doctype html><html lang="en"><head><title>Example shop for garden tools</title><meta name="description" content="Garden tools."></head><body><h1>Garden tools</h1><p>' + "Good tools for every garden. ".repeat(20) + "</p></body></html>";
async function call(path, body, site) {
  const real = globalThis.fetch, seen = [];
  globalThis.fetch = async (input, init) => {
    const u = new URL(typeof input === "string" ? input : input.url ?? input.href), headers = new Headers(init?.headers);
    seen.push({ path: u.pathname, accept: headers.get("accept"), ua: headers.get("user-agent") });
    return site(u, headers);
  };
  try {
    const r = await kit.fetch(new Request("https://api.test" + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://seo.falsewinger.com" }, body: JSON.stringify(body) }), {}, { waitUntil() {} });
    return { status: r.status, data: await r.json(), seen };
  } finally { globalThis.fetch = real; }
}
const html = (status = 200, headers = {}) => new Response(PAGE, { status, headers: { "content-type": "text/html", ...headers } });
const ALL = ["/api/seo/url-audit", "/api/ai-audit", "/api/agent-audit", "/api/ai-audit/site", "/api/seo/site-tools", "/api/seo/listing-kit"];
const url = "https://shop.example.com/";

test("a CAPTCHA 405 is reported as a block by every check, and is not retried", async () => {
  for (const path of ALL) {
    const r = await call(path, { url }, () => html(405, { "x-amzn-waf-action": "captcha" }));
    assert.equal(r.status, 400, path);
    assert.deepEqual(r.data.blocked, { status: 405, challenge: true }, path);
    assert.match(r.data.error, /prove they are human.*405/, path);
    assert.equal(r.seen.filter(x => x.path === "/").length, 1, path);
    assert.ok(r.seen.every(x => /Citewize/.test(x.ua)), path);
  }
});
test("a 405 caused only by the Accept header is solved with one honest retry", async () => {
  for (const path of ["/api/seo/url-audit", "/api/ai-audit", "/api/agent-audit", "/api/seo/listing-kit"]) {
    const r = await call(path, { url }, (u, h) => u.pathname !== "/" ? new Response("no", { status: 404 }) : h.get("accept") === "*/*" ? html() : html(405));
    assert.equal(r.status, 200, path + " " + r.data.error);
  }
});
test("a missing page is an error, not a block", async () => {
  const r = await call("/api/seo/url-audit", { url }, () => html(404));
  assert.equal(r.data.blocked, undefined);
  assert.match(r.data.error, /404/);
});
test("pasted source is checked without fetching the page or judging what it cannot show", async () => {
  const shut = () => html(405, { "x-amzn-waf-action": "captcha" });
  const page = await call("/api/seo/url-audit", { url, html: PAGE }, shut);
  assert.equal(page.status, 200); assert.equal(page.data.pasted, true); assert.equal(page.data.history_saved, false);
  assert.ok(!page.seen.some(x => x.path === "/"));
  const names = Object.values(page.data.checks).flat().map(c => c.name);
  for (const n of ["HSTS response header", "Server answers quickly", "robots.txt", "XML sitemap", "llms.txt", "Search and AI bot access"]) assert.ok(!names.includes(n), n);
  for (const v of Object.values(page.data.scores)) if (v !== null) assert.ok(v >= 0 && v <= 100);
  const ai = await call("/api/ai-audit", { url, html: PAGE }, shut);
  assert.equal(ai.status, 200); assert.equal(ai.seen.length, 0);
  assert.ok(ai.data.categories.every(c => c.total > 0)); assert.ok(ai.data.score > 0 && ai.data.score <= 100);
});
test("bad pastes are refused", async () => {
  for (const [path, body] of [["/api/seo/url-audit", { html: "hello" }], ["/api/seo/url-audit", { html: 5 }], ["/api/seo/url-audit", { html: "<html>" + "x".repeat(2000001) }], ["/api/agent-audit", { html: PAGE }], ["/api/ai-audit", { html: "<html><head><title>Just a moment...</title></head>" + " ".repeat(300) + "</html>" }]])
    assert.equal((await call(path, { url, ...body }, () => html())).status, 400);
  assert.equal((await call("/api/seo/url-audit", { url: "http://127.0.0.1/", html: PAGE }, () => html())).status, 400);
});
