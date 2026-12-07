# Sanitized Code Examples

This directory contains **seven representative, sanitized modules** from MarketDeck. Six are **independently runnable** (verified via `npm test` and `npm run bench`, including real in-memory PostgreSQL execution via `@electric-sql/pglite`), and one is an **educational excerpt** whose control flow is unit-tested with a mock pool.

## Quick Local Verification

```bash
npm install
npm run verify   # runs strict TypeScript typechecking + 17 automated tests
npm run bench    # runs reproducible synthetic benchmarks
```

## Module Index

| File | Execution Status | Pattern Demonstrated | Omitted / Sanitized |
| :--- | :---: | :--- | :--- |
| [`01-explanation-guardrail.ts`](01-explanation-guardrail.ts) | **Runnable** | Prose-only LLM explanation boundary (`Object.freeze`) + fail-closed compliance guard (with documented regex limits) | Full scoring engine, 98-security catalog, template dictionary |
| [`02-news-intelligence-engine.ts`](02-news-intelligence-engine.ts) | **Runnable** | Deterministic 12-rule corporate-event classifier, rumor/commentary demotion, 48h SHA-256 clustering, briefing ranker | DB persistence, Finnhub HTTP client |
| [`03-distributed-quote-admission.sql`](03-distributed-quote-admission.sql) | **Runnable (PGlite)** | Zero-Redis PostgreSQL token-fenced `15s` leases, atomic `50/min` rolling budgets, hashed-IP ingress limits | Operator migration runner & preflight scripts |
| [`04-hmac-cross-env-admission.ts`](04-hmac-cross-env-admission.ts) | **Runnable** | Domain-separated HMAC-SHA256 cross-env admission with 30s window & `timingSafeEqual` (documents duplicate-nonce window) | Real production/staging hostnames replaced with `*.example.com` |
| [`05-credential-envelope-encryption.ts`](05-credential-envelope-encryption.ts) | **Runnable** | AES-256-GCM authenticated encryption bound to `[provider, owner, externalId, version]` AAD + key rotation | Provider HTTP clients, DB storage adapter |
| [`06-owner-locked-transaction.ts`](06-owner-locked-transaction.ts) | **Educational Excerpt** | Per-owner `pg_advisory_xact_lock`, bounded timeouts, and `409 DELETION_PENDING` gate (mock-pool tested) | Connection pool bootstrap, verified-TLS CA loader, live multi-connection Postgres |
| [`07-fixed-point-financial-math.ts`](07-fixed-point-financial-math.ts) | **Runnable** | 18-decimal fixed-point `BigInt` monetary arithmetic, half-up rounding, and What-If shock simulation | Static security metadata catalog, HTTP route wrapper |
