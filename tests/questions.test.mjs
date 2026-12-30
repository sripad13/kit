// Run with: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import "../assets/cw/questions.js";
import { auditSeoPublicUrl } from "../worker/kit-worker.js";
const { KINDS, build, score, compare } = globalThis.CW.questions;

test("every kind gives ten different questions; only the last two name the business", () => {
  for (const kind of Object.keys(KINDS)) for (const extra of [{}, { place: "Leeds", audience: "nervous patients" }]) {
    const q = build({ kind, what: KINDS[kind].hint, name: "Zorbla", ...extra });
    assert.equal(q.length, 10); assert.equal(new Set(q.map(x => x.text)).size, 10, kind);
    q.forEach((x, i) => { assert.equal(x.text.includes("Zorbla"), i > 7, x.text); assert.equal(x.branded, i > 7); assert.ok(!/undefined|  | \?/.test(x.text), x.text); });
  }
});
test("articles read properly, and missing details give no questions", () => {
  const second = what => build({ kind: "software", what, name: "Z" })[1].text;
  assert.match(second("invoicing app"), /an invoicing/); assert.match(second("CRM"), /a CRM/); assert.match(second("university planner"), /a university/); assert.match(second("umbrella finder"), /an umbrella/);
  assert.deepEqual(build({ kind: "shop", what: " ", name: "Z" }), []); assert.deepEqual(build({ kind: "shop", what: "shoes", name: "" }), []);
});
test("the score counts only unnamed questions, and small moves are called chance", () => {
  const s = score(["no", "named", "linked", "no", "no", "no", "no", "no", "right", "wrong"]);
  assert.deepEqual(s, { named: 2, linked: 1, of: 8, right: 1 });
  assert.match(compare({ named: 3 }, { named: 2 }), /1 more.*chance/); assert.match(compare({ named: 6 }, { named: 2 }), /4 more.*clear/); assert.match(compare({ named: 0 }, { named: 3 }), /3 fewer/); assert.match(compare({ named: 2 }, { named: 2 }), /same/);
});
test("the page check returns the business name and town for the form", async () => {
  const real = globalThis.fetch;
  const ld = { "@type": "Dentist", name: "Bright Dental", telephone: "1", address: { addressLocality: "Leeds", addressCountry: "GB" } };
  globalThis.fetch = async i => new URL(typeof i === "string" ? i : i.url ?? i.href).pathname === "/" ? new Response("<title>Bright | Dentist</title><h1>x</h1><script type=\"application/ld+json\">" + JSON.stringify(ld) + "</script>", { headers: { "content-type": "text/html" } }) : new Response("", { status: 404 });
  try { assert.deepEqual((await auditSeoPublicUrl("https://a.example.com/")).business, { name: "Bright Dental", town: "Leeds" }); } finally { globalThis.fetch = real; }
});
