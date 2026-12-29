// Run with: node --test
// No network access: guards are checked before any fetch, and the agent audit runs against a mocked fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import kit, { fixMinutes, auditAgentReadiness, agentGrade, isSafePublicTarget, robotsDecision, parseRobots, auditSeoPublicUrl, auditSiteUrl, auditWholeSite } from "../worker/kit-worker.js";

const ORIGIN = "https://seo.falsewinger.com";
const call = (path, { method = "GET", body, headers = {}, env = {} } = {}) =>
  kit.fetch(new Request("https://api.test" + path, {
    method,
    headers: { Origin: ORIGIN, "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  }), env, { waitUntil() {} });

test("health responds", async () => {
  const res = await call("/api/health");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).service, "citewize-api");
});

test("unknown origins are refused", async () => {
  const res = await call("/api/health", { headers: { Origin: "https://evil.example" } });
  assert.equal(res.status, 403);
});

test("extra origins can be allowed through ALLOWED_ORIGINS", async () => {
  const res = await call("/api/health", { headers: { Origin: "https://mine.example" }, env: { ALLOWED_ORIGINS: "https://mine.example" } });
  assert.equal(res.status, 200);
});

test("private and local targets are rejected before any fetch", async () => {
  let ip = 0;
  for (const url of ["http://localhost/", "http://127.0.0.1/", "http://10.0.0.1/", "http://[::1]/", "https://metadata.google.internal/", "ftp://example.com/", "https://example.com:8443/"]) {
    assert.ok(isSafePublicTarget(url).error, url);
    for (const path of ["/api/ai-audit", "/api/seo/url-audit", "/api/agent-audit", "/api/seo/public-resource"]) {
      const res = await call(path, { method: "POST", body: { url }, headers: { "CF-Connecting-IP": "192.0.2." + (++ip) } });
      assert.equal(res.status, 400, path + " " + url);
    }
  }
});

test("pre-publish check needs a headline and copy", async () => {
  const res = await call("/api/ai-audit/prepublish", { method: "POST", body: { title: "", content: "short" } });
  assert.equal(res.status, 400);
});

test("pre-publish check scores a draft", async () => {
  const content = "## What happened?\nThe club confirmed the signing on Monday, according to a statement. ".repeat(6);
  const res = await call("/api/ai-audit/prepublish", { method: "POST", body: { title: "Club confirms new striker signing", content, author: "A Writer", publisher: "Kit", source_urls: ["https://example.com/a"] } });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.score >= 0 && data.score <= 100);
});

test("history without D1 is reported as unavailable", async () => {
  for (const path of ["/api/ai-audit/history?url=https://example.com", "/api/agent-audit/history?url=https://example.com"]) {
    const data = await (await call(path)).json();
    assert.equal(data.history_available, false);
  }
});

test("grades follow Ora's published bands", () => {
  assert.deepEqual([100, 95, 94, 86, 85, 70, 69, 48, 47, 28, 27, 0].map(s => agentGrade(s).grade),
    ["A+", "A+", "A", "A", "B", "B", "C", "C", "D", "D", "F", "F"]);
});

function mockSite(files) {
  return async (input, init = {}) => {
    const u = new URL(typeof input === "string" ? input : input.url);
    const accept = (init.headers && (init.headers.Accept || init.headers.accept)) || "";
    const key = u.pathname === "/" && /markdown/.test(accept) && !/html/.test(accept) ? "/#md" : u.pathname;
    const file = files[key];
    if (!file) return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
    return new Response(file.body, { status: file.status || 200, headers: { "content-type": file.type } });
  };
}

test("agent audit: a well-prepared site scores high", async () => {
  const words = "Acme helps finance teams close the books faster with automated reconciliation. ".repeat(30);
  const html = `<!doctype html><html lang="en"><head><title>Acme — automated reconciliation for finance teams</title>
<meta name="description" content="Acme automates bank reconciliation for finance teams at growing companies, with pricing from $49 a month.">
<link rel="canonical" href="https://acme.test/"><link rel="service-desc" href="/openapi.json">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Acme","url":"https://acme.test","sameAs":["https://github.com/acme"]},
{"@type":"SoftwareApplication","name":"Acme","offers":{"@type":"Offer","price":"49","priceCurrency":"USD"}},{"@type":"FAQPage"}]}</script></head>
<body><h1>Acme</h1><p>${words}</p><h2>Who is Acme for?</h2>
<a href="/pricing">Pricing</a><a href="/docs">Docs</a><a href="/signup">Sign up</a><a href="/contact">Contact</a><a href="/checkout">Buy now</a>
<form toolname="search" tooldescription="Search the docs"><label for="q">Search</label><input id="q" name="q"></form></body></html>`;
  const json = t => ({ body: JSON.stringify(t), type: "application/json" });
  globalThis.fetch = mockSite({
    "/": { body: html, type: "text/html" },
    "/#md": { body: "# Acme\n" + words, type: "text/markdown" },
    "/robots.txt": { body: "User-agent: *\nAllow: /\nSitemap: https://acme.test/sitemap.xml", type: "text/plain" },
    "/sitemap.xml": { body: "<urlset></urlset>", type: "application/xml" },
    "/llms.txt": { body: "# Acme\n> Reconciliation for finance teams.\n## Docs\n- [API](https://acme.test/docs)\nMCP server: https://acme.test/mcp\nPayments via x402.", type: "text/plain" },
    "/.well-known/mcp.json": json({ url: "https://acme.test/mcp" }),
    "/openapi.json": json({ openapi: "3.1.0" }),
    "/.well-known/oauth-authorization-server": json({ issuer: "https://acme.test" }),
    "/.well-known/security.txt": { body: "Contact: mailto:security@acme.test", type: "text/plain" },
    "/pricing": { body: "<html></html>", type: "text/html" }
  });
  const report = await auditAgentReadiness("https://acme.test/");
  assert.equal(report.error, undefined);
  const failed = report.checks.filter(c => !c.ok).map(c => c.id);
  assert.deepEqual(failed, []);
  assert.equal(report.score, 100);
  assert.equal(report.grade, "A+");
  assert.equal(Object.values(report.layers).reduce((n, l) => n + l.weight, 0), 100);
});

test("agent audit: a JS shell that blocks agents scores low and lists fixes", async () => {
  const html = `<html><head><title>App</title></head><body><div id="root"></div><script>${"x".repeat(5000)}</script>
<script src="https://www.google.com/recaptcha/api.js"></script></body></html>`;
  globalThis.fetch = mockSite({
    "/": { body: html, type: "text/html" },
    "/robots.txt": { body: "User-agent: ChatGPT-User\nDisallow: /\nUser-agent: ClaudeBot\nDisallow: /", type: "text/plain" }
  });
  const report = await auditAgentReadiness("https://shell.test/");
  assert.ok(report.score < 28, "score " + report.score);
  assert.equal(report.grade, "F");
  const robots = report.checks.find(c => c.id === "robots-agents");
  assert.equal(robots.ok, false);
  assert.match(robots.detail, /ChatGPT-User/);
  assert.ok(report.fixes.length > 10);
  assert.ok(report.fixes.every(f => f.fix));
});

test("redirects are followed, but never to a private address", async () => {
  const page = `<html lang="en"><head><title>Final page title here ok</title></head><body><main><h1>Hi</h1><p>${"word ".repeat(200)}</p></main></body></html>`;
  globalThis.fetch = async input => {
    const u = new URL(typeof input === "string" ? input : input.url);
    if (u.hostname === "apex.test") return new Response(null, { status: 301, headers: { location: "https://www.apex.test" + u.pathname } });
    if (u.hostname === "evil.test") return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } });
    if (u.pathname === "/") return new Response(page, { headers: { "content-type": "text/html" } });
    return new Response("nf", { status: 404 });
  };
  const agent = await auditAgentReadiness("https://apex.test/");
  assert.equal(agent.error, undefined);
  assert.equal(agent.url, "https://www.apex.test/");
  const ai = await auditSiteUrl("https://apex.test/", { skipCrawlerProbes: true });
  assert.equal(ai.error, undefined);
  assert.equal(ai.hostname, "www.apex.test");
  const seo = await auditSeoPublicUrl("https://apex.test/");
  assert.equal(seo.url, "https://www.apex.test/");
  for (const run of [auditAgentReadiness, auditSiteUrl, auditSeoPublicUrl]) {
    const bad = await run("https://evil.test/");
    assert.match(bad.error, /Private|local/i);
  }
});

