# MarketDeck — Technical Showcase

**A multi-platform, local-first stock-market intelligence and portfolio analytics system** spanning Next.js (Web), SwiftUI (iOS/iPadOS 18+), and Kotlin/Jetpack Compose (Android, pre-release), backed by Supabase Auth/Postgres and deterministic decision/news intelligence pipelines.

> **Repository Purpose:** This public repository is a curated engineering showcase of the private **MarketDeck** (`stocks-dashboard`) application. It documents the actual implemented architecture, data pipelines, security boundaries, trade-offs, and sanitized code samples without exposing private credentials, user data, proprietary business configurations, or internal Git history.
>
> **Informational Disclaimer:** MarketDeck is an informational and educational platform—not a brokerage, trading system, or source of personalized investment advice.

---

## 60-Second Overview

| Dimension | Implemented Reality |
| :--- | :--- |
| **Clients** | Next.js 16 / React 19 / TypeScript 5.9 Web (`54` pages, `144` components), native SwiftUI iOS/iPadOS 18+ (`110` Swift files), native Jetpack Compose Android (`64` Kotlin files, pre-release) |
| **Backend & Data** | `114` Next.js App Router API routes (`v1`/`v2`/internal), Supabase Auth + PostgreSQL (`24` core migrations, `16` provider migrations), verified-TLS connection pooling |
| **Shared Platform Layer** | `29` versioned cross-client contracts, `30` golden test fixtures, unified design tokens (`shared/design-tokens.json`), CI drift verification (`npm run check:shared`) |
| **Market Data & Rate Limiting** | Finnhub REST + Yahoo Finance historical; PostgreSQL token-fenced `15s` fetch leases, atomic `50/min` rolling provider budgets (`40` quotes / `10` details), `60s` shared cache / `24h` LKG retention, HMAC-SHA256 cross-env admission |
| **Intelligence & Guardrails** | Pure deterministic multi-factor recommendation engine, prose-only LLM-ready explanation boundary (`RecommendationExplanationProvider`), fail-closed compliance language guard, deterministic 12-rule news event clustering |
| **Portfolio & Financial Math** | ETF Look-Through / Portfolio X-Ray, fixed-point `BigInt` What-If simulator (18-decimal precision), deterministic history reconstruction, Plaid Sandbox & CSV Smart Import |
| **Automated Verification** | `209` TypeScript/JS test files (unit, in-memory PGlite Postgres integration, Playwright UI + `axe-core` accessibility) + `26` iOS XCTest unit & UI suites |

---

## Product Visuals (Synthetic Showcase Data)

*All visuals below are rendered with MarketDeck's real dark-mode design tokens (`#080A0E` / `#0D1016` / `#74C69D` / `#93C5FD`) and **100% synthetic data**—no real user accounts or personal financial records are depicted.*

| Markets Overview & Desk Mode | Portfolio X-Ray & Fixed-Point What-If | Insights & News Intelligence |
| :---: | :---: | :---: |
| ![Markets Desk Mode](screenshots/markets-dashboard-desk.svg) | ![Portfolio X-Ray and What-If](screenshots/portfolio-xray-and-what-if.svg) | ![Insights and News Intelligence](screenshots/insights-and-news-intelligence.svg) |

---

## System Architecture

![MarketDeck System Architecture](diagrams/system-architecture.svg)

```mermaid
flowchart LR
  subgraph Clients["Multi-Platform Clients (Shared Contracts & Design Tokens)"]
    Web["Next.js 16 Web<br/>React 19 · Lightweight Charts · dnd-kit"]
    iOS["iOS / iPadOS 18+<br/>SwiftUI · Swift Charts"]
    Android["Android (Pre-Release)<br/>Kotlin · Jetpack Compose"]
  end

  subgraph Edge["API & Auth Boundary (Next.js App Router)"]
    Proxy["Session Proxy &<br/>Bearer/Cookie Auth"]
    PublicAPI["Versioned APIs<br/>/api/v1/* · /api/v2/*"]
    InternalAPI["Internal Workers &<br/>HMAC Admission API"]
  end

  subgraph Core["Domain & Intelligence Engines (Pure TS)"]
    Rec["Deterministic Recommendation<br/>& Benchmark Context Engine"]
    Guard["Prose-Only Explanation Boundary<br/>+ Fail-Closed Language Guard"]
    News["News Intelligence<br/>Classifier & 48h Clusterer"]
    Port["Portfolio X-Ray, BigInt What-If<br/>& History Reconstruction"]
  end

  subgraph Data["Persistence & External Providers"]
    PG[("Supabase Postgres<br/>Owner Locks · RLS · Private Schema")]
    Market["Finnhub REST &<br/>Yahoo Historical"]
    Broker["Plaid (Sandbox) &<br/>CSV Smart Import"]
  end

  Clients --> Proxy --> PublicAPI
  PublicAPI --> Core
  InternalAPI --> PG
  Core --> PG
  PublicAPI --> Market
  InternalAPI --> Broker
```

