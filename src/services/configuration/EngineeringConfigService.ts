import {
  createBaselineEngineeringConfig,
  deserializeEngineeringConfig,
  serializeEngineeringConfig,
  type EngineeringVehicleConfiguration,
} from '../../engineering/vehicle/configuration/VehicleConfigurationSchema';
import { createKx01BaselineAssemblyGraph } from '../../engineering/vehicle/definitions/kx01Roadster';
import { createKx01ComponentRegistry } from '../../engineering/vehicle/registry/kx01Components';
import type { ComponentRegistry } from '../../engineering/vehicle/registry/ComponentRegistry';

export interface KeyValueStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const STORAGE_PREFIX = 'kinetraxis.engineeringConfig.v2.';

function getBrowserStorage(): KeyValueStorageAdapter | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage blocked or unavailable
  }
  return null;
}

export class EngineeringConfigService {
  private readonly storage: KeyValueStorageAdapter | null;
  private readonly registry: ComponentRegistry;

  constructor(
    options?: {
      storage?: KeyValueStorageAdapter | null;
      registry?: ComponentRegistry;
    },
  ) {
    this.storage = options?.storage !== undefined ? options.storage : getBrowserStorage();
    this.registry = options?.registry ?? createKx01ComponentRegistry();
  }

  private keyFor(vehicleId: string): string {
    return `${STORAGE_PREFIX}${vehicleId}`;
  }

  public getBaselineConfig(vehicleId: string): EngineeringVehicleConfiguration {
    const graph = createKx01BaselineAssemblyGraph(this.registry);
    return createBaselineEngineeringConfig(vehicleId, graph);
  }

  public load(vehicleId: string): {
    config: EngineeringVehicleConfiguration;
    migratedFrom?: number | 'legacy-studio';
    warning?: string;
  } {
    if (!this.storage) {
      return { config: this.getBaselineConfig(vehicleId), warning: 'Storage unavailable; using baseline.' };
    }
    const raw = this.storage.getItem(this.keyFor(vehicleId));
    if (!raw) {
      return { config: this.getBaselineConfig(vehicleId) };
    }
    const parsed = deserializeEngineeringConfig(raw, this.registry);
    if (!parsed.ok || !parsed.config) {
      return {
        config: this.getBaselineConfig(vehicleId),
        warning: parsed.error ?? 'Saved engineering config unreadable; restored baseline.',
      };
    }
    return {
      config: parsed.config,
      migratedFrom: parsed.migratedFromVersion,
    };
  }

  public save(config: EngineeringVehicleConfiguration): boolean {
    if (!this.storage) return false;
    try {
      this.storage.setItem(this.keyFor(config.vehicleId), serializeEngineeringConfig(config));
      return true;
    } catch {
      return false;
    }
  }

  public reset(vehicleId: string): EngineeringVehicleConfiguration {
    const baseline = this.getBaselineConfig(vehicleId);
    this.save(baseline);
    return baseline;
  }

  public clear(vehicleId: string): boolean {
    if (!this.storage) return false;
    try {
      this.storage.removeItem(this.keyFor(vehicleId));
      return true;
    } catch {
      return false;
    }
  }
}

export function createInMemoryStorage(): KeyValueStorageAdapter {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}
