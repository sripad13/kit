// Run with: node --test
// Every check the Worker can raise has a place to go on every platform and steps to follow.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { detectPlatform } from "../worker/toolkit.js";

const read = p => readFileSync(new URL(p, import.meta.url), "utf8");
const window = { CW: { esc: v => String(v ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";") } };
new Function("window", "document", read("../assets/cw/fix-guide.js"))(window, undefined);
const guide = window.CW.guide, worker = read("../worker/kit-worker.js"), experience = read("../worker/experience.js");

test("every check name in the Worker has a fix", () => {
  const names = [
    ...[...experience.matchAll(/, name: "([^"]+)", detail/g)].map(m => m[1]),
    ...[...worker.matchAll(/\{ok:.*?,name:"([^"]+)"/g)].map(m => m[1]),
    ...[...worker.matchAll(/\badd\("[a-z]+","([^"]+)",/g)].map(m => m[1]),
    ...[...worker.matchAll(/\badd\("[a-z]+", "[a-z0-9-]+", "([^"]+)",/g)].map(m => m[1])
  ];
  assert.ok(names.length > 126, "found only " + names.length + " checks; the patterns no longer match the Worker");
  assert.deepEqual([...new Set(names.filter(n => !guide.topicOf(n)))], []);
});

test("every topic has steps, a place on all platforms, and is used", () => {
  for (const [id, t] of Object.entries(guide.TOPICS)) {
    assert.ok(t.steps.length && guide.PLACES[t.place], id);
    assert.ok(guide.NAMES[id], id + " is never used");
  }
  for (const id of Object.keys(guide.NAMES)) assert.ok(guide.TOPICS[id], id);
  for (const [id, p] of Object.entries(guide.PLACES)) assert.deepEqual(Object.keys(p), Object.keys(guide.PLATFORMS), id);
  const all = Object.values(guide.NAMES).flat().map(n => n.toLowerCase());
  assert.equal(new Set(all).size, all.length, "a check name is mapped twice");
});

test("issues that share a fix are listed once, and crawlers use the unblock steps", () => {
  const out = guide.merge([{ name: "Canonical URL" }, { name: "Title tag" }, { name: "Canonical consistency" }, { name: "Canonical URL" }]);
  assert.deepEqual(out.map(f => [f.name, f.also]), [["Canonical URL", ["Canonical consistency"]], ["Title tag", []]]);
  assert.equal(guide.topicOf("GPTBot", "crawler"), "unblock");
  assert.equal(guide.html("Something new"), "");
});

test("snippets are escaped and JSON-LD snippets are valid JSON", () => {
  assert.ok(!guide.html("Canonical URL").includes("<link"));
  for (const [id, t] of Object.entries(guide.TOPICS)) {
    const m = (t.snippet || "").match(/ld\+json">([\s\S]*?)<\/script>/);
    if (m) assert.doesNotThrow(() => JSON.parse(m[1]), id);
  }
});

test("the platform is recognised from the page, and unknown sites are left blank", () => {
  assert.equal(detectPlatform('<link href="/wp-content/themes/x/style.css">'), "wordpress");
  assert.equal(detectPlatform('<link href="//shop.test/cdn/shop/t/1/assets/base.css">'), "shopify");
  assert.equal(detectPlatform('<meta name="generator" content="Wix.com Website Builder">'), "wix");
  assert.equal(detectPlatform("<script>Static.SQUARESPACE_CONTEXT = {}</script>"), "squarespace");
  assert.equal(detectPlatform('<html data-wf-site="abc">'), "webflow");
  assert.equal(detectPlatform("<p>We moved from WordPress to Wix and Shopify.</p>"), "");
});
