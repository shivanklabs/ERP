import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

const DEFAULT_SESSION_TTL_MS = 8 * 60 * 60 * 1000;

/**
 * Purpose: Maintain an indexed mapping between User IDs and express-session IDs so password resets
 * and logout-all operations execute in O(log n) instead of scanning serialized session strings with $regex.
 * Inputs: Written on login / session regeneration, cleaned on logout, and auto-expired via MongoDB TTL index.
 * Outputs: UserSessionIndex Mongoose model.
 * Side Effects: Enforces indexed userId, unique sessionId, and TTL index on expiresAt.
 */
const userSessionIndexSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sessionId: { type: String, required: true, unique: true, maxlength: 160 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: false, versionKey: false },
);

userSessionIndexSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type UserSessionIndexDoc = InferSchemaType<typeof userSessionIndexSchema>;
export const UserSessionIndex = model('UserSessionIndex', userSessionIndexSchema);

/**
 * Purpose: Compute the exact session IDs to revoke from indexed rows while optionally sparing the caller's active session.
 * Inputs: Array of indexed sessionId strings and optional exceptSessionId.
 * Outputs: Deduplicated array of sessionIds to delete.
 * Side Effects: None.
 */
export function buildSessionInvalidationPlan(indexedSessionIds: string[], exceptSessionId?: string): string[] {
  const unique = new Set<string>();
  for (const sid of indexedSessionIds) {
    if (!sid) continue;
    if (exceptSessionId && sid === exceptSessionId) continue;
    unique.add(sid);
  }
  return [...unique];
}

/**
 * Purpose: Upsert a user's active session ID into UserSessionIndex with matching expiry TTL.
 * Inputs: userId string, sessionId string, optional ttlMs (defaults to 8 hours).
 * Outputs: Promise<void>.
 * Side Effects: Upserts one document in usersessionindices.
 */
export async function recordUserSession(
  userId: string,
  sessionId: string,
  ttlMs = DEFAULT_SESSION_TTL_MS,
): Promise<void> {
  if (!mongoose.isValidObjectId(userId) || !sessionId) return;
  const expiresAt = new Date(Date.now() + Math.max(60_000, ttlMs));
  await UserSessionIndex.updateOne(
    { sessionId },
    { $set: { userId: new mongoose.Types.ObjectId(userId), expiresAt } },
    { upsert: true },
  );
}

/**
 * Purpose: Remove a single session entry from UserSessionIndex on explicit logout.
 * Inputs: sessionId string.
 * Outputs: Promise<void>.
 * Side Effects: Deletes matching row from usersessionindices.
 */
export async function removeUserSessionIndex(sessionId: string): Promise<void> {
  if (!sessionId) return;
  await UserSessionIndex.deleteOne({ sessionId }).catch(() => undefined);
}
