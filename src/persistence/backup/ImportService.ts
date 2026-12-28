import { requestToPromise, type KinetraxisDatabase } from '../core/Database';
import {
  METADATA_KEYS,
  RECORD_SCHEMA_VERSIONS,
  STORE_NAMES,
} from '../core/DatabaseSchema';
import {
  computeIntegrityChecksum,
  wrapRecord,
  type EngineRecord,
  type EngineeringConfigRecord,
  type GameSaveRecord,
  type MetadataRecord,
  type VehicleConfigRecord,
} from '../core/PersistenceTypes';
import {
  BACKUP_EXPORT_VERSION,
  BACKUP_FORMAT_ID,
  type KinetraxisBackupBundle,
} from './BackupSchema';

export type ImportConflictStrategy = 'skip' | 'overwrite' | 'rename';

export interface ImportPreviewReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  appVersion?: string;
  exportedAt?: string;
  counts: {
    engines: number;
    vehicles: number;
    engineeringConfigs: number;
    gameSaves: number;
  };
  duplicateEngineIds: string[];
  duplicateVehicleIds: string[];
  duplicateEngineeringIds: string[];
  duplicateSaveIds: string[];
  bundle?: KinetraxisBackupBundle;
}

export interface ImportApplyResult {
  applied: boolean;
  strategy: ImportConflictStrategy;
  imported: {
    engines: number;
    vehicles: number;
    engineeringConfigs: number;
    gameSaves: number;
  };
  skipped: {
    engines: number;
    vehicles: number;
    engineeringConfigs: number;
    gameSaves: number;
  };
  error?: string;
}

/**
 * Validates and previews a portable JSON backup before applying any writes.
 * Never silently overwrites existing user data.
 */
export class ImportService {
  private readonly db: KinetraxisDatabase;

  constructor(db: KinetraxisDatabase) {
    this.db = db;
  }

