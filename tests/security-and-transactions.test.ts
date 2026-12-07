import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  admissionSignature,
  handleMarketAdmission,
  RequestTooLargeError,
} from "../examples/04-hmac-cross-env-admission.ts";
import { ProviderCredentials } from "../examples/05-credential-envelope-encryption.ts";
import {
  FinanceError,
  productTransaction,
  type ProductDatabase,
  type ProductPool,
} from "../examples/06-owner-locked-transaction.ts";

// --- 1. HMAC Cross-Environment Admission ---

test("handleMarketAdmission accepts valid signed reserve/cooldown requests and rejects invalid signatures or stale clocks", async () => {
  const key = "synthetic-shared-hmac-secret-key-for-tests";
  const now = 1_792_856_500_000;
  let reservedKind: string | null = null;
  let cooldownSeconds: number | null = null;

  const deps = {
    key,
    central: true,
    clock: () => now,
    reserve: async (kind: "quote" | "detail") => {
      reservedKind = kind;
      return 0;
    },
    cooldown: async (seconds: number) => {
      cooldownSeconds = seconds;
    },
    readBoundedJson: async (req: Request, maxBytes: number) => {
      const text = await req.text();
      if (Buffer.byteLength(text, "utf8") > maxBytes) throw new RequestTooLargeError("Too large");
      return JSON.parse(text);
    },
  };

  const makeSignedRequest = (bodyObj: unknown, timestamp = String(now), nonce = randomUUID()) => {
    const body = JSON.stringify(bodyObj);
    return new Request("https://marketdeck.example.com/api/internal/market-admission", {
      method: "POST",
      body,
      headers: {
        "Content-Type": "application/json",
        "x-market-time": timestamp,
        "x-market-nonce": nonce,
        "x-market-signature": admissionSignature(key, timestamp, nonce, body),
      },
    });
  };

  const okRes = await handleMarketAdmission(makeSignedRequest({ operation: "reserve", kind: "quote" }), deps);
  assert.equal(okRes.status, 200);
  assert.equal(reservedKind, "quote");

  const cdRes = await handleMarketAdmission(makeSignedRequest({ operation: "cooldown", seconds: 45 }), deps);
  assert.equal(cdRes.status, 200);
  assert.equal(cooldownSeconds, 45);

  // Expired timestamp (> 30s skew) rejected with 401.
  const staleRes = await handleMarketAdmission(
    makeSignedRequest({ operation: "reserve", kind: "quote" }, String(now - 31_000)),
    deps,
  );
  assert.equal(staleRes.status, 401);

  // Tampered signature rejected with 401.
  const badSigReq = makeSignedRequest({ operation: "reserve", kind: "quote" });
  badSigReq.headers.set("x-market-signature", "0".repeat(64));
  const badSigRes = await handleMarketAdmission(badSigReq, deps);
  assert.equal(badSigRes.status, 401);

  // Oversized payload rejected with 413.
  const hugeRes = await handleMarketAdmission(
    makeSignedRequest({ operation: "reserve", kind: "x".repeat(1200) }),
    deps,
  );
  assert.equal(hugeRes.status, 413);
});

// --- 2. AES-256-GCM Credential Envelope Encryption ---

test("ProviderCredentials seals/opens with strict AAD binding and supports zero-downtime key rotation", () => {
  const keyV1 = randomBytes(32).toString("base64");
  const keyV2 = randomBytes(32).toString("base64");
  const ownerA = randomUUID();
  const ownerB = randomUUID();
  const secretToken = "access-sandbox-synthetic-token-1234567890";

  const v1 = new ProviderCredentials(
    {
      INVESTMENT_CREDENTIAL_ENCRYPTION_KEY_VERSION: "1",
      INVESTMENT_CREDENTIAL_ENCRYPTION_KEY: keyV1,
    },
    "plaid",
  );

  const sealed1 = v1.seal(secretToken, ownerA, "item-001");
  const sealed2 = v1.seal(secretToken, ownerA, "item-001");
  assert.notEqual(sealed1.ciphertext, sealed2.ciphertext, "fresh 12-byte IV must produce unique ciphertexts");
  assert.equal(v1.open(sealed1.ciphertext, "1", ownerA, "item-001"), secretToken);

  // Cross-owner or cross-external-id AAD mismatch fails closed.
  assert.throws(() => v1.open(sealed1.ciphertext, "1", ownerB, "item-001"), /private recovery/);
  assert.throws(() => v1.open(sealed1.ciphertext, "1", ownerA, "item-002"), /private recovery/);

  // Key rotation: v2 active key can still open v1 ciphertexts via PREVIOUS_KEYS.
  const v2 = new ProviderCredentials(
    {
      INVESTMENT_CREDENTIAL_ENCRYPTION_KEY_VERSION: "2",
      INVESTMENT_CREDENTIAL_ENCRYPTION_KEY: keyV2,
      INVESTMENT_CREDENTIAL_ENCRYPTION_PREVIOUS_KEYS: JSON.stringify({ "1": keyV1 }),
    },
    "plaid",
  );
  assert.equal(v2.open(sealed1.ciphertext, "1", ownerA, "item-001"), secretToken);
  const sealedV2 = v2.seal(secretToken, ownerA, "item-001");
  assert.equal(sealedV2.version, "2");
  assert.equal(v2.open(sealedV2.ciphertext, "2", ownerA, "item-001"), secretToken);
});

// --- 3. Per-Owner Advisory-Locked Transaction Wrapper (Educational Excerpt Unit Check) ---

test("productTransaction validates owner UUID, enforces timeout bounds, and rolls back on DELETION_PENDING", async () => {
  const queries: string[] = [];
  let released = false;
  let deletionPending = false;

  const mockPool: ProductPool = {
    async connect() {
      released = false;
      const client: ProductDatabase & { release(): void } = {
        async query(sql: string) {
          queries.push(sql);
          if (sql.includes("manual_finance_state")) {
            return { rows: [{ deletion_pending: deletionPending }] };
          }
          return { rows: [] };
        },
        release() {
          released = true;
        },
      };
      return client;
    },
  };

  const validOwner = randomUUID();

  // Happy path commits and releases client.
  const value = await productTransaction(
    mockPool,
    validOwner,
    async () => "committed-ok",
    async () => false,
    { statement: 5000, lock: 2000, idle: 5000 },
  );
  assert.equal(value, "committed-ok");
  assert.equal(released, true);
  assert.ok(queries.some((q) => q.includes("pg_advisory_xact_lock")));
  assert.ok(queries.includes("commit"));

  // Out-of-bounds timeout (>30s) fails and rolls back.
  await assert.rejects(
    () =>
      productTransaction(
        mockPool,
        validOwner,
        async () => "nope",
        async () => false,
        { statement: 60_000, lock: 2000, idle: 5000 },
      ),
    /Bounded transaction timeouts/,
  );

  // Active account deletion rejects with 409 DELETION_PENDING and rolls back.
  deletionPending = true;
  await assert.rejects(
    () => productTransaction(mockPool, validOwner, async () => "nope", async () => false),
    (err: unknown) => err instanceof FinanceError && err.status === 409 && err.code === "DELETION_PENDING",
  );
  assert.equal(released, true);
  assert.equal(queries.at(-1), "rollback");
});
