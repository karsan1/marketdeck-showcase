# System Architecture

MarketDeck is designed as a **multi-client, local-first financial intelligence platform** where Web, iOS/iPadOS, and Android share one versioned backend, one identity model, and one set of machine-verified domain contracts.

![MarketDeck System Architecture](../diagrams/system-architecture.svg)

---

## 1. Architectural Principles

1. **Local-First Responsiveness, Authoritative Server Sync:** Guest users require no account and run entirely against device-local storage (`localStorage` on web, `UserDefaults`/local caches on native). Signed-in users render cached state immediately, persist edits locally first, and synchronize through independently versioned Supabase endpoints with retry-on-reconnect.
2. **Contract-Driven Multi-Client Parity:** Every active domain (quotes, watchlists, portfolios, investor profiles, recommendations, insights, news intelligence, learning library, notification center, history imports) is defined under `shared/contracts/` (`29` contracts) and validated against `30` golden JSON fixtures across TypeScript, Swift, and Kotlin.
3. **Pure Domain Engines Separated from I/O:** High-risk financial math—portfolio valuation, ETF look-through X-Ray, `BigInt` What-If simulation, recommendation scoring, benchmark regime classification, news event clustering, and history reconstruction—lives in pure TypeScript modules with zero network, database, or UI dependencies.
4. **Fail-Closed Operational Boundaries:** Missing or misconfigured environment variables fail builds (`prebuild` / `predev`), coordination outages deny outbound provider calls while preserving last-known-good local data, and language/input guards reject malformed or non-compliant payloads.

---

## 2. Multi-Platform Client Topology

| Client | Stack | Scope & Status | Key Responsibilities |
| :--- | :--- | :--- | :--- |
| **Web** | Next.js 16 App Router, React 19, TypeScript 5.9, Tailwind CSS v4, Lightweight Charts v5, `@dnd-kit` | **Production** (`54` pages, `144` components, `33` hooks) | Responsive viewport-tiered layout (iPad-landscape-first, desktop, tablet, phone), Arrange mode drag-and-drop, offline Learn service worker, Web Push |
| **iOS / iPadOS** | SwiftUI, Swift Charts, Sign in with Apple, Supabase/Google SDKs, XcodeGen | **Production** (`110` Swift files, `26` XCTest unit/UI files) | iPhone single-chart & iPad multi-panel experience, native local learning reminders, Plaid Link native flow, shared fixture decoding |
| **Android** | Kotlin, Jetpack Compose, Gradle | **Pre-Release** (`64` Kotlin files) | Production-only builds targeting the same Supabase & API backend; undergoing feature-parity verification |

### Shared Design Tokens & Content Sync

A single `shared/design-tokens.json` (schema v2) defines dark/light palettes, semantic data-freshness colors (`dataCurrent`, `dataStale`, `dataManual`, `dataIncomplete`, `dataUnavailable`), spacing, typography, 44pt minimum touch targets, and breakpoint layout rules.

`npm run sync:shared` exports shared curriculum content, generates platform design tokens, and syncs the cash-classification registry. `npm run check:shared` runs in CI to fail builds if any client drifts from the shared source of truth.

---

## 3. Backend & API Surface

The Next.js App Router serves `114` route handlers organized into clear versioning and trust boundaries:

- **Public Market Routes (`/api/quotes`, `/api/search`, `/api/history`, `/api/stocks/[symbol]`, `/api/v1/*`, `/api/v2/*`):**
  - Validate strict ticker formats and batch limits (max `20` symbols per quote request).
  - Enforce hashed trusted-IP ingress rate limiting (`120` requests/min).
  - Return partial HTTP `200` responses when individual symbols fail, preserving successful symbols and communicating per-symbol eligibility via `nextRefreshAt`.
- **Authenticated User State Routes (`/api/user/*`, `/api/v1/user/*`, `/api/v2/user/*`):**
  - Accept Supabase session cookies (web) or Bearer JWTs (native clients). Invalid credentials **never** fall back to guest mode.
  - Split user state into independently versioned records (settings, learning progress, guided tours, price alerts, portfolios, investor profiles, research bookmarks, notification center) so writes in one domain cannot clobber another.
