// Run with: node --test
// The MCP endpoint: new and older clients, header checks, and the same limits and safety rules as the website.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import kit from "../worker/kit-worker.js";
import { TOOLS } from "../worker/mcp.js";

const real = globalThis.fetch; afterEach(() => { globalThis.fetch = real; });
const V = "2026-07-28", M = "io.modelcontextprotocol/";
let ip = 0;
const post = (body, headers = {}, method = "POST") => kit.fetch(new Request("https://seo-api.falsewinger.com/mcp", { method, headers: { "Content-Type": "application/json", "CF-Connecting-IP": "9.9.9." + (headers.ip ?? ++ip), ...headers }, body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined }), {}, { waitUntil() {} });
const modern = (method, params = {}, h = {}) => post({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: { [M + "protocolVersion"]: V, [M + "clientCapabilities"]: {} } } }, { "MCP-Protocol-Version": V, "Mcp-Method": method, ...(params.name ? { "Mcp-Name": params.name } : {}), ...h });
const legacy = (method, params, h) => post({ jsonrpc: "2.0", id: 1, method, params }, h);
const site = () => { globalThis.fetch = async i => new URL(typeof i === "string" ? i : i.url ?? i.href).pathname === "/" ? new Response("<html><head><title>Acme</title></head><body><h1>Acme</h1><p>Hello there</p></body></html>", { headers: { "content-type": "text/html" } }) : new Response("nf", { status: 404 }); };

test("a current client can discover, list and call", async () => {
  const d = await (await modern("server/discover")).json();
  assert.deepEqual(d.result.supportedVersions, [V]); assert.equal(d.result.resultType, "complete"); assert.ok(d.result.ttlMs);
  const l = (await (await modern("tools/list")).json()).result;
  assert.equal(l.tools.length, 9); assert.ok(l.tools.every(t => !t.run && t.inputSchema.type === "object")); assert.equal(l.cacheScope, "public"); assert.equal(l.resultType, "complete");
  site();
  const U = "https://acme.example.com/", text = "Acme makes notes for teams. ".repeat(10);
  const args = { compare_pages: { urls: [U, "https://b.example.com/"] }, get_listing_kit: { url: U, category: "local", country: "in" }, check_draft: { title: "A headline", content: text }, get_fix_steps: { issues: ["Title tag"], platform: "shopify" } };
  for (const t of TOOLS) {
    const res = await modern("tools/call", { name: t.name, arguments: args[t.name] || { url: U } }), r = (await res.json()).result;
    assert.equal(res.status, 200); assert.ok(!r.isError, t.name + " " + r.content[0].text);
    assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
  }
});

