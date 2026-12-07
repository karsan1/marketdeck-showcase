# Synthetic Showcase Benchmarks

This document records **reproducible local benchmarks** executed against the runnable modules in [`examples/`](../examples/) via [`benchmarks/run-benchmarks.ts`](../benchmarks/run-benchmarks.ts).

> **Important Distinction:** These are **local synthetic showcase measurements**, not production telemetry or live user statistics. Database benchmarks run in-process against WebAssembly PostgreSQL (`@electric-sql/pglite`), which excludes network RTT, TLS handshakes, and multi-tenant connection-pool contention present in hosted Supabase Postgres.

---

## Reproducing Locally

```bash
npm install
npm run bench
```

## Reference Environment

| Property | Value |
| :--- | :--- |
| **Runtime** | Node.js `v24.19.0` (`tsx`) |
| **OS / Arch** | `darwin arm64` |
| **CPU** | Apple M3 Pro (11 cores) |
| **PostgreSQL Engine** | `@electric-sql/pglite` (in-memory WASM Postgres) |

---

## Measured Results (Synthetic)

| Benchmark | Workload | Mean (ms) | p50 (ms) | p95 (ms) | Throughput / Outcome |
| :--- | :--- | ---: | ---: | ---: | :--- |
| **Quote Cache Hit** (`market_claim_quote`) | 300 fresh-hit SQL calls | `0.240` | `0.204` | `0.520` | `4,168 ops/sec` |
| **50-Way Lease Coalescing** (`market_claim_quote`) | 50 concurrent callers on 1 cold symbol | — | — | — | `1` lease winner, `49` coalesced (`98.0%` upstream reduction) in `9.993 ms` total |
| **Hashed-IP Ingress Limit** (`market_ingress`) | 200 rolling-window checks (10 client hashes) | `0.209` | `0.181` | `0.322` | `4,780 ops/sec` |
| **News Intelligence Pipeline** (`normalize` → `cluster` → `rank`) | 250 raw articles → 25 clustered events (50 runs) | `2.365` | `2.110` | `3.036` | `423 batches/sec` |
| **Fixed-Point `BigInt` What-If** (`simulateContributionAndShock`) | 50-position portfolio + shock (1,000 runs) | `0.060` | `0.056` | `0.072` | `16,671 sims/sec` |
| **AES-256-GCM Credential Round-Trip** (`seal` + `open`) | 12-byte IV + AAD binding (1,000 runs) | `0.026` | `0.025` | `0.033` | `38,122 ops/sec` |

---

## Methodology & Limitations

1. **In-Memory Postgres vs. Hosted Network Latency:** `@electric-sql/pglite` executes the exact PL/pgSQL functions from [`examples/03-distributed-quote-admission.sql`](../examples/03-distributed-quote-admission.sql), verifying algorithmic overhead and lease coalescing semantics, but hosted Supabase adds region-dependent network latency (typically single-digit to low-double-digit milliseconds per round-trip) and true multi-connection lock contention.
2. **Single-Process Concurrency:** The 50-way coalescing test uses `Promise.all` against PGlite's serialized execution queue; in production, PostgreSQL `SELECT ... FOR UPDATE` row locks serialize concurrent serverless instances with the same `1`-winner invariant.
3. **Synthetic Input Distribution:** News headlines and portfolio positions are deterministically generated. Real-world article length variance and larger symbol universes may shift clustering latency slightly, though batch sizes remain bounded at `250` candidates.
4. **No External API Calls:** Benchmarks intentionally exclude Finnhub, Yahoo Finance, and Plaid HTTP latency so results are deterministic and reproducible offline.
