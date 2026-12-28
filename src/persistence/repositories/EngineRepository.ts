import type { CustomEngineAsset } from '../../engine/library/EngineLibraryTypes';
import { requestToPromise, type KinetraxisDatabase } from '../core/Database';
import { RECORD_SCHEMA_VERSIONS, STORE_NAMES } from '../core/DatabaseSchema';
import {
  PersistenceError,
  verifyRecordIntegrity,
  wrapRecord,
  type EngineRecord,
} from '../core/PersistenceTypes';

export class EngineRepository {
  private readonly db: KinetraxisDatabase;

  constructor(db: KinetraxisDatabase) {
    this.db = db;
  }

  public toRecord(asset: CustomEngineAsset, createdAt?: number): EngineRecord {
    const base = wrapRecord(
      asset.id,
      RECORD_SCHEMA_VERSIONS.engine,
      asset,
      createdAt ?? asset.createdAt,
      asset.updatedAt,
    );
    return {
      ...base,
      architecture: asset.architecture,
      source: 'custom',
    };
  }

  public async listAll(): Promise<{ assets: CustomEngineAsset[]; corruptedIds: string[] }> {
    return this.db.runTransaction(STORE_NAMES.engines, 'readonly', async (tx) => {
      const records = (await requestToPromise(
        tx.objectStore(STORE_NAMES.engines).getAll(),
      )) as EngineRecord[];
      const assets: CustomEngineAsset[] = [];
      const corruptedIds: string[] = [];
      for (const rec of records) {
        if (!verifyRecordIntegrity(rec)) {
          corruptedIds.push(rec?.id ?? 'unknown');
          continue;
        }
        assets.push(structuredClone(rec.payload));
      }
      assets.sort((a, b) => b.updatedAt - a.updatedAt);
      return { assets, corruptedIds };
    });
  }

  public async getById(id: string): Promise<CustomEngineAsset | undefined> {
    return this.db.runTransaction(STORE_NAMES.engines, 'readonly', async (tx) => {
      const rec = (await requestToPromise(
        tx.objectStore(STORE_NAMES.engines).get(id),
      )) as EngineRecord | undefined;
      if (!rec) return undefined;
      if (!verifyRecordIntegrity(rec)) {
        throw new PersistenceError(
          'CORRUPTED_RECORD',
          `Engine record "${id}" failed integrity checksum verification.`,
        );
      }
      return structuredClone(rec.payload);
    });
  }

  public async put(asset: CustomEngineAsset): Promise<EngineRecord> {
    const record = this.toRecord(asset);
    await this.db.runTransaction(STORE_NAMES.engines, 'readwrite', async (tx) => {
      await requestToPromise(tx.objectStore(STORE_NAMES.engines).put(record));
    });
    return record;
  }

  public async putMany(assets: CustomEngineAsset[]): Promise<void> {
    await this.db.runTransaction(STORE_NAMES.engines, 'readwrite', async (tx) => {
      const store = tx.objectStore(STORE_NAMES.engines);
      for (const asset of assets) {
        await requestToPromise(store.put(this.toRecord(asset)));
      }
    });
  }

  public async delete(id: string): Promise<void> {
    await this.db.runTransaction(STORE_NAMES.engines, 'readwrite', async (tx) => {
      await requestToPromise(tx.objectStore(STORE_NAMES.engines).delete(id));
    });
  }

  public async clear(): Promise<void> {
    await this.db.runTransaction(STORE_NAMES.engines, 'readwrite', async (tx) => {
      await requestToPromise(tx.objectStore(STORE_NAMES.engines).clear());
    });
  }
}
