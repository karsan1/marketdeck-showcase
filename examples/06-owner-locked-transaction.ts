/**
 * MarketDeck Showcase — Example 06: Per-Owner Advisory-Locked PostgreSQL Transaction Wrapper
 *
 * Status: Educational excerpt (control flow unit-tested via mock pool in
 * `tests/security-and-transactions.test.ts`; live lock contention requires multi-connection Postgres).
 * Origin: Sanitized excerpt from `src/server/product/transaction.ts`.
 *
 * Demonstrates:
 * - Serializing concurrent mutations for a single canonical user via transaction-scoped
 *   `pg_advisory_xact_lock` without blocking other users.
 * - Enforcing bounded `statement_timeout`, `lock_timeout`, and `idle_in_transaction_session_timeout`
 *   (<= 30 seconds) inside the transaction.
 * - Preventing multi-device sync or import writes from racing with an in-progress account deletion
 *   (`409 DELETION_PENDING`).
 *
 * Omitted Dependencies:
 * - `"server-only"` Next.js guard, `pg` Pool/PoolClient types, and `ownerDeletionAdmitted`
 *   deletion-journal check (represented via minimal interfaces below).
 */

export interface ProductDatabase {
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface ProductPool {
  connect(): Promise<ProductDatabase & { release(): void }>;
}

export class FinanceError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface ProductTransactionTimeouts {
  statement: number;
  lock: number;
  idle: number;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Shared by finance, user-state, and import writes.
 * Under READ COMMITTED, transactions waiting on the advisory lock observe committed writes once acquired.
 */
export async function lockProductOwner(
  db: ProductDatabase,
  owner: string,
  isDeletionAdmitted: (db: ProductDatabase, owner: string) => Promise<boolean>,
): Promise<void> {
  if (!UUID_PATTERN.test(owner)) {
    throw new Error("Verified canonical owner required.");
  }

  await db.query(
    "select pg_advisory_xact_lock(hashtextextended('marketdeck-product:' || $1::text, 0))",
    [owner],
  );

  const state = await db.query(
    "select deletion_pending from public.manual_finance_state where user_id = $1",
    [owner],
  );

  if (state.rows[0]?.deletion_pending || (await isDeletionAdmitted(db, owner))) {
    throw new FinanceError(
      409,
      "DELETION_PENDING",
      "Account deletion must finish before synchronization.",
    );
  }
}

export async function productTransaction<T>(
  pool: ProductPool,
  owner: string,
  work: (db: ProductDatabase) => Promise<T>,
  isDeletionAdmitted: (db: ProductDatabase, owner: string) => Promise<boolean>,
  timeouts?: ProductTransactionTimeouts,
): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("begin");

    if (timeouts) {
      if (
        Object.values(timeouts).some(
          (value) => !Number.isSafeInteger(value) || value < 1 || value > 30_000,
        )
      ) {
        throw new Error("Bounded transaction timeouts required.");
      }
      await db.query(
        "select set_config('statement_timeout', $1, true), set_config('lock_timeout', $2, true), set_config('idle_in_transaction_session_timeout', $3, true)",
        [String(timeouts.statement), String(timeouts.lock), String(timeouts.idle)],
      );
    }

    await lockProductOwner(db, owner, isDeletionAdmitted);
    const result = await work(db);
    await db.query("commit");
    return result;
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    db.release();
  }
}
