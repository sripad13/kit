# Kliqbaits — Website Intelligence

Kliqbaits combines website analytics, SEO, first-party visitor intelligence, AI-search readiness and actionable monitoring.

## Current stage

A static, interactive product shell and frontend prototype. The demo data is illustrative; no live GA4, Search Console, crawler, ClickHouse or Cloudflare connections are enabled yet.

## Local preview

Open `index.html` in a browser. This prototype is dependency-free.

## Modules

- Overview / Intelligence Feed
- Analytics
- Visitors
- SEO
- AI Search
- Content
- Conversion
- Monitor
- Reports
- Settings / onboarding

## Planned infrastructure

Cloudflare Pages for the app and Workers for APIs; ClickHouse for event analytics; Cloudflare D1 for workspace/property configuration and operational metadata; Google OAuth for GA4/GSC; a queue-driven crawler and a consent-aware first-party tracking script.

See `docs/ARCHITECTURE.md`, `docs/DATA-MODEL.md`, and `docs/BUILD-ROADMAP.md`.

## Privacy

This prototype uses synthetic demo data. Tracking implementation must be consent-aware, data-minimizing, masking-capable and configurable for retention and opt-out. Do not deploy tracking without reviewing applicable privacy laws and consent requirements.