- **Investment & History Routes (`/api/investments/*`, `/api/v2/investments/*`, `/api/webhooks/investments/*`):**
  - Manage manual holdings, Plaid Sandbox connections, CSV Smart Import review/commit/undo, portfolio history reconstruction, and data-health diagnostics.
- **Community Routes (`/api/community/*`):**
  - Support trade/option posts, follows, `@mentions`, moderation, and profile privacy controls.
- **Internal Operational Routes (`/api/internal/*`):**
  - Scheduled daily sync worker (`vercel.json` cron at `0 12 * * *`), notification/close-report worker, and the HMAC-SHA256-signed `/api/internal/market-admission` endpoint.

---

## 4. Database & Synchronization Architecture

MarketDeck uses **Supabase Auth + PostgreSQL** (`24` core migrations + `16` additive provider migrations).

### Schema Separation
- **`public` schema:** Authenticated product state with owner-scoped access and explicit migration discipline.
- **`private` schema:** Server-only operational tables and PL/pgSQL functions (Finnhub quote cache, fetch leases, rolling provider budgets, ingress rate-limit buckets, encrypted brokerage credentials, history reconstruction chunks). Row-Level Security (RLS) is enabled with **zero** public policies, and all privileges are revoked from `PUBLIC`, `anon`, and `authenticated`.

### Concurrency & Offline-First Sync
1. **Per-Owner Advisory Locks:** Every financial, user-state, and import mutation executes inside `productTransaction()`, which acquires `pg_advisory_xact_lock(hashtextextended('marketdeck-product:' || owner, 0))`, enforces bounded `statement_timeout` / `lock_timeout` / `idle_in_transaction_session_timeout` (max `30s`), and rejects writes with `409 DELETION_PENDING` if account deletion is underway.
2. **Tombstone-Based Merge Semantics:**
   - **Portfolios:** Per-ticker Last-Write-Wins (LWW) using integer Unix milliseconds (server wins ties), retaining deletion tombstones so offline/stale devices cannot resurrect deleted holdings. Capped at `2,000` records per portfolio, with atomic allocation-total validation (`≤ 100%` within `1e-6` tolerance).
   - **Learning Progress:** Monotonic union merge for completed lessons alongside revision-aware quiz records.
   - **Settings:** Transactional patch merges scoped per account (`marketdeck.settings.v2.<uid>`).
3. **Environment Parity & Isolation:** MarketDeck runs two isolated environments—**Production** and **Sandbox**—using identical application code, separate Supabase projects, separate credentials, and separate feature flags. `predev` and `prebuild` scripts validate that development never accidentally targets production databases.

---

## 5. Testing & Verification Pyramid

MarketDeck's `npm run check` gate validates every layer without requiring live external API keys:

| Layer | Mechanism | Coverage |
| :--- | :--- | :--- |
| **Contract & Token Drift** | `npm run check:shared` | Verifies shared curriculum, design tokens, and cash registry are in sync |
| **Pure Domain Unit Tests** | `tsx --test tests/*.test.ts` | Recommendation scoring, persona snapshots, news intelligence, `BigInt` What-If, portfolio valuation, market calendar, validation |
| **PostgreSQL Integration Tests** | `@electric-sql/pglite` (in-memory Postgres) | Runs real SQL migrations, PL/pgSQL lease/budget functions, advisory locks, RLS/grant checks, and schema verification across `tests/*.integration.ts` |
| **Web UI & Accessibility** | Playwright + `@axe-core/playwright` | Responsive desktop/tablet/phone layouts, keyboard navigation, reduced motion, offline Learn, stale-data recovery, and accessibility audits |
| **Native iOS / iPadOS** | XCTest & XCUITest (`26` test suites) | Shared fixture decoding, sync/cache identities, watchlists, insights, community, data health, and history flows |
| **Static Verification** | `tsc --noEmit` + ESLint 9 | Strict TypeScript compilation (`tsconfig.json` & `tsconfig.build.json`) and lint rules |
