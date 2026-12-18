// Accounts, watched sites, alerts and the daily check, run against an in-memory SQLite database
// that behaves like the D1 binding for the statements the Worker uses. No network access: Google and the sites are mocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import kit from "../worker/kit-worker.js";
import { dropAlerts, runScheduledChecks, decodeJwtPayload, MAX_SITES } from "../worker/workspace.js";

// A D1-shaped wrapper over node:sqlite: prepare().bind().all()/first()/run(), and batch().
// Every test database is built from worker/schema.sql, the same file the deploy workflow applies.
const SCHEMA = readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8");
function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  return {
    raw: db,
    prepare(sql) {
      const stmt = db.prepare(sql);
      const make = args => ({
        bind: (...more) => make(more),
        async all() { return { results: stmt.all(...args) }; },
        async first() { return stmt.get(...args) ?? null; },
        async run() { stmt.run(...args); return { success: true }; }
      });
      return make([]);
    },
    async batch(statements) { for (const s of statements) await s.run(); return []; }
  };
}

const ORIGIN = "https://seo.falsewinger.com";
const b64url = text => Buffer.from(text).toString("base64url");
const sha = text => createHash("sha256").update(text).digest("hex");
const config = db => ({ DB: db, GOOGLE_CLIENT_ID: "client-123", GOOGLE_CLIENT_SECRET: "secret-456" });
const call = (path, { method = "GET", body, headers = {}, env = {} } = {}) =>
  kit.fetch(new Request("https://seo-api.falsewinger.com" + path, {
    method,
    headers: { Origin: ORIGIN, "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  }), env, { waitUntil() {} });

const acmeHtml = `<!doctype html><html lang="en"><head><title>Acme reconciliation for finance teams</title>
<meta name="description" content="Acme automates bank reconciliation for finance teams at growing companies."></head>
<body><h1>Acme reconciliation</h1><p>${"Acme sells reconciliation software for finance teams. ".repeat(20)}</p><h2>Who is it for?</h2></body></html>`;

// Serves the test site for acme.test and a token response for Google. Anything else is refused.
function mockWorld({ claims } = {}) {
  globalThis.fetch = async input => {
    const u = new URL(typeof input === "string" ? input : input.url);
    if (u.host === "oauth2.googleapis.com") {
      return new Response(JSON.stringify({ id_token: "h." + b64url(JSON.stringify(claims)) + ".sig" }), { headers: { "content-type": "application/json" } });
    }
    if (u.host === "acme.test" && u.pathname === "/") return new Response(acmeHtml, { headers: { "content-type": "text/html" } });
    return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
  };
}

const goodClaims = (sub = "google-user-1", email = "sam@example.test") => ({
  iss: "https://accounts.google.com", aud: "client-123", exp: Math.floor(Date.now() / 1000) + 600,
  sub, email, email_verified: true
});

// Signs a user in through the real OAuth callback and returns their session cookie.
async function signIn(db, claims = goodClaims()) {
  mockWorld({ claims });
  const start = await call("/api/auth/google", { env: config(db) });
  const location = new URL(start.headers.get("Location"));
  const state = location.searchParams.get("state");
  const back = await call("/api/auth/google/callback?code=abc&state=" + state, { env: config(db), headers: { Cookie: "cw_oauth_state=" + state } });
  const cookie = back.headers.get("Set-Cookie").match(/cw_session=([^;]+)/)[1];
  return cookie;
}

test("Google sign-in is refused cleanly until its credentials are set", async () => {
  const res = await call("/api/auth/google", { env: { DB: d1() } });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /not set up/);
});

test("accounts need the database", async () => {
  const res = await call("/api/me", { env: {} });
  assert.equal(res.status, 503);
});

test("sign-in starts with a state cookie and sends the user to Google", async () => {
  const res = await call("/api/auth/google", { env: config(d1()) });
  assert.equal(res.status, 302);
  const location = new URL(res.headers.get("Location"));
  assert.equal(location.host, "accounts.google.com");
  assert.equal(location.searchParams.get("client_id"), "client-123");
  assert.equal(location.searchParams.get("redirect_uri"), "https://seo-api.falsewinger.com/api/auth/google/callback");
  assert.match(res.headers.get("Set-Cookie"), /cw_oauth_state=.+HttpOnly; Secure; SameSite=Lax/);
});

test("a completed sign-in creates a session, and /api/me returns the email", async () => {
  const db = d1();
  const cookie = await signIn(db);
  const me = await call("/api/me", { env: config(db), headers: { Cookie: "cw_session=" + cookie } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).email, "sam@example.test");
  // Only a hash of the session token is stored.
  const rows = db.raw.prepare("SELECT token_hash FROM sessions").all();
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token_hash, cookie);
  assert.equal(rows[0].token_hash, sha(cookie));
});

test("a sign-in with the wrong audience, or a mismatched state, creates no session", async () => {
  const db = d1();
  mockWorld({ claims: { ...goodClaims(), aud: "someone-else" } });
  const start = await call("/api/auth/google", { env: config(db) });
  const state = new URL(start.headers.get("Location")).searchParams.get("state");
  const bad = await call("/api/auth/google/callback?code=abc&state=" + state, { env: config(db), headers: { Cookie: "cw_oauth_state=" + state } });
  assert.match(bad.headers.get("Location"), /auth=failed/);
  assert.equal(bad.headers.get("Set-Cookie").includes("cw_session="), false);
  const mismatch = await call("/api/auth/google/callback?code=abc&state=other", { env: config(db), headers: { Cookie: "cw_oauth_state=" + state } });
  assert.match(mismatch.headers.get("Location"), /auth=failed/);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
});

test("protected routes refuse callers who are not signed in", async () => {
  const db = d1();
  for (const [path, method] of [["/api/sites", "GET"], ["/api/sites", "POST"], ["/api/sites/abc", "GET"], ["/api/alerts/read", "POST"]]) {
    const res = await call(path, { method, body: method === "POST" ? { url: "https://acme.test/" } : undefined, env: config(db) });
    assert.equal(res.status, 401, method + " " + path);
  }
});

test("a signed-in user can watch a site, and the first check is stored", async () => {
  const db = d1();
  const cookie = await signIn(db);
  mockWorld();
  const add = await call("/api/sites", { method: "POST", body: { url: "acme.test" }, env: config(db), headers: { Cookie: "cw_session=" + cookie } });
  assert.equal(add.status, 201);
  const data = await add.json();
  assert.equal(data.error, undefined);
  assert.equal(data.site.url, "https://acme.test/");
  assert.equal(typeof data.check.seo, "number");
  const list = await (await call("/api/sites", { env: config(db), headers: { Cookie: "cw_session=" + cookie } })).json();
  assert.equal(list.sites.length, 1);
  assert.equal(list.sites[0].seo, data.check.seo);
});

test("a site can be saved as a competitor; the default role is mine", async () => {
  const db = d1();
  const cookie = await signIn(db);
  mockWorld();
  const headers = { Cookie: "cw_session=" + cookie };
  const rival = await call("/api/sites", { method: "POST", body: { url: "rival.test", role: "competitor" }, env: config(db), headers });
  assert.equal(rival.status, 201);
  const own = await call("/api/sites", { method: "POST", body: { url: "acme.test", role: "something-else" }, env: config(db), headers });
  assert.equal(own.status, 201);
  const list = await (await call("/api/sites", { env: config(db), headers })).json();
  const roles = Object.fromEntries(list.sites.map(s => [new URL(s.url).hostname, s.role]));
  assert.equal(roles["rival.test"], "competitor");
  assert.equal(roles["acme.test"], "mine");
});

test("private addresses cannot be watched", async () => {
  const db = d1();
  const cookie = await signIn(db);
  const res = await call("/api/sites", { method: "POST", body: { url: "http://localhost/" }, env: config(db), headers: { Cookie: "cw_session=" + cookie } });
  assert.equal(res.status, 400);
});

test("one account cannot see or change another account's sites", async () => {
  const db = d1();
  const first = await signIn(db, goodClaims("user-a", "a@example.test"));
  mockWorld();
  const added = await (await call("/api/sites", { method: "POST", body: { url: "https://acme.test/" }, env: config(db), headers: { Cookie: "cw_session=" + first } })).json();
  const second = await signIn(db, goodClaims("user-b", "b@example.test"));
  const peek = await call("/api/sites/" + added.site.id, { env: config(db), headers: { Cookie: "cw_session=" + second } });
  assert.equal(peek.status, 404);
  const remove = await call("/api/sites/" + added.site.id, { method: "DELETE", env: config(db), headers: { Cookie: "cw_session=" + second } });
  assert.equal(remove.status, 404);
  const still = await (await call("/api/sites", { env: config(db), headers: { Cookie: "cw_session=" + first } })).json();
  assert.equal(still.sites.length, 1);
});

test("the site limit is enforced and a site can be removed", async () => {
  const db = d1();
  const cookie = await signIn(db);
  const user = db.raw.prepare("SELECT id FROM users").get().id;
  const insert = db.raw.prepare("INSERT INTO watched_sites (id, user_id, url, created_at) VALUES (?, ?, ?, ?)");
  for (let i = 0; i < MAX_SITES; i++) insert.run("seed-" + i, user, "https://seed" + i + ".test/", new Date().toISOString());
  mockWorld();
  const over = await call("/api/sites", { method: "POST", body: { url: "acme.test" }, env: config(db), headers: { Cookie: "cw_session=" + cookie } });
  assert.equal(over.status, 400);
  const removed = await call("/api/sites/seed-0", { method: "DELETE", env: config(db), headers: { Cookie: "cw_session=" + cookie } });
  assert.equal(removed.status, 200);
  const list = await (await call("/api/sites", { env: config(db), headers: { Cookie: "cw_session=" + cookie } })).json();
  assert.equal(list.sites.length, MAX_SITES - 1);
});

test("logging out ends the session", async () => {
  const db = d1();
  const cookie = await signIn(db);
  const out = await call("/api/auth/logout", { method: "POST", env: config(db), headers: { Cookie: "cw_session=" + cookie } });
  assert.equal(out.status, 200);
  assert.match(out.headers.get("Set-Cookie"), /cw_session=; .*Max-Age=0/);
  const me = await call("/api/me", { env: config(db), headers: { Cookie: "cw_session=" + cookie } });
  assert.equal(me.status, 401);
});

test("a score that falls by 5 or more raises an alert; smaller moves do not", () => {
  assert.deepEqual(dropAlerts({ seo: 90, aeo: 90 }, { seo: 50, aeo: 88 }), ["Search score fell from 90 to 50."]);
  assert.deepEqual(dropAlerts({ seo: 80, aeo: 70 }, { seo: 78, aeo: 66 }), []);
  assert.deepEqual(dropAlerts({ seo: 80, aeo: 80 }, { seo: 60, aeo: 60 }).length, 2);
  assert.deepEqual(dropAlerts({ seo: null, aeo: null }, { seo: 10, aeo: 10 }), []);
});

test("the daily check re-checks the sites checked longest ago and records alerts", async () => {
  const db = d1();
  const user = "user-cron";
  db.raw.prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)").run(user, "c@example.test", new Date().toISOString());
  db.raw.prepare("INSERT INTO watched_sites (id, user_id, url, created_at, last_checked_at) VALUES (?, ?, ?, ?, ?)").run("site-old", user, "https://old.test/", "2026-01-01", "2026-12-01T00:00:00.000Z");
  db.raw.prepare("INSERT INTO watched_sites (id, user_id, url, created_at, last_checked_at) VALUES (?, ?, ?, ?, ?)").run("site-new", user, "https://new.test/", "2026-01-02", "2026-12-15T00:00:00.000Z");
  db.raw.prepare("INSERT INTO site_checks (id, site_id, seo, aeo, checked_at) VALUES (?, ?, ?, ?, ?)").run("c1", "site-old", 90, 90, "2026-12-01T00:00:00.000Z");
  const seen = [];
  const result = await runScheduledChecks({ DB: db }, async url => {
    seen.push(url);
    return { scores: { seo: 50, aeo: 88 } };
  });
  assert.deepEqual(seen, ["https://old.test/", "https://new.test/"]);
  assert.deepEqual(result, { checked: 2, failed: 0 });
  const alerts = db.raw.prepare("SELECT site_id, message FROM site_alerts").all().map(row => ({ ...row }));
  assert.deepEqual(alerts, [{ site_id: "site-old", message: "Search score fell from 90 to 50." }]);
});

test("a failed scheduled check still moves the site to the back of the queue", async () => {
  const db = d1();
  const user = "user-fail";
  db.raw.prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)").run(user, "f@example.test", new Date().toISOString());
  db.raw.prepare("INSERT INTO watched_sites (id, user_id, url, created_at) VALUES (?, ?, ?, ?)").run("broken", user, "https://broken.test/", "2026-01-01");
  const result = await runScheduledChecks({ DB: db }, async () => ({ error: "The website returned HTTP 500." }));
  assert.deepEqual(result, { checked: 0, failed: 1 });
  const row = db.raw.prepare("SELECT last_checked_at FROM watched_sites WHERE id = 'broken'").get();
  assert.ok(row.last_checked_at);
});

test("Google ID tokens decode to their claims", () => {
  const payload = decodeJwtPayload("h." + b64url(JSON.stringify({ sub: "x", email: "y@example.test" })) + ".s");
  assert.deepEqual(payload, { sub: "x", email: "y@example.test" });
  assert.throws(() => decodeJwtPayload("not-a-token"), /Malformed/);
});
