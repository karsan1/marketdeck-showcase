/**
 * MarketDeck Showcase — Example 07: Fixed-Point BigInt Financial Arithmetic & What-If Simulation
 *
 * Status: Independently runnable module (tested in `tests/fixed-point-math.test.ts`).
 * Origin: Representative fixed-point decimal math modeled after MarketDeck's `history-decimal.ts`
 * and `src/server/what-if/engine.ts`.
 *
 * Demonstrates:
 * - Exact 18-decimal fixed-point arithmetic using native JavaScript `BigInt` to avoid IEEE-754
 *   floating-point drift (`0.1 + 0.2 !== 0.3`) in monetary totals and share quantities.
 * - Deterministic half-up rounding for percentage allocations and price-shock scenarios.
 * - Explicit handling of unclassified residual account value (never silently assumed to be cash).
 *
 * Omitted Dependencies:
 * - Static 98-security metadata catalog and HTTP route validation wrapper.
 */

export const DECIMAL_SCALE = 18;
const SCALE_FACTOR = 10n ** BigInt(DECIMAL_SCALE);
const DECIMAL_PATTERN = /^(-)?(0|[1-9]\d{0,27})(?:\.(\d{1,18}))?$/;

/** Parses a validated decimal string (up to 18 fractional digits) into fixed-point BigInt units. */
export function toUnits(raw: string): bigint {
  const trimmed = raw.trim();
  const match = DECIMAL_PATTERN.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid fixed-point decimal: "${raw}"`);
  }
  const [, sign, whole, frac = ""] = match;
  const paddedFrac = frac.padEnd(DECIMAL_SCALE, "0");
  const magnitude = BigInt(whole) * SCALE_FACTOR + BigInt(paddedFrac);
  return sign && magnitude !== 0n ? -magnitude : magnitude;
}

/** Formats fixed-point BigInt units back into a canonical trimmed decimal string. */
export function fromUnits(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / SCALE_FACTOR;
  const frac = (abs % SCALE_FACTOR).toString().padStart(DECIMAL_SCALE, "0").replace(/0+$/, "");
  const body = frac ? `${whole}.${frac}` : `${whole}`;
  return negative && body !== "0" ? `-${body}` : body;
}

/** Exact fixed-point addition. */
export function addDecimal(a: string, b: string): string {
  return fromUnits(toUnits(a) + toUnits(b));
}

/** Exact fixed-point subtraction. */
export function subtractDecimal(a: string, b: string): string {
  return fromUnits(toUnits(a) - toUnits(b));
}

/** Half-up rounded percentage (2 decimal places) of `part / total`. */
export function allocationPercent(part: bigint, total: bigint): number | null {
  if (total <= 0n) return null;
  // Multiply by 10,000 (basis points) and add half-denominator for half-up rounding.
  const scaled = (part * 10_000n + total / 2n) / total;
  return Number(scaled) / 100;
}

export interface SnapshotPosition {
  id: string;
  symbol: string | null;
  label: string;
  value: string;
}

export interface WhatIfScenario {
  symbol: string;
  contribution: string;
  movementPercent: number;
  movementScope: "all" | "largest" | "selected";
}

export interface WhatIfSimulationResult {
  startingTotal: string;
  contribution: string;
  marketImpact: string;
  endingTotal: string;
  hasResidualAccountValue: boolean;
  allocations: Array<{
    id: string;
    label: string;
    beforeValue: string;
    afterValue: string;
    beforePercent: number | null;
    afterPercent: number | null;
  }>;
}

/**
 * Pure, side-effect-free hypothetical portfolio simulator using fixed-point BigInt math.
 * Never mutates real holdings, calls external providers, or invents missing values.
 */
export function simulateContributionAndShock(
  totalReportedValue: string,
  positions: readonly SnapshotPosition[],
  scenario: WhatIfScenario,
): WhatIfSimulationResult {
  if (
    !Number.isInteger(scenario.movementPercent) ||
    scenario.movementPercent < -100 ||
    scenario.movementPercent > 100
  ) {
    throw new Error("Movement percent must be an integer between -100 and 100.");
  }

  const total = toUnits(totalReportedValue);
  const contribution = toUnits(scenario.contribution);
  if (total <= 0n || contribution < 0n) {
    throw new Error("Starting total must be positive and contribution must be non-negative.");
  }

  const groups = new Map<string, { id: string; label: string; before: bigint; after: bigint }>();
  let listedSum = 0n;

  for (const pos of positions) {
    const val = toUnits(pos.value);
    if (val < 0n) throw new Error("Short or negative positions are not supported.");
    listedSum += val;
    const key = pos.symbol ? `symbol:${pos.symbol.toUpperCase()}` : `position:${pos.id}`;
    const existing = groups.get(key);
    if (existing) existing.before += val;
    else groups.set(key, { id: key, label: pos.symbol?.toUpperCase() ?? pos.label, before: val, after: 0n });
  }

  if (listedSum > total) {
    throw new Error("Listed holdings cannot exceed reported portfolio total.");
  }

  const residual = total - listedSum;
  if (residual > 0n) {
    groups.set("residual", {
      id: "residual",
      label: "Other account value (unclassified)",
      before: residual,
      after: residual,
    });
  }

  const targetKey = `symbol:${scenario.symbol.toUpperCase()}`;
  if (!groups.has(targetKey)) {
    groups.set(targetKey, {
      id: targetKey,
      label: scenario.symbol.toUpperCase(),
      before: 0n,
      after: 0n,
    });
  }

  const largest = [...groups.values()]
    .filter((g) => g.id !== "residual" && g.before > 0n)
    .sort((a, b) => (a.before === b.before ? a.id.localeCompare(b.id) : a.before > b.before ? -1 : 1))[0];

  let ending = 0n;
  for (const group of groups.values()) {
    let nextValue = group.before + (group.id === targetKey ? contribution : 0n);
    const affected =
      group.id !== "residual" &&
      (scenario.movementScope === "all" ||
        (scenario.movementScope === "largest" && group.id === largest?.id) ||
        (scenario.movementScope === "selected" && group.id === targetKey));

    if (affected) {
      // Exact integer percentage shock with half-up rounding.
      nextValue = (nextValue * BigInt(100 + scenario.movementPercent) + 50n) / 100n;
    }
    group.after = nextValue;
    ending += nextValue;
  }

  const allocations = [...groups.values()]
    .filter((g) => g.before > 0n || g.after > 0n)
    .sort((a, b) => (a.after === b.after ? a.id.localeCompare(b.id) : a.after > b.after ? -1 : 1))
    .map((g) => ({
      id: g.id,
      label: g.label,
      beforeValue: fromUnits(g.before),
      afterValue: fromUnits(g.after),
      beforePercent: allocationPercent(g.before, total),
      afterPercent: allocationPercent(g.after, ending),
    }));

  return {
    startingTotal: fromUnits(total),
    contribution: fromUnits(contribution),
    marketImpact: fromUnits(ending - total - contribution),
    endingTotal: fromUnits(ending),
    hasResidualAccountValue: residual > 0n,
    allocations,
  };
}
