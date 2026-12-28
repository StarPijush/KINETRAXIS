export const KINETRAXIS_DB_NAME = 'kinetraxis_db';
export const KINETRAXIS_DB_VERSION = 1;

export const STORE_NAMES = {
  engines: 'engines',
  vehicles: 'vehicles',
  engineeringConfigs: 'engineering_configs',
  gameSaves: 'game_saves',
  metadata: 'metadata',
} as const;

export type ActiveStoreName = (typeof STORE_NAMES)[keyof typeof STORE_NAMES];

/**
 * Reserved store names planned for future phases (NOT created or implemented in Phase 0).
 */
export const RESERVED_FUTURE_STORES = [
  'company_saves',
  'sandbox_states',
  'replays',
  'world_data',
  'manufacturing_data',
] as const;

export const RECORD_SCHEMA_VERSIONS = {
  engine: 1,
  vehicle: 1,
  engineeringConfig: 2,
  gameSave: 1,
} as const;

export const METADATA_KEYS = {
  localStorageMigration: 'migration.localStorage.v1',
  lastBackupExportAt: 'backup.lastExportAt',
  lastBackupImportAt: 'backup.lastImportAt',
} as const;
