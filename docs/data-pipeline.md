# Data & Rate-Limiting Pipeline

MarketDeck operates across serverless Next.js instances and native mobile clients while consuming strict free/rate-limited market-data APIs (Finnhub) and handling sensitive portfolio valuation, ETF look-through, and brokerage history reconstruction. This document details how data flows safely from external providers to clients.

![MarketDeck Data and Rate-Limiting Pipeline](../diagrams/data-and-rate-limiting-pipeline.svg)

---

## 1. Distributed Quote Caching & Rate Limiting in PostgreSQL

Earlier iterations used 15-second client polling and per-process in-memory caches, which caused redundant calls and aggregate overspending across horizontally scaled Vercel serverless instances. MarketDeck replaced this with a **zero-Redis, PostgreSQL-coordinated admission and caching layer** (`supabase/provider-migrations/20261024153039_finnhub_rate_limiting.sql` + `lib/market-store.ts`).

### Core Guarantees

1. **Client-Side Quote Coordinator (`lib/quote-coordinator.ts`):**
   - Browser and native views share a single quote coordinator across Markets and Portfolio screens.
   - Market views poll at `60` seconds; stock portfolio valuation refreshes at `5` minutes.
   - Display subscriptions take priority within the `20`-symbol batch admission cap. Larger portfolios page through bounded quote groups while retaining previously cached prices.
2. **PostgreSQL Token-Fenced Leases (`private.market_claim_quote` & `market_finish_quote`):**
   - Cache entries live in `private.market_quote_cache` with a strict **`2,000`-symbol capacity** per provider-key scope (SHA-256 hash of the API key), **`60`-second freshness TTL**, and **`24`-hour last-known-good (LKG) retention**.
   - When a symbol is stale, a worker acquires an atomic **`15`-second UUID-fenced lease** (`lease_token` + `lease_until`).
   - Cold waiters for an already-leased symbol wait up to `8` seconds for the lease holder to finish, then fall back to LKG or explicit unavailability—preventing cache stampedes.
   - Completion (`market_finish_quote`) checks `WHERE lease_token = p_token AND lease_until > now`. Stalled or late workers are fenced off and **cannot overwrite** newer quotes.
   - **No database connection is ever held during outbound HTTP calls.**
3. **Atomic Rolling-Window Provider Budgets (`private.market_reserve`):**
   - Uses authoritative PostgreSQL `clock_timestamp()` and `SELECT ... FOR UPDATE` row locks on `private.market_provider_budget`.
   - Enforces a default key-wide budget of **`50` calls/minute** split into **`40` quotes** and **`10` search/details** (reserving detail capacity even under smaller configured budgets), plus a **`30` starts/second** burst ceiling.
   - Provider `HTTP 429` responses publish a shared `blocked_until` cooldown across all instances and never trigger immediate retries.
   - Cache hits and coalesced waiters consume zero budget; coordination outages fail closed on outbound calls while preserving local/LKG quotes.
4. **Hashed Trusted-IP Ingress Throttling (`private.market_ingress`):**
   - Public market endpoints share a **`120` requests/minute** rolling limit per HMAC-hashed client IP.
   - On Vercel (`VERCEL === '1'`), only edge-sanitized `x-vercel-forwarded-for` is trusted; on non-Vercel hosts, clients fall into a shared `unknown` bucket rather than trusting spoofable `X-Forwarded-For` headers. Idle buckets expire after `10` minutes and are purged in bounded batches of `128`.
5. **Cross-Environment Signed Admission Proxy (`lib/market-admission.ts`):**
   - Because Staging/Sandbox and Production share a Finnhub key allowance, Sandbox reserves provider permits and publishes 429 cooldowns through Production's `/api/internal/market-admission` endpoint using **domain-separated HMAC-SHA256 proofs** (`marketdeck.finnhub-admission.v1`), a `30`-second replay window, UUID nonces, `timingSafeEqual`, and a `3`-second timeout.
   - Only `reserve` and `cooldown` operations cross this boundary—**never** prices, user identities, accounts, or database credentials.

See [examples/03-distributed-quote-admission.sql](../examples/03-distributed-quote-admission.sql) and [examples/04-hmac-cross-env-admission.ts](../examples/04-hmac-cross-env-admission.ts).

---