test("an older client can initialize, list and call without the new headers", async () => {
  const i = (await (await legacy("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } })).json()).result;
  assert.equal(i.protocolVersion, "2025-06-18"); assert.equal(i.serverInfo.name, "citewize"); assert.equal(i.resultType, undefined);
  assert.equal((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  assert.equal((await (await legacy("tools/list", {}, { "MCP-Protocol-Version": "2025-06-18" })).json()).result.tools.length, 9);
  site();
  assert.ok((await (await legacy("tools/call", { name: "check_page", arguments: { url: "https://acme.example.com/" } })).json()).result.structuredContent.scores);
});

test("bad requests get the errors the protocol asks for", async () => {
  const code = async (p, status) => { const r = await p; assert.equal(r.status, status); return (await r.json()).error.code; };
  assert.equal(await code(modern("tools/list", {}, { "Mcp-Method": "tools/call" }), 400), -32020);
  assert.equal(await code(modern("tools/call", { name: "check_page" }, { "Mcp-Name": "other" }), 400), -32020);
  assert.equal(await code(modern("resources/list"), 404), -32601);
  assert.equal(await code(post({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { [M + "protocolVersion"]: "2099-01-01" } } }, { "MCP-Protocol-Version": "2099-01-01", "Mcp-Method": "tools/list" }), 400), -32022);
  assert.equal(await code(post("{bad"), 400), -32700); assert.equal(await code(post([]), 400), -32600);
  assert.equal(await code(modern("tools/call", { name: "constructor" }), 400), -32602);
  assert.equal((await post(null, {}, "GET")).status, 405);
  assert.equal((await modern("tools/list", {}, { Origin: "https://evil.example" })).status, 403);
  const b64 = "=?base64?" + btoa("check_page") + "?=";
  assert.ok((await (await modern("tools/call", { name: "check_page", arguments: {} }, { "Mcp-Name": b64 })).json()).result.isError);
});

test("private addresses are refused and the hourly limit holds", async () => {
  let fetched = 0; globalThis.fetch = async () => { fetched++; return new Response("x"); };
  const p = (await (await modern("tools/call", { name: "check_page", arguments: { url: "http://127.0.0.1/" } })).json()).result;
  assert.ok(p.isError); assert.equal(fetched, 0);
  site(); let last;
  for (let i = 0; i < 41; i++) last = (await (await modern("tools/call", { name: "check_page", arguments: { url: "https://a" + i + ".example.com/" } }, { ip: 250 })).json()).result;
  assert.ok(last.isError); assert.match(last.content[0].text, /limit/);
});

test("the published API description matches the Worker", async () => {
  const api = JSON.parse(readFileSync(new URL("../openapi.json", import.meta.url), "utf8")), mcp = JSON.parse(readFileSync(new URL("../.well-known/mcp.json", import.meta.url), "utf8"));
  assert.equal(new URL(mcp.url).pathname, "/mcp"); assert.equal(new URL(mcp.url).origin, api.servers[0].url);
  site();
  for (const [route, item] of Object.entries(api.paths)) {
    if (!item.post) continue;
    const r = await (await kit.fetch(new Request(api.servers[0].url + route, { method: "POST", headers: { "CF-Connecting-IP": "8.8.8.1" }, body: JSON.stringify({ url: "https://acme.example.com/" }) }), {}, { waitUntil() {} })).json();
    const schema = api.components.schemas[item.post.responses["200"].content["application/json"].schema.$ref.split("/").pop()];
    for (const key of Object.keys(schema.properties)) assert.ok(key in r, route + " has no " + key);
  }
});

const callTool = async (name, args, h) => (await (await modern("tools/call", { name, arguments: args }, h)).json()).result;

test("fix steps match the platform, fill in the address, and own up to unknown issues", async () => {
  const r = (await callTool("get_fix_steps", { issues: ["Canonical URL", "GPTBot", "Not a real issue"], platform: "wordpress", url: "https://acme.example.com/a/" })).structuredContent;
  assert.match(r.fixes[0].where, /SEO plugin/); assert.match(r.fixes[0].code, /https:\/\/acme\.example\.com\/a\//);
  assert.match(r.fixes[1].where, /robots|Yoast/i); assert.ok(r.fixes[2].error);
});

test("every issue a check returns has fix steps", async () => {
  site();
  for (const name of ["check_page", "check_ai_search", "check_agent_readiness"]) {
    const found = (await callTool(name, { url: "https://acme.example.com/" })).structuredContent.fixes.map(f => f.name);
    assert.ok(found.length);
    for (let i = 0; i < found.length; i += 15) for (const f of (await callTool("get_fix_steps", { issues: found.slice(i, i + 15) })).structuredContent.fixes) assert.ok(f.steps, f.issue);
  }
});

test("comparing keeps going when one page fails, and stops when all do", async () => {
  site();
  const r = (await callTool("compare_pages", { urls: ["https://acme.example.com/", "http://10.0.0.1/"] })).structuredContent;
  assert.ok(r.pages[0].scores); assert.ok(r.pages[1].error);
  assert.ok((await callTool("compare_pages", { urls: ["http://10.0.0.1/", "http://127.0.0.1/"] })).isError);
  assert.ok((await callTool("compare_pages", { urls: ["https://acme.example.com/"] })).isError);
});

test("Premium tools are refused through MCP once Premium is switched on", async () => {
  site();
  const res = await kit.fetch(new Request("https://seo-api.falsewinger.com/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "crawl_site", arguments: { url: "https://acme.example.com/" } } }) }), { PREMIUM_GATING: "on" }, { waitUntil() {} });
  const r = (await res.json()).result; assert.ok(r.isError); assert.match(r.content[0].text, /Premium/);
});
