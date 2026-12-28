import type { VehicleConfiguration } from '../../data/customization';
import { requestToPromise, type KinetraxisDatabase } from '../core/Database';
import { RECORD_SCHEMA_VERSIONS, STORE_NAMES } from '../core/DatabaseSchema';
import {
  PersistenceError,
  verifyRecordIntegrity,
  wrapRecord,
  type VehicleConfigRecord,
} from '../core/PersistenceTypes';

export class VehicleRepository {
  private readonly db: KinetraxisDatabase;

  constructor(db: KinetraxisDatabase) {
    this.db = db;
  }

  public toRecord(config: VehicleConfiguration): VehicleConfigRecord {
    const base = wrapRecord(
      config.vehicleId,
      RECORD_SCHEMA_VERSIONS.vehicle,
      config,
      config.updatedAt || Date.now(),
      config.updatedAt || Date.now(),
    );
    return {
      ...base,
      vehicleId: config.vehicleId,
    };
  }

  public async listAll(): Promise<{ configs: VehicleConfiguration[]; corruptedIds: string[] }> {
    return this.db.runTransaction(STORE_NAMES.vehicles, 'readonly', async (tx) => {
      const records = (await requestToPromise(
        tx.objectStore(STORE_NAMES.vehicles).getAll(),
      )) as VehicleConfigRecord[];
      const configs: VehicleConfiguration[] = [];
      const corruptedIds: string[] = [];
      for (const rec of records) {
        if (!verifyRecordIntegrity(rec)) {
          corruptedIds.push(rec?.id ?? 'unknown');
          continue;
        }
        configs.push(structuredClone(rec.payload));
      }
      return { configs, corruptedIds };
    });
  }

  public async getByVehicleId(vehicleId: string): Promise<VehicleConfiguration | undefined> {
    return this.db.runTransaction(STORE_NAMES.vehicles, 'readonly', async (tx) => {
      const rec = (await requestToPromise(
        tx.objectStore(STORE_NAMES.vehicles).get(vehicleId),
      )) as VehicleConfigRecord | undefined;
      if (!rec) return undefined;
      if (!verifyRecordIntegrity(rec)) {
        throw new PersistenceError(
          'CORRUPTED_RECORD',
          `Vehicle configuration "${vehicleId}" failed integrity checksum verification.`,
        );
      }
      return structuredClone(rec.payload);
    });
  }

  public async put(config: VehicleConfiguration): Promise<VehicleConfigRecord> {
    const record = this.toRecord(config);
    await this.db.runTransaction(STORE_NAMES.vehicles, 'readwrite', async (tx) => {
      await requestToPromise(tx.objectStore(STORE_NAMES.vehicles).put(record));
    });
    return record;
  }

  public async putMany(configs: VehicleConfiguration[]): Promise<void> {
    await this.db.runTransaction(STORE_NAMES.vehicles, 'readwrite', async (tx) => {
      const store = tx.objectStore(STORE_NAMES.vehicles);
      for (const config of configs) {
        await requestToPromise(store.put(this.toRecord(config)));
      }
    });
  }

  public async delete(vehicleId: string): Promise<void> {
    await this.db.runTransaction(STORE_NAMES.vehicles, 'readwrite', async (tx) => {
      await requestToPromise(tx.objectStore(STORE_NAMES.vehicles).delete(vehicleId));
    });
  }

  public async clear(): Promise<void> {
    await this.db.runTransaction(STORE_NAMES.vehicles, 'readwrite', async (tx) => {
      await requestToPromise(tx.objectStore(STORE_NAMES.vehicles).clear());
    });
  }
}
