# Core data model (initial)

## Core entities
- Workspace: owner/team container.
- Member: user, workspace membership and role.
- Property: website URL, canonical host, timezone, configuration.
- Connection: source type, status, encrypted token references and metadata.
- Page: normalized canonical URL, host, discovered source, latest crawl metadata.
- Event: timestamp, property, session/visitor pseudonymous identifiers, event type and safe attributes.
- Session: session boundaries, source/medium/campaign, landing and exit page.
- Search metric: date, page/query dimensions and GSC metrics.
- Crawl run: status, limits, start/end and counts.
- Crawl issue: issue type, URL, severity, evidence and remediation.
- Opportunity: type, page/query, evidence, impact, confidence, effort, status.
- Conversion: goal definition and event association.
- Alert: trigger, threshold, delivery and state.
- Annotation: date, label, description and affected URL/campaign.
- Insight: deterministic rule, evidence references, recommendation, status.
- Report: configuration, recipients, schedule and export.

## URL normalization
- Canonicalize scheme/host case, default ports and path normalization carefully.
- Preserve meaningful query parameters while dropping configured tracking parameters.
- Never merge URLs solely by string heuristics when canonical tags or redirects conflict.
- Track raw URL and normalized URL separately for evidence.

## Initial event schema
```json
{
  "event_id": "uuid",
  "property_id": "id",
  "timestamp": "ISO-8601",
  "event_name": "page_view",
  "session_id": "pseudonymous",
  "visitor_id": "pseudonymous",
  "page_url": "https://example.com/path",
  "referrer": "https://referrer.example/",
  "utm": {"source": "", "medium": "", "campaign": ""},
  "consent_state": "",
  "attributes": {}
}
```

Attributes must be allow-listed, privacy-reviewed and size-limited; do not collect form contents, credentials or sensitive personal data.
