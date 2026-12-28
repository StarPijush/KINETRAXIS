import { KinetraxisDatabase } from '../core/Database';
import { METADATA_KEYS, RECORD_SCHEMA_VERSIONS } from '../core/DatabaseSchema';
import { APP_VERSION, computeIntegrityChecksum } from '../core/PersistenceTypes';
import { EngineRepository } from '../repositories/EngineRepository';
import { VehicleRepository } from '../repositories/VehicleRepository';
import { EngineeringRepository } from '../repositories/EngineeringRepository';
import { SaveRepository } from '../repositories/SaveRepository';
import {
  BACKUP_EXPORT_VERSION,
  BACKUP_FORMAT_ID,
  type BackupPayload,
  type KinetraxisBackupBundle,
} from './BackupSchema';

export interface ExportBackupResult {
  bundle: KinetraxisBackupBundle;
  json: string;
  corruptedSkipped: {
    engines: string[];
    vehicles: string[];
    engineeringConfigs: string[];
    gameSaves: string[];
  };
}

export class ExportService {
  private readonly db: KinetraxisDatabase;
  private readonly engineRepo: EngineRepository;
  private readonly vehicleRepo: VehicleRepository;
  private readonly engineeringRepo: EngineeringRepository;
  private readonly saveRepo: SaveRepository;

  constructor(db: KinetraxisDatabase) {
    this.db = db;
    this.engineRepo = new EngineRepository(db);
    this.vehicleRepo = new VehicleRepository(db);
    this.engineeringRepo = new EngineeringRepository(db);
    this.saveRepo = new SaveRepository(db);
  }

  public async createBackup(extraMetadata?: Record<string, unknown>): Promise<ExportBackupResult> {
    const [enginesRes, vehiclesRes, engRes, savesRes] = await Promise.all([
      this.engineRepo.listAll(),
      this.vehicleRepo.listAll(),
      this.engineeringRepo.listAll(),
      this.saveRepo.listAll(),
    ]);

    const payload: BackupPayload = {
      engines: enginesRes.assets,
      vehicles: vehiclesRes.configs,
      engineeringConfigs: engRes.configs,
      gameSaves: savesRes.saves.map((s) => ({
        id: s.id,
        payload: structuredClone(s.payload),
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      })),
      metadata: {
        ...(extraMetadata ?? {}),
      },
    };

    const bundle: KinetraxisBackupBundle = {
      format: BACKUP_FORMAT_ID,
      exportVersion: BACKUP_EXPORT_VERSION,
      appVersion: APP_VERSION,
      exportedAt: new Date().toISOString(),
      schemaVersions: {
        engine: RECORD_SCHEMA_VERSIONS.engine,
        vehicle: RECORD_SCHEMA_VERSIONS.vehicle,
        engineeringConfig: RECORD_SCHEMA_VERSIONS.engineeringConfig,
        gameSave: RECORD_SCHEMA_VERSIONS.gameSave,
      },
      integrity: {
        algorithm: 'fnv1a-32',
        checksum: computeIntegrityChecksum(payload),
        counts: {
          engines: payload.engines.length,
          vehicles: payload.vehicles.length,
          engineeringConfigs: payload.engineeringConfigs.length,
          gameSaves: payload.gameSaves.length,
        },
      },
      payload,
    };

    await this.db.setMetadata(METADATA_KEYS.lastBackupExportAt, bundle.exportedAt);

    return {
      bundle,
      json: JSON.stringify(bundle, null, 2),
      corruptedSkipped: {
        engines: enginesRes.corruptedIds,
        vehicles: vehiclesRes.corruptedIds,
        engineeringConfigs: engRes.corruptedIds,
        gameSaves: savesRes.corruptedIds,
      },
    };
  }
}

export function triggerJsonDownload(filename: string, json: string): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