test("robots.txt: a bot's own group wins over *, and the longest rule wins", () => {
  const groups = parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nDisallow: /private\nAllow: /private/press\n");
  assert.equal(robotsDecision(groups, "ClaudeBot", "/blog").allowed, false);
  assert.equal(robotsDecision(groups, "GPTBot", "/blog").allowed, true);
  assert.equal(robotsDecision(groups, "GPTBot", "/private/x").allowed, false);
  assert.equal(robotsDecision(groups, "GPTBot", "/private/press/a").allowed, true);
  assert.equal(robotsDecision(parseRobots(""), "GPTBot", "/").allowed, true);
});

test("page check counts a missing viewport once, and Search = on-page + technical", async () => {
  const html = v => `<html><head><title>A long enough page title for search ok</title>${v ? '<meta name="viewport" content="width=device-width">' : ""}</head><body><h1>T</h1><p>${"text ".repeat(50)}</p></body></html>`;
  let withViewport = true;
  globalThis.fetch = async input => { const u = new URL(typeof input === "string" ? input : input.url); return u.pathname === "/" ? new Response(html(withViewport), { headers: { "content-type": "text/html" } }) : new Response("nf", { status: 404 }); };
  const a = await auditSeoPublicUrl("https://v.test/");
  withViewport = false;
  const b = await auditSeoPublicUrl("https://v.test/");
  const all = r => [...r.checks.seo, ...r.checks.technical];
  assert.equal(all(a).filter(c => !c.ok).length + 1, all(b).filter(c => !c.ok).length);
  assert.equal(all(b).filter(c => /viewport/i.test(c.name)).length, 1);
  assert.equal(b.scores.seo, Math.round(all(b).filter(c => c.ok).length / all(b).length * 100));
});

