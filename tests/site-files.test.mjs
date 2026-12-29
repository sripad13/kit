// Run with: node --test
// robots.txt, sitemap and llms.txt are found through redirects and robots.txt, and a web page is not mistaken for one.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { auditSeoPublicUrl, auditSiteUrl, auditAgentReadiness, auditWholeSite } from "../worker/kit-worker.js";

const real = globalThis.fetch; afterEach(() => { globalThis.fetch = real; });
const html = '<html><head><title>x</title></head><body><main><h1>x</h1><p>hi</p><img src="a" alt=""><img src="b" alt=""><img src="c" alt="Shop front"></main></body></html>';
const page = () => new Response(html, { headers: { "content-type": "text/html" } });
const file = (body, type = "text/plain") => () => new Response(body, { headers: { "content-type": type } });
const go = to => () => new Response(null, { status: 301, headers: { location: to } });
const site = (routes, fallback = () => new Response("nf", { status: 404 })) => { globalThis.fetch = async i => { const u = new URL(typeof i === "string" ? i : i.url ?? i.href); return (routes[u.host + u.pathname] || routes[u.pathname] || fallback)(); }; };
const ok = (r, name) => Object.values(r.checks).flat().find(c => (c.name || c.label) === name);
const U = "https://a.example.com/";
const map = '<urlset><url><loc>https://a.example.com/p/</loc></url></urlset>';

test("a redirected sitemap and robots.txt are found in all three reports", async () => {
  site({ "/": page, "/robots.txt": go("/real-robots.txt"), "/real-robots.txt": file("User-agent: Bingbot\nDisallow: /"), "/sitemap.xml": go("/wp-sitemap.xml"), "/wp-sitemap.xml": file(map, "application/xml") });
  const a = await auditSeoPublicUrl(U);
  assert.ok(ok(a, "XML sitemap").ok); assert.ok(ok(a, "robots.txt").ok);
  assert.equal(ok(a, "Search and AI bot access").ok, false); // the redirected rules are read, not just found
  assert.equal(ok(await auditSiteUrl(U), "AI and search discovery files").status, "pass");
  assert.ok(ok(await auditAgentReadiness(U), "Sitemap is discoverable").ok);
});

test("a sitemap on another host, named in robots.txt, is found and crawled for this site's pages only", async () => {
  site({ "a.example.com/": page, "a.example.com/p/": page, "a.example.com/robots.txt": file("Sitemap: https://cdn.example.net/index.xml"),
    "cdn.example.net/index.xml": file("<sitemapindex><sitemap><loc>https://cdn.example.net/pages.xml</loc></sitemap></sitemapindex>", "application/xml"),
    "cdn.example.net/pages.xml": file("<urlset><url><loc>https://a.example.com/p/</loc></url><url><loc>https://other.example.org/q/</loc></url></urlset>", "application/xml") });
  assert.ok(ok(await auditSeoPublicUrl(U), "XML sitemap").ok);
  const crawl = await auditWholeSite(U, 5);
  assert.deepEqual(crawl.pages.map(p => p.url).sort(), [U, U + "p/"]);
});

test("a site that answers every address with a page gets no credit for files it lacks", async () => {
  site({}, page);
  const a = await auditSeoPublicUrl(U);
  assert.equal(ok(a, "XML sitemap").ok, false); assert.equal(ok(a, "llms.txt").ok, false);
  assert.equal(ok(await auditAgentReadiness(U), "Sitemap is discoverable").ok, false);
});

test("a redirect to a private address is not followed", async () => {
  let hit = false;
  site({ "/": page, "/sitemap.xml": go("http://127.0.0.1/s.xml"), "127.0.0.1/s.xml": () => { hit = true; return file(map, "application/xml")(); } });
  assert.equal(ok(await auditSeoPublicUrl(U), "XML sitemap").ok, false); assert.equal(hit, false);
});

test("decorative images are fine, but a page where every image is empty is flagged", async () => {
  site({ "/": page }); assert.ok(ok(await auditSeoPublicUrl(U), "Non-empty image descriptions").ok);
  site({ "/": () => new Response(html.replace("Shop front", ""), { headers: { "content-type": "text/html" } }) });
  assert.equal(ok(await auditSeoPublicUrl(U), "Non-empty image descriptions").ok, false);
});
