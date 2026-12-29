// Run with: node --test
// The MCP endpoint: new and older clients, header checks, and the same limits and safety rules as the website.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import kit from "../worker/kit-worker.js";
import { TOOLS, TOOL_ROUTES } from "../worker/mcp.js";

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
  assert.equal(l.tools.length, 3); assert.equal(l.cacheScope, "public"); assert.equal(l.resultType, "complete");
  site();
  for (const t of TOOLS) {
    const res = await modern("tools/call", { name: t.name, arguments: { url: "https://acme.example.com/" } }), r = (await res.json()).result;
    assert.equal(res.status, 200); assert.ok(!r.isError, t.name); assert.ok(r.structuredContent.fixes.length, t.name);
    assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
  }
});

test("an older client can initialize, list and call without the new headers", async () => {
  const i = (await (await legacy("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } })).json()).result;
  assert.equal(i.protocolVersion, "2025-06-18"); assert.equal(i.serverInfo.name, "citewize"); assert.equal(i.resultType, undefined);
  assert.equal((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  assert.equal((await (await legacy("tools/list", {}, { "MCP-Protocol-Version": "2025-06-18" })).json()).result.tools.length, 3);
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
  for (let i = 0; i < 6; i++) last = (await (await modern("tools/call", { name: "check_page", arguments: { url: "https://a" + i + ".example.com/" } }, { ip: 250 })).json()).result;
  assert.ok(last.isError); assert.match(last.content[0].text, /limit/);
});

test("the published API description matches the Worker", async () => {
  const api = JSON.parse(readFileSync(new URL("../openapi.json", import.meta.url), "utf8")), mcp = JSON.parse(readFileSync(new URL("../.well-known/mcp.json", import.meta.url), "utf8"));
  for (const route of Object.values(TOOL_ROUTES)) assert.ok(api.paths[route]?.post, route);
  assert.equal(new URL(mcp.url).pathname, "/mcp"); assert.equal(new URL(mcp.url).origin, api.servers[0].url);
  site();
  for (const [route, item] of Object.entries(api.paths)) {
    if (!item.post) continue;
    const r = await (await kit.fetch(new Request(api.servers[0].url + route, { method: "POST", headers: { "CF-Connecting-IP": "8.8.8.1" }, body: JSON.stringify({ url: "https://acme.example.com/" }) }), {}, { waitUntil() {} })).json();
    const schema = api.components.schemas[item.post.responses["200"].content["application/json"].schema.$ref.split("/").pop()];
    for (const key of Object.keys(schema.properties)) assert.ok(key in r, route + " has no " + key);
  }
});
