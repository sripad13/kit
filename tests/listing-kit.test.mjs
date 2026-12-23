// Run with: node --test
// Listing kit: copy drafted only from the page, length limits, and the directory checklist by kind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildListingKit, LISTING_KINDS, extractPage } from "../worker/toolkit.js";

const acme = extractPage(`<html><head><title>Acme Notes | Shared notes for teams</title>
<meta name="description" content="Acme Notes keeps team notes in one place. Search them, link them to tasks and share them with a link. Free to start."></head>
<body><h1>Shared notes for small teams</h1><p>Acme Notes keeps team notes in one place so nothing gets lost between meetings and tasks.</p></body></html>`, "https://acme.test/");

test("taglines come from the page's own headline and title, with no duplicates, at most three, at most 60 characters", () => {
  const kit = buildListingKit(acme, "Acme Notes", "software");
  assert.ok(kit.taglines.length >= 1 && kit.taglines.length <= 3);
  assert.equal(new Set(kit.taglines).size, kit.taglines.length);
  assert.equal(kit.taglines[0], "Shared notes for small teams");
  for (const t of kit.taglines) assert.ok(t.length <= 60);
});

test("description lengths stay within their limits and use the page's own sentences", () => {
  const kit = buildListingKit(acme, "Acme Notes", "software");
  assert.ok(kit.descriptions.short.length <= 160);
  assert.ok(kit.descriptions.medium.length <= 300);
  assert.ok(kit.descriptions.long.length <= 600);
  assert.ok(kit.descriptions.short.startsWith("Acme Notes keeps team notes in one place."));
  assert.ok(!/\bguaranteed\b|\b#1\b/i.test(JSON.stringify(kit)));
});

test("the directory checklist follows the kind of business, and an unknown kind falls back to software", () => {
  const local = buildListingKit(acme, "Acme", "local");
  assert.equal(local.category, "local");
  assert.ok(local.directories.some(d => d.name === "Google Business Profile"));
  assert.equal(buildListingKit(acme, "Acme", "not-a-kind").category, "software");
  for (const key of Object.keys(LISTING_KINDS)) assert.ok(LISTING_KINDS[key].directories.length >= 3, key);
});

test("a page with no text gives empty descriptions and says so", () => {
  const bare = extractPage("<html><head><title></title></head><body></body></html>", "https://bare.test/");
  const kit = buildListingKit(bare, "Bare", "software");
  assert.deepEqual(kit.taglines, []);
  assert.equal(kit.descriptions.long, "");
  assert.ok(kit.limitations.some(l => /no description/i.test(l)));
  assert.ok(kit.limitations.some(l => /does not create accounts/i.test(l)));
});
