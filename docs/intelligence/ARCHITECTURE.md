# Kliqbaits architecture (planned)

## Principles
- Website/property is the primary tenant-scoped boundary.
- Page Intelligence is the shared page entity across analytics, GSC, crawl, content and AI-search sources.
- Separate raw ingestion, normalized data, insights and UI presentation.
- Keep secrets server-side; OAuth tokens never enter browser storage.
- Build for privacy, consent, deletion and retention from the start.

## Proposed stack
- Frontend: static app/Cloudflare Pages, progressively modularized.
- API: Cloudflare Workers.
- Configuration/metadata: D1 (workspace, property, connections metadata, settings, alerts, audit records).
- Event analytics: ClickHouse (event/session aggregates and query workloads).
- Crawl: queue-based Workers orchestration, bounded crawl budgets, robots compliance, timeouts and rate limits; store crawl summaries and issues in operational storage and/or analytical store as appropriate.
- Google connections: OAuth, GA4 Data API and Search Console API.
- Observability: structured logs, ingestion/crawl failure metrics, API latency and alerting.

## Data pipeline
1. Sources: GA4, GSC, first-party tracker, crawler, user annotations.
2. Ingestion: scheduled and event-driven jobs, retry/backoff, idempotent writes.
3. Normalize: URL canonicalization, property timezone, source taxonomy, event schema.
4. Store: metadata/config in D1; event facts and aggregates in ClickHouse; crawl runs and issues according to workload.
5. Insights: deterministic rules first, confidence and evidence attached; AI narration later.
6. UI: property-scoped dashboards, Page Intelligence profiles, alerts and action workflows.

## Security & privacy baseline
- Tenant isolation and authorization checks on every API route.
- OAuth token encryption and refresh lifecycle.
- Consent and tracker configuration, opt-out, IP minimization, masking, retention and deletion workflows.
- No fingerprinting or sensitive event capture.
- Rate limits, crawler budget controls and SSRF protections (DNS/IP validation, block private/loopback/link-local ranges, redirects revalidated).
- Audit logs for access and configuration changes.
- Export and delete controls.

## External dependencies to configure later
Cloudflare account, Pages project, Worker, D1, queues, ClickHouse, Google OAuth credentials, GA4/GSC access and domain/tracker settings.
