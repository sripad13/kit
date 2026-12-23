// Free and Premium features, and the switch that turns Premium gating on.
// Gating is OFF: every feature is free. Turning it on is one line in wrangler.toml (PREMIUM_GATING = "on") and a deploy.
// Pure functions only, so this file has no import cycle with kit-worker.js or workspace.js.

// Matches the plans table on the landing page. Change a tier here, not in the routes.
export const FEATURE_TIERS = {
  "page-check": "free",
  "draft-check": "free",
  "ai-search": "free",
  "agents": "free",
  "site-crawl": "premium",
  "site-tools": "premium",
  "listing-kit": "premium",
  "dashboard": "premium",
  "pdf-report": "premium"
};

export const premiumSwitchOn = env => String(env?.PREMIUM_GATING ?? "off").trim().toLowerCase() === "on";

// Returns null when the request may go ahead, or { status, error, upgrade } when it may not.
// signedIn: a valid session exists. plan: the account's plan ("free" or "premium") when signed in.
export function gateDecision({ on, feature, plan, signedIn }) {
  if (!on) return null;
  if ((FEATURE_TIERS[feature] ?? "free") === "free") return null;
  if (!signedIn) return { status: 401, error: "Sign in to use this Premium feature.", upgrade: false };
  if (plan !== "premium") return { status: 402, error: "This feature is part of Premium.", upgrade: true };
  return null;
}

// A plan with an end date (plan_until) counts as Premium only until that date. No end date means it stays.
export function effectivePlan(user, nowMs = Date.now()) {
  if (user?.plan !== "premium") return "free";
  if (!user.plan_until) return "premium";
  return Date.parse(user.plan_until) > nowMs ? "premium" : "free";
}
