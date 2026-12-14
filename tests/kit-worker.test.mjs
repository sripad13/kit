// Run with: node --test
// No network access: guards are checked before any fetch, and the agent audit runs against a mocked fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import kit, { auditAgentReadiness, agentGrade, isSafePublicTarget } from "../worker/kit-worker.js";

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
  assert.equal((await res.json()).service, "citewise-api");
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

test("agent audit refuses redirects instead of following them", async () => {
  globalThis.fetch = async () => new Response(null, { status: 301, headers: { location: "http://127.0.0.1/" } });
  const report = await auditAgentReadiness("https://redirect.test/");
  assert.match(report.error, /redirect/i);
});
