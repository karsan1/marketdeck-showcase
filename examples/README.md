# Sanitized Code Examples

This directory contains **six representative, sanitized source excerpts** from MarketDeck (`stocks-dashboard`). They are selected to illustrate core engineering patterns across AI safety guardrails, deterministic NLP/event pipelines, distributed PostgreSQL concurrency, cryptography, and transactional integrity—without exposing the complete application, credentials, or internal environment identifiers.

| File | Pattern Demonstrated | Target Roles | Omitted / Sanitized |
| :--- | :--- | :--- | :--- |
| [`01-explanation-guardrail.ts`](01-explanation-guardrail.ts) | Prose-only LLM explanation boundary with `Object.freeze()` immutable factors + fail-closed compliance language guard | AI Engineer, SWE II | Full scoring engine, static 98-security universe, template dictionary |
| [`02-news-intelligence-engine.ts`](02-news-intelligence-engine.ts) | Deterministic 12-rule corporate-event classifier, commentary/uncertainty demotion, 48h SHA-256 clustering, briefing ranker | AI Engineer, Backend, FDE | Persistence layer, Finnhub HTTP adapter, symbol validator |
| [`03-distributed-quote-admission.sql`](03-distributed-quote-admission.sql) | Zero-Redis PostgreSQL token-fenced `15s` leases, atomic `50/min` rolling provider budgets, hashed-IP ingress throttling | SWE II, Backend, Infra | Environment-specific migration runner & operator verification scripts |
| [`04-hmac-cross-env-admission.ts`](04-hmac-cross-env-admission.ts) | Domain-separated HMAC-SHA256 cross-environment admission client & handler with `30s` replay window and `timingSafeEqual` | SWE II, Security, FDE | Real production/staging Vercel & Supabase hostnames replaced with `*.example.com` |
| [`05-credential-envelope-encryption.ts`](05-credential-envelope-encryption.ts) | AES-256-GCM authenticated encryption bound to `[provider, owner, externalId, version]` AAD with multi-version key rotation | SWE II, Security | Provider HTTP clients, DB persistence adapter, environment key loader |
| [`06-owner-locked-transaction.ts`](06-owner-locked-transaction.ts) | Per-owner `pg_advisory_xact_lock` wrapper with bounded `statement`/`lock`/`idle` timeouts and account-deletion admission gate | SWE II, Backend, Data | Connection pool bootstrap, verified-TLS CA loader, deletion journal queries |

> **Note:** These files are standalone educational excerpts for code review and are not intended to be compiled or deployed as a runnable application. Every omitted internal import or type is explicitly documented at the top of each file.
