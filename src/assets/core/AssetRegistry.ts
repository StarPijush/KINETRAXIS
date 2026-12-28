import type { AssetCategory, BaseAssetDescriptor } from './AssetTypes';

/**
 * Deduplicated, version-aware registry of modular 3D assets.
 * Decouples stable asset IDs from URLs and mesh display names.
 */
export class AssetRegistry {
  private readonly entries = new Map<string, BaseAssetDescriptor>();

  public register(descriptor: BaseAssetDescriptor): void {
    const id = descriptor.assetId.trim();
    if (!id) {
      throw new Error('Asset descriptor must have a non-empty assetId.');
    }
    if (this.entries.has(id)) {
      throw new Error(`Duplicate assetId registered: "${id}".`);
    }
    this.entries.set(id, structuredClone(descriptor));
  }

  public registerOrUpdate(descriptor: BaseAssetDescriptor): void {
    const id = descriptor.assetId.trim();
    if (!id) {
      throw new Error('Asset descriptor must have a non-empty assetId.');
    }
    this.entries.set(id, structuredClone(descriptor));
  }

  public has(assetId: string): boolean {
    return this.entries.has(assetId);
  }

  public get(assetId: string): BaseAssetDescriptor | undefined {
    const entry = this.entries.get(assetId);
    return entry ? structuredClone(entry) : undefined;
  }

  public getByCategory(category: AssetCategory): BaseAssetDescriptor[] {
    const list: BaseAssetDescriptor[] = [];
    for (const entry of this.entries.values()) {
      if (entry.category === category) {
        list.push(structuredClone(entry));
      }
    }
    return list;
  }

  public getAll(): BaseAssetDescriptor[] {
    return Array.from(this.entries.values(), (entry) => structuredClone(entry));
  }

  public remove(assetId: string): boolean {
    return this.entries.delete(assetId);
  }

  public clear(): void {
    this.entries.clear();
  }

  public get size(): number {
    return this.entries.size;
  }
}
