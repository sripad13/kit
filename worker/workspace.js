// Accounts, watched sites, scheduled re-checks and alerts for Citewize.
// Sign-in is Google only. The session cookie holds a random token; the database holds only its SHA-256 hash.
// Dependencies (the page audit, the URL check, rate limits, the JSON reply) are passed in, so this file has no import cycle.
import { gateDecision, premiumSwitchOn, effectivePlan } from "./plans.js";

export const WORKSPACE_TABLES = [
  "CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL, created_at TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'free', plan_until TEXT)",
  "CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS watched_sites (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, url TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'mine', created_at TEXT NOT NULL, last_checked_at TEXT, UNIQUE (user_id, url))",
  "CREATE TABLE IF NOT EXISTS site_checks (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, seo INTEGER, aeo INTEGER, checked_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_site_checks_site ON site_checks (site_id, checked_at DESC)",
  "CREATE TABLE IF NOT EXISTS site_alerts (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT)"
];

export const MAX_SITES = 10;        // sites per account
export const SCHEDULED_BATCH = 8;   // sites re-checked per scheduled run, oldest check first (keeps within the Workers subrequest limit)
export const ALERT_DROP = 5;        // a score falling by this many points raises an alert
const SESSION_DAYS = 30;
const SITE_URL = "https://seo.falsewinger.com";
const COOKIE = "cw_session";
const STATE_COOKIE = "cw_oauth_state";
let tablesReady = null;

// Sites added before roles existed get the column here; a database that already has it reports a duplicate column, which is fine.
const ROLE_COLUMN = "ALTER TABLE watched_sites ADD COLUMN role TEXT NOT NULL DEFAULT 'mine'";
// Accounts made before plans existed are free. Granting Premium is an UPDATE on this column until billing is connected.
const PLAN_COLUMN = "ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free'";
const PLAN_UNTIL_COLUMN = "ALTER TABLE users ADD COLUMN plan_until TEXT";
export const SITE_ROLES = ["mine", "competitor"];

export async function ensureWorkspaceSchema(db) {
  if (!tablesReady) {
    tablesReady = (async () => {
      await db.batch(WORKSPACE_TABLES.map(sql => db.prepare(sql)));
      for (const sql of [ROLE_COLUMN, PLAN_COLUMN, PLAN_UNTIL_COLUMN]) {
        try { await db.prepare(sql).run(); } catch (error) { if (!/duplicate column/i.test(error.message || "")) throw error; }
      }
    })().catch(error => { tablesReady = null; throw error; });
  }
  await tablesReady;
}

const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();

async function sha256Hex(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function readCookie(request, name) {
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

function cookie(name, value, maxAge) {
  return name + "=" + value + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + maxAge;
}

function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

// The ID token comes straight from Google's token endpoint over TLS, so its claims are read directly
// and checked (issuer, audience, expiry, verified email) rather than re-verified against Google's keys.
export function decodeJwtPayload(jwt) {
  const part = String(jwt || "").split(".")[1];
  if (!part) throw new Error("Malformed ID token.");
  const base64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(base64), c => c.charCodeAt(0))));
}

const googleConfigured = env => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

function googleStart(request, env) {
  if (!googleConfigured(env)) return null;
  const state = randomToken();
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: new URL(request.url).origin + "/api/auth/google/callback",
    response_type: "code",
    scope: "openid email",
    state,
    prompt: "select_account"
  });
  return redirect("https://accounts.google.com/o/oauth2/v2/auth?" + params, [cookie(STATE_COOKIE, state, 600)]);
}

async function googleCallback(request, env, db) {
  const url = new URL(request.url);
  const fail = () => redirect(SITE_URL + "/dashboard/?auth=failed", [cookie(STATE_COOKIE, "", 0)]);
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  if (!db || !googleConfigured(env) || !code || !state || state !== readCookie(request, STATE_COOKIE)) return fail();

  let claims;
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: url.origin + "/api/auth/google/callback",
        grant_type: "authorization_code"
      })
    });
    if (!res.ok) return fail();
    claims = decodeJwtPayload((await res.json()).id_token);
  } catch { return fail(); }

  const issuerOk = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  if (!issuerOk || claims.aud !== env.GOOGLE_CLIENT_ID || !(claims.exp * 1000 > Date.now()) || !claims.sub || !claims.email || claims.email_verified !== true) return fail();

  await ensureWorkspaceSchema(db);
  await db.prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET email = excluded.email")
    .bind(claims.sub, claims.email, now()).run();
  const token = randomToken();
  await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256Hex(token), claims.sub, Date.now() + SESSION_DAYS * 86400000).run();
  return redirect(SITE_URL + "/dashboard/?signed_in=1", [cookie(COOKIE, token, SESSION_DAYS * 86400), cookie(STATE_COOKIE, "", 0)]);
}