---

## Documentation Navigation (15–20 Minute Deep Dive)

| Document | Focus Area | Best For |
| :--- | :--- | :--- |
| [**Architecture Overview**](docs/architecture.md) | Multi-client topology, shared contracts, local-first sync with tombstones, API versioning, and testing pyramid | SWE II, FDE, System Design |
| [**AI & Intelligence Pipeline**](docs/ai-pipeline.md) | Why candidate scoring is deterministic, the LLM-ready prose-only boundary, fail-closed compliance guard, and news event clustering | AI Engineer, Applied ML, FDE |
| [**Data & Rate-Limiting Pipeline**](docs/data-pipeline.md) | PostgreSQL token-fenced leases, atomic rolling budgets, HMAC cross-env admission, Portfolio X-Ray, and history reconstruction | SWE II, Backend, Data Systems |
| [**Engineering Decisions (ADRs)**](docs/engineering-decisions.md) | 7 architectural trade-offs (Postgres leases vs. Redis, `BigInt` math vs. floats, PGlite vs. mocks, Supabase cutover) | Hiring Managers, Staff Reviewers |
| [**Security & Privacy Model**](docs/security.md) | AES-256-GCM AAD credential sealing, verified-TLS CA enforcement, owner advisory locks, private schema isolation, and PII boundaries | Security Review, SWE II, FDE |
| [**Sanitized Code Examples**](examples/README.md) | 6 representative, self-contained source excerpts with explicit omission notes | Code Review & Interviews |
| [**Architecture Diagrams**](diagrams/README.md) | High-resolution system, data-pipeline, and intelligence-guardrail diagrams | Visual Walkthrough |
| [**Guided Demo & Synthetic Payloads**](demo/README.md) | Structured 3-minute / 15-minute reviewer tour and synthetic API response contracts | Recruiters & Interviewers |

---

## Key Engineering Highlights

1. **Zero-Redis Distributed Rate Limiting & Token-Fenced Leases in PostgreSQL:** Replaced fragile in-memory caches with atomic PL/pgSQL functions (`private.market_reserve`, `private.market_claim_quote`, `private.market_finish_quote`) that enforce `15s` token-fenced fetch leases, `50/min` rolling provider budgets (`40` quotes / `10` details), `30/sec` burst caps, and `120/min` hashed trusted-IP ingress limits—without holding a DB connection during outbound HTTP calls. ([Code sample](examples/03-distributed-quote-admission.sql))
2. **AI-Safe Explanation Boundary & Fail-Closed Compliance Guard:** Rather than letting an LLM select or score financial securities, MarketDeck isolates candidate selection and multi-factor scoring in a pure TypeScript domain engine. A `RecommendationExplanationProvider` interface receives only `Object.freeze()`d symbol/reason-code/score factors (zero PII, zero holdings) and passes every output string through a fail-closed `assertEducationalLanguage` guard. ([Code sample](examples/01-explanation-guardrail.ts))
3. **Deterministic News Intelligence & 48-Hour Event Clustering:** Normalizes raw headlines, strips tracking parameters, classifies corporate events across 12 regex rule classes (guidance changes, M&A, earnings, SEC filings, FDA/regulatory, buybacks, leadership), demotes rumor/commentary headlines, clusters duplicates over a 48-hour window with stable SHA-256 IDs, and ranks briefings by `0.65 * importance + 0.25 * relevance + 0.10 * freshness`. ([Code sample](examples/02-news-intelligence-engine.ts))
4. **Defense-in-Depth Financial Security:** Encrypts brokerage provider tokens with AES-256-GCM bound to `[provider, owner, externalId, keyVersion]` AAD with multi-version key rotation ([code sample](examples/05-credential-envelope-encryption.ts)), serializes per-owner financial mutations via `pg_advisory_xact_lock` with bounded statement/lock/idle timeouts ([code sample](examples/06-owner-locked-transaction.ts)), and authenticates cross-environment admission with domain-separated HMAC-SHA256 proofs ([code sample](examples/04-hmac-cross-env-admission.ts)).
5. **Cross-Platform Contract & Fixture Parity:** Web, iOS, and Android share `29` versioned contracts, `30` JSON test fixtures, and a single design-token source of truth checked in CI (`npm run check:shared`), plus `209` TS/JS test files powered by in-memory `@electric-sql/pglite` Postgres and Playwright + `axe-core` accessibility verification.

