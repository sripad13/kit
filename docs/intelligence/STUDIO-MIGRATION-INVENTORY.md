# Studio migration inventory

Source repository: `sripad13/TheSportzine-Studio`, branch `main` (inspected on 2026-11-29). This inventory is a functional migration map; it is not yet a parity implementation.

## Existing source areas inspected

### Optimize / SEO editor (`optimize/index.html`)
- URL analysis and article content editor
- Title/meta/slug/target keyword and secondary keywords
- Heading and content editor helpers, FAQ, quotation, formatting and draft controls
- SEO scoring/checks and action recommendations
- AEO score/checks and actions
- GEO score/checks and actions
- Search snippet preview and length indicators
- Brief builder (topic/type/intent/context)
- E-E-A-T review inputs (author, bio, evidence, sources, trust)
- Schema inspection/generation/copy
- hreflang inspection

### AI Search visibility audit (`audit/index.html`)
- Single-URL AI crawler visibility audit
- Score, categories, passed/warning checks, recommendations
- Crawler access reporting
- Audit history, export and rescan

### Full-site audit (`audit/site/index.html`)
- Site crawl and page discovery
- Crawl limit configuration
- Crawl score, pages crawled/discovered, warnings
- Page-level meta, crawler and issue reporting

### Pre-publish audit (`audit/prepublish/index.html`)
- Article title, content, author, publisher, URL, date, sources and entity inputs
- AEO/GEO readiness and article checks
- Schema checks/output
- Export/copy options

## Kliqbaits migration target

| Source capability | Destination | Target stage |
|---|---|---|
| URL SEO checks and snippet preview | SEO > Page audit / Page Intelligence | Crawl stage |
| Full-site crawl and issues | SEO > Site Audit | Crawl stage |
| AEO/GEO audit | AI Search > Readiness audit | Crawl stage |
| AI crawler access checks | AI Search > Crawler access | Crawl stage |
| Article prepublish checker | Content > Pre-publish | After crawl foundation |
| Brief generation | Content > Briefs | Content stage |
| E-E-A-T checklist | Content > Quality review | Content stage |
| Schema inspection/generation | SEO > Schema | Crawl stage |
| hreflang checks | SEO > International | Later crawl stage |
| Audit history/export | Monitor > Audit history / Reports | Monitor stage |

## Migration caveats

- Preserve Studio logic only after reviewing it; don't copy UI or assumptions wholesale.
- Audit score methodology must be transparent, evidence-backed, and avoid conflating crawler accessibility with citation visibility.
- Crawler implementation must include SSRF protections, redirect revalidation, private-address blocking, robots compliance, timeouts, rate limits, crawl budget and safe content parsing.
- Content and URLs submitted for analysis are untrusted input. Do not execute content or accept arbitrary instructions from it.
- Audit history, exports, and report persistence require storage and authorization; static prototype does not persist these.
