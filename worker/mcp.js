// MCP server: lets AI agents run Citewize checks. One POST endpoint, no sessions, tools only, no sign-in.
// Speaks the stateless 2026-07-28 revision, and the older revisions that start with `initialize`.
// Checks go through the same limits, cache and address safety rules as the website: `runCheck` is passed in.
const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26"];
const META = "io.modelcontextprotocol/";
const SERVER = { name: "citewize", title: "Citewize", version: "1.0.0", websiteUrl: "https://seo.falsewinger.com/developers/" };
const INSTRUCTIONS = "Checks public web pages. Scores are diagnostics from the HTML a page serves; they do not measure rankings or real citations. Each check allows 5 new addresses per hour.";
const CACHE = { ttlMs: 3600000, cacheScope: "public" };

const tool = (name, title, description) => ({
  name, title, description,
  inputSchema: { type: "object", properties: { url: { type: "string", description: "Full address of a public page, starting with https://" } }, required: ["url"], additionalProperties: false },
  annotations: { title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
});
export const TOOLS = [
  tool("check_page", "Check a page", "Scores one public page for search, AI answers, citations, Google AI Overviews and visitor experience, and lists what to fix, most important first."),
  tool("check_ai_search", "Check AI search access", "Tests whether 17 AI crawlers may read one public page, and whether its content, structured data and publisher details are readable to AI search."),
  tool("check_agent_readiness", "Check agent readiness", "Grades from A+ to F whether an AI agent can find, read and use a site, and lists what to fix.")
];
export const TOOL_ROUTES = { check_page: "/api/seo/url-audit", check_ai_search: "/api/ai-audit", check_agent_readiness: "/api/agent-audit" };

// The full reports are long. An agent gets the scores and the fixes.
export function summarise(name, r) {
  if (name === "check_page") return { url: r.url, scores: r.scores, verdict: r.verdict, fixes: r.priorityFixes.slice(0, 15).map(f => ({ name: f.name, detail: f.detail, priority: f.priority })), fixes_total: r.priorityFixes.length };
  if (name === "check_ai_search") return { url: r.url, score: r.score, blocked_crawlers: (r.crawlers || []).filter(c => c.status !== "pass").map(c => c.name), fixes: r.checks.filter(c => c.status !== "pass" && c.category !== "crawler").map(c => ({ name: c.label, detail: c.detail })) };
  return { url: r.url, score: r.score, grade: r.grade, fixes: r.fixes.map(f => ({ name: f.name, detail: f.fix })) };
}

const unwrap = v => { const m = /^=\?base64\?(.*)\?=$/.exec(v || ""); if (!m) return v; try { return new TextDecoder().decode(Uint8Array.from(atob(m[1]), c => c.charCodeAt(0))); } catch { return null; } };

// runCheck(route, url) → [httpStatus, data]
export async function handleMcp(request, { runCheck, headers = {} }) {
  const send = (body, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...headers, ...(body === null ? {} : { "Content-Type": "application/json" }), "Cache-Control": "no-store" } });
  const fail = (id, code, message, status, data) => send({ jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data ? { data } : {}) } }, status);
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });
  const text = await request.text();
  if (text.length > 20000) return fail(null, -32600, "Request too large.", 413);
  let msg; try { msg = JSON.parse(text); } catch { return fail(null, -32700, "The body is not valid JSON.", 400); }
  if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return fail(null, -32600, "Send one JSON-RPC 2.0 request.", 400);
  if (msg.id === undefined) return send(null, 202); // a notification: nothing to answer
  const { id, method } = msg, params = msg.params && typeof msg.params === "object" ? msg.params : {}, meta = params._meta || {};
  const header = request.headers.get("MCP-Protocol-Version"), stated = meta[META + "protocolVersion"];
  const modern = stated !== undefined || (header !== null && !LEGACY.includes(header));

  if (modern) {
    if (!header || header !== stated) return fail(id, -32020, "Header mismatch: MCP-Protocol-Version must match _meta protocolVersion.", 400);
    if (stated !== MODERN) return fail(id, -32022, "Unsupported protocol version.", 400, { supported: [MODERN], requested: stated });
    if (request.headers.get("Mcp-Method") !== method) return fail(id, -32020, "Header mismatch: Mcp-Method must match the method.", 400);
    if (method === "tools/call" && unwrap(request.headers.get("Mcp-Name")) !== params.name) return fail(id, -32020, "Header mismatch: Mcp-Name must match the tool name.", 400);
  }
  const done = result => send({ jsonrpc: "2.0", id, result: modern ? { resultType: "complete", ...result, _meta: { [META + "serverInfo"]: SERVER } } : result });

  if (modern && method === "server/discover") return done({ supportedVersions: [MODERN], capabilities: { tools: {} }, instructions: INSTRUCTIONS, ...CACHE });
  if (!modern && method === "initialize") return done({ protocolVersion: LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: INSTRUCTIONS });
  if (!modern && method === "ping") return done({});
  if (method === "tools/list") return done({ tools: TOOLS, ...(modern ? CACHE : {}) });
  if (method === "tools/call") {
    const route = Object.hasOwn(TOOL_ROUTES, String(params.name)) ? TOOL_ROUTES[params.name] : null;
    if (!route) return fail(id, -32602, "Unknown tool: " + String(params.name).slice(0, 60), modern ? 400 : 200);
    const problem = message => done({ content: [{ type: "text", text: message }], isError: true });
    const url = params.arguments?.url;
    if (typeof url !== "string" || !url) return problem("Provide `url`, the full address of a public page.");
    const [status, data] = await runCheck(route, url);
    if (status !== 200) return problem(data.error || "The check failed.");
    const out = summarise(params.name, data);
    return done({ content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out });
  }
  return fail(id, -32601, "Method not found: " + method.slice(0, 60), modern ? 404 : 200);
}
