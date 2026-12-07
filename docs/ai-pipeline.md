# AI & Intelligence Pipeline

MarketDeck takes a **determinism-first, guardrails-first** approach to financial intelligence. Rather than wiring an unguarded Large Language Model (LLM) directly to user portfolios and market data—where hallucinations, non-deterministic suitability drift, PII leakage, and regulatory risks are unacceptable—MarketDeck separates **decisioning** from **explanation** and builds auditable, testable pipelines at every stage.

> **Transparency Note:** No external LLM API or paid AI provider is enabled in production today. All candidate selection, multi-factor scoring, benchmark regime classification, and news event clustering are **100% deterministic**. The prose-only explanation interface (`RecommendationExplanationProvider`) and fail-closed compliance language guard (`assertEducationalLanguage`) are implemented and tested so a future conversational/LLM explanation layer can be attached safely without ever touching selection, scores, or user PII.

![Intelligence and Guardrails Pipeline](../diagrams/intelligence-and-guardrails.svg)

---

## 1. Deterministic Educational Recommendation Engine

Located in `lib/recommendations/`, `generateRecommendations(profile, portfolio, options)` is a pure TypeScript domain engine with **zero I/O, zero LLM calls, and fixed-clock replayability**.

### End-to-End Processing Stages

```mermaid
flowchart TD
  A["Validated Inputs<br/>InvestorProfileV1 + PortfolioV1 + MarketContext"] --> B["Authoritative Re-Derivation<br/>Recompute 6 risk factors & completeness<br/>(Never trust client-supplied scores)"]
  B --> C{"Profile Complete?"}
  C -- No --> C1["Return HTTP 200<br/>state: 'profile-required'<br/>+ explicit missing fields"]
  C -- Yes --> D["Portfolio Exposure Analysis<br/>Normalize allocations / market values<br/>Detect sector, style & geography concentration"]
  D --> E["Hard Suitability Filters<br/>Short horizon / liquidity → Risk Band 1 only<br/>Defensive profiles → Risk Bands 1–2 only"]
  E --> F["4-Factor Weighted Scoring<br/>User Fit (45%) · Diversification (30%)<br/>Market Context (15% or 0%) · Suitability (10% / 25%)<br/>minus Overlap Penalty"]
  F --> G["Explanation Boundary<br/>RecommendationExplanationProvider<br/>receives ONLY frozen symbol, reasonCodes & scores"]
  G --> H["Fail-Closed Language Guard<br/>assertEducationalLanguage()<br/>Blocks guarantees & buy-timing claims"]
  H --> I["Private/No-Store Response<br/>+ Audit Metadata & Content-Hash Cache Key"]
```

### Multi-Factor Scoring Model

1. **Authoritative Risk Re-Derivation (`risk-profile.ts`):**
   - The 7-step investor questionnaire captures goal, time horizon (30%), behavioral response to a 20% loss (30%), liquidity needs (20%), coarse age band (10%), security preference (5%), and diversification preference (5%).
   - The server always recomputes the integer risk score and label (*Conservative*, *Moderate*, *Moderate Growth*, *Growth*, *Aggressive Growth*) from raw answers—never accepting a client-supplied score.
2. **Hard Eligibility Guardrails (Pre-Scoring):**
   - Short horizons or likely liquidity needs restrict candidates to **relative-risk-band 1 fixed income**.
   - Other defensive profiles restrict candidates to **bands 1–2**.
   - No artificial quotas force unsuitable candidates into results; fewer than 5 ideas are returned if fewer distinct mandates qualify.
3. **Weighted Component Scores (`scoring.ts`):**
   - **Fresh Market Context Available:** `userFit` (`45%`) + `diversificationBenefit` (`30%`) + `marketContext` (`15%`) + `qualitySuitability` (`10%`) − `overlapPenalty`.
   - **Market Context Unavailable or Stale:** `userFit` (`45%`) + `diversificationBenefit` (`30%`) + `qualitySuitability` (`25%`) − `overlapPenalty`.
   - **Anti-Concentration Cap:** Positive benchmark momentum is capped at neutral (`50`) whenever a candidate overlaps existing holdings, adds to a concentrated sector/style, or has `userFit < 40`.
   - **Curated Static Universe:** `98` reviewed securities (`40` ETFs + `58` established U.S. equities) with explicit `universeVersion`, `engineVersion`, and `metadataAsOf` provenance.
