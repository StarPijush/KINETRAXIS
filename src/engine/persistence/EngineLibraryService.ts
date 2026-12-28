import { getEngineArchitecture } from '../architecture/engineArchitectures';
import {
  buildDefaultEngineConfig,
  type CustomEngineAsset,
  type EngineLibraryEnvelope,
  type EngineWorkshopConfig,
} from '../library/EngineLibraryTypes';
import type { EngineFamily } from '../../engineering/engine/core/types';
import type { KeyValueStorageAdapter } from '../../services/configuration/EngineeringConfigService';

const STORAGE_KEY = 'kinetraxis.engineLibrary.v1';
const CURRENT_SCHEMA_VERSION = 1;

function getBrowserStorage(): KeyValueStorageAdapter | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage unavailable
  }
  return null;
}

function generateEngineId(family: EngineFamily): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `CUSTOM_${family}_${Date.now().toString(36).toUpperCase()}_${rand}`;
}

/**
 * Storage-injectable Custom Engine Library persistence service.
 * Keeps player-created engines strictly separate from factory presets,
 * saves full mechanical configurations (never just screenshots), and supports
 * immutable version snapshots & restoration.
 */
export class EngineLibraryService {
  private readonly storage: KeyValueStorageAdapter | null;

  constructor(options?: { storage?: KeyValueStorageAdapter | null }) {
    this.storage = options?.storage !== undefined ? options.storage : getBrowserStorage();
  }

  public loadAll(): CustomEngineAsset[] {
    if (!this.storage) return [];
    const raw = this.storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as Partial<EngineLibraryEnvelope>;
      if (!parsed || parsed.schemaVersion !== CURRENT_SCHEMA_VERSION || !Array.isArray(parsed.engines)) {
        return [];
      }
      return parsed.engines.filter(
        (e): e is CustomEngineAsset =>
          Boolean(e && typeof e.id === 'string' && typeof e.name === 'string' && e.config && e.source === 'custom'),
      );
    } catch {
      return [];
    }
  }

  public saveAll(engines: CustomEngineAsset[]): boolean {
    if (!this.storage) return false;
    try {
      const envelope: EngineLibraryEnvelope = {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        engines,
      };
      this.storage.setItem(STORAGE_KEY, JSON.stringify(envelope));
      return true;
    } catch {
      return false;
    }
  }

  public getById(id: string): CustomEngineAsset | undefined {
    return this.loadAll().find((e) => e.id === id);
  }

  public getRecentlyEdited(limit = 6): CustomEngineAsset[] {
    return [...this.loadAll()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }

  public createEngine(params: {
    architecture: EngineFamily;
    name?: string;
    description?: string;
    config?: EngineWorkshopConfig;
  }): CustomEngineAsset {
    const arch = getEngineArchitecture(params.architecture);
    const now = Date.now();
    const config = params.config ? structuredClone(params.config) : buildDefaultEngineConfig(arch);
    const asset: CustomEngineAsset = {
      id: generateEngineId(params.architecture),
      name: params.name?.trim() || `Custom ${arch.label}`,
      description: params.description?.trim() || arch.summary,
      source: 'custom',
      architecture: params.architecture,
      version: 1,
      createdAt: now,
      updatedAt: now,
      config,
      versions: [
        {
          version: 1,
          savedAt: now,
          note: 'Initial configuration',
          config: structuredClone(config),
        },
      ],
    };
    const all = this.loadAll();
    all.unshift(asset);
    this.saveAll(all);
    return asset;
  }

  public saveEngineUpdate(asset: CustomEngineAsset): CustomEngineAsset {
    const now = Date.now();
    const all = this.loadAll();
    const updated: CustomEngineAsset = {
      ...asset,
      source: 'custom',
      updatedAt: now,
      config: structuredClone(asset.config),
      versions: asset.versions.map((v) => ({ ...v, config: structuredClone(v.config) })),
    };
    const idx = all.findIndex((e) => e.id === updated.id);
    if (idx >= 0) {
      all[idx] = updated;
    } else {
      all.unshift(updated);
    }
    this.saveAll(all);
    return updated;
  }

  public createNewVersion(id: string, note: string, config?: EngineWorkshopConfig): CustomEngineAsset | null {
    const all = this.loadAll();
    const idx = all.findIndex((e) => e.id === id);
    if (idx < 0) return null;
    const target = all[idx];
    const nextVersion = target.version + 1;
    const now = Date.now();
    const nextConfig = config ? structuredClone(config) : structuredClone(target.config);
    const updated: CustomEngineAsset = {
      ...target,
      version: nextVersion,
      updatedAt: now,
      config: nextConfig,
      versions: [
        ...target.versions,
        {
          version: nextVersion,
          savedAt: now,
          note: note.trim() || `Version ${nextVersion}`,
          config: structuredClone(nextConfig),
        },
      ],
    };
    all[idx] = updated;
    this.saveAll(all);
    return updated;
  }

  public restoreVersion(id: string, versionNumber: number): CustomEngineAsset | null {
    const all = this.loadAll();
    const idx = all.findIndex((e) => e.id === id);
    if (idx < 0) return null;
    const target = all[idx];
    const snap = target.versions.find((v) => v.version === versionNumber);
    if (!snap) return null;
    const now = Date.now();
    const restored: CustomEngineAsset = {
      ...target,
      updatedAt: now,
      config: structuredClone(snap.config),
    };
    all[idx] = restored;
    this.saveAll(all);
    return restored;
  }

  public renameEngine(id: string, newName: string): CustomEngineAsset | null {
    const trimmed = newName.trim();
    if (!trimmed) return null;
    const all = this.loadAll();
    const idx = all.findIndex((e) => e.id === id);
    if (idx < 0) return null;
    all[idx] = { ...all[idx], name: trimmed, updatedAt: Date.now() };
    this.saveAll(all);
    return all[idx];
  }

  public duplicateEngine(id: string): CustomEngineAsset | null {
    const source = this.getById(id);
    if (!source) return null;
    return this.createEngine({
      architecture: source.architecture,
      name: `${source.name} Copy`,
      description: source.description,
      config: structuredClone(source.config),
    });
  }

  public deleteEngine(id: string): boolean {
    const all = this.loadAll();
    const next = all.filter((e) => e.id !== id);
    if (next.length === all.length) return false;
    return this.saveAll(next);
  }

  public clearAll(): boolean {
    if (!this.storage) return false;
    try {
      this.storage.removeItem(STORAGE_KEY);
      return true;
    } catch {
      return false;
    }
  }
}
