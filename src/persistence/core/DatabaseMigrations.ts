import { STORE_NAMES } from './DatabaseSchema';

export interface DatabaseMigrationStep {
  toVersion: number;
  description: string;
  apply: (db: IDBDatabase, transaction: IDBTransaction) => void;
}

/**
 * Ordered IndexedDB schema migrations.
 * Future phases append new steps (e.g., toVersion: 2 for sandbox_states/replays).
 */
export const DATABASE_MIGRATIONS: readonly DatabaseMigrationStep[] = [
  {
    toVersion: 1,
    description:
      'Initialize Phase 0 stores: engines, vehicles, engineering_configs, game_saves, metadata.',
    apply: (db) => {
      if (!db.objectStoreNames.contains(STORE_NAMES.engines)) {
        const store = db.createObjectStore(STORE_NAMES.engines, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
        store.createIndex('architecture', 'architecture', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_NAMES.vehicles)) {
        const store = db.createObjectStore(STORE_NAMES.vehicles, { keyPath: 'id' });
        store.createIndex('vehicleId', 'vehicleId', { unique: true });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_NAMES.engineeringConfigs)) {
        const store = db.createObjectStore(STORE_NAMES.engineeringConfigs, { keyPath: 'id' });
        store.createIndex('vehicleId', 'vehicleId', { unique: true });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_NAMES.gameSaves)) {
        const store = db.createObjectStore(STORE_NAMES.gameSaves, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
        store.createIndex('name', 'name', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_NAMES.metadata)) {
        db.createObjectStore(STORE_NAMES.metadata, { keyPath: 'key' });
      }
    },
  },
];

export function runDatabaseMigrations(
  db: IDBDatabase,
  transaction: IDBTransaction,
  oldVersion: number,
  newVersion: number,
  steps: readonly DatabaseMigrationStep[] = DATABASE_MIGRATIONS,
): void {
  const ordered = [...steps].sort((a, b) => a.toVersion - b.toVersion);
  for (const step of ordered) {
    if (step.toVersion > oldVersion && step.toVersion <= newVersion) {
      step.apply(db, transaction);
    }
  }
}
