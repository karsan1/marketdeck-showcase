import test from "node:test";
import assert from "node:assert/strict";
import {
  assertEducationalLanguage,
  explainRecommendation,
  type Recommendation,
  type RecommendationExplanationProvider,
} from "../examples/01-explanation-guardrail.ts";

const sampleIdea: Recommendation = {
  symbol: "VXUS",
  name: "Total International Stock ETF (Sample)",
  matchScore: 89,
  scores: {
    userFit: 92,
    diversificationBenefit: 95,
    qualitySuitability: 95,
    marketContext: 55,
    overlapPenalty: 0,
  },
  reasonCodes: ["ESTABLISHED_SECURITY", "ADDS_INTERNATIONAL_DIVERSIFICATION"],
  explanations: [],
};

test("explainRecommendation applies default deterministic templates cleanly", () => {
  const result = explainRecommendation(sampleIdea);
  assert.equal(result.symbol, "VXUS");
  assert.equal(result.matchScore, 89);
  assert.equal(result.explanations.length, sampleIdea.reasonCodes.length);
  assert.ok(result.explanations[1].includes("non-U.S."));
});

test("explainRecommendation freezes factors so providers cannot mutate scores or reasonCodes", () => {
  const mutatingProvider: RecommendationExplanationProvider = {
    explain(factors) {
      assert.throws(() => {
        (factors.scores as { userFit: number }).userFit = 100;
      }, TypeError);
      assert.throws(() => {
        (factors.reasonCodes as string[]).push("ESTABLISHED_SECURITY");
      }, TypeError);
      return ["Educational note one.", "Educational note two."];
    },
  };
  const result = explainRecommendation(sampleIdea, mutatingProvider);
  assert.equal(result.scores.userFit, 92);
  assert.deepEqual(result.explanations, ["Educational note one.", "Educational note two."]);
});

test("explainRecommendation rejects misaligned lengths, empty strings, and >1000 char outputs", () => {
  assert.throws(
    () => explainRecommendation(sampleIdea, { explain: () => ["Only one string"] }),
    /Invalid explanation output/,
  );
  assert.throws(
    () => explainRecommendation(sampleIdea, { explain: () => ["Valid", "   "] }),
    /Invalid explanation output/,
  );
  assert.throws(
    () => explainRecommendation(sampleIdea, { explain: () => ["Valid", "x".repeat(1001)] }),
    /Invalid explanation output/,
  );
});

test("assertEducationalLanguage blocks prohibited claims while allowing explicit risk disclaimers", () => {
  assert.doesNotThrow(() =>
    assertEducationalLanguage([
      "Returns are not guaranteed and past performance does not guarantee future results.",
    ]),
  );

  for (const forbidden of [
    "This ETF is a safe investment for everyone.",
    "You cannot lose money with this bond fund.",
    "It can't lose over ten years.",
    "This equity will outperform the S&P 500.",
    "Now is the perfect time to buy VXUS.",
    "We guarantee positive annual returns.",
  ]) {
    assert.throws(() => assertEducationalLanguage([forbidden]), /Unsupported investment claim/);
  }
});

test("regex guardrail limitation: paraphrased claims outside pattern list are not caught by regex alone", () => {
  // Documents why regex is a deterministic defense-in-depth floor, not a full semantic compliance filter.
  assert.doesNotThrow(() =>
    assertEducationalLanguage(["This position offers virtually zero downside risk."]),
  );
});
