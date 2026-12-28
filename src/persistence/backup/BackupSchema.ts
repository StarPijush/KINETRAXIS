import type { CustomEngineAsset } from '../../engine/library/EngineLibraryTypes';
import type { VehicleConfiguration } from '../../data/customization';
import type { EngineeringVehicleConfiguration } from '../../engineering/vehicle/configuration/VehicleConfigurationSchema';
import type { GameSavePayload } from '../core/PersistenceTypes';

export const BACKUP_FORMAT_ID = 'kinetraxis-backup';
export const BACKUP_EXPORT_VERSION = 1;

export interface BackupPayload {
  engines: CustomEngineAsset[];
  vehicles: VehicleConfiguration[];
  engineeringConfigs: EngineeringVehicleConfiguration[];
  gameSaves: Array<{ id: string; payload: GameSavePayload; createdAt: number; updatedAt: number }>;
  metadata: Record<string, unknown>;
}

export interface BackupIntegrityMeta {
  algorithm: 'fnv1a-32';
  checksum: string;
  counts: {
    engines: number;
    vehicles: number;
    engineeringConfigs: number;
    gameSaves: number;
  };
}

/**
 * Documented portable JSON backup envelope (Phase 0).
 */
export interface KinetraxisBackupBundle {
  format: typeof BACKUP_FORMAT_ID;
  exportVersion: typeof BACKUP_EXPORT_VERSION;
  appVersion: string;
  exportedAt: string;
  schemaVersions: {
    engine: number;
    vehicle: number;
    engineeringConfig: number;
    gameSave: number;
  };
  integrity: BackupIntegrityMeta;
  payload: BackupPayload;
}
