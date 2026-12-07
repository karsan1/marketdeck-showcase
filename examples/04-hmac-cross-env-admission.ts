/**
 * MarketDeck Showcase — Example 04: Domain-Separated HMAC-SHA256 Cross-Environment Admission
 *
 * Status: Independently runnable module (tested in `tests/security-and-transactions.test.ts`).
 * Origin: Sanitized excerpt from `lib/market-admission.ts`.
 *
 * Demonstrates:
 * - Safely sharing a single upstream provider rate-limit budget across Staging/Sandbox and
 *   Production without sharing database credentials, user accounts, or cached market prices.
 * - Domain-separated HMAC-SHA256 signing (`marketdeck.finnhub-admission.v1`), 30-second clock-skew
 *   window, UUID nonce format check, `timingSafeEqual`, strict 1 KB body cap, and 3s fetch timeout.
 * - Failing closed on invalid origins, redirects, bad signatures, or unavailable central admission.
 *
 * Security Review Note (Duplicate-Nonce Window):
 * - This stateless handler validates UUID nonce syntax and enforces a 30-second timestamp window,
 *   but does NOT persist seen nonces. A captured signed request could be replayed within that 30s
 *   window (at worst consuming rate-limit permits or extending a cooldown). Full single-use replay
 *   prevention requires a short-lived nonce deduplication store (TTL >= 60s).
 *
 * Sanitized / Omitted:
 * - Real deployment & database hostnames are replaced with `*.example.com` placeholders.
 * - Streaming bounded JSON parser (`@/lib/request-body`) is represented by an interface contract.
 */

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const MARKET_ADMISSION_PATH = "/api/internal/market-admission";
export const PRODUCTION_MARKET_ORIGIN = "https://marketdeck.example.com";
export const STAGING_MARKET_DATABASE = "https://staging-project.supabase.example";

export type AdmissionOperation =
  | { operation: "reserve"; kind: "quote" | "detail" }
  | { operation: "cooldown"; seconds: number };

const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" };

export class RequestTooLargeError extends Error {}

export type BoundedJsonReader = (request: Request, maxBytes: number) => Promise<unknown>;

export function admissionOrigin(env: Record<string, string | undefined>): string | undefined {
  // Only market-budget admission crosses this boundary; account data stays in its own database.
  return (
    env.FINNHUB_ADMISSION_ORIGIN ??
    (env.NEXT_PUBLIC_SUPABASE_URL === STAGING_MARKET_DATABASE ? PRODUCTION_MARKET_ORIGIN : undefined)
  );
}

export function admissionSignature(key: string, timestamp: string, nonce: string, body: string): string {
  return createHmac("sha256", key)
    .update(`marketdeck.finnhub-admission.v1\n${timestamp}.${nonce}.${body}`)
    .digest("hex");
}

export async function remoteMarketAdmission(
  origin: string,
  key: string,
  operation: AdmissionOperation,
): Promise<number> {
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.origin !== origin || url.username || url.password) {
    throw new Error("Invalid market admission origin");
  }

  const body = JSON.stringify(operation);
  const timestamp = String(Date.now());
  const nonce = randomUUID();

  const response = await fetch(origin + MARKET_ADMISSION_PATH, {
    method: "POST",
    body,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(3_000),
    headers: {
      "Content-Type": "application/json",
      "x-market-time": timestamp,
      "x-market-nonce": nonce,
      "x-market-signature": admissionSignature(key, timestamp, nonce, body),
    },
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Shared market admission unavailable");
  }

  const result = (await response.json()) as { retryAfterSeconds?: unknown };
  if (
    typeof result.retryAfterSeconds !== "number" ||
    !Number.isSafeInteger(result.retryAfterSeconds) ||
    result.retryAfterSeconds < 0
  ) {
    throw new Error("Invalid shared admission response");
  }
  return result.retryAfterSeconds;
}

export interface AdmissionDependencies {
  key: string | undefined;
  central: boolean;
  reserve: (kind: "quote" | "detail") => Promise<number>;
  cooldown: (seconds: number) => Promise<void>;
  readBoundedJson: BoundedJsonReader;
  clock?: () => number;
}

/** Private operational API: signed requests only; never proxies prices or account data. */
export async function handleMarketAdmission(
  request: Request,
  dependencies: AdmissionDependencies,
): Promise<Response> {
  if (!dependencies.central || !dependencies.key) {
    return Response.json({ error: "Market admission unavailable" }, { status: 503, headers: PRIVATE_NO_STORE });
  }

  const timestamp = request.headers.get("x-market-time") ?? "";
  const nonce = request.headers.get("x-market-nonce") ?? "";
  const signature = request.headers.get("x-market-signature") ?? "";
  const unauthorized = () =>
    Response.json({ error: "Unauthorized" }, { status: 401, headers: PRIVATE_NO_STORE });

  if (
    !/^\d{13}$/.test(timestamp) ||
    Math.abs((dependencies.clock ?? Date.now)() - Number(timestamp)) > 30_000 ||
    !/^[a-f0-9-]{36}$/.test(nonce) ||
    !/^[a-f0-9]{64}$/.test(signature)
  ) {
    return unauthorized();
  }

  let value: unknown;
  try {
    value = await dependencies.readBoundedJson(request, 1024);
  } catch (error) {
    return Response.json(
      { error: "Invalid request" },
      { status: error instanceof RequestTooLargeError ? 413 : 400, headers: PRIVATE_NO_STORE },
    );
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) return unauthorized();

  const expected = admissionSignature(dependencies.key, timestamp, nonce, JSON.stringify(value));
  if (!timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) {
    return unauthorized();
  }

  const op = value as Record<string, unknown>;
  const validReserve = op.operation === "reserve" && (op.kind === "quote" || op.kind === "detail");
  const validCooldown =
    op.operation === "cooldown" &&
    typeof op.seconds === "number" &&
    Number.isSafeInteger(op.seconds) &&
    op.seconds > 0 &&
    op.seconds <= 2_147_483_647;

  if (Object.keys(op).length !== 2 || (!validReserve && !validCooldown)) {
    return Response.json({ error: "Invalid operation" }, { status: 400, headers: PRIVATE_NO_STORE });
  }

  try {
    const retryAfterSeconds = validReserve
      ? await dependencies.reserve(op.kind as "quote" | "detail")
      : (await dependencies.cooldown(op.seconds as number), 0);
    return Response.json({ retryAfterSeconds }, { headers: PRIVATE_NO_STORE });
  } catch {
    return Response.json(
      { error: "Market admission unavailable" },
      { status: 503, headers: { ...PRIVATE_NO_STORE, "Retry-After": "60" } },
    );
  }
}
