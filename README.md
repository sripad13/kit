# Citewize

Check how search engines, answer engines, AI citations and AI agents read a site. Live at **https://seo.falsewinger.com**.

| Route | Tool | What it does |
|---|---|---|
| `/` | Overview | One URL → Search, Answers, Citations and Agents scores, top fixes, AI crawler access, and a list of your checked sites (kept in the browser) |
| `/optimize/` | Page check | One live page or a draft: on-page and technical SEO, content, schema, answer and citation signals, search preview; plus Content brief, Trust review, Schema and Language versions tools |
| `/audit/` | AI search | Up to 35 weighted checks incl. 17 AI crawler probes, readable HTML, discovery files, AEO and GEO; history |
| `/audit/site/` | Site crawl | Up to 20 sitemap pages scored together and page by page |
| `/audit/prepublish/` | Draft check | Article draft checklist and suggested NewsArticle JSON-LD; nothing stored |
| `/agents/` | Agents | Discovery 20 / Access 30 / Usability 40 / Payments 10, graded A+ to F |

`/intelligence/` redirects to the overview.

## Layout

```
index.html, optimize/, audit/, agents/   the site (GitHub Pages, CNAME seo.falsewinger.com)
assets/cw/    citewize.css (design system) and citewize.js (header, footer, API settings, helpers)
brand/        Citewize mark and logo
worker/       API Worker (kit-worker.js, wrangler.toml, schema.sql) at https://seo-api.falsewinger.com
tests/        node --test, no network needed
```

## Design

Signal vermilion `#FF4B1F` on warm paper `#FBF8F3`, ink `#16120F`. Type: Bricolage Grotesque (display), Instrument Sans (text), JetBrains Mono (data). Every page uses the same header, hero band, cards, score, check and fix components from `assets/cw/citewize.css`.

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

## Free and Premium

The split is not enforced yet. Accounts exist, but there are no payments, so every tool still works for everyone.

| Free | Premium |
|---|---|
| Four scores for any public address | Branded PDF report from every tool |
| Page check for one live page or a draft, with ranked fixes | Full site crawl across the sitemap (up to 20 pages today) |
| AI search: 17 crawler probes, robots.txt, sitemap and llms.txt | Content brief, Trust review, Schema and Language tools |
| Agents grade from A+ to F | Dashboard: watch up to 10 sites, daily re-checks and alerts |
| Draft check with ready-made JSON-LD | |
| Recent checks, kept in the browser | |

Before Premium opens: add payments, gate the PDF buttons and the site crawl in `assets/cw/` pages and `worker/kit-worker.js`, and set prices on the landing page.

## Accounts and the dashboard

`/dashboard/` lets a signed-in user watch up to 10 sites. The Worker re-checks them once a day (cron `0 6 * * *`, see `worker/wrangler.toml`), oldest check first, 8 sites per run, and raises an alert when the Search or Answers score falls by 5 points or more.

- **Sign-in:** Google only (`openid email`). `worker/workspace.js` holds the flow. The session cookie is random and HttpOnly; the database stores only its SHA-256 hash. Sessions last 30 days.
- **Setup (once):** in Google Cloud, create an OAuth client (web application) and add this redirect URI: `https://seo-api.falsewinger.com/api/auth/google/callback`. Then add the repository secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The deploy workflow copies them into the Worker. Until they are set, sign-in reports that it is not set up yet.
- **Data kept:** the user's email, their session hashes, the watched URLs, and each check's Search and Answers scores with alerts. Full reports are not stored.
- **Limits:** the scheduled run checks the Page check only (Search and Answers), to stay within the free plan's subrequest limit. Agents and AI crawler probes run on demand.
- **Email and Slack alerts** are not sent yet. Alerts appear on the dashboard.
- **Ownership:** every site and alert query is scoped to the signed-in user (covered by `tests/workspace.test.mjs`).

## AI crawler coverage on site crawls

Every crawled page lists the AI crawlers that its robots.txt rules block (`ai_blocked` on each page, `crawler_coverage` for the site). These come from robots.txt only: sub-pages are not probed live, so a server that blocks bots on those pages is not seen. The score is unchanged.
