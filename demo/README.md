# Guided Technical Walkthrough & Synthetic Payloads

Because the production MarketDeck application (`stocks-dashboard`) is private, this guide gives recruiters, hiring managers, and engineering interviewers a structured path to evaluate the system in **60 seconds**, **5 minutes**, or **15–20 minutes**, accompanied by realistic **100% synthetic JSON contract payloads** in [`synthetic-payloads.json`](synthetic-payloads.json).

---

## 60-Second Executive Scan

1. Read the **60-Second Overview** and **Implemented vs. Planned** table in [`README.md`](../README.md).
2. Glance at the three synthetic product visuals in [`screenshots/`](../screenshots/) and the system diagram in [`diagrams/system-architecture.svg`](../diagrams/system-architecture.svg).

---

## 5-Minute Role-Specific Tour

- **Software Engineer II / Backend:**
  1. Read [`docs/data-pipeline.md`](../docs/data-pipeline.md) and [`diagrams/data-and-rate-limiting-pipeline.svg`](../diagrams/data-and-rate-limiting-pipeline.svg).
  2. Inspect [`examples/03-distributed-quote-admission.sql`](../examples/03-distributed-quote-admission.sql) (PostgreSQL token-fenced leases & rolling budgets) and [`examples/06-owner-locked-transaction.ts`](../examples/06-owner-locked-transaction.ts) (per-owner advisory locks).
- **AI Engineer / Applied ML:**
  1. Read [`docs/ai-pipeline.md`](../docs/ai-pipeline.md) and [`diagrams/intelligence-and-guardrails.svg`](../diagrams/intelligence-and-guardrails.svg).
  2. Inspect [`examples/01-explanation-guardrail.ts`](../examples/01-explanation-guardrail.ts) (prose-only LLM boundary & fail-closed compliance guard) and [`examples/02-news-intelligence-engine.ts`](../examples/02-news-intelligence-engine.ts) (12-rule corporate-event classifier & 48-hour SHA-256 clusterer).
- **Forward Deployed Engineer / Systems & Security:**
  1. Read [`docs/engineering-decisions.md`](../docs/engineering-decisions.md) and [`docs/security.md`](../docs/security.md).
  2. Inspect [`examples/04-hmac-cross-env-admission.ts`](../examples/04-hmac-cross-env-admission.ts) (HMAC-SHA256 cross-env admission) and [`examples/05-credential-envelope-encryption.ts`](../examples/05-credential-envelope-encryption.ts) (AES-256-GCM AAD credential sealing).

---

## 15–20 Minute Deep Dive

1. Review the cross-platform architecture and PGlite / Playwright / XCTest verification strategy in [`docs/architecture.md`](../docs/architecture.md).
2. Compare the synthetic API contracts in [`demo/synthetic-payloads.json`](synthetic-payloads.json) against the engine implementations in [`examples/`](../examples/).
3. Review the seven Architectural Decision Records in [`docs/engineering-decisions.md`](../docs/engineering-decisions.md) for trade-off reasoning across concurrency, cryptography, decimal math, and compliance boundaries.