  public async previewBackup(rawJson: string): Promise<ImportPreviewReport> {
    const errors: string[] = [];
    const warnings: string[] = [];
    const emptyCounts = { engines: 0, vehicles: 0, engineeringConfigs: 0, gameSaves: 0 };

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return {
        valid: false,
        errors: ['Backup file is not valid JSON.'],
        warnings,
        counts: emptyCounts,
        duplicateEngineIds: [],
        duplicateVehicleIds: [],
        duplicateEngineeringIds: [],
        duplicateSaveIds: [],
      };
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        valid: false,
        errors: ['Backup root must be a JSON object.'],
        warnings,
        counts: emptyCounts,
        duplicateEngineIds: [],
        duplicateVehicleIds: [],
        duplicateEngineeringIds: [],
        duplicateSaveIds: [],
      };
    }

    const candidate = parsed as Partial<KinetraxisBackupBundle>;
    if (candidate.format !== BACKUP_FORMAT_ID) {
      errors.push(`Unrecognized backup format "${String(candidate.format)}" (expected "${BACKUP_FORMAT_ID}").`);
    }
    if (typeof candidate.exportVersion !== 'number' || candidate.exportVersion > BACKUP_EXPORT_VERSION) {
      errors.push(
        `Incompatible backup exportVersion "${String(candidate.exportVersion)}" (max supported: ${BACKUP_EXPORT_VERSION}).`,
      );
    }
    if (!candidate.payload || typeof candidate.payload !== 'object') {
      errors.push('Backup payload is missing or invalid.');
      return {
        valid: false,
        errors,
        warnings,
        counts: emptyCounts,
        duplicateEngineIds: [],
        duplicateVehicleIds: [],
        duplicateEngineeringIds: [],
        duplicateSaveIds: [],
      };
    }

    const payload = candidate.payload;
    if (
      !Array.isArray(payload.engines) ||
      !Array.isArray(payload.vehicles) ||
      !Array.isArray(payload.engineeringConfigs) ||
      !Array.isArray(payload.gameSaves)
    ) {
      errors.push('Backup payload collections must be arrays.');
    }

    if (!candidate.integrity || typeof candidate.integrity.checksum !== 'string') {
      errors.push('Backup integrity metadata is missing.');
    } else {
      const actualChecksum = computeIntegrityChecksum(payload);
      if (actualChecksum !== candidate.integrity.checksum) {
        errors.push(
          `Integrity checksum mismatch (expected ${candidate.integrity.checksum}, computed ${actualChecksum}). Backup may be corrupted or modified.`,
        );
      }
    }

    if (
      candidate.schemaVersions &&
      (candidate.schemaVersions.engine > RECORD_SCHEMA_VERSIONS.engine ||
        candidate.schemaVersions.vehicle > RECORD_SCHEMA_VERSIONS.vehicle ||
        candidate.schemaVersions.engineeringConfig > RECORD_SCHEMA_VERSIONS.engineeringConfig ||
        candidate.schemaVersions.gameSave > RECORD_SCHEMA_VERSIONS.gameSave)
    ) {
      errors.push('Backup contains record schema versions newer than this application supports.');
    }

    // Validate individual records
    const seenEngines = new Set<string>();
    for (const e of Array.isArray(payload.engines) ? payload.engines : []) {
      if (!e || typeof e.id !== 'string' || typeof e.name !== 'string' || !e.config) {
        errors.push('Backup contains a malformed engine record.');
      } else if (seenEngines.has(e.id)) {
        errors.push(`Backup contains duplicate engine ID "${e.id}" inside the file.`);
      } else {
        seenEngines.add(e.id);
      }
    }

    const seenVehicles = new Set<string>();
    for (const v of Array.isArray(payload.vehicles) ? payload.vehicles : []) {
      if (!v || typeof v.vehicleId !== 'string' || typeof v.paintColor !== 'string') {
        errors.push('Backup contains a malformed vehicle configuration record.');
      } else if (seenVehicles.has(v.vehicleId)) {
        errors.push(`Backup contains duplicate vehicle ID "${v.vehicleId}" inside the file.`);
      } else {
        seenVehicles.add(v.vehicleId);
      }
    }

    const seenEng = new Set<string>();
    for (const c of Array.isArray(payload.engineeringConfigs) ? payload.engineeringConfigs : []) {
      if (!c || typeof c.vehicleId !== 'string' || typeof c.schemaVersion !== 'number') {
        errors.push('Backup contains a malformed engineering configuration record.');
      } else if (seenEng.has(c.vehicleId)) {
        errors.push(`Backup contains duplicate engineering config for "${c.vehicleId}" inside the file.`);
      } else {
        seenEng.add(c.vehicleId);
      }
    }

    const seenSaves = new Set<string>();
    for (const s of Array.isArray(payload.gameSaves) ? payload.gameSaves : []) {
      if (!s || typeof s.id !== 'string' || !s.payload || typeof s.payload.name !== 'string') {
        errors.push('Backup contains a malformed game save record.');
      } else if (seenSaves.has(s.id)) {
        errors.push(`Backup contains duplicate save ID "${s.id}" inside the file.`);
      } else {
        seenSaves.add(s.id);
      }
    }

    if (errors.length > 0) {
      return {
        valid: false,
        errors,
        warnings,
        appVersion: candidate.appVersion,
        exportedAt: candidate.exportedAt,
        counts: {
          engines: Array.isArray(payload.engines) ? payload.engines.length : 0,
          vehicles: Array.isArray(payload.vehicles) ? payload.vehicles.length : 0,
          engineeringConfigs: Array.isArray(payload.engineeringConfigs)
            ? payload.engineeringConfigs.length
            : 0,
          gameSaves: Array.isArray(payload.gameSaves) ? payload.gameSaves.length : 0,
        },
        duplicateEngineIds: [],
        duplicateVehicleIds: [],
        duplicateEngineeringIds: [],
        duplicateSaveIds: [],
      };
    }

    // Check existing database records for duplicate IDs
    const bundle = candidate as KinetraxisBackupBundle;
    const duplicates = await this.db.runTransaction(
      [
        STORE_NAMES.engines,
        STORE_NAMES.vehicles,
        STORE_NAMES.engineeringConfigs,
        STORE_NAMES.gameSaves,
      ],
      'readonly',
      async (tx) => {
        const duplicateEngineIds: string[] = [];
        const duplicateVehicleIds: string[] = [];
        const duplicateEngineeringIds: string[] = [];
        const duplicateSaveIds: string[] = [];

        for (const e of bundle.payload.engines) {
          if (await requestToPromise(tx.objectStore(STORE_NAMES.engines).getKey(e.id))) {
            duplicateEngineIds.push(e.id);
          }
        }
        for (const v of bundle.payload.vehicles) {
          if (await requestToPromise(tx.objectStore(STORE_NAMES.vehicles).getKey(v.vehicleId))) {
            duplicateVehicleIds.push(v.vehicleId);
          }
        }
        for (const c of bundle.payload.engineeringConfigs) {
          if (
            await requestToPromise(
              tx.objectStore(STORE_NAMES.engineeringConfigs).getKey(c.vehicleId),
            )
          ) {
            duplicateEngineeringIds.push(c.vehicleId);
          }
        }
        for (const s of bundle.payload.gameSaves) {
          if (await requestToPromise(tx.objectStore(STORE_NAMES.gameSaves).getKey(s.id))) {
            duplicateSaveIds.push(s.id);
          }
        }
        return {
          duplicateEngineIds,
          duplicateVehicleIds,
          duplicateEngineeringIds,
          duplicateSaveIds,
        };
      },
    );

    const totalDuplicates =
      duplicates.duplicateEngineIds.length +
      duplicates.duplicateVehicleIds.length +
      duplicates.duplicateEngineeringIds.length +
      duplicates.duplicateSaveIds.length;
    if (totalDuplicates > 0) {
      warnings.push(
        `${totalDuplicates} record(s) already exist locally. Choose skip, rename (engines/saves), or overwrite before applying.`,
      );
    }

    return {
      valid: true,
      errors,
      warnings,
      appVersion: bundle.appVersion,
      exportedAt: bundle.exportedAt,
      counts: {
        engines: bundle.payload.engines.length,
        vehicles: bundle.payload.vehicles.length,
        engineeringConfigs: bundle.payload.engineeringConfigs.length,
        gameSaves: bundle.payload.gameSaves.length,
      },
      ...duplicates,
      bundle,
    };
  }

  /**
   * Applies a previously previewed backup atomically in a single IndexedDB transaction.
   * Any failure rolls back ALL imported records cleanly.
   */
  public async applyBackup(
    preview: ImportPreviewReport,
    strategy: ImportConflictStrategy = 'skip',
  ): Promise<ImportApplyResult> {
    const empty = { engines: 0, vehicles: 0, engineeringConfigs: 0, gameSaves: 0 };
    if (!preview.valid || !preview.bundle) {
      return {
        applied: false,
        strategy,
        imported: empty,
        skipped: empty,
        error: preview.errors.join(' ') || 'Cannot apply invalid backup preview.',
      };
    }

    const bundle = preview.bundle;
    const imported = { ...empty };
    const skipped = { ...empty };

    try {
      await this.db.runTransaction(
        [
          STORE_NAMES.engines,
          STORE_NAMES.vehicles,
          STORE_NAMES.engineeringConfigs,
          STORE_NAMES.gameSaves,
          STORE_NAMES.metadata,
        ],
        'readwrite',
        async (tx) => {
          const engStore = tx.objectStore(STORE_NAMES.engines);
          for (const asset of bundle.payload.engines) {
            const exists = Boolean(await requestToPromise(engStore.getKey(asset.id)));
            if (exists && strategy === 'skip') {
              skipped.engines += 1;
              continue;
            }
            const targetAsset =
              exists && strategy === 'rename'
                ? {
                    ...structuredClone(asset),
                    id: `${asset.id}_IMP_${Date.now().toString(36).toUpperCase()}`,
                    name: `${asset.name} (Imported)`,
                  }
                : structuredClone(asset);
            const rec: EngineRecord = {
              ...wrapRecord(
                targetAsset.id,
                RECORD_SCHEMA_VERSIONS.engine,
                targetAsset,
                targetAsset.createdAt,
                targetAsset.updatedAt,
              ),
              architecture: targetAsset.architecture,
              source: 'custom',
            };
            await requestToPromise(engStore.put(rec));
            imported.engines += 1;
          }

          const vehStore = tx.objectStore(STORE_NAMES.vehicles);
          for (const v of bundle.payload.vehicles) {
            const exists = Boolean(await requestToPromise(vehStore.getKey(v.vehicleId)));
            if (exists && strategy !== 'overwrite') {
              skipped.vehicles += 1;
              continue;
            }
            const ts = v.updatedAt || Date.now();
            const rec: VehicleConfigRecord = {
              ...wrapRecord(v.vehicleId, RECORD_SCHEMA_VERSIONS.vehicle, v, ts, ts),
              vehicleId: v.vehicleId,
            };
            await requestToPromise(vehStore.put(rec));
            imported.vehicles += 1;
          }

          const cfgStore = tx.objectStore(STORE_NAMES.engineeringConfigs);
          for (const c of bundle.payload.engineeringConfigs) {
            const exists = Boolean(await requestToPromise(cfgStore.getKey(c.vehicleId)));
            if (exists && strategy !== 'overwrite') {
              skipped.engineeringConfigs += 1;
              continue;
            }
            const ts = c.updatedAt || Date.now();
            const rec: EngineeringConfigRecord = {
              ...wrapRecord(c.vehicleId, RECORD_SCHEMA_VERSIONS.engineeringConfig, c, ts, ts),
              vehicleId: c.vehicleId,
            };
            await requestToPromise(cfgStore.put(rec));
            imported.engineeringConfigs += 1;
          }

          const saveStore = tx.objectStore(STORE_NAMES.gameSaves);
          for (const s of bundle.payload.gameSaves) {
            const exists = Boolean(await requestToPromise(saveStore.getKey(s.id)));
            if (exists && strategy === 'skip') {
              skipped.gameSaves += 1;
              continue;
            }
            const targetId =
              exists && strategy === 'rename'
                ? `${s.id}_imp_${Date.now().toString(36)}`
                : s.id;
            const rec: GameSaveRecord = {
              ...wrapRecord(targetId, RECORD_SCHEMA_VERSIONS.gameSave, s.payload, s.createdAt, s.updatedAt),
              name: s.payload.name,
            };
            await requestToPromise(saveStore.put(rec));
            imported.gameSaves += 1;
          }

          const metaRec: MetadataRecord = {
            key: METADATA_KEYS.lastBackupImportAt,
            value: new Date().toISOString(),
            updatedAt: Date.now(),
          };
          await requestToPromise(tx.objectStore(STORE_NAMES.metadata).put(metaRec));
        },
      );

      return { applied: true, strategy, imported, skipped };
    } catch (err) {
      return {
        applied: false,
        strategy,
        imported: empty,
        skipped: empty,
        error: err instanceof Error ? err.message : 'Failed to apply backup transactionally.',
      };
    }
  }
}
