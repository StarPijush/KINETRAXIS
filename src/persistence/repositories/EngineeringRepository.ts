import type { EngineeringVehicleConfiguration } from '../../engineering/vehicle/configuration/VehicleConfigurationSchema';
import { requestToPromise, type KinetraxisDatabase } from '../core/Database';
import { RECORD_SCHEMA_VERSIONS, STORE_NAMES } from '../core/DatabaseSchema';
import {
  PersistenceError,
  verifyRecordIntegrity,
  wrapRecord,
  type EngineeringConfigRecord,
} from '../core/PersistenceTypes';

export class EngineeringRepository {
  private readonly db: KinetraxisDatabase;

  constructor(db: KinetraxisDatabase) {
    this.db = db;
  }

  public toRecord(config: EngineeringVehicleConfiguration): EngineeringConfigRecord {
    const ts = config.updatedAt || Date.now();
    const base = wrapRecord(
      config.vehicleId,
      RECORD_SCHEMA_VERSIONS.engineeringConfig,
      config,
      ts,
      ts,
    );
    return {
      ...base,
      vehicleId: config.vehicleId,
    };
  }

  public async listAll(): Promise<{
    configs: EngineeringVehicleConfiguration[];
    corruptedIds: string[];
  }> {
    return this.db.runTransaction(STORE_NAMES.engineeringConfigs, 'readonly', async (tx) => {
      const records = (await requestToPromise(
        tx.objectStore(STORE_NAMES.engineeringConfigs).getAll(),
      )) as EngineeringConfigRecord[];
      const configs: EngineeringVehicleConfiguration[] = [];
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

  public async getByVehicleId(
    vehicleId: string,
  ): Promise<EngineeringVehicleConfiguration | undefined> {
    return this.db.runTransaction(STORE_NAMES.engineeringConfigs, 'readonly', async (tx) => {
      const rec = (await requestToPromise(
        tx.objectStore(STORE_NAMES.engineeringConfigs).get(vehicleId),
      )) as EngineeringConfigRecord | undefined;
      if (!rec) return undefined;
      if (!verifyRecordIntegrity(rec)) {
        throw new PersistenceError(
          'CORRUPTED_RECORD',
          `Engineering configuration "${vehicleId}" failed integrity checksum verification.`,
        );
      }
      return structuredClone(rec.payload);
    });
  }

  public async put(config: EngineeringVehicleConfiguration): Promise<EngineeringConfigRecord> {
    const record = this.toRecord(config);
    await this.db.runTransaction(STORE_NAMES.engineeringConfigs, 'readwrite', async (tx) => {
      await requestToPromise(tx.objectStore(STORE_NAMES.engineeringConfigs).put(record));
    });
    return record;
  }

  public async putMany(configs: EngineeringVehicleConfiguration[]): Promise<void> {
    await this.db.runTransaction(STORE_NAMES.engineeringConfigs, 'readwrite', async (tx) => {
      const store = tx.objectStore(STORE_NAMES.engineeringConfigs);
      for (const config of configs) {
        await requestToPromise(store.put(this.toRecord(config)));
      }
    });
  }

  public async delete(vehicleId: string): Promise<void> {
    await this.db.runTransaction(STORE_NAMES.engineeringConfigs, 'readwrite', async (tx) => {
      await requestToPromise(tx.objectStore(STORE_NAMES.engineeringConfigs).delete(vehicleId));
    });
  }

  public async clear(): Promise<void> {
    await this.db.runTransaction(STORE_NAMES.engineeringConfigs, 'readwrite', async (tx) => {
      await requestToPromise(tx.objectStore(STORE_NAMES.engineeringConfigs).clear());
    });
  }
}
