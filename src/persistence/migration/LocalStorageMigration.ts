import type { CustomEngineAsset, EngineLibraryEnvelope } from '../../engine/library/EngineLibraryTypes';
import type { VehicleConfiguration } from '../../data/customization';
import {
  deserializeEngineeringConfig,
  type EngineeringVehicleConfiguration,
} from '../../engineering/vehicle/configuration/VehicleConfigurationSchema';
import { createKx01ComponentRegistry } from '../../engineering/vehicle/registry/kx01Components';
import type { ComponentRegistry } from '../../engineering/vehicle/registry/ComponentRegistry';
import { requestToPromise, type KinetraxisDatabase } from '../core/Database';
import {
  METADATA_KEYS,
  RECORD_SCHEMA_VERSIONS,
  STORE_NAMES,
} from '../core/DatabaseSchema';
import {
  verifyRecordIntegrity,
  wrapRecord,
  type EngineRecord,
  type EngineeringConfigRecord,
  type MetadataRecord,
  type VehicleConfigRecord,
} from '../core/PersistenceTypes';

export interface EnumerableStorageAdapter {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const LEGACY_STORAGE_KEYS = {
  engineLibrary: 'kinetraxis.engineLibrary.v1',
  vehicleConfigs: 'kinetraxis.vehicleConfigs.v1',
  engineeringConfigPrefix: 'kinetraxis.engineeringConfig.v2.',
} as const;

export interface LocalStorageMigrationStatus {
  completed: boolean;
  completedAt: number | null;
  migratedEngines: number;
  migratedVehicles: number;
  migratedEngineeringConfigs: number;
  warnings: string[];
  /** Original localStorage keys are preserved until verified. */
  legacyKeysPreserved: string[];
}

/**
 * Safely migrates existing localStorage records (EngineLibraryService,
 * VehicleConfigService, EngineeringConfigService) into IndexedDB.
 *
 * Safety guarantees:
 * 1. Idempotent & safe to retry.
 * 2. Validates every legacy record before writing.
 * 3. Writes ALL migrated records in a single atomic transaction.
 * 4. Verifies checksums of written records AFTER commit before marking completed.
 * 5. Never deletes original localStorage keys automatically.
 */
export async function migrateLocalStorageToIndexedDb(
  db: KinetraxisDatabase,
  options?: {
    storage?: EnumerableStorageAdapter | null;
    registry?: ComponentRegistry;
    force?: boolean;
  },
): Promise<LocalStorageMigrationStatus> {
  const storage =
    options?.storage !== undefined
      ? options.storage
      : typeof window !== 'undefined' && window.localStorage
        ? window.localStorage
        : null;

  const existingStatus = await db.getMetadata<LocalStorageMigrationStatus>(
    METADATA_KEYS.localStorageMigration,
  );
  if (existingStatus?.completed && !options?.force) {
    return existingStatus;
  }

  const warnings: string[] = [];
  const legacyKeysFound: string[] = [];
  const enginesToWrite: CustomEngineAsset[] = [];
  const vehiclesToWrite: VehicleConfiguration[] = [];
  const engineeringToWrite: EngineeringVehicleConfiguration[] = [];

  if (storage) {
    // 1. Engine Library
    const rawEngines = storage.getItem(LEGACY_STORAGE_KEYS.engineLibrary);
    if (rawEngines) {
      legacyKeysFound.push(LEGACY_STORAGE_KEYS.engineLibrary);
      try {
        const parsed = JSON.parse(rawEngines) as Partial<EngineLibraryEnvelope>;
        if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.engines)) {
          for (const e of parsed.engines) {
            if (
              e &&
              typeof e.id === 'string' &&
              typeof e.name === 'string' &&
              e.source === 'custom' &&
              e.config
            ) {
              enginesToWrite.push(structuredClone(e));
            } else {
              warnings.push('Skipped invalid engine entry during legacy migration.');
            }
          }
        } else {
          warnings.push(
            `Legacy engine library schema unrecognized (got version ${String(parsed?.schemaVersion)}).`,
          );
        }
      } catch {
        warnings.push('Legacy engine library JSON could not be parsed.');
      }
    }

