import mongoose, { type ClientSession } from 'mongoose';

let cachedTxSupport: boolean | null = null;
let warnedStandalone = false;

/**
 * Purpose: Probe MongoDB once to determine whether multi-document transactions are supported (replica set, Atlas, or mongos).
 * Inputs: None (uses active mongoose.connection).
 * Outputs: Promise<boolean>.
 * Side Effects: Caches result and logs a single warning on standalone local MongoDB.
 */
async function supportsTransactions(): Promise<boolean> {
  if (cachedTxSupport !== null) return cachedTxSupport;
  const db = mongoose.connection.db;
  if (!db) return false;
  try {
    const info = await db.admin().command({ hello: 1 });
    const supported = Boolean(info.setName || info.msg === 'isdbgrid');
    cachedTxSupport = supported;
    if (!supported && !warnedStandalone) {
      warnedStandalone = true;
      console.warn('[withTransaction] Standalone MongoDB detected; executing multi-collection writes without ACID transactions (keep idempotency guards active).');
    }
    return supported;
  } catch {
    cachedTxSupport = false;
    return false;
  }
}

/**
 * Purpose: Reset cached transaction capability check (primarily for tests switching connections).
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Clears cachedTxSupport flag.
 */
export function resetTransactionSupportCache(): void {
  cachedTxSupport = null;
}

/**
 * Purpose: Run a multi-collection write inside an ACID MongoDB transaction when on a replica set,
 * or gracefully invoke fn(null) on standalone local MongoDB so local dev/tests keep working without error.
 * Inputs: Async callback receiving ClientSession | null.
 * Outputs: Return value of fn.
 * Side Effects: Starts/commits/aborts a MongoDB session when supported.
 */
export async function withTransaction<T>(fn: (session: ClientSession | null) => Promise<T>): Promise<T> {
  const canUseTx = await supportsTransactions();
  if (!canUseTx) {
    return fn(null);
  }

  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/**
 * Purpose: Build a Mongoose options object attaching `session` only when non-null.
 * Inputs: ClientSession | null.
 * Outputs: `{ session }` or `{}`.
 * Side Effects: None.
 */
export function sessionOpt(session: ClientSession | null): { session?: ClientSession } {
  return session ? { session } : {};
}