export async function currentUser(request, db) {
  const token = readCookie(request, COOKIE);
  if (!token) return null;
  return await db.prepare("SELECT u.id, u.email, u.plan, u.plan_until FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?")
    .bind(await sha256Hex(token), Date.now()).first();
}

// Turns one page audit into a stored check and raises alerts for any score that fell by ALERT_DROP or more.
export function dropAlerts(prev, next) {
  const out = [];
  if (typeof prev.seo === "number" && typeof next.seo === "number" && prev.seo - next.seo >= ALERT_DROP) out.push("Search score fell from " + prev.seo + " to " + next.seo + ".");
  if (typeof prev.aeo === "number" && typeof next.aeo === "number" && prev.aeo - next.aeo >= ALERT_DROP) out.push("Answers score fell from " + prev.aeo + " to " + next.aeo + ".");
  return out;
}

export async function runSiteCheck(db, site, auditPage) {
  const checkedAt = now();
  const report = await auditPage(site.url);
  if (report.error) {
    await db.prepare("UPDATE watched_sites SET last_checked_at = ? WHERE id = ?").bind(checkedAt, site.id).run();
    return { error: report.error };
  }
  const next = { seo: report.scores?.seo ?? null, aeo: report.scores?.aeo ?? null };
  const prev = await db.prepare("SELECT seo, aeo FROM site_checks WHERE site_id = ? ORDER BY checked_at DESC LIMIT 1").bind(site.id).first();
  const check = { id: newId(), site_id: site.id, ...next, checked_at: checkedAt };
  await db.prepare("INSERT INTO site_checks (id, site_id, seo, aeo, checked_at) VALUES (?, ?, ?, ?, ?)")
    .bind(check.id, site.id, check.seo, check.aeo, checkedAt).run();
  await db.prepare("UPDATE watched_sites SET last_checked_at = ? WHERE id = ?").bind(checkedAt, site.id).run();
  const alerts = prev ? dropAlerts(prev, next) : [];
  for (const message of alerts) {
    await db.prepare("INSERT INTO site_alerts (id, site_id, message, created_at) VALUES (?, ?, ?, ?)").bind(newId(), site.id, message, checkedAt).run();
  }
  return { check, alerts };
}

// Called by the Worker's cron trigger: re-checks the sites that were checked longest ago.
export async function runScheduledChecks(env, auditPage) {
  const db = env.DB;
  if (!db || typeof db.prepare !== "function") return { checked: 0, failed: 0 };
  await ensureWorkspaceSchema(db);
  const rows = (await db.prepare("SELECT id, url FROM watched_sites ORDER BY COALESCE(last_checked_at, '') ASC LIMIT ?").bind(SCHEDULED_BATCH).all()).results || [];
  let checked = 0, failed = 0;
  for (const site of rows) {
    try {
      const result = await runSiteCheck(db, site, auditPage);
      if (result.error) failed++; else checked++;
    } catch { failed++; }
  }
  return { checked, failed };
}

async function listAll(db, userId) {
  const sites = (await db.prepare(
    "SELECT w.id, w.url, w.role, w.created_at, w.last_checked_at, " +
    "(SELECT c.seo FROM site_checks c WHERE c.site_id = w.id ORDER BY c.checked_at DESC LIMIT 1) AS seo, " +
    "(SELECT c.aeo FROM site_checks c WHERE c.site_id = w.id ORDER BY c.checked_at DESC LIMIT 1) AS aeo " +
    "FROM watched_sites w WHERE w.user_id = ? ORDER BY w.created_at DESC"
  ).bind(userId).all()).results || [];
  const alerts = (await db.prepare(
    "SELECT a.id, a.site_id, a.message, a.created_at, a.read_at, w.url FROM site_alerts a JOIN watched_sites w ON w.id = a.site_id " +
    "WHERE w.user_id = ? ORDER BY a.created_at DESC LIMIT 30"
  ).bind(userId).all()).results || [];
  return { sites, alerts };
}

async function ownedSite(db, userId, siteId) {
  return await db.prepare("SELECT id, url, created_at, last_checked_at FROM watched_sites WHERE id = ? AND user_id = ?").bind(siteId, userId).first();
}

