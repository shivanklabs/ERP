/**
 * Purpose: Minimal typed adapter interfaces for process-local caches and WebSocket client registries.
 * Defaults to lightweight in-memory implementations today so moving to Redis/multi-instance later requires zero business-logic edits.
 */

export interface CacheAdapter<T> {
  get(key: string): T | undefined;
  set(key: string, value: T, ttlMs?: number): void;
  delete(key: string): void;
  clear(): void;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number | null;
}

/**
 * Purpose: Default zero-dependency in-memory CacheAdapter with optional per-entry TTL expiration.
 * Inputs: Optional maxEntries cap (default 500) to guard against unbounded memory growth.
 * Outputs: CacheAdapter<T> instance.
 * Side Effects: Stores entries in process-local Map.
 */
export class InMemoryCacheAdapter<T> implements CacheAdapter<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;

  constructor(maxEntries = 500) {
    this.maxEntries = Math.max(10, maxEntries);
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs?: number): void {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    const expiresAt = typeof ttlMs === 'number' && ttlMs > 0 ? Date.now() + ttlMs : null;
    this.store.set(key, { value, expiresAt });
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

export interface SocketRegistryAdapter<TSocket> {
  add(userId: string, socket: TSocket): void;
  remove(userId: string, socket: TSocket): void;
  getSockets(userId: string): ReadonlySet<TSocket> | undefined;
  entries(): IterableIterator<[string, Set<TSocket>]>;
  clear(): void;
}