    // 2. Vehicle Configurations
    const rawVehicles = storage.getItem(LEGACY_STORAGE_KEYS.vehicleConfigs);
    if (rawVehicles) {
      legacyKeysFound.push(LEGACY_STORAGE_KEYS.vehicleConfigs);
      try {
        const parsed = JSON.parse(rawVehicles) as Record<string, Partial<VehicleConfiguration>>;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [vehicleId, cfg] of Object.entries(parsed)) {
            if (cfg && typeof cfg === 'object' && typeof cfg.paintColor === 'string') {
              vehiclesToWrite.push({
                ...(cfg as VehicleConfiguration),
                vehicleId: typeof cfg.vehicleId === 'string' ? cfg.vehicleId : vehicleId,
              });
            } else {
              warnings.push(`Skipped invalid vehicle config "${vehicleId}" during migration.`);
            }
          }
        } else {
          warnings.push('Legacy vehicle configs payload was not an object.');
        }
      } catch {
        warnings.push('Legacy vehicle configs JSON could not be parsed.');
      }
    }

    // 3. Engineering Configurations
    const registry = options?.registry ?? createKx01ComponentRegistry();
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key || !key.startsWith(LEGACY_STORAGE_KEYS.engineeringConfigPrefix)) continue;
      legacyKeysFound.push(key);
      const rawEng = storage.getItem(key);
      if (!rawEng) continue;
      const result = deserializeEngineeringConfig(rawEng, registry);
      if (result.ok && result.config) {
        engineeringToWrite.push(result.config);
      } else {
        warnings.push(
          `Skipped engineering config "${key}": ${result.error ?? 'validation failed'}.`,
        );
      }
    }
  }

  // 4. Write all migrated records atomically inside a single transaction
  // Never overwrite an already-migrated record silently if ID already exists
  let writtenEngines = 0;
  let writtenVehicles = 0;
  let writtenEngineering = 0;

  await db.runTransaction(
    [STORE_NAMES.engines, STORE_NAMES.vehicles, STORE_NAMES.engineeringConfigs],
    'readwrite',
    async (tx) => {
      const engineStore = tx.objectStore(STORE_NAMES.engines);
      for (const engine of enginesToWrite) {
        const existing = await requestToPromise(engineStore.get(engine.id));
        if (!existing) {
          const rec: EngineRecord = {
            ...wrapRecord(
              engine.id,
              RECORD_SCHEMA_VERSIONS.engine,
              engine,
              engine.createdAt,
              engine.updatedAt,
            ),
            architecture: engine.architecture,
            source: 'custom',
          };
          await requestToPromise(engineStore.put(rec));
          writtenEngines += 1;
        }
      }

      const vehicleStore = tx.objectStore(STORE_NAMES.vehicles);
      for (const vehicle of vehiclesToWrite) {
        const existing = await requestToPromise(vehicleStore.get(vehicle.vehicleId));
        if (!existing) {
          const ts = vehicle.updatedAt || Date.now();
          const rec: VehicleConfigRecord = {
            ...wrapRecord(vehicle.vehicleId, RECORD_SCHEMA_VERSIONS.vehicle, vehicle, ts, ts),
            vehicleId: vehicle.vehicleId,
          };
          await requestToPromise(vehicleStore.put(rec));
          writtenVehicles += 1;
        }
      }

      const engStore = tx.objectStore(STORE_NAMES.engineeringConfigs);
      for (const eng of engineeringToWrite) {
        const existing = await requestToPromise(engStore.get(eng.vehicleId));
        if (!existing) {
          const ts = eng.updatedAt || Date.now();
          const rec: EngineeringConfigRecord = {
            ...wrapRecord(
              eng.vehicleId,
              RECORD_SCHEMA_VERSIONS.engineeringConfig,
              eng,
              ts,
              ts,
            ),
            vehicleId: eng.vehicleId,
          };
          await requestToPromise(engStore.put(rec));
          writtenEngineering += 1;
        }
      }
    },
  );

  // 5. Verify every written record after commit
  const verified = await db.runTransaction(
    [STORE_NAMES.engines, STORE_NAMES.vehicles, STORE_NAMES.engineeringConfigs],
    'readonly',
    async (tx) => {
      for (const engine of enginesToWrite) {
        const rec = (await requestToPromise(
          tx.objectStore(STORE_NAMES.engines).get(engine.id),
        )) as EngineRecord | undefined;
        if (!rec || !verifyRecordIntegrity(rec)) return false;
      }
      for (const vehicle of vehiclesToWrite) {
        const rec = (await requestToPromise(
          tx.objectStore(STORE_NAMES.vehicles).get(vehicle.vehicleId),
        )) as VehicleConfigRecord | undefined;
        if (!rec || !verifyRecordIntegrity(rec)) return false;
      }
      for (const eng of engineeringToWrite) {
        const rec = (await requestToPromise(
          tx.objectStore(STORE_NAMES.engineeringConfigs).get(eng.vehicleId),
        )) as EngineeringConfigRecord | undefined;
        if (!rec || !verifyRecordIntegrity(rec)) return false;
      }
      return true;
    },
  );

  const status: LocalStorageMigrationStatus = {
    completed: verified,
    completedAt: verified ? Date.now() : null,
    migratedEngines: writtenEngines,
    migratedVehicles: writtenVehicles,
    migratedEngineeringConfigs: writtenEngineering,
    warnings: verified
      ? warnings
      : [...warnings, 'Post-migration verification failed; migration may be retried.'],
    legacyKeysPreserved: legacyKeysFound,
  };

  await db.runTransaction(STORE_NAMES.metadata, 'readwrite', async (tx) => {
    const rec: MetadataRecord = {
      key: METADATA_KEYS.localStorageMigration,
      value: status,
      updatedAt: Date.now(),
    };
    await requestToPromise(tx.objectStore(STORE_NAMES.metadata).put(rec));
  });

  return status;
}

export function createInMemoryEnumerableStorage(
  initial?: Record<string, string>,
): EnumerableStorageAdapter {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}
