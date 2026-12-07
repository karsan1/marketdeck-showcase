# MarketDeck — Engineering Showcase

[![CI](https://github.com/karsan1/marketdeck-showcase/actions/workflows/ci.yml/badge.svg)](https://github.com/karsan1/marketdeck-showcase/actions/workflows/ci.yml)

**MarketDeck** is a multi-platform, local-first stock-market intelligence and portfolio analytics application built across **Next.js (Web)**, **SwiftUI (iOS/iPadOS 18+)**, and **Kotlin / Jetpack Compose (Android, pre-release)**, backed by **Supabase Auth/PostgreSQL**.

[**Guided Demo**](demo/README.md) · [**Architecture**](docs/architecture.md) · [**Runnable Code**](examples/README.md) · [**Benchmarks**](docs/benchmarks.md) · [**Engineering Decisions**](docs/engineering-decisions.md) · [**Security**](docs/security.md)

![MarketDeck Multi-Platform Hero — Illustrative Mockup with Synthetic Data](screenshots/hero-multiplatform.svg)

*Illustrative multi-platform mockup rendered with MarketDeck's real dark-mode design tokens and 100% synthetic data. The private production repository (`stocks-dashboard`) remains private; this showcase contains verified documentation, architecture diagrams, benchmarks, and runnable sanitized modules.*

---

## Key Engineering Accomplishments

- **Multi-Platform Architecture with Shared Contracts:** Built and synchronized Web (`54` pages, `144` components), native iOS/iPadOS (`110` Swift files, `26` XCTest suites), and pre-release Android (`64` Kotlin files) on top of `114` versioned API routes, `29` shared contracts, `30` golden test fixtures, and CI drift enforcement.
- **Zero-Redis Distributed Rate Limiting & Caching in PostgreSQL:** Engineered atomic PL/pgSQL fetch leases (`15s`, UUID-fenced) and rolling provider budgets (`50/min` split across quotes/details) inside a locked-down `private` schema—reducing 50 concurrent cold requests to `1` upstream provider call (`98%` reduction in local PGlite benchmarks) without holding database connections during HTTP I/O.
- **AI-Safe Deterministic Intelligence & News Clustering:** Kept candidate selection, 4-factor portfolio scoring, and 12-rule corporate news clustering deterministic and auditable (no external LLM enabled in production). Isolated future natural-language phrasing behind a frozen, PII-free `RecommendationExplanationProvider` interface and a fail-closed compliance guard (`2.11 ms` p50 per 250-article news batch).
- **Financial Precision & Defense-in-Depth Security:** Implemented 18-decimal fixed-point `BigInt` portfolio simulation (`0.056 ms` p50 for 50 holdings), AES-256-GCM provider credential sealing with owner/provider AAD binding and key rotation (`0.025 ms` p50), verified-TLS Postgres CA validation, and per-owner advisory-locked transactions.

---

## Verify the Code Locally

Six of the seven sanitized modules in [`examples/`](examples/README.md) are **independently runnable**—including real PostgreSQL execution of the distributed lease and rate-limiting SQL via in-memory `@electric-sql/pglite`:

```bash
npm install
npm run verify   # strict TypeScript typecheck + 17 automated tests
npm run bench    # reproducible local synthetic benchmarks
```

> **Note:** Local benchmark results ([`docs/benchmarks.md`](docs/benchmarks.md)) measure the runnable showcase modules on local hardware using in-memory Postgres and synthetic data—they are not production user telemetry.

---

## System Architecture

![MarketDeck System Architecture](diagrams/system-architecture.svg)

For component boundaries, local-first sync semantics, and the 209-file test pyramid, see [**`docs/architecture.md`**](docs/architecture.md). Additional pipeline diagrams live in [**`diagrams/`**](diagrams/README.md).

---

## Technology Stack

- **Web:** Next.js 16 (App Router), React 19, TypeScript 5.9, Tailwind CSS v4, TradingView Lightweight Charts v5, `@dnd-kit`
- **Native:** SwiftUI & Swift Charts (iOS/iPadOS 18+, Sign in with Apple, XcodeGen); Kotlin & Jetpack Compose (Android, pre-release)
- **Backend & Data:** Next.js Route Handlers (`server-only`), Supabase Auth, PostgreSQL (`pg`, PL/pgSQL `private` schema, `24` core + `16` provider migrations)
- **Market & Financial Providers:** Finnhub REST API, Yahoo Finance historical charts (best-effort), Plaid Investments (Sandbox), SnapTrade SDK
- **Verification:** Node test runner (`tsx --test`), `@electric-sql/pglite`, Playwright + `@axe-core/playwright`, XCTest / XCUITest

---

## Product Scope: Implemented vs. Planned

| Capability | Status | Summary |
| :--- | :---: | :--- |
| **Markets Dashboard & Desk Mode** | **Production** | 1–4 chart layouts, SPY/QQQ/DIA bar, Arrange mode, 1D–MAX ranges, NY session calendar |
| **Distributed Quote Admission & Cache** | **Production** | PostgreSQL token-fenced leases, 50/min rolling budgets, 60s fresh / 24h LKG, hashed-IP limits |
| **Watchlists & Manual Stock Portfolio** | **Production** | Automatic Portfolio Holdings list + custom lists, tombstone LWW sync, valuation & cost basis |
| **Deterministic Ideas & Investor Profile** | **Production** | 7-step risk profile, 4-factor scoring, 5-benchmark context, prose-only guard, privacy controls |
| **Portfolio X-Ray & `BigInt` What-If** | **Production** | ETF constituent look-through, sector/fee attribution, 18-decimal hypothetical shock simulator |
| **News Intelligence & Close Briefings** | **Production** | 12-rule event classifier, 48h SHA-256 clustering, `/reports/close` briefings, inbox & push |
| **Offline Learn Library & Community** | **Production** | 46 bundled lessons, quizzes, 4 interactive exercises, trade posts, `@mentions`, profile privacy |
| **Plaid Brokerage Sync & History Backfill** | **Sandbox / Gated** | End-to-end Plaid Link, webhooks, CSV Smart Import, and history reconstruction; gated in Prod |
| **Native Android Client** | **Pre-Release** | Kotlin / Jetpack Compose client sharing the same backend; undergoing parity verification |
| **Conversational / LLM Explanations** | **Planned** | Prose-only provider interface and regex guard implemented; no external LLM enabled in Prod |
| **Broader Personal Finance (Banking/Debt)** | **Deferred** | Archived out of active scope to keep focus on equities, ETFs, and financial learning |

---

## Deep-Dive Documentation

| Resource | What You Will Find |
| :--- | :--- |
| [**`demo/README.md`**](demo/README.md) | 60-second, 5-minute (role-specific), and 15-minute guided tours + [synthetic API payloads](demo/synthetic-payloads.json) |
| [**`examples/README.md`**](examples/README.md) | 6 runnable modules (`TS` & `SQL`) + 1 educational excerpt, with exact omission & limitation notes |
| [**`docs/architecture.md`**](docs/architecture.md) | Multi-client topology, shared contracts/tokens, local-first sync with tombstones, and test pyramid |
| [**`docs/ai-pipeline.md`**](docs/ai-pipeline.md) | Deterministic scoring, prose-only LLM boundary, regex guardrail limitations, and news clustering |
| [**`docs/data-pipeline.md`**](docs/data-pipeline.md) | PostgreSQL leases & rolling budgets, HMAC cross-env admission, Portfolio X-Ray, and history replay |
| [**`docs/benchmarks.md`**](docs/benchmarks.md) | Reproducible local synthetic benchmarks, environment details, measured latency, and methodology limits |
| [**`docs/engineering-decisions.md`**](docs/engineering-decisions.md) | 7 Architectural Decision Records (Postgres vs. Redis, `BigInt` vs. float, PGlite vs. mocks, Supabase cutover) |
| [**`docs/security.md`**](docs/security.md) | AES-256-GCM AAD sealing, verified-TLS CA enforcement, HMAC duplicate-nonce review, and PII boundaries |
| [**`screenshots/README.md`**](screenshots/README.md) | Multi-platform hero, individual screen mockups, and `1280×640` GitHub social preview asset |

---

## Notice & Informational Disclaimer

- **Informational Purpose Only:** MarketDeck is an educational and informational display—not a brokerage, trading system, or source of personalized investment advice.
- **Proprietary-Use Notice (Draft for Owner Review):** Copyright © 2026 Karthick Sankar. All rights reserved. This repository is published solely for technical portfolio evaluation by recruiters, hiring managers, and engineering interviewers. No open-source license is granted; copying, redistribution, modification, or commercial use of these materials or code excerpts is not permitted without explicit written permission.
