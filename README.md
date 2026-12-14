# Kit — SEO, AEO, GEO and agent readiness

Kit brings together the search and AI-visibility tooling that used to be split across
[TheSportzine-Studio](https://github.com/sripad13/TheSportzine-Studio) (Optimize + Audit) and
[seo](https://github.com/sripad13/seo) (Kliqbaits). It adds an agent-readiness audit modelled on
[Ora](https://ora.ai/).

| Route | Tool | Covers | From |
|---|---|---|---|
| `/optimize/` | Optimize | On-page and technical SEO, structured data, E-E-A-T, snippet preview, AEO/GEO draft scoring, Content Brief, E-E-A-T Review, Schema Lab, hreflang | Studio |
| `/audit/` | AI search audit | 35 weighted checks: 17 AI/search crawler probes, readable HTML, JSON-LD, discovery files, AEO and GEO signals, history | Studio |
| `/audit/site/` | Site audit | Sitemap-based sample of up to 30 pages, aggregate and page scores | Studio |
| `/audit/prepublish/` | Pre-publish check | Article draft: headline, structure, Q&A, entities, sources, suggested NewsArticle JSON-LD | Studio |
| `/agents/` | Agent readiness | Discovery, Access, Usability, Payments; A+ to F | New (Ora-style) |
| `/intelligence/` | Kliqbaits | Website-intelligence product prototype on demo data | seo repo |

## Layout

```
web/            static site (Cloudflare Pages or any static host, served from the domain root)
  assets/kit/   shared header, theme and settings (adapted from Studio's studio.js/css)
  brand/        logo files (Studio's, until Kit has its own)
worker/         Kit API Worker (kit-worker.js, wrangler.toml, schema.sql)
tests/          node --test, no network needed
docs/           Kliqbaits architecture, data model and roadmap; Studio migration notes
```

## Running locally

```
npm test                       # worker tests
npx wrangler dev --config worker/wrangler.toml   # API on :8787
python3 -m http.server 8788 -d web               # site on :8788
```

Then set the API URL to `http://localhost:8787` under Settings (⚙). `localhost:8788` is already an allowed origin.

## Deploying

1. **API:** `npx wrangler deploy --config worker/wrangler.toml`. For history and shared rate limits, create a D1 database (`npx wrangler d1 create kit-audits`), uncomment the `[[d1_databases]]` block, then run `npx wrangler d1 execute kit-audits --remote --file worker/schema.sql`. The web app expects `https://kit-api.falsewinger.com` by default. Uncomment the `routes` line to claim that domain, or point Settings at the `workers.dev` URL.
2. **Site:** deploy `web/` to Cloudflare Pages (build command none, output `web`). Pages use root-absolute paths, so serve from a domain root, not a GitHub Pages sub-path.
3. If the site is on another origin, add it to `ALLOWED_ORIGINS` in `wrangler.toml`.

## API

| Endpoint | Purpose | Limit (per IP per hour) |
|---|---|---|
| `POST /api/seo/url-audit` `{url}` | Optimize single-page SEO checks | 5 |
| `POST /api/seo/public-resource` `{url}` | Bounded public text/HTML/JSON/XML fetch for Schema Lab and hreflang | 20 |
| `POST /api/ai-audit` `{url}` · `GET /api/seo/audit?url=` | AI search visibility audit | 5 |
| `GET /api/ai-audit/history?url=` | Saved AI audits (D1) | – |
| `POST /api/ai-audit/site` `{url,max_pages}` | Site audit, max 30 pages | 5 |
| `POST /api/ai-audit/prepublish` `{title,content,…}` | Draft check, not stored | 20 |
| `POST /api/agent-audit` `{url}` | Agent-readiness audit | 5 |
| `GET /api/agent-audit/history?url=` | Saved agent audits (D1) | – |
| `GET /api/health` | Status | – |

All fetches reject private, local and IP-literal hosts and non-standard ports, and they do not follow redirects (to reduce SSRF risk). Responses are size-capped and time-limited.

## Agent readiness (Ora-style)

Ora publishes its layer weights and grade bands ([methodology](https://ora.ai/methodology)), and Kit uses the same ones:

| Layer | Points | Question |
|---|---|---|
| Discovery | 20 | Can an agent find and recommend the site? robots.txt and agent user agents, sitemap, llms.txt and its structure, title/description, Organization entity and sameAs |
| Access | 30 | Can it read what the product is and costs? Server-rendered text, not a JS shell, Markdown (Accept negotiation / alternate / llms-full.txt), lang, H1, canonical, Product/SoftwareApplication schema, pricing, docs, FAQ |
| Usability | 40 | Can it sign in, act and hand off? OpenAPI, MCP (`/.well-known/mcp.json`), WebMCP tools, OAuth discovery, sign-up/sign-in links, labelled fields, named links, no CAPTCHA, contact path, security.txt |
| Payments | 10 | Can it pay? Offer price data, purchase link, x402 / agentic-commerce signal |

Grades: A+ 95–100, A 86–94, B 70–85, C 48–69, D 28–47, F 0–27. Each layer scores the share of its checks that pass. Fixes are ranked by the points each one would add.

Ora does not publish its individual checks (it lists 16 / 42 / 62 / 6 per layer), so Kit's 32 checks are its own, and Kit scores will not match Ora's. Kit also does not run a live agent. For that, use Ora's Journey or `npx ax audit yourdomain.com`.

## Limits

Every score is a heuristic on server-delivered HTML. None of them measures rankings, AI citations, provider indexing or fact accuracy. JavaScript is not executed. Optimize's advanced tools adapt workflows from the MIT-licensed [Claude SEO](https://github.com/AgriciDaniel/claude-seo) project (Copyright (c) 2026 agricidaniel), and the attribution carries over from Studio.

## Studio

The original pages and the `newsroom-api` endpoints are still live in TheSportzine-Studio. Nothing was removed there. Once Kit is deployed, Studio's Optimize and Audit routes can redirect to Kit.
