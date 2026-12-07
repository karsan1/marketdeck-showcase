import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";

const ADMISSION_SQL = readFileSync(
  new URL("../examples/03-distributed-quote-admission.sql", import.meta.url),
  "utf8",
);

async function createDb(): Promise<PGlite> {
  const db = new PGlite();
  // Create Supabase-equivalent roles so REVOKE/GRANT statements execute identically to Postgres.
  await db.exec(`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
    end $$;
  `);
  await db.exec(ADMISSION_SQL);
  return db;
}

test("PostgreSQL token-fenced leases coalesce concurrent callers and fence late workers", async () => {
  const db = await createDb();
  try {
    const scope = "scope-test-leases";
    const tokenA = randomUUID();
    const tokenB = randomUUID();

    // Caller A acquires the 15s fetch lease.
    const claimA = await db.query<{ claim: { owned: boolean; fresh: boolean } }>(
      "select private.market_claim_quote($1, $2, $3) as claim",
      [scope, "AAPL", tokenA],
    );
    assert.equal(claimA.rows[0].claim.owned, true);
    assert.equal(claimA.rows[0].claim.fresh, false);

    // Concurrent Caller B sees the active lease and does not own it (coalesces).
    const claimB = await db.query<{ claim: { owned: boolean; fresh: boolean } }>(
      "select private.market_claim_quote($1, $2, $3) as claim",
      [scope, "AAPL", tokenB],
    );
    assert.equal(claimB.rows[0].claim.owned, false);

    // Wrong token cannot finish or overwrite the quote.
    const wrongFinish = await db.query<{ saved: boolean }>(
      "select private.market_finish_quote($1, $2, $3, $4::jsonb) as saved",
      [scope, "AAPL", tokenB, JSON.stringify({ symbol: "AAPL", price: 999 })],
    );
    assert.equal(wrongFinish.rows[0].saved, false);

    // Lease owner finishes cleanly and marks the quote fresh for 60s.
    const validFinish = await db.query<{ saved: boolean }>(
      "select private.market_finish_quote($1, $2, $3, $4::jsonb) as saved",
      [scope, "AAPL", tokenA, JSON.stringify({ symbol: "AAPL", price: 214.8 })],
    );
    assert.equal(validFinish.rows[0].saved, true);

    // Next caller receives a fresh cache hit without acquiring a new lease.
    const hit = await db.query<{ claim: { owned: boolean; fresh: boolean; quote: { price: number } } }>(
      "select private.market_claim_quote($1, $2, $3) as claim",
      [scope, "AAPL", randomUUID()],
    );
    assert.equal(hit.rows[0].claim.fresh, true);
    assert.equal(hit.rows[0].claim.owned, false);
    assert.equal(hit.rows[0].claim.quote.price, 214.8);
  } finally {
    await db.close();
  }
});

test("PostgreSQL atomic rolling budget enforces 40 quote / 10 detail sub-quotas and 30/sec burst ceiling", async () => {
  const db = await createDb();
  try {
    const scope = "scope-test-budget";
    // Consume 30 quote permits within the same second; the 31st hits the 30 starts/sec burst cap.
    for (let i = 0; i < 30; i++) {
      const res = await db.query<{ retry: number }>(
        "select private.market_reserve($1, 'quote', 50, null, null) as retry",
        [scope],
      );
      assert.equal(res.rows[0].retry, 0, `permit ${i + 1} should succeed`);
    }

    const burstDenied = await db.query<{ retry: number }>(
      "select private.market_reserve($1, 'quote', 50, null, null) as retry",
      [scope],
    );
    assert.equal(burstDenied.rows[0].retry, 1, "31st start within 1s must hit 1s burst cap");

    // Backdate those 30 timestamps by 2 seconds to test the 40-quote/min category cap cleanly.
    await db.query(
      "update private.market_provider_budget set quote_starts = array(select t - 2000 from unnest(quote_starts) t) where scope = $1",
      [scope],
    );

    // 10 more quote permits succeed (total 40 quotes/min).
    for (let i = 0; i < 10; i++) {
      const res = await db.query<{ retry: number }>(
        "select private.market_reserve($1, 'quote', 50, null, null) as retry",
        [scope],
      );
      assert.equal(res.rows[0].retry, 0);
    }

    // 41st quote permit is denied even though 10 detail permits remain reserved.
    const quoteExhausted = await db.query<{ retry: number }>(
      "select private.market_reserve($1, 'quote', 50, null, null) as retry",
      [scope],
    );
    assert.ok(quoteExhausted.rows[0].retry > 0);

    // Detail sub-quota (10/min) remains available despite quotes being exhausted.
    const detailAllowed = await db.query<{ retry: number }>(
      "select private.market_reserve($1, 'detail', 50, null, null) as retry",
      [scope],
    );
    assert.equal(detailAllowed.rows[0].retry, 0);
  } finally {
    await db.close();
  }
});

test("PostgreSQL hashed-IP ingress limiter enforces 120 req/min per client", async () => {
  const db = await createDb();
  try {
    const scope = "scope-test-ingress";
    const clientHash = "a".repeat(64);
    for (let i = 0; i < 120; i++) {
      const res = await db.query<{ retry: number }>(
        "select private.market_ingress($1, $2) as retry",
        [scope, clientHash],
      );
      assert.equal(res.rows[0].retry, 0);
    }

    const throttled = await db.query<{ retry: number }>(
      "select private.market_ingress($1, $2) as retry",
      [scope, clientHash],
    );
    assert.ok(throttled.rows[0].retry >= 1);
  } finally {
    await db.close();
  }
});