4. **Global Benchmark Regime Context (`market-context.ts`):**
   - Evaluates 5 broad proxies (`SPY`, `QQQ`, `IWM`, `VXUS`, `BND`) from daily split-adjusted history (requiring `≥ 61` observations and rejecting gaps `> 7` calendar days).
   - Computes 20/60-day returns, 50/200-day simple moving averages, 60-day annualized log-return realized volatility, and 60-day relative strength vs. `SPY`.
   - Classifies trend (`1%` deadband), momentum (`±3%` thresholds), and volatility (`> 25%` equity / `> 10%` bonds). History older than `5` calendar days is flagged `stale: true` and **never** adjusts rankings.
   - Deduplicates concurrent refreshes per process and caches globally for `6` hours; personal recommendation caches are bounded to `128` entries (`5`-minute TTL) keyed by content hash and invalidated immediately on profile/portfolio edits or account deletion.

---

## 2. Prose-Only LLM Boundary & Fail-Closed Compliance Guard

To prepare for optional natural-language explanations without sacrificing safety, MarketDeck enforces a strict architectural boundary ([sanitized example](../examples/01-explanation-guardrail.ts)):

1. **Minimized, Frozen Factor Interface (`RecommendationExplanationProvider`):**
   - A provider's `explain()` method receives **only** `Object.freeze({ symbol, reasonCodes, scores })` for a single already-selected security.
   - **Zero** user identity, questionnaire answers, portfolio holdings, dollar values, or API credentials ever cross this boundary.
   - Returned strings are validated for exact length alignment (`explanations.length === idea.reasonCodes.length`), non-empty content, and a `1,000`-character bound per fragment. Returned data can **only** populate `idea.explanations`—never alter `symbol`, `matchScore`, `scores`, or eligibility.
2. **Fail-Closed Language Guard (`assertEducationalLanguage`) & Known Limitations:**
   - Every emitted explanation, risk note, market-context notice, and provider output is scanned against `PROHIBITED_IDEA_LANGUAGE` (`safe investment`, `cannot lose`, `can't lose`, `will outperform`, `perfect time to buy`, `guarantee`/`guaranteed`/`guarantees`).
   - Only two explicit risk disclaimers (`are not guaranteed`, `does not guarantee`) are exempted; there is no general negation bypass. Any match throws immediately and fails closed.
   - **Limitation of Regex Guardrails:** Regular expressions provide a fast, deterministic defense-in-depth floor for curated templates and known prohibited phrases, **not** a complete semantic compliance engine. Regex alone cannot catch arbitrary paraphrases (e.g., *"virtually zero downside risk"*), Unicode homoglyphs, or contextual implications. Because production currently uses only deterministic templates, this risk is bounded today—but any future generative LLM provider requires additional semantic evaluation and formal compliance review before activation.
3. **Auditability & Operational Privacy:**
   - Every response carries `audit` metadata (generation timestamp, schema versions, profile label/goal/horizon actually used, engine/universe versions).
   - Operational logs record only `{ outcome, cacheHit, durationMs }`—never UIDs, IPs, answers, holdings, or provider exceptions.

---

## 3. Deterministic News Intelligence & Event Clustering

Located in `lib/news-intelligence/engine.ts` ([sanitized example](../examples/02-news-intelligence-engine.ts)), MarketDeck transforms noisy raw market headlines into structured, deduplicated, portfolio-ranked **News Events** without LLM inference latency or cost.

### Pipeline Stages