## 2. Historical Charting & Session Awareness

| Range | Source | Caching & Bounds |
| :--- | :--- | :--- |
| **1D (Market Open)** | Live Finnhub quote samples | Stored locally under `marketdeck.history.v1`, capped at `500` points/symbol, reset when the New York trading date changes |
| **1D (After Hours / Closed)** | Yahoo Finance 5-minute intraday history (best-effort) | Server-cached for `5` minutes; preserves last loaded series on upstream failure |
| **1M, 6M, YTD** | Yahoo Finance split-adjusted daily prices (`/api/history`) | Server-cached for `6` hours; no browser-side API key required |
| **MAX** | Recent daily detail + compact quarterly long-term series | Keeps multi-decade charts smooth on iPad/iPhone memory budgets |

Session states (*Pre-market*, *Regular*, *After-hours*, *Closed*) are computed in New York time using shared market-calendar artifacts (`shared/market/us-equity-calendar.v1.json` and `us-equity-history-closures.v1.json`) verified across Web and iOS.

---

## 3. Portfolio X-Ray & ETF Look-Through

Located in `lib/portfolio-xray.ts` and `lib/portfolio-look-through.ts`, MarketDeck decomposes a user's mixed equity + ETF portfolio into underlying company and sector exposures:

- **Currency Isolation:** Groups holdings strictly by ISO-4217 3-letter currency code; unknown currencies are counted explicitly rather than coerced.
- **Cash & Short Filtering:** Classifies cash/money-market equivalents via the synced `shared/investments/cash-registry.v1.json` registry and excludes short/negative positions from look-through denominators.
- **ETF Constituent Look-Through:** For non-leveraged ETFs with validated constituent weights (`sum ≤ 1.005`), allocates `holdingValue * constituentWeight` to each underlying stock and aggregates both direct + through-fund exposures.
- **Sector & Fee Attribution:** Aggregates normalized sectors (separating `unclassifiedValue`), calculates `knownUnderlyingFraction`, estimates annual fund expense (`holdingValue * expenseRatio`), and surfaces `stale` and `holdingsAsOf` timestamps honestly.

---

## 4. Fixed-Point `BigInt` What-If Simulation

Located in `src/server/what-if/engine.ts`, the hypothetical scenario engine models new-money contributions, price shocks (`-100%` to `+100%` across `all`, `largest`, or `selected` holdings), and target-allocation gaps:

- **Zero Floating-Point Drift:** Converts validated decimal strings (up to 18 decimal places) into fixed-point `BigInt` units before performing additions, percentage shocks, and half-up rounding—eliminating IEEE-754 rounding artifacts.
- **Explicit Residual Handling:** If reported account total exceeds the sum of listed holdings, the difference is preserved as `Other account value (not classified)` and held unchanged rather than falsely assumed to be cash.
- **Pure & Side-Effect Free:** Never reads/writes portfolios, never calls market providers, and fails gracefully with explicit `unavailableReasons` on incomplete, stale, or short/leveraged snapshots.

---

## 5. Brokerage Sync, CSV Smart Import & History Reconstruction (Sandbox / Gated)

Implemented end-to-end across `src/server/investments/` and gated in Production while Plaid Sandbox acceptance completes:

1. **Multi-Source Ingestion:** Supports Plaid Investments Link + webhooks, reviewed broker-specific CSV Smart Import profiles (with preview, commit, and Undo), and manual holdings.
2. **Deterministic History Reconstruction (`history-reconstruction.ts` & `history-engine.ts`):**
   - Canonicalizes fund contributions and provider cash sweeps (requiring exact dollar parity and non-conflicting anchors).
   - Computes key-sorted SHA-256 reproducibility fingerprints over JSONB inputs so persisted round-trips remain deterministic.
   - Uses conservative segment-granularity invalidation (`invalidateHistoryRange`) when historical inputs change, bumping `input_revision` atomically under `lockProductOwner`.
   - Processes long-running reconstruction jobs via durable background worker passes (`npm run dev:investments:worker` locally; daily cron `/api/internal/investments/sync` in hosted environments).
3. **Data Health Diagnostics (`lib/data-health.ts`):** Surfaces stale connections, unvalued positions, missing cost basis, and actionable recovery guidance consistently across Web and iOS.
