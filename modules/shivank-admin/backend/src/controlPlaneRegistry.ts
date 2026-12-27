import { z } from 'zod';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';

export type AdminPolicyFieldType = 'number' | 'boolean' | 'string';

export interface AdminPolicyField {
  key: string;
  label: string;
  type: AdminPolicyFieldType;
  defaultValue: number | boolean | string;
  description?: string;
  min?: number;
  max?: number;
  maxLength?: number;
}

export interface AdminOverrideResult {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  targetLabel?: string;
  summary?: string;
}

export interface AdminOverrideContext {
  actor: Actor;
  targetId: string;
  payload: Record<string, unknown>;
  reason: string;
  expectedUpdatedAt?: string | null;
}

export interface AdminOverrideAction {
  key: string;
  label: string;
  description: string;
  danger?: boolean;
  handler: (ctx: AdminOverrideContext) => Promise<AdminOverrideResult>;
}

export interface AdminModuleContract {
  moduleId: string;
  label: string;
  description?: string;
  policies: AdminPolicyField[];
  overrides: Record<string, AdminOverrideAction>;
}

/**
 * Purpose: Typed HTTP error for Control Plane validation, auth, and optimistic concurrency (409) conflicts.
 * Inputs: HTTP statusCode and user-safe message string.
 * Outputs: Error instance carrying statusCode.
 * Side Effects: None.
 */
export class ControlPlaneError extends Error {
  public readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'ControlPlaneError';
    this.statusCode = statusCode;
  }
}

const registry = new Map<string, AdminModuleContract>();

/**
 * Purpose: Register a module's typed AdminModuleContract in the central in-memory registry.
 * Inputs: AdminModuleContract exported by a module backend.
 * Outputs: None.
 * Side Effects: Stores contract keyed by lowercase moduleId.
 */
export function registerAdminContract(contract: AdminModuleContract): void {
  const key = contract.moduleId.trim().toLowerCase();
  if (!key) throw new Error('AdminModuleContract.moduleId is required.');
  registry.set(key, { ...contract, moduleId: key });
}

/**
 * Purpose: Look up a registered module contract by moduleId.
 * Inputs: moduleId string.
 * Outputs: AdminModuleContract or undefined.
 * Side Effects: None.
 */
export function getAdminContract(moduleId: string): AdminModuleContract | undefined {
  return registry.get(moduleId.trim().toLowerCase());
}

/**
 * Purpose: Return all registered module contracts in deterministic registration order.
 * Inputs: None.
 * Outputs: Array of AdminModuleContract objects.
 * Side Effects: None.
 */
export function listAdminContracts(): AdminModuleContract[] {
  return Array.from(registry.values());
}

/**
 * Purpose: Clear registry entries (intended for isolated unit tests).
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Empties the in-memory contract map.
 */
export function clearAdminContracts(): void {
  registry.clear();
}

/**
 * Purpose: Build a strict Zod validator directly from a module's declarative policy field metadata.
 * Inputs: Array of AdminPolicyField definitions.
 * Outputs: Strict ZodObject validator rejecting unknown keys and out-of-range values.
 * Side Effects: None.
 */
export function buildPolicyZodSchema(fields: AdminPolicyField[]) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const field of fields) {
    if (field.type === 'number') {
      let num = z.coerce.number().finite();
      if (field.min !== undefined) num = num.min(field.min);
      if (field.max !== undefined) num = num.max(field.max);
      shape[field.key] = num;
    } else if (field.type === 'boolean') {
      shape[field.key] = z.boolean();
    } else {
      let str = z.string().trim();
      if (field.maxLength !== undefined) str = str.max(field.maxLength);
      shape[field.key] = str;
    }
  }
  return z.object(shape).strict();
}

/**
 * Purpose: Compute default policy values map from a module's AdminPolicyField definitions.
 * Inputs: Array of AdminPolicyField.
 * Outputs: Plain key/value object of defaults.
 * Side Effects: None.
 */
export function getDefaultPolicyValues(fields: AdminPolicyField[]): Record<string, number | boolean | string> {
  return Object.fromEntries(fields.map((f) => [f.key, f.defaultValue]));
}

/**
 * Purpose: Compute a concise before/after field diff for AuditLog records.
 * Inputs: before and after snapshot objects.
 * Outputs: Object containing only keys whose serialized values changed.
 * Side Effects: None.
 */
export function diffSnapshots(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, { before: unknown; after: unknown }> {
  const diff: Record<string, { before: unknown; after: unknown }> = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      diff[key] = { before: before[key] ?? null, after: after[key] ?? null };
    }
  }
  return diff;
}

const POLICY_CACHE_MS = 10_000;
const policyCache = new Map<string, { values: Record<string, unknown>; expiresAt: number }>();

/**
 * Purpose: Immediately clear cached runtime Control Plane policy values after an Admin update.
 * Inputs: Optional moduleId string (clears all modules when omitted).
 * Outputs: None.
 * Side Effects: Removes matching entry from in-memory policyCache.
 */
export function invalidateControlPlanePolicyCache(moduleId?: string): void {
  if (!moduleId) {
    policyCache.clear();
    return;
  }
  policyCache.delete(moduleId.trim().toLowerCase());
}

/**
 * Purpose: Read a single runtime Control Plane policy value for any module with 10s TTL caching and safe fallback.
 * Inputs: moduleId, policy key, and typed default fallback.
 * Outputs: Persisted policy value or fallback on missing key / DB error.
 * Side Effects: Queries AdminSetting('control-plane:<moduleId>') on cache miss (lazy import keeps registry unit-test pure).
 */
export async function getModulePolicyValue<T extends number | boolean | string>(
  moduleId: string,
  key: string,
  fallback: T,
): Promise<T> {
  const normalized = moduleId.trim().toLowerCase();
  const cached = policyCache.get(normalized);
  if (cached && cached.expiresAt > Date.now()) {
    const val = cached.values[key];
    return typeof val === typeof fallback ? (val as T) : fallback;
  }
  try {
    const { AdminSetting } = await import('../../database/models/AdminSetting.js');
    const doc = await AdminSetting.findOne({ key: `control-plane:${normalized}` }).select('value').lean();
    const values = doc?.value && typeof doc.value === 'object' ? (doc.value as Record<string, unknown>) : {};
    policyCache.set(normalized, { values, expiresAt: Date.now() + POLICY_CACHE_MS });
    const val = values[key];
    return typeof val === typeof fallback ? (val as T) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Purpose: Enforce optimistic concurrency on override targets by comparing expectedUpdatedAt against actual updatedAt.
 * Inputs: expectedUpdatedAt string (optional) and actual Date/string updatedAt from DB.
 * Outputs: None; throws ControlPlaneError(409) when stale.
 * Side Effects: None.
 */
export function assertNotStale(expectedUpdatedAt: string | null | undefined, actualUpdatedAt: Date | string | null | undefined): void {
  if (!expectedUpdatedAt) return;
  const expectedMs = Date.parse(expectedUpdatedAt);
  const actualMs = actualUpdatedAt ? new Date(actualUpdatedAt).getTime() : NaN;
  if (Number.isNaN(expectedMs) || Number.isNaN(actualMs)) return;
  if (expectedMs !== actualMs) {
    throw new ControlPlaneError(
      409,
      'This record was modified since it was loaded. Refresh and try again.',
    );
  }
}