test("a repeat check of the same URL is served from cache and does not count against the limit", async () => {
  const store = new Map();
  globalThis.caches = { default: { match: async k => store.get(k.url)?.clone(), put: async (k, r) => { store.set(k.url, r); } } };
  let fetches = 0;
  globalThis.fetch = async input => { fetches++; const u = new URL(typeof input === "string" ? input : input.url); return u.pathname === "/" ? new Response("<html><head><title>Cached page</title></head><body><h1>x</h1></body></html>", { headers: { "content-type": "text/html" } }) : new Response("nf", { status: 404 }); };
  const headers = { "CF-Connecting-IP": "198.51.100.7" };
  const first = await (await call("/api/seo/url-audit", { method: "POST", body: { url: "https://cache.test/" }, headers })).json();
  const used = fetches;
  for (let i = 0; i < 8; i++) {
    const res = await call("/api/seo/url-audit", { method: "POST", body: { url: "https://cache.test/" }, headers });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).cached, true);
  }
  assert.equal(fetches, used, "no new fetches for cached checks");
  assert.equal(first.cached, undefined);
  delete globalThis.caches;
});

test("site crawl: each page lists the AI crawlers that robots.txt blocks", async () => {
  const page = (title, body) => `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="${title} page for the test site."></head><body><h1>${title}</h1><p>${body}</p></body></html>`;
  const words = "Acme sells reconciliation software for finance teams. ".repeat(12);
  const sitemap = `<urlset><url><loc>https://acme.test/</loc></url><url><loc>https://acme.test/guide</loc></url><url><loc>https://acme.test/private/report</loc></url></urlset>`;
  globalThis.fetch = mockSite({
    "/": { body: page("Acme", words), type: "text/html" },
    "/guide": { body: page("Guide", words), type: "text/html" },
    "/private/report": { body: page("Report", words), type: "text/html" },
    "/robots.txt": { body: "User-agent: GPTBot\nDisallow: /private/\n\nUser-agent: *\nAllow: /", type: "text/plain" },
    "/sitemap.xml": { body: sitemap, type: "application/xml" }
  });
  const report = await auditWholeSite("https://acme.test/", 5);
  assert.equal(report.error, undefined);
  const byPath = Object.fromEntries(report.pages.map(p => [new URL(p.url).pathname, p]));
  assert.deepEqual(byPath["/private/report"].ai_blocked, ["GPTBot"]);
  assert.deepEqual(byPath["/guide"].ai_blocked, []);
  assert.equal(report.crawler_coverage.pages_checked, report.pages.length);
  assert.equal(report.crawler_coverage.pages_blocked, 1);
  assert.deepEqual(report.crawler_coverage.by_crawler, [{ name: "GPTBot", pages_blocked: 1 }]);
});