// The Worker's entry point for everything account-related. Returns a Response, or null when the path is not ours.
export async function handleWorkspace(request, env, url, deps) {
  const { reply, auditPage, safeTarget, allow } = deps;
  const path = url.pathname, method = request.method;
  const isAccountPath = path.startsWith("/api/auth/") || path === "/api/me" || path === "/api/sites" || path.startsWith("/api/sites/") || path === "/api/alerts/read";
  if (!isAccountPath) return null;

  if (method === "GET" && path === "/api/auth/google") {
    return googleStart(request, env) || reply({ error: "Google sign-in is not set up yet." }, 503);
  }
  const db = env.DB && typeof env.DB.prepare === "function" ? env.DB : null;
  if (method === "GET" && path === "/api/auth/google/callback") return googleCallback(request, env, db);
  if (!db) return reply({ error: "Accounts need the database, which is not set up." }, 503);
  await ensureWorkspaceSchema(db);

  if (method === "POST" && path === "/api/auth/logout") {
    const token = readCookie(request, COOKIE);
    if (token) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
    const res = reply({ ok: true });
    res.headers.append("Set-Cookie", cookie(COOKIE, "", 0));
    return res;
  }

  const user = await currentUser(request, db);
  if (method === "GET" && path === "/api/me") return user ? reply({ email: user.email, plan: effectivePlan(user), plan_until: user.plan_until || null }) : reply({ error: "Sign in first." }, 401);
  if (!user) return reply({ error: "Sign in first." }, 401);

  if (method === "GET" && path === "/api/sites") return reply(await listAll(db, user.id));

  if (method === "POST" && path === "/api/sites") {
    const denied = gateDecision({ on: premiumSwitchOn(env), feature: "dashboard", plan: effectivePlan(user), signedIn: true });
    if (denied) return reply({ error: denied.error, upgrade: denied.upgrade }, denied.status);
    const body = await request.json().catch(() => null);
    let raw = String(body?.url || "").trim().slice(0, 2048);
    if (raw && !/^https?:\/\//i.test(raw)) raw = "https://" + raw;
    const safe = safeTarget(raw);
    if (safe.error) return reply({ error: safe.error }, 400);
    const count = await db.prepare("SELECT COUNT(*) AS n FROM watched_sites WHERE user_id = ?").bind(user.id).first();
    if ((count?.n || 0) >= MAX_SITES) return reply({ error: "You can watch up to " + MAX_SITES + " sites." }, 400);
    const role = SITE_ROLES.includes(body?.role) ? body.role : "mine";
    const site = { id: newId(), url: safe.url.href, role, created_at: now(), last_checked_at: null };
    try {
      await db.prepare("INSERT INTO watched_sites (id, user_id, url, role, created_at) VALUES (?, ?, ?, ?, ?)").bind(site.id, user.id, site.url, site.role, site.created_at).run();
    } catch (error) {
      if (/UNIQUE/i.test(error.message || "")) return reply({ error: "You are already watching this site." }, 409);
      throw error;
    }
    if (!await allow("site-check", 20)) return reply({ site, error: "Saved, but the first check is rate limited: 20 checks per hour." }, 429);
    const result = await runSiteCheck(db, site, auditPage);
    return reply({ site, ...(result.error ? { error: result.error } : { check: result.check, alerts: result.alerts }) }, 201);
  }

  const siteMatch = path.match(/^\/api\/sites\/([\w-]+)(\/check)?$/);
  if (siteMatch) {
    const site = await ownedSite(db, user.id, siteMatch[1]);
    if (!site) return reply({ error: "Site not found." }, 404);
    if (method === "GET" && !siteMatch[2]) {
      const checks = (await db.prepare("SELECT seo, aeo, checked_at FROM site_checks WHERE site_id = ? ORDER BY checked_at DESC LIMIT 30").bind(site.id).all()).results || [];
      return reply({ site, checks });
    }
    if (method === "POST" && siteMatch[2]) {
      if (!await allow("site-check", 20)) return reply({ error: "Check limit reached: 20 checks per hour." }, 429);
      const result = await runSiteCheck(db, site, auditPage);
      return result.error ? reply({ error: result.error }, 400) : reply({ check: result.check, alerts: result.alerts });
    }
    if (method === "DELETE" && !siteMatch[2]) {
      await db.prepare("DELETE FROM site_checks WHERE site_id = ?").bind(site.id).run();
      await db.prepare("DELETE FROM site_alerts WHERE site_id = ?").bind(site.id).run();
      await db.prepare("DELETE FROM watched_sites WHERE id = ?").bind(site.id).run();
      return reply({ ok: true });
    }
  }

  if (method === "POST" && path === "/api/alerts/read") {
    await db.prepare("UPDATE site_alerts SET read_at = ? WHERE read_at IS NULL AND site_id IN (SELECT id FROM watched_sites WHERE user_id = ?)").bind(now(), user.id).run();
    return reply({ ok: true });
  }

  return reply({ error: "Not found." }, 404);
}
