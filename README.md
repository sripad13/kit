# Citewise

Check how search engines, answer engines, AI citations and AI agents read a site. Live at **https://seo.falsewinger.com**.

| Route | Tool | What it does |
|---|---|---|
| `/` | Overview | One URL → Search, Answers, Citations and Agents scores, top fixes, AI crawler access, and a list of your checked sites (kept in the browser) |
| `/optimize/` | Page check | One live page or a draft: on-page and technical SEO, content, schema, answer and citation signals, search preview; plus Content brief, Trust review, Schema and Language versions tools |
| `/audit/` | AI search | 35 weighted checks incl. 17 AI crawler probes, readable HTML, discovery files, AEO and GEO; history |
| `/audit/site/` | Site crawl | Up to 20 sitemap pages scored together and page by page |
| `/audit/prepublish/` | Draft check | Article draft checklist and suggested NewsArticle JSON-LD; nothing stored |
| `/agents/` | Agents | Discovery 20 / Access 30 / Usability 40 / Payments 10, graded A+ to F |

`/intelligence/` redirects to the overview.

## Layout

```
index.html, optimize/, audit/, agents/   the site (GitHub Pages, CNAME seo.falsewinger.com)
assets/cw/    citewise.css (design system) and citewise.js (header, footer, API settings, helpers)
brand/        Citewise mark and logo
worker/       API Worker (kit-worker.js, wrangler.toml, schema.sql) at https://seo-api.falsewinger.com
tests/        node --test, no network needed
```

## Design

Signal vermilion `#FF4B1F` on warm paper `#FBF8F3`, ink `#16120F`. Type: Bricolage Grotesque (display), Instrument Sans (text), JetBrains Mono (data). Every page uses the same header, hero band, cards, score, check and fix components from `assets/cw/citewise.css`.

## Running locally

```
npm test                                          # worker tests
npx wrangler dev --config worker/wrangler.toml    # API on http://localhost:8787
python3 -m http.server 8788                       # site on http://localhost:8788
```

Point the site at the local API with **API settings** in the footer. `localhost:8788` is an allowed origin.

## Deploying

- **Site:** GitHub Pages publishes the repo root on every push to `main`.
- **API:** `.github/workflows/deploy.yml` deploys the Worker when `worker/` or `tests/` change (or by hand from Actions): tests, finds or creates the `kit-audits` D1 database, applies `worker/schema.sql`, deploys, checks `/api/health`. Needs the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets.

## API

| Endpoint | Purpose | Limit per IP per hour |
|---|---|---|
| `POST /api/seo/url-audit` `{url}` | Page check | 5 |
| `POST /api/seo/public-resource` `{url}` | Bounded public fetch for the page tools | 20 |
| `POST /api/ai-audit` `{url}` | AI search check | 5 |
| `GET /api/ai-audit/history?url=` | Saved AI search checks | – |
| `POST /api/ai-audit/site` `{url,max_pages}` | Site crawl, max 20 pages | 5 |
| `POST /api/ai-audit/prepublish` `{title,content,…}` | Draft check | 20 |
| `POST /api/agent-audit` `{url}` | Agent readiness | 5 |
| `GET /api/agent-audit/history?url=` | Saved agent checks | – |
| `GET /api/health` | Status | – |

The URL checks are cached for 15 minutes per URL: opening a full report after the overview, or checking the same URL again, is served from cache and does not count against the limit. Input is validated before anything is counted. All URL checks follow up to 5 redirects and re-check every hop.

`MAX_SITE_PAGES` (20) keeps a site crawl under the Workers Free limit of 50 outbound requests; on Workers Paid it can go back to 30.

History stores URL, score, grade and date only, never fails a check, and drops rows older than 90 days.

Fetches reject private, local and IP-literal hosts and non-standard ports, and do not follow redirects. Scores are heuristics on server-delivered HTML; they do not measure rankings, citations, indexing or facts.

See `NOTICE` for third-party licence terms.
