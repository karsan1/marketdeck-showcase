import test from "node:test";
import assert from "node:assert/strict";
import {
  addDecimal,
  allocationPercent,
  fromUnits,
  simulateContributionAndShock,
  subtractDecimal,
  toUnits,
} from "../examples/07-fixed-point-financial-math.ts";

test("fixed-point BigInt arithmetic eliminates IEEE-754 floating-point drift", () => {
  assert.equal(addDecimal("0.1", "0.2"), "0.3");
  assert.equal(subtractDecimal("1000.00", "999.99"), "0.01");
  assert.equal(fromUnits(toUnits("12345.678901234567890123")), "12345.678901234567890123");
  assert.equal(fromUnits(toUnits("-0.0000")), "0");
  assert.throws(() => toUnits("12.34.56"), /Invalid fixed-point decimal/);
});

test("allocationPercent computes half-up rounded basis points", () => {
  assert.equal(allocationPercent(toUnits("1"), toUnits("3")), 33.33);
  assert.equal(allocationPercent(toUnits("2"), toUnits("3")), 66.67);
  assert.equal(allocationPercent(toUnits("10"), 0n), null);
});

test("simulateContributionAndShock models new money, largest-holding shock, and unclassified residual value", () => {
  const result = simulateContributionAndShock(
    "50000.00",
    [
      { id: "p1", symbol: "AAPL", label: "Apple Inc.", value: "20000.00" },
      { id: "p2", symbol: "VTI", label: "Total Market ETF", value: "25000.00" },
    ],
    {
      symbol: "VXUS",
      contribution: "2500.00",
      movementPercent: -10,
      movementScope: "largest",
    },
  );

  // Largest holding is VTI ($25,000); -10% shock = -$2,500 impact.
  // Residual ($5,000) is preserved unchanged rather than assumed to be cash.
  assert.equal(result.startingTotal, "50000");
  assert.equal(result.contribution, "2500");
  assert.equal(result.marketImpact, "-2500");
  assert.equal(result.endingTotal, "50000");
  assert.equal(result.hasResidualAccountValue, true);

  const residual = result.allocations.find((a) => a.id === "residual")!;
  assert.equal(residual.beforeValue, "5000");
  assert.equal(residual.afterValue, "5000");

  const vxus = result.allocations.find((a) => a.id === "symbol:VXUS")!;
  assert.equal(vxus.beforePercent, 0);
  assert.equal(vxus.afterPercent, 5);
});
