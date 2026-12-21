---
name: citewize-seo-playbook
description: Use when auditing a page or site for search and AI visibility, writing Citewize's own landing or product copy, or changing the page check. Applies the SEO operator playbook: revenue-first triage, on-page structure, technical gate and AI bot access, with grey-hat tactics excluded.
---

# Citewize SEO playbook

This applies the operator playbook to Citewize. It covers two things: how the product audits a page, and how
our own pages (seo.falsewinger.com) are written. It does not cover off-page tactics. Citewize cannot audit
links, citations or ranking pressure, and this skill does not recommend them.

## 1. Triage order (the checker's `priorityFixes` follow this)

Work top-down: **FATAL, REVENUE, COMPOUNDING, FLUFF**. Never spend effort on a lower tier while a higher one fails.

| Tier | Checks in `worker/kit-worker.js` (`auditSeoPublicUrl`) | Priority label |
|---|---|---|
| fatal | Canonical, indexing directives, Googlebot access, unknown pages return 404, Bingbot / OAI-SearchBot / PerplexityBot access | high |
| revenue | Title 40-60 chars, meta description present, single H1, title and H1 agree, no past year in title or H1, question H2s, table with a header row, readable content, Article headline | medium |
| compounding | Contextual internal links (3+ distinct pages in the main content), schema, author and date, robots/sitemap availability, AI-writing phrases, robots.txt and sitemap | normal |
| fluff | Image alt and dimensions, Open Graph and X card tags, HSTS, llms.txt | low |

The response also has `verdict`: one blunt sentence naming the top bottleneck, for example
`Fix first: Unknown pages return 404. ...`. Show the verdict first. Scores are still shown below it.

## 2. On-page blueprint (for our pages and for advice to customers)

- One `<h1>` naming the category and the buyer. Title 40-60 characters with the main query near the front.
- A direct answer in the first 40-120 words under the H1. No backstory before the answer.
- H2s phrased as the questions buyers type ("What does a page check measure?"). Keep vague headings such as
  "Overview" or "Final thoughts" out.
- At least one real HTML `<table>` with `<th>` header cells for plans, specs or comparisons (the plans
  table on the landing already does this).
- At least three contextual links from the body to the pages that matter. Navigation and footer links do not count.
- No year older than the current one in the title or H1 unless the page is about that year.
- Meta description: one clear sentence about what the page offers. Length is a minor factor; do not police it.

## 3. Copy rules (Editorial unslop)

Before shipping copy, check for the phrases the checker flags: `delve`, `seamless`, `robust`, `leverage`,
`vibrant`, `crucial`, `showcase`, `moreover`, `furthermore`, `additionally`, `game-changing`, `world-class`.
Three or more hits fail the content check. Replace each with a specific fact, number or mechanism.
Avoid "Not just X, but Y" rhetoric. Prose should not use em dashes; the landing's dashes are UI glyphs only,
not prose. Put the one hard fact on the first screen.

## 4. Things the playbook recommends that Citewize will not do

The playbook covers these tactics. This product will not build them, and will not advise customers to use them:

- Buying or swapping links, PBNs, paid link farms, or mass citation submission.
- Search-session or CTR bots, proxy clicks, or paid "engagement" of any kind, including on Maps.
- Reddit or Facebook upvote timing, seeded comments with links, or fake account warming.
- Fake or incentivised reviews, or buying Google Business Profiles.
- Mass AI-written posts (more than about one post a day on a live site).
- Pages built to look like third-party "best X" listicles on our own domain for AI citations.
- Date-only refreshes with no content change.

If a customer asks for one of these, say the check cannot recommend it, and explain the policy risk in one line.

## 5. Decisions still open (not made by this skill)

- Vanity score: the playbook says never open with a score out of 100. The product keeps scores because users
  come for them; the verdict now leads. Revisit only if the user asks.
- Pricing and the Premium split are not decided here.

## 6. When changing the checker

1. Edit the check in `auditSeoPublicUrl`, give it a `tier` if it is not the category default.
2. Add a test in `tests/kit-worker.test.mjs` that serves its own pages through a mocked fetch.
3. Run `node --test` (no directory argument). All tests must pass before committing.
4. Do not add a check that needs a live API call the sandbox cannot make; verify the logic with mocks.
