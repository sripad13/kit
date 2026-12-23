// Run with: node --test
// Premium gating: off by default (everything free), and on = Premium features need a Premium account.
import { test } from "node:test";
import assert from "node:assert/strict";
import kit from "../worker/kit-worker.js";
import { gateDecision, premiumSwitchOn, FEATURE_TIERS } from "../worker/plans.js";

const ORIGIN = "https://seo.falsewinger.com";
const call = (path, { method = "POST", body, env = {} } = {}) => kit.fetch(new Request("https://api.test" + path, {
  method, headers: { Origin: ORIGIN, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body)
}), env, { waitUntil() {} });

test("the switch is off unless PREMIUM_GATING is exactly on (case and spaces ignored)", () => {
  assert.equal(premiumSwitchOn({}), false);
  assert.equal(premiumSwitchOn({ PREMIUM_GATING: "off" }), false);
  assert.equal(premiumSwitchOn({ PREMIUM_GATING: " ON " }), true);
  assert.equal(premiumSwitchOn(undefined), false);
});

test("with the switch off, every feature is free for everyone", () => {
  for (const feature of Object.keys(FEATURE_TIERS)) assert.equal(gateDecision({ on: false, feature, plan: "free", signedIn: false }), null);
});

test("with the switch on, free features stay free and Premium features need a Premium account", () => {
  assert.equal(gateDecision({ on: true, feature: "page-check", plan: "free", signedIn: false }), null);
  assert.deepEqual(gateDecision({ on: true, feature: "site-crawl", plan: "free", signedIn: false }), { status: 401, error: "Sign in to use this Premium feature.", upgrade: false });
  assert.deepEqual(gateDecision({ on: true, feature: "site-tools", plan: "free", signedIn: true }), { status: 402, error: "This feature is part of Premium.", upgrade: true });
  assert.equal(gateDecision({ on: true, feature: "dashboard", plan: "premium", signedIn: true }), null);
});

test("an unknown feature is treated as free, so a new route cannot be locked by accident", () => {
  assert.equal(gateDecision({ on: true, feature: "not-a-feature", plan: "free", signedIn: false }), null);
});

test("the plan endpoint reports the switch and the feature tiers, and no plan for a visitor", async () => {
  const res = await call("/api/plan", { method: "GET" });
  const body = await res.json();
  assert.equal(body.premium_gating, false);
  assert.equal(body.plan, null);
  assert.equal(body.features["site-crawl"], "premium");
  assert.equal(body.features["page-check"], "free");
});

test("with the switch on and no session, a Premium route refuses before it does any work", async () => {
  const res = await call("/api/seo/site-tools", { body: { url: "https://acme.test/" }, env: { PREMIUM_GATING: "on" } });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).upgrade, false);
});

import { effectivePlan } from "../worker/plans.js";

test("a Premium plan with an end date counts only until that date", () => {
  const now = Date.parse("2026-12-22T00:00:00Z");
  assert.equal(effectivePlan({ plan: "premium", plan_until: "2027-01-01T00:00:00Z" }, now), "premium");
  assert.equal(effectivePlan({ plan: "premium", plan_until: "2026-12-01T00:00:00Z" }, now), "free");
  assert.equal(effectivePlan({ plan: "premium", plan_until: null }, now), "premium");
  assert.equal(effectivePlan({ plan: "free" }, now), "free");
});

test("requests under the extension prefix go to the bound worker; other paths do not", async () => {
  const seen = [];
  const env = { EXT_PREFIX: "abc123", EXT: { fetch: async r => { seen.push(new URL(r.url).pathname); return new Response("ext"); } } };
  const ctx = { waitUntil() {} };
  const hit = await kit.fetch(new Request("https://seo-api.falsewinger.com/abc123/anything"), env, ctx);
  assert.equal(await hit.text(), "ext");
  const miss = await kit.fetch(new Request("https://seo-api.falsewinger.com/abc1234"), env, ctx);
  assert.equal(miss.status, 404);
  assert.deepEqual(seen, ["/abc123/anything"]);
});

import { FEATURE_TIERS as TIERS, gateDecision as gate } from "../worker/plans.js";

test("the listing kit is a Premium feature: free accounts are refused when gating is on", () => {
  assert.equal(TIERS["listing-kit"], "premium");
  assert.equal(gate({ on: true, feature: "listing-kit", plan: "free", signedIn: true }).status, 402);
  assert.equal(gate({ on: true, feature: "listing-kit", plan: "premium", signedIn: true }), null);
  assert.equal(gate({ on: false, feature: "listing-kit", plan: "free", signedIn: true }), null);
});