test("ranked fixes carry a time-to-fix estimate", () => {
  assert.equal(fixMinutes("technical"), 20);
  assert.equal(fixMinutes("trust"), 60);
  assert.equal(fixMinutes("unknown-kind"), 30);
});

// Playbook checks added to the page audit. Each test serves its own pages through a mocked fetch.
const pageDoc = (body, head = "") => `<html><head><title>Plain writing about search and AI answers</title><meta name="description" content="A plain description of what this page offers for readers.">${head}</head><body>${body}</body></html>`;
const serveSite = routes => { globalThis.fetch = async input => { const u = new URL(typeof input === "string" ? input : input.url); return routes(u) ?? new Response("nf", { status: 404 }); }; };
const htmlReply = body => new Response(body, { headers: { "content-type": "text/html" } });

test("page check: an unknown address that returns 200 is a fatal soft-404 fix", async () => {
  serveSite(u => u.pathname === "/" ? htmlReply(pageDoc("<h1>Plain writing about search and AI answers</h1><p>x</p>")) : new Response("ok", { status: 200 }));
  const r = await auditSeoPublicUrl("https://soft.test/");
  assert.equal(r.checks.technical.find(c => c.name === "Unknown pages return 404").ok, false);
  assert.ok(r.priorityFixes.some(f => f.name === "Unknown pages return 404" && f.tier === "fatal" && f.priority === "high"));
  assert.match(r.verdict, /^Fix first: /);
});

test("page check: robots.txt that blocks Bingbot is a fatal fix, and OAI-SearchBot is named when blocked too", async () => {
  serveSite(u => {
    if (u.pathname === "/") return htmlReply(pageDoc("<h1>Plain writing about search and AI answers</h1>"));
    if (u.pathname === "/robots.txt") return new Response("User-agent: bingbot\nDisallow: /\n\nUser-agent: oai-searchbot\nDisallow: /\n", { headers: { "content-type": "text/plain" } });
    return null;
  });
  const r = await auditSeoPublicUrl("https://bots.test/");
  const item = r.checks.technical.find(c => c.name === "Search and AI bot access");
  assert.equal(item.ok, false);
  assert.match(item.detail, /Bingbot/);
  assert.match(item.detail, /OAI-SearchBot/);
  assert.ok(r.priorityFixes.some(f => f.name === "Search and AI bot access" && f.tier === "fatal"));
});

test("page check: contextual links count distinct pages in the main content, not navigation", async () => {
  const nav = '<nav><a href="/a">A</a><a href="/b">B</a><a href="/c">C</a><a href="/d">D</a></nav>';
  let main = '<main><p>Read <a href="/guide">the guide</a> and <a href="/pricing">pricing</a>.</p></main>';
  serveSite(u => u.pathname === "/" ? htmlReply(pageDoc(nav + main)) : null);
  const few = await auditSeoPublicUrl("https://links.test/");
  assert.equal(few.checks.links.find(c => c.name === "Contextual internal links").ok, false);
  main = '<main><p>Read <a href="/guide">guide</a>, <a href="/pricing">pricing</a> and <a href="/faq">faq</a>.</p></main>';
  serveSite(u => u.pathname === "/" ? htmlReply(pageDoc(nav + main)) : null);
  const many = await auditSeoPublicUrl("https://links.test/");
  assert.equal(many.checks.links.find(c => c.name === "Contextual internal links").ok, true);
});