1. **Ingress Validation & URL Canonicalization (`normalizeCandidates`):**
   - Enforces `https:` URLs without embedded credentials, strips fragments and tracking query parameters (`utm_*`, `fbclid`, `gclid`, `mc_cid`, `mc_eid`), validates timestamps within `[now - 8d, now + 1h]`, verifies symbol relevance, and bounds batches to `250` candidates.
2. **12-Category Corporate-Event Classification & Evidence Grading (`classify`):**
   - Evaluates headlines against 12 ordered domain rules with base importance weights (`35`–`80`):
     - *High Base (`80`):* `guidance_change`, `merger_acquisition`
     - *Elevated Base (`65`):* `earnings_results`, `regulatory_legal` (FDA decisions, antitrust, bankruptcy), `capital_raise`
     - *Moderate Base (`50`):* `sec_filing` (`8-K`/`10-K`/`10-Q`/`S-1`), `dividend_buyback`, `leadership` (CEO/CFO changes), `product_operations` (recalls/shutdowns)
     - *Standard Base (`35`):* `analyst_rating`, `product_operations` (launches), `macro_sector` (Fed/inflation)
   - **Commentary & Uncertainty Demotion:** Opinion/preview/question headlines (`analyst says`, `what to expect`, `should you`, trailing `?`) are downgraded to `other` (`base = 10`). Speculative terms (`rumor`, `unconfirmed`, `might`, `reportedly considering`) mark `evidenceStatus = "unconfirmed"` and subtract `15` points. Unknown publishers or unclassified items receive `evidenceStatus = "insufficient_data"` (`-25` penalty).
   - Scores are capped at `84` and bucketed into `High (≥ 65)`, `Moderate (≥ 40)`, and `Low (< 40)` tiers with human-readable provenance reasons and `ruleVersion: "news-rules-v1"`.
3. **Deterministic 48-Hour Event Clustering (`clusterEvents`):**
   - Deduplicates by `sourceId` or `canonicalUrl`, then groups articles sharing a symbol, normalized NFKC headline key, category, and evidence status within a `48`-hour window.
   - Generates stable deterministic IDs (`evt_<sha256(canonicalUrl).slice(0, 32)>`) and preserves `firstSeenAt` / `publishedAt` continuity across refresh cycles, updating `updatedAt` only on material category or evidence changes.
   - Sets `impactDirection: "unclear"` intentionally—avoiding fabricated bullish/bearish sentiment labels from headlines alone.
4. **Portfolio-Aware Briefing Ranking (`rankBriefing`):**
   - Computes a composite `displayRank` combining event importance, user relationship, and 48-hour linear freshness decay:
     $$\text{displayRank} = \text{round}(0.65 \cdot \text{importance} + 0.25 \cdot \text{relevance} + 0.10 \cdot \text{freshness})$$
     where `relevance` is `100` for owned holdings, `70` for watchlist symbols, and `20` for general market context.

---

## 4. Planned Future AI Extensions (Not Yet Enabled)

| Planned Capability | Architectural Readiness | Prerequisites Before Enabling |
| :--- | :--- | :--- |
| **Conversational / LLM Explanation Rephrasing** | `RecommendationExplanationProvider` interface + fail-closed `assertEducationalLanguage` guard already implemented | Minimized prompt contract review, strict PII exclusion audit, latency/cost budgets, and compliance review |
| **Expanded SEC / Earnings Summarization** | News intelligence schema supports versioned rule/evidence provenance | Grounded citation verification so no numbers or dates can be synthesized outside primary filings |

---

## 5. Verification Strategy

- **7 Full-Response Persona Snapshots** (`tests/snapshots/recommendations.v1.json`) verifying exact rankings, scores, and prose under fixed-clock replay.
- **Hardening & Adversarial Tests** (`tests/recommendations-hardening.test.ts`): immutable provider factor freezing, prohibited-language rejection, cache expiry/invalidation, authenticated input rejection, and suitability regression suites.
- **News Intelligence Tests** (`tests/news-intelligence.test.ts`, `tests/news-intelligence-routes.test.ts`): URL sanitization, classification rules, commentary/uncertainty demotion, 48-hour clustering stability, and briefing ranking.
