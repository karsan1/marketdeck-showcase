/**
 * MarketDeck Showcase — Example 01: Prose-Only Explanation Boundary & Fail-Closed Compliance Guard
 *
 * Status: Independently runnable module (tested in `tests/explanation-guardrail.test.ts`).
 * Origin: Sanitized excerpt from `lib/recommendations/explanation-provider.ts` and `lib/recommendations/language.ts`.
 *
 * Demonstrates:
 * - Separating deterministic financial scoring from natural-language explanation generation.
 * - Passing only deeply frozen, PII-free factors (`symbol`, `reasonCodes`, `scores`) to an
 *   optional explanation provider so a future LLM cannot see user profiles/holdings or alter rankings.
 * - Failing closed on known prohibited investment claims, guarantees, or buy-timing language.
 *
 * Known Limitation:
 * - Regex pattern matching is a deterministic defense-in-depth floor, not a semantic compliance
 *   engine. It catches known prohibited phrases (e.g., "safe investment", "will outperform") but
 *   cannot catch arbitrary paraphrases ("zero downside risk") or obfuscated homoglyphs. Any future
 *   generative LLM integration requires additional semantic evaluation and compliance review.
 *
 * Omitted Dependencies:
 * - Full `Recommendation` domain types (`./types`) and deterministic template map (`./explanations`).
 * - Complete 4-factor scoring engine (`./scoring`) and 98-security static universe (`./universe`).
 */

export type ReasonCode =
  | "ESTABLISHED_SECURITY"
  | "BROAD_FUND_CORE_FIT"
  | "ADDS_INTERNATIONAL_DIVERSIFICATION"
  | "REDUCES_SECTOR_CONCENTRATION"
  | "HIGH_OVERLAP_WITH_EXISTING_HOLDINGS";

export interface RecommendationScores {
  userFit: number;
  diversificationBenefit: number;
  qualitySuitability: number;
  marketContext: number;
  overlapPenalty: number;
}

export interface Recommendation {
  symbol: string;
  name: string;
  matchScore: number;
  scores: RecommendationScores;
  reasonCodes: ReasonCode[];
  explanations: string[];
}

// Fail closed if template or provider output introduces unsupported investment/performance claims.
export const PROHIBITED_IDEA_LANGUAGE: readonly RegExp[] = [
  /\bsafe investment\b/i,
  /\bcannot lose\b/i,
  /\bcan['’]t lose\b/i,
  /\bwill outperform\b/i,
  /\bperfect time to buy\b/i,
  /\bguarantee(?:d|s)?\b/i,
];

export function assertEducationalLanguage(texts: readonly string[]): void {
  for (const text of texts) {
    // Allow only these explicit risk disclaimers; no general negation exception.
    const guarded = text.replace(/\b(?:are not guaranteed|does not guarantee)\b/gi, "");
    if (PROHIBITED_IDEA_LANGUAGE.some((rule) => rule.test(guarded))) {
      throw new Error("Unsupported investment claim in explanation.");
    }
  }
}

// Providers receive ONLY existing deterministic factors: no profile, holdings, or credentials.
export interface RecommendationExplanationProvider {
  explain(
    factors: Readonly<{
      symbol: string;
      reasonCodes: readonly ReasonCode[];
      scores: Readonly<RecommendationScores>;
    }>,
  ): readonly string[];
}

// Placeholder deterministic fallback (production uses full reason-code template table).
const DEFAULT_REASON_TEMPLATES: Record<ReasonCode, string> = {
  ESTABLISHED_SECURITY: "Included in MarketDeck's reviewed research universe for educational comparison.",
  BROAD_FUND_CORE_FIT: "Broad mandate designed to provide diversified core exposure.",
  ADDS_INTERNATIONAL_DIVERSIFICATION: "Adds non-U.S. equity exposure where current holdings are U.S.-concentrated.",
  REDUCES_SECTOR_CONCENTRATION: "Broadens exposure outside your most concentrated sector.",
  HIGH_OVERLAP_WITH_EXISTING_HOLDINGS: "Overlaps with existing mandates in your portfolio.",
};

export const templateExplanationProvider: RecommendationExplanationProvider = {
  explain: ({ reasonCodes }) => reasonCodes.map((code) => DEFAULT_REASON_TEMPLATES[code]),
};

/**
 * Applies prose only to one already-selected idea.
 * Returned symbols, scores, or eligibility flags cannot be modified by the provider.
 */
export function explainRecommendation(
  idea: Recommendation,
  provider: RecommendationExplanationProvider = templateExplanationProvider,
): Recommendation {
  const explanations = provider.explain(
    Object.freeze({
      symbol: idea.symbol,
      reasonCodes: Object.freeze([...idea.reasonCodes]),
      scores: Object.freeze({ ...idea.scores }),
    }),
  );

  if (
    !Array.isArray(explanations) ||
    explanations.length !== idea.reasonCodes.length ||
    explanations.some((text) => typeof text !== "string" || !text.trim() || text.length > 1000)
  ) {
    throw new Error("Invalid explanation output.");
  }

  assertEducationalLanguage(explanations);
  return { ...structuredClone(idea), explanations: [...explanations] };
}