test("page check: a past year in the title is flagged; question headings and a header-row table are recognised", async () => {
  const body = '<h1>Best CRM tools 2019 guide</h1><h2>Which CRM costs least?</h2><p>Text.</p><table><tr><th>Tool</th><th>Price</th></tr><tr><td>A</td><td>$1</td></tr></table>';
  serveSite(u => u.pathname === "/" ? htmlReply(`<html><head><title>Best CRM tools 2019 guide for small teams</title><meta name="description" content="A plain description of what this page offers for readers.">${""}</head><body>${body}</body></html>`) : null);
  const r = await auditSeoPublicUrl("https://year.test/");
  assert.equal(r.checks.seo.find(c => c.name === "Current year in title or H1").ok, false);
  assert.match(r.checks.seo.find(c => c.name === "Current year in title or H1").detail, /2019/);
  assert.equal(r.checks.aeo.find(c => c.name === "Question headings").ok, true);
  assert.equal(r.checks.aeo.find(c => c.name === "Data table").ok, true);
});

test("page check: stock AI-writing phrases are counted; fixes are ordered fatal, revenue, compounding, fluff", async () => {
  serveSite(u => u.pathname === "/" ? htmlReply(pageDoc("<h1>Plain writing about search and AI answers</h1><p>We delve into a seamless, robust and vibrant tool.</p>")) : null);
  const r = await auditSeoPublicUrl("https://tells.test/");
  const tells = r.checks.content.find(c => c.name === "Generic AI-writing phrases");
  assert.equal(tells.ok, false);
  assert.match(tells.detail, /4 generic phrase/);
  const rank = { fatal: 0, revenue: 1, compounding: 2, fluff: 3 };
  const tiers = r.priorityFixes.map(f => rank[f.tier]);
  assert.deepEqual(tiers, [...tiers].sort((a, b) => a - b));
  assert.ok(r.priorityFixes.every(f => ["high", "medium", "normal", "low"].includes(f.priority)));
});

test("agent audit: a dentist is not marked down for having no API, shop, sign-in or optional extras", async () => {
  const html = `<html lang="en"><head><title>Bright Dental, family dentist in Leeds</title><meta name="description" content="Bright Dental is a family dentist in Leeds with same-day visits, open six days a week.">
<link rel="canonical" href="https://dentist.test/"></head><body><h1>Family dentist</h1><p>${"Gentle care for the whole family. ".repeat(40)}</p><h2>Do you take new patients?</h2><p>Yes.</p><a href="https://api.whatsapp.com/send?phone=1">WhatsApp</a><a href="/contact">Contact</a></body></html>`;
  globalThis.fetch = mockSite({ "/": { body: html, type: "text/html" }, "/robots.txt": { body: "User-agent: *\nAllow: /\nSitemap: https://dentist.test/s.xml", type: "text/plain" } });
  const r = await auditAgentReadiness("https://dentist.test/");
  const na = r.checks.filter(c => c.na).map(c => c.id);
  for (const id of ["openapi", "mcp", "oauth", "webmcp", "auth-entry", "security-txt", "markdown", "price-data", "checkout", "agent-payments", "form-labels", "sameas", "llms-structure"]) assert.ok(na.includes(id), id);
  assert.ok(!r.fixes.some(f => na.includes(f.id)));
  assert.equal(r.layers.payments.total, 0); assert.equal(r.layers.payments.points, 0);
  assert.ok(Math.abs(Object.values(r.layers).reduce((n, l) => n + l.weight, 0) - 100) < 0.3);
  assert.equal(r.layers.usability.passed, r.layers.usability.total);
});

test("agent audit: a site that has an API is still checked for its description", async () => {
  globalThis.fetch = mockSite({ "/": { body: '<html><body><h1>Acme</h1><a href="/developers/">Developers</a><a href="/login">Log in</a></body></html>', type: "text/html" } });
  const ids = (await auditAgentReadiness("https://api-site.test/")).fixes.map(f => f.id);
  for (const id of ["openapi", "mcp", "oauth"]) assert.ok(ids.includes(id), id);
});
