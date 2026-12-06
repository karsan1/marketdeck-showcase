# Engineering Decisions & Trade-Offs (ADRs)

This document captures seven consequential architectural decisions made while building MarketDeck, including the alternatives considered, why each choice was made, and the trade-offs accepted.

---

## ADR-01: Deterministic Scoring + Prose-Only LLM Boundary vs. Direct LLM Recommendations

- **Context:** Financial dashboards increasingly wire user portfolios directly into LLMs to generate stock picks and commentary. In consumer finance, this introduces hallucinated metrics, non-deterministic suitability violations, PII transmission to third-party model APIs, and regulatory compliance risk.
- **Decision:** Keep candidate selection, risk-profile derivation, multi-factor scoring, benchmark context, and overlap penalties in a **100% deterministic, zero-I/O TypeScript engine** (`lib/recommendations/`). Isolate natural-language phrasing behind `RecommendationExplanationProvider`, which receives only `Object.freeze()`d `{ symbol, reasonCodes, scores }` (no PII, no holdings) and passes all output through a fail-closed `assertEducationalLanguage` compliance guard.
- **Trade-Offs Accepted:**
  - *Pro:* Fixed-clock snapshot replayability across 7 personas, zero LLM inference cost/latency, zero PII exposure, and provable suitability invariants.
  - *Con:* Explanations are template-based until a future conversational provider passes formal compliance and minimized-prompt review.

---

## ADR-02: PostgreSQL Token-Fenced Leases & Rolling Budgets vs. Redis / In-Memory Limiters

- **Context:** MarketDeck runs on serverless Next.js (Vercel) with a conservative Finnhub free-tier budget (`50` calls/minute). In-memory caches/limiters failed to coordinate across serverless instances; adding a separate Redis cluster introduced another billable service, credential surface, and failure mode.
- **Decision:** Implement distributed quote caching, `15`-second UUID-fenced fetch leases, `50/min` rolling provider budgets, and `120/min` hashed-IP ingress limits directly in PostgreSQL PL/pgSQL functions inside a locked-down `private` schema (`20261024153039_finnhub_rate_limiting.sql`). Never hold a DB connection across outbound HTTP calls.
- **Trade-Offs Accepted:**
  - *Pro:* Zero extra infrastructure; authoritative DB `clock_timestamp()` and `FOR UPDATE` row locks prevent race conditions; late/stalled workers cannot overwrite fresh quotes; full integration testing runs locally in `@electric-sql/pglite`.
  - *Con:* Higher per-check latency than local memory/Redis (~single-digit ms DB round-trip), acceptable at MarketDeck's 60-second polling cadence and 2,000-symbol cache cap.

---

## ADR-03: Per-Owner PostgreSQL Advisory Locks + Bounded Timeouts vs. Optimistic-Only Sync

- **Context:** Signed-in users sync settings, manual holdings, CSV imports, Plaid webhooks, and account deletion across Web, iPhone, and iPad. Optimistic concurrency alone risks partial writes racing with account deletion (`deletion_pending`) or interleaved import revisions.
- **Decision:** Route all owner-scoped writes through `productTransaction()` (`src/server/product/transaction.ts`), which acquires a transaction-scoped advisory lock (`pg_advisory_xact_lock(hashtextextended('marketdeck-product:' || owner, 0))`), sets bounded `statement_timeout`, `lock_timeout`, and `idle_in_transaction_session_timeout` (≤ `30s`), and checks `deletion_pending` before running domain work.
- **Trade-Offs Accepted:**
  - *Pro:* Eliminates per-user write races and guarantees account deletion cannot be undermined by an in-flight sync.
  - *Con:* Concurrent mutations for the *same* user serialize briefly; cross-user concurrency remains completely unblocked.

---

## ADR-04: Fixed-Point `BigInt` Decimal Arithmetic vs. IEEE-754 Floating Point

- **Context:** Portfolio history reconstruction, ledger replay, and What-If allocation simulations operate on share quantities, cost bases, and USD totals where IEEE-754 floating-point drift (`0.1 + 0.2 !== 0.3`) breaks cash-sweep parity checks and allocation totals.
- **Decision:** Implement fixed-point `BigInt` decimal primitives (`history-decimal.ts`, up to 18 decimal places) and keep PostgreSQL `NUMERIC` columns as strings across the `pg` driver boundary until explicitly validated.
- **Trade-Offs Accepted:**
  - *Pro:* Exact monetary/share arithmetic with deterministic half-up rounding and zero external decimal library bloat.
  - *Con:* Slightly more verbose arithmetic than native JS `number` operations.

---

## ADR-05: Shared Contracts, Golden Fixtures & Design Tokens vs. Per-Client Schemas

- **Context:** Maintaining feature parity across Next.js Web, SwiftUI iOS/iPadOS, and Jetpack Compose Android easily leads to subtle drift in valuation rounding, cache-key invalidation, market-session calendars, and visual freshness cues.
- **Decision:** Centralize `29` versioned contracts, `30` golden JSON fixtures, `shared/design-tokens.json`, `shared/listed-securities.v1.json`, `shared/investments/cash-registry.v1.json`, and `shared/market/us-equity-calendar.v1.json`, enforced in CI via `npm run check:shared`.
- **Trade-Offs Accepted:**
  - *Pro:* Web and iOS decode and verify against identical fixture payloads; design/token updates propagate deterministically.
  - *Con:* Schema changes require updating contracts and fixtures in lockstep before merging.

---

## ADR-06: Supabase Auth & Postgres Cutover + Retirement of Legacy Firebase Tooling

- **Context:** MarketDeck originally started with Firebase Auth/Firestore before expanding into relational financial ledgers, atomic PL/pgSQL rate-limiting leases, and transactional brokerage/history reconstruction.
- **Decision:** Cut over Production to Supabase Auth + PostgreSQL with fresh beta accounts, retire Firebase SDK dependencies and recovery/operator tooling (verified by `tests/firebase-recovery-retirement.integration.ts`), and retain only the minimal identity map needed for device-data recovery.
- **Trade-Offs Accepted:**
  - *Pro:* Single transactional SQL engine for user state, relational financial ledgers, and operational admission; clean dependency tree without dual-cloud SDK weight.
  - *Con:* Existing Firebase passwords/records were not silently migrated, requiring explicit fresh beta signup in Production.

---

## ADR-07: In-Memory `@electric-sql/pglite` Integration Testing vs. SQL Mocks

- **Context:** Mocking `pool.query()` hides SQL syntax errors, RLS/grant mistakes, PL/pgSQL locking semantics, and migration drift. Spinning up remote staging databases in every CI run is slow and brittle.
- **Decision:** Run `tests/*.integration.ts` against real PostgreSQL migrations and PL/pgSQL functions inside in-memory `@electric-sql/pglite` instances, alongside Playwright + `@axe-core/playwright` browser tests for UI/accessibility.
- **Trade-Offs Accepted:**
  - *Pro:* Fast, deterministic, zero-network verification of real SQL migrations, triggers, advisory locks, and schema invariants on every `npm run check`.
  - *Con:* Certain hosted-only features (such as TLS certificate verification and live Vercel edge headers) still require targeted staging acceptance checks.
