import { requestToPromise, type KinetraxisDatabase } from '../core/Database';
import { RECORD_SCHEMA_VERSIONS, STORE_NAMES } from '../core/DatabaseSchema';
import {
  PersistenceError,
  verifyRecordIntegrity,
  wrapRecord,
  type GameSavePayload,
  type GameSaveRecord,
} from '../core/PersistenceTypes';

export class SaveRepository {
  private readonly db: KinetraxisDatabase;

  constructor(db: KinetraxisDatabase) {
    this.db = db;
  }

  public async listAll(): Promise<{ saves: GameSaveRecord[]; corruptedIds: string[] }> {
    return this.db.runTransaction(STORE_NAMES.gameSaves, 'readonly', async (tx) => {
      const records = (await requestToPromise(
        tx.objectStore(STORE_NAMES.gameSaves).getAll(),
      )) as GameSaveRecord[];
      const saves: GameSaveRecord[] = [];
      const corruptedIds: string[] = [];
      for (const rec of records) {
        if (!verifyRecordIntegrity(rec)) {
          corruptedIds.push(rec?.id ?? 'unknown');
          continue;
        }
        saves.push(rec);
      }
      saves.sort((a, b) => b.updatedAt - a.updatedAt);
      return { saves, corruptedIds };
    });
  }

  public async getById(id: string): Promise<GameSaveRecord | undefined> {
    return this.db.runTransaction(STORE_NAMES.gameSaves, 'readonly', async (tx) => {
      const rec = (await requestToPromise(
        tx.objectStore(STORE_NAMES.gameSaves).get(id),
      )) as GameSaveRecord | undefined;
      if (!rec) return undefined;
      if (!verifyRecordIntegrity(rec)) {
        throw new PersistenceError(
          'CORRUPTED_RECORD',
          `Game save "${id}" failed integrity checksum verification.`,
        );
      }
      return rec;
    });
  }

  public async put(id: string, payload: GameSavePayload, createdAt?: number): Promise<GameSaveRecord> {
    const base = wrapRecord(id, RECORD_SCHEMA_VERSIONS.gameSave, payload, createdAt);
    const record: GameSaveRecord = {
      ...base,
      name: payload.name,
    };
    await this.db.runTransaction(STORE_NAMES.gameSaves, 'readwrite', async (tx) => {
      await requestToPromise(tx.objectStore(STORE_NAMES.gameSaves).put(record));
    });
    return record;
  }

  public async delete(id: string): Promise<void> {
    await this.db.runTransaction(STORE_NAMES.gameSaves, 'readwrite', async (tx) => {
      await requestToPromise(tx.objectStore(STORE_NAMES.gameSaves).delete(id));
    });
  }

  public async clear(): Promise<void> {
    await this.db.runTransaction(STORE_NAMES.gameSaves, 'readwrite', async (tx) => {
      await requestToPromise(tx.objectStore(STORE_NAMES.gameSaves).clear());
    });
  }
}