---

## Implemented vs. Planned Functionality

MarketDeck explicitly distinguishes shipped production functionality from gated/sandbox capabilities and deferred future work:

| Capability | Status | Details |
| :--- | :---: | :--- |
| **Markets Dashboard & Desk Mode** | **Implemented (Prod)** | 1–4 chart layouts, SPY/QQQ/DIA top bar, TradingView Lightweight Charts (Web) / Swift Charts (iOS), `@dnd-kit` Arrange mode, 1D/1M/6M/YTD/MAX ranges, NY market session status |
| **Distributed Quote Admission & Caching** | **Implemented (Prod)** | PostgreSQL token-fenced leases, 50/min rolling budgets, 60s fresh / 24h LKG cache, hashed trusted-IP ingress limits, signed cross-env admission |
| **Watchlists & Manual Stock Portfolio** | **Implemented (Prod)** | Automatic Portfolio Holdings list + up to 10 custom lists, local-first storage, tombstone-based LWW sync, allocation/gain valuation, cost basis |
| **Deterministic Recommendations & Investor Profile** | **Implemented (Prod)** | 7-step risk questionnaire, 4-factor scoring engine, 5-benchmark market context (SPY/QQQ/IWM/VXUS/BND), prose-only explanation guard, privacy reset/scrubbing |
| **Portfolio X-Ray, ETF Analysis & What-If Simulator** | **Implemented (Prod)** | ETF constituent look-through, sector/underlying aggregation, expense-ratio estimates, fixed-point `BigInt` contribution & shock simulator |
| **News Intelligence & After-the-Bell Briefings** | **Implemented (Prod)** | 12-category event classifier, evidence grading, 48h clustering, `/reports/close` market-close briefings, inbox & opt-in push/native notifications |
| **Offline-Capable Learn Library** | **Implemented (Prod)** | 46 bundled lessons, independent paths/bookmarks, revision-aware quizzes, 4 fictional interactive practice exercises |
| **Community Trades & Profile Privacy** | **Implemented (Prod)** | Trade/option posts, follows, `@mentions`, moderation, privacy controls, and push/in-app notification delivery |
| **Brokerage Linking (Plaid) & History Backfill** | **Sandbox / Gated** | Implemented end-to-end (Plaid Link, webhooks, CSV Smart Import, deterministic history reconstruction, durable worker jobs); brokerage stays disabled in Production while Plaid Sandbox acceptance completes |
| **Native Android Client (Jetpack Compose)** | **Pre-Release** | Implemented under `android/` (`64` Kotlin files) targeting the shared backend; undergoing parity verification before public release |
| **Conversational / LLM Explanation Provider** | **Planned (Interface Ready)** | `RecommendationExplanationProvider` contract and fail-closed language guard are implemented; no external LLM API is enabled in production |
| **Broader Personal Finance (Banking, Debt, Bills, Retirement)** | **Deferred** | Explicitly archived out of active scope so development stays focused on equities, ETFs, portfolio intelligence, and financial learning |

---

## Technology Stack

- **Web Frontend:** Next.js 16 (App Router), React 19, TypeScript 5.9, Tailwind CSS v4, TradingView Lightweight Charts v5, `@dnd-kit`
- **Native Clients:** SwiftUI & Swift Charts (iOS/iPadOS 18+, Sign in with Apple, XcodeGen), Kotlin & Jetpack Compose (Android, pre-release)
- **Backend & Database:** Next.js Route Handlers (`server-only`), Supabase Auth (`@supabase/ssr`, `@supabase/supabase-js`), PostgreSQL (`pg`, verified TLS CA), PL/pgSQL private schema functions, Vercel Cron
- **Market & Financial Providers:** Finnhub REST API, Yahoo Finance historical charts (best-effort), Plaid Investments (Sandbox), SnapTrade SDK
- **Testing & Quality:** Node built-in test runner (`tsx --test`), `@electric-sql/pglite` (in-memory Postgres), Playwright, `@axe-core/playwright`, XCTest / XCUITest, ESLint 9

---

## What Is Private vs. Public

- **Public in this showcase:** Architecture documentation, ADRs, security model, synthetic UI visuals, architecture diagrams, synthetic JSON payloads, and 6 sanitized source-code excerpts.
- **Kept private in `stocks-dashboard`:** Full application source code, production/staging `.env` files and secrets, Supabase project identifiers and CA certificates, database dumps, personal financial/account data, internal release artifacts, and repository Git history.
