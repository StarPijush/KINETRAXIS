import type { AssetCacheMetricsSnapshot } from '../../performance/PerformanceMetrics';

export interface CachedAssetEntry<T> {
  key: string;
  value: T;
  estimatedBytes: number;
  lastAccessMs: number;
  refCount: number;
}

export interface AssetCacheOptions<T> {
  maxEntries?: number;
  maxEstimatedBytes?: number;
  onEvict?: (key: string, value: T) => void;
}

/**
 * Reference-counted LRU asset cache with deterministic disposal callbacks
 * and lightweight metrics for PerformanceMetricsCollector.
 */
export class AssetCache<T> {
  private readonly entries = new Map<string, CachedAssetEntry<T>>();
  private readonly maxEntries: number;
  private readonly maxEstimatedBytes: number;
  private readonly onEvict?: (key: string, value: T) => void;

  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private estimatedBytes = 0;

  constructor(options?: AssetCacheOptions<T>) {
    this.maxEntries = Math.max(1, options?.maxEntries ?? 64);
    this.maxEstimatedBytes = Math.max(1, options?.maxEstimatedBytes ?? 256 * 1024 * 1024);
    this.onEvict = options?.onEvict;
  }

  public get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    entry.lastAccessMs = Date.now();
    // Refresh insertion order for O(1) LRU
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  public retain(key: string): T | undefined {
    const value = this.get(key);
    if (value !== undefined) {
      const entry = this.entries.get(key);
      if (entry) entry.refCount += 1;
    }
    return value;
  }

  public release(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.refCount = Math.max(0, entry.refCount - 1);
  }

  public set(key: string, value: T, estimatedBytes = 0, initialRefCount = 0): void {
    const safeBytes = Number.isFinite(estimatedBytes) && estimatedBytes > 0 ? estimatedBytes : 0;
    const existing = this.entries.get(key);
    if (existing) {
      this.estimatedBytes -= existing.estimatedBytes;
      this.entries.delete(key);
      if (existing.value !== value) {
        this.onEvict?.(key, existing.value);
      }
    }

    const entry: CachedAssetEntry<T> = {
      key,
      value,
      estimatedBytes: safeBytes,
      lastAccessMs: Date.now(),
      refCount: Math.max(0, initialRefCount),
    };
    this.entries.set(key, entry);
    this.estimatedBytes += safeBytes;

    this.evictIfNeeded();
  }

  public has(key: string): boolean {
    return this.entries.has(key);
  }

  public delete(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
    this.estimatedBytes -= entry.estimatedBytes;
    this.onEvict?.(key, entry.value);
    return true;
  }

  public clear(force = true): void {
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (!force && entry.refCount > 0) continue;
      this.entries.delete(key);
      this.estimatedBytes -= entry.estimatedBytes;
      this.onEvict?.(key, entry.value);
    }
  }

  private evictIfNeeded(): void {
    while (
      this.entries.size > this.maxEntries ||
      this.estimatedBytes > this.maxEstimatedBytes
    ) {
      // Evict oldest entry with refCount === 0
      let candidateKey: string | null = null;
      for (const [key, entry] of this.entries.entries()) {
        if (entry.refCount === 0) {
          candidateKey = key;
          break;
        }
      }
      if (!candidateKey) break; // All entries actively retained
      const evicted = this.entries.get(candidateKey)!;
      this.entries.delete(candidateKey);
      this.estimatedBytes -= evicted.estimatedBytes;
      this.evictions += 1;
      this.onEvict?.(candidateKey, evicted.value);
    }
  }

  public getMetrics(): AssetCacheMetricsSnapshot {
    return {
      entryCount: this.entries.size,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      estimatedBytes: Math.max(0, this.estimatedBytes),
    };
  }
}
