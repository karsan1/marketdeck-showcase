# Security & Privacy Model

MarketDeck handles authenticated user state, brokerage credentials (in Sandbox), and rate-limited third-party API keys. Security is enforced through **defense-in-depth boundaries** across transport, database, cryptography, request handling, and privacy controls.

---

## 1. Secret Isolation & Build-Time Environment Validation

- **Server-Only Enforcement:** Privileged modules import `"server-only"` so Next.js fails compilation if any server adapter (Supabase service-role client, Postgres pool, Finnhub key, credential encryption) is accidentally imported into a client bundle.
- **Deployment Tracing Exclusions:** `next.config.ts` disables `X-Powered-By` (`poweredByHeader: false`) and explicitly excludes local env files and migration artifacts from serverless bundles (`outputFileTracingExcludes: { '*': ['./.env*.local', './artifacts/migration/**/*'] }`).
- **Predev & Prebuild Gates:** `npm run predev` (`scripts/validate-development-env.ts`) rejects Production or mixed database/provider configurations during local development. `npm run prebuild` (`scripts/validate-app-env.ts`) rejects incomplete or mismatched Supabase/Auth selectors before building.

---

## 2. Cryptographic & Transport Controls

### AES-256-GCM Provider Credential Envelope Encryption
Located in `src/server/security/provider-credentials.ts` ([sanitized example](../examples/05-credential-envelope-encryption.ts)):
- Encrypts brokerage provider tokens (Plaid / SnapTrade) with **AES-256-GCM**, a fresh `12`-byte CSPRNG IV (`randomBytes(12)`), and a `16`-byte authentication tag stored as `v1.<iv>.<tag>.<ciphertext>`.
- **Strict AAD Binding:** Binds every ciphertext to `["marketdeck-provider", provider, owner, externalId, keyVersion]`, preventing cross-user, cross-provider, or cross-version ciphertext swapping.
- **Zero-Downtime Key Rotation:** Supports `INVESTMENT_CREDENTIAL_ENCRYPTION_KEY_VERSION` + `INVESTMENT_CREDENTIAL_ENCRYPTION_PREVIOUS_KEYS`, validating exact 32-byte base64 keys at startup and failing closed (`503 CREDENTIAL_CONFIG`) on misconfiguration.

### Verified-TLS Database Connections
Located in `lib/supabase/database-tls.ts`:
- Requires **exactly one** CA certificate source (`SUPABASE_DB_CA_BASE64` or `SUPABASE_DB_CA_PATH`), verifies strict base64 round-trip encoding, PEM framing, and parses the certificate with Node's `X509Certificate` before returning `{ rejectUnauthorized: true, ca }`.

### Domain-Separated HMAC-SHA256 Cross-Environment Proofs
Located in `lib/market-admission.ts` ([runnable example](../examples/04-hmac-cross-env-admission.ts)):
- Authenticates internal Sandbox-to-Production rate-limit reservation calls with `HMAC-SHA256(key, "marketdeck.finnhub-admission.v1\n<timestamp>.<nonce>.<body>")`.
- Enforces HTTPS-only origins without embedded credentials, `redirect: "error"`, `1,024`-byte body cap, `30`-second clock-skew window, UUID nonce syntax check, `timingSafeEqual` verification, and strict 2-key operation allowlisting (`reserve` or `cooldown` only).
- **Known Limitation (Duplicate-Nonce Window):** The stateless handler validates UUID nonce syntax and the `30`-second timestamp window, but does **not** persist seen nonces. A captured request could be replayed within that 30-second window (bounded in impact to consuming rate-limit permits or extending a provider cooldown; no user or financial data crosses this boundary). Full single-use replay protection requires a short-lived nonce deduplication store (`TTL ≥ 60s`).

---

## 3. Database & Authorization Boundaries

- **Private Schema Isolation:** Operational tables and PL/pgSQL functions live in `private` with `ENABLE ROW LEVEL SECURITY` and **zero** public policies. All grants are revoked from `PUBLIC`, `anon`, and `authenticated`, and functions are declared `SECURITY INVOKER SET search_path = ''` to prevent search-path hijacking.
- **Strict Auth Verification (No Guest Fallback):** Authenticated routes verify live Supabase session cookies or Bearer tokens (`verifiedProductSession`). Invalid or expired credentials return `401` and **never** fall back to guest payload parsing.
- **Per-Owner Advisory Locks & Deletion Gate:** `productTransaction()` ([sanitized example](../examples/06-owner-locked-transaction.ts)) acquires `pg_advisory_xact_lock` per canonical UUID owner, enforces bounded `statement_timeout` / `lock_timeout` / `idle_in_transaction_session_timeout` (≤ `30s`), and rejects mutations with `409 DELETION_PENDING` when account deletion is admitted.

---

## 4. API Ingress & Abuse Protection

| Control | Implementation |
| :--- | :--- |
| **Streaming Body Caps** | `readBoundedJson()` enforces strict byte limits (e.g., `256 KB` on recommendation/profile/portfolio writes, `1 KB` on internal admission) before JSON parsing |
| **Trusted-IP Extraction** | Uses `x-vercel-forwarded-for` only when `VERCEL === '1'` and validated by `net.isIP()`; otherwise routes to a shared `unknown` bucket to prevent `X-Forwarded-For` spoofing |
| **Hashed IP Storage** | Client IPs are HMAC-SHA256 hashed before hitting `private.market_request_limit` (`120` req/min, 10-min idle expiry) |
| **Private HTTP Caching** | Personalized endpoints return `Cache-Control: private, no-store` so CDNs/proxies never cache user portfolios or ideas |
| **Symbol & Input Validation** | Strict regex validation on tickers (`^[A-Z][A-Z0-9.-]{0,9}$`), batch caps (`≤ 20` symbols), portfolio record caps (`≤ 2,000`), finite non-negative numbers |

---

## 5. User Privacy & Data Minimization

- **Zero PII to AI or External Analytics:** No profile answers, holdings, dollar values, or UIDs are sent to any LLM or third-party AI service. Operational logs emit only sanitized event/category/duration/cache-hit metrics.
- **Minimal Investor Questionnaire:** Collects only coarse age range, horizon, risk response, liquidity, and preferences—never birth date, SSN/tax ID, income, net worth, or debt.
- **Granular Data Scrubbing & Account Deletion:**
  - `/insights/privacy` allows independently deleting investor profile answers, scrubbing manual position sizes (retaining timestamped deletion tombstones so offline devices cannot restore deleted values), or resetting Ideas.
  - Full account deletion requires recent Supabase reauthentication and removes the current Supabase account and synchronized records across all domains.
