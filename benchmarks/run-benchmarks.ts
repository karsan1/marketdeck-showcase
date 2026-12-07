/**
 * MarketDeck Showcase — Reproducible Synthetic Benchmarks
 *
 * Run locally with: `npm run bench`
 *
 * Measures synthetic showcase module performance on the local machine using
 * in-memory PostgreSQL (`@electric-sql/pglite`) and Node.js built-ins.
 * These are local showcase measurements, NOT production telemetry.
 */

import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import os from "node:os";
import { PGlite } from "@electric-sql/pglite";
import {
  clusterEvents,
  normalizeCandidates,
  rankBriefing,
} from "../examples/02-news-intelligence-engine.ts";
import { ProviderCredentials } from "../examples/05-credential-envelope-encryption.ts";
import {
  simulateContributionAndShock,
  type SnapshotPosition,
} from "../examples/07-fixed-point-financial-math.ts";

const ADMISSION_SQL = readFileSync(
  new URL("../examples/03-distributed-quote-admission.sql", import.meta.url),
  "utf8",
);

function stats(samplesMs: number[]) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mean = sum / sorted.length;
  const p50 = sorted[Math.floor(sorted.length * 0.5)];
  const p95 = sorted[Math.floor(sorted.length * 0.95)];
  const opsPerSec = Math.round(1000 / mean);
  return {
    meanMs: Number(mean.toFixed(3)),
    p50Ms: Number(p50.toFixed(3)),
    p95Ms: Number(p95.toFixed(3)),
    opsPerSec,
  };
}

async function createBenchDb(): Promise<PGlite> {
  const db = new PGlite();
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

async function main() {
  const envInfo = {
    node: process.version,
    platform: `${os.platform()} ${os.arch()}`,
    cpu: os.cpus()[0]?.model ?? "unknown",
    cores: os.cpus().length,
  };

  console.log("=== MarketDeck Showcase Benchmarks (Synthetic, Local) ===");
  console.log(JSON.stringify(envInfo, null, 2));

  // 1. PostgreSQL Quote Cache Hits & 50-Way Lease Coalescing (PGlite)
  const db = await createBenchDb();
  try {
    const scope = "bench-scope";
    const ownerToken = randomUUID();
    await db.query("select private.market_claim_quote($1, 'AAPL', $2)", [scope, ownerToken]);
    await db.query("select private.market_finish_quote($1, 'AAPL', $2, $3::jsonb)", [
      scope,
      ownerToken,
      JSON.stringify({ symbol: "AAPL", price: 214.8 }),
    ]);

    const cacheSamples: number[] = [];
    for (let i = 0; i < 300; i++) {
      const t0 = performance.now();
      await db.query("select private.market_claim_quote($1, 'AAPL', $2)", [scope, randomUUID()]);
      cacheSamples.push(performance.now() - t0);
    }

    // 50-way concurrent claim on a cold symbol: verify exactly 1 lease winner, 49 coalesced.
    const tCoalesce0 = performance.now();
    const concurrentResults = await Promise.all(
      Array.from({ length: 50 }, () =>
        db.query<{ claim: { owned: boolean } }>(
          "select private.market_claim_quote($1, 'MSFT', $2) as claim",
          [scope, randomUUID()],
        ),
      ),
    );
    const coalesceTotalMs = Number((performance.now() - tCoalesce0).toFixed(3));
    const winners = concurrentResults.filter((r) => r.rows[0].claim.owned).length;
    const coalesced = concurrentResults.length - winners;

    // 2. Hashed-IP Ingress Rate Limiter (PGlite)
    const ingressSamples: number[] = [];
    for (let i = 0; i < 200; i++) {
      const hash = `${String(i % 10).padStart(64, "0")}`;
      const t0 = performance.now();
      await db.query("select private.market_ingress($1, $2)", [scope, hash]);
      ingressSamples.push(performance.now() - t0);
    }

    // 3. Deterministic News Intelligence (250-article batch x 50 runs)
    const now = Date.parse("2026-10-24T16:00:00.000Z");
    const templates = [
      "Sample Corp Raises Full-Year Revenue Guidance",
      "Sample Corp Files Form 10-Q Quarterly Report",
      "Sample Corp Announces Quarterly Earnings Results",
      "Sample Corp Reportedly Considering Acquisition",
      "Should You Buy Sample Corp Before Earnings?",
    ];
    const rawBatch = Array.from({ length: 250 }, (_, idx) => ({
      id: 10_000 + idx,
      headline: `${templates[idx % templates.length]} #${idx % 25}`,
      url: `https://news.example.com/item/${idx}?utm_source=bench`,
      datetime: Math.floor((now - (idx % 36) * 3_600_000) / 1000),
      source: idx % 3 === 0 ? "Wire A" : "Wire B",
      related: "AAPL",
    }));

    const owned = new Set(["AAPL"]);
    const watched = new Set(["MSFT"]);
    const newsSamples: number[] = [];
    let lastEventCount = 0;
    for (let i = 0; i < 50; i++) {
      const t0 = performance.now();
      const candidates = normalizeCandidates(rawBatch, "AAPL", now);
      const events = clusterEvents(candidates);
      const ranked = rankBriefing(events, owned, watched, now);
      lastEventCount = ranked.length;
      newsSamples.push(performance.now() - t0);
    }

    // 4. Fixed-Point BigInt What-If Simulation (50 positions x 1,000 runs)
    const positions: SnapshotPosition[] = Array.from({ length: 50 }, (_, idx) => ({
      id: `pos-${idx}`,
      symbol: `SYM${idx}`,
      label: `Sample Holding ${idx}`,
      value: "1000.00",
    }));
    const whatIfSamples: number[] = [];
    for (let i = 0; i < 1000; i++) {
      const t0 = performance.now();
      simulateContributionAndShock("52500.00", positions, {
        symbol: "VXUS",
        contribution: "2500.00",
        movementPercent: -10,
        movementScope: "largest",
      });
      whatIfSamples.push(performance.now() - t0);
    }

    // 5. AES-256-GCM Credential Seal + Open Round-Trip (1,000 runs)
    const creds = new ProviderCredentials(
      {
        INVESTMENT_CREDENTIAL_ENCRYPTION_KEY_VERSION: "1",
        INVESTMENT_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      },
      "plaid",
    );
    const owner = randomUUID();
    const cryptoSamples: number[] = [];
    for (let i = 0; i < 1000; i++) {
      const t0 = performance.now();
      const { ciphertext, version } = creds.seal("access-sandbox-synthetic-token-0123456789", owner, "item-1");
      creds.open(ciphertext, version, owner, "item-1");
      cryptoSamples.push(performance.now() - t0);
    }

    const report = {
      quoteCacheHitPglite: { iterations: 300, ...stats(cacheSamples) },
      leaseCoalescing50WayPglite: {
        concurrentCallers: 50,
        leaseWinners: winners,
        coalescedWaiters: coalesced,
        upstreamCallReductionPct: Number(((coalesced / 50) * 100).toFixed(1)),
        totalBatchMs: coalesceTotalMs,
      },
      hashedIpIngressPglite: { iterations: 200, ...stats(ingressSamples) },
      newsIntelligence250Batch: {
        iterations: 50,
        inputArticles: 250,
        clusteredEvents: lastEventCount,
        ...stats(newsSamples),
      },
      bigIntWhatIf50Positions: { iterations: 1000, ...stats(whatIfSamples) },
      aes256GcmSealOpen: { iterations: 1000, ...stats(cryptoSamples) },
    };

    console.log(JSON.stringify(report, null, 2));
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
