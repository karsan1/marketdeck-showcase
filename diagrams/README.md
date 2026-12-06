# Architecture Diagrams

All diagrams in this directory are rendered as crisp vector SVGs using MarketDeck's dark-mode design tokens (`shared/design-tokens.json`) so they display cleanly on GitHub and in technical documentation.

| Diagram | What It Shows | Referenced In |
| :--- | :--- | :--- |
| [`system-architecture.svg`](system-architecture.svg) | End-to-end multi-client topology (Web, iOS/iPadOS, Android), API/Auth boundary, pure domain engines, and Supabase Postgres / external providers | [`README.md`](../README.md), [`docs/architecture.md`](../docs/architecture.md) |
| [`data-and-rate-limiting-pipeline.svg`](data-and-rate-limiting-pipeline.svg) | Request flow through trusted-IP ingress throttling, PostgreSQL token-fenced `15s` leases, atomic `50/min` rolling budgets, HMAC cross-env admission, and Finnhub/Yahoo providers | [`docs/data-pipeline.md`](../docs/data-pipeline.md) |
| [`intelligence-and-guardrails.svg`](intelligence-and-guardrails.svg) | Separation of deterministic multi-factor scoring from the prose-only `RecommendationExplanationProvider`, fail-closed language guard, and deterministic News Intelligence clustering | [`docs/ai-pipeline.md`](../docs/ai-pipeline.md) |
