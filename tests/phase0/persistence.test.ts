import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import {
  EngineRepository,
  EngineeringRepository,
  ExportService,
  ImportService,
  KinetraxisDatabase,
  LEGACY_STORAGE_KEYS,
  METADATA_KEYS,
  PersistenceError,
  STORE_NAMES,
  SaveRepository,
  VehicleRepository,
  createInMemoryEnumerableStorage,
  migrateLocalStorageToIndexedDb,
  requestToPromise,
} from '../../src/persistence/index.ts';
import { buildFactoryEnginePresets } from '../../src/engine/presets/enginePresets.ts';
import { createKx01ComponentRegistry } from '../../src/engineering/vehicle/registry/kx01Components.ts';
import { createKx01BaselineAssemblyGraph } from '../../src/engineering/vehicle/definitions/kx01Roadster.ts';
import {
  createBaselineEngineeringConfig,
  serializeEngineeringConfig,
} from '../../src/engineering/vehicle/configuration/VehicleConfigurationSchema.ts';
import { VEHICLES } from '../../src/data/vehicles.ts';
import { buildDefaultVehicleConfiguration } from '../../src/data/customization.ts';

function createIsolatedDb(suffix: string): KinetraxisDatabase {
  return new KinetraxisDatabase({
    dbName: `kinetraxis_test_${suffix}_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    version: 1,
    indexedDbFactory: new IDBFactory(),
  });
}

function makeSampleEngine(id: string, name: string) {
  const preset = buildFactoryEnginePresets()[0];
  return {
    ...structuredClone(preset),
    id,
    name,
    source: 'custom' as const,
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
  };
}

function makeSampleVehicleConfig(vehicleId = VEHICLES[0].id, paintColor = '#335577') {
  return {
    ...buildDefaultVehicleConfiguration(VEHICLES.find((v) => v.id === vehicleId) ?? VEHICLES[0]),
    paintColor,
    updatedAt: 1700000002000,
  };
}

function makeSampleEngineeringConfig(vehicleId = VEHICLES[0].id) {
  const registry = createKx01ComponentRegistry();
  const graph = createKx01BaselineAssemblyGraph(registry);
  return createBaselineEngineeringConfig(vehicleId, graph);
}

describe('IndexedDB Persistence, Migration & Backup', () => {
  let db: KinetraxisDatabase;

  beforeEach(async () => {
    db = createIsolatedDb('suite');
    await db.open();
  });

  it('creates all 5 Phase 0 object stores and supports schema upgrade migrations', async () => {
    const rawDb = await db.open();
    for (const storeName of Object.values(STORE_NAMES)) {
      assert.equal(rawDb.objectStoreNames.contains(storeName), true);
    }

    // Verify v1 -> v2 migration step runs cleanly
    const factory = new IDBFactory();
    const dbName = `mig_test_${Date.now()}`;
    const v1 = new KinetraxisDatabase({ dbName, version: 1, indexedDbFactory: factory });
    await v1.open();
    v1.close();

    const v2 = new KinetraxisDatabase({
      dbName,
      version: 2,
      indexedDbFactory: factory,
      migrations: [
        {
          toVersion: 2,
          description: 'Test v2 store',
          apply: (idb) => {
            idb.createObjectStore('test_v2_store', { keyPath: 'id' });
          },
        },
      ],
    });
    const rawV2 = await v2.open();
    assert.equal(rawV2.objectStoreNames.contains('test_v2_store'), true);
    v2.close();
  });

  it('performs full CRUD across Engine, Vehicle, Engineering, and Save repositories', async () => {
    const engineRepo = new EngineRepository(db);
    const vehicleRepo = new VehicleRepository(db);
    const engRepo = new EngineeringRepository(db);
    const saveRepo = new SaveRepository(db);

    const eng = makeSampleEngine('ENG_01', 'Test Turbo I4');
    await engineRepo.put(eng);
    assert.equal((await engineRepo.getById('ENG_01'))?.name, 'Test Turbo I4');
    assert.equal((await engineRepo.listAll()).assets.length, 1);

    const veh = makeSampleVehicleConfig(VEHICLES[0].id, '#112233');
    await vehicleRepo.put(veh);
    assert.equal((await vehicleRepo.getByVehicleId(veh.vehicleId))?.paintColor, '#112233');

    const engCfg = makeSampleEngineeringConfig(VEHICLES[0].id);
    await engRepo.put(engCfg);
    assert.equal((await engRepo.getByVehicleId(engCfg.vehicleId))?.vehicleId, engCfg.vehicleId);

    await saveRepo.put('save_1', { name: 'Slot One', appVersion: '0.1.0-phase0' });
    assert.equal((await saveRepo.getById('save_1'))?.name, 'Slot One');

    await engineRepo.delete('ENG_01');
    assert.equal(await engineRepo.getById('ENG_01'), undefined);
    await vehicleRepo.delete(veh.vehicleId);
    await engRepo.delete(engCfg.vehicleId);
    await saveRepo.delete('save_1');
    assert.equal((await saveRepo.listAll()).saves.length, 0);
  });

  it('detects corrupted records via integrity checksum verification', async () => {
    const engineRepo = new EngineRepository(db);
    await engineRepo.put(makeSampleEngine('ENG_CORRUPT', 'Original'));

    // Tamper directly with the stored payload without updating checksum
    await db.runTransaction(STORE_NAMES.engines, 'readwrite', async (tx) => {
      const store = tx.objectStore(STORE_NAMES.engines);
      const rec = await requestToPromise(store.get('ENG_CORRUPT'));
      rec.payload.name = 'Tampered!';
      await requestToPromise(store.put(rec));
    });

    await assert.rejects(
      () => engineRepo.getById('ENG_CORRUPT'),
      (err: unknown) => err instanceof PersistenceError && err.code === 'CORRUPTED_RECORD',
    );

    const listRes = await engineRepo.listAll();
    assert.equal(listRes.assets.length, 0);
    assert.deepEqual(listRes.corruptedIds, ['ENG_CORRUPT']);
  });

  it('rolls back ALL writes atomically when a transaction throws', async () => {
    const engineRepo = new EngineRepository(db);
    await assert.rejects(async () => {
      await db.runTransaction([STORE_NAMES.engines, STORE_NAMES.gameSaves], 'readwrite', async (tx) => {
        const rec = engineRepo.toRecord(makeSampleEngine('ENG_ROLLBACK', 'Should Rollback'));
        await requestToPromise(tx.objectStore(STORE_NAMES.engines).put(rec));
        throw new Error('Simulated mid-transaction crash');
      });
    }, /Simulated mid-transaction crash/);

    assert.equal(await engineRepo.getById('ENG_ROLLBACK'), undefined);
  });

  it('migrates legacy localStorage records safely, preserves originals, and is idempotent on retry', async () => {
    const engAsset = makeSampleEngine('CUSTOM_LEGACY_1', 'Legacy Inline 4');
    const vehConfig = makeSampleVehicleConfig(VEHICLES[0].id, '#aa4422');
    const engConfig = makeSampleEngineeringConfig(VEHICLES[0].id);

    const storage = createInMemoryEnumerableStorage({
      [LEGACY_STORAGE_KEYS.engineLibrary]: JSON.stringify({
        schemaVersion: 1,
        engines: [engAsset],
      }),
      [LEGACY_STORAGE_KEYS.vehicleConfigs]: JSON.stringify({
        [vehConfig.vehicleId]: vehConfig,
      }),
      [`${LEGACY_STORAGE_KEYS.engineeringConfigPrefix}${engConfig.vehicleId}`]:
        serializeEngineeringConfig(engConfig),
    });

    const status = await migrateLocalStorageToIndexedDb(db, { storage });
    assert.equal(status.completed, true);
    assert.equal(status.migratedEngines, 1);
    assert.equal(status.migratedVehicles, 1);
    assert.equal(status.migratedEngineeringConfigs, 1);

    // Original localStorage keys MUST be preserved
    assert.ok(storage.getItem(LEGACY_STORAGE_KEYS.engineLibrary));
    assert.ok(storage.getItem(LEGACY_STORAGE_KEYS.vehicleConfigs));
    assert.ok(storage.getItem(`${LEGACY_STORAGE_KEYS.engineeringConfigPrefix}${engConfig.vehicleId}`));

    // Retrying migration must NOT duplicate or corrupt existing data
    const retry = await migrateLocalStorageToIndexedDb(db, { storage, force: true });
    assert.equal(retry.completed, true);
    assert.equal(retry.migratedEngines, 0);
    assert.equal(retry.migratedVehicles, 0);
    assert.equal(retry.migratedEngineeringConfigs, 0);

    const meta = await db.getMetadata(METADATA_KEYS.localStorageMigration);
    assert.ok(meta);
    assert.equal((await new EngineRepository(db).getById('CUSTOM_LEGACY_1'))?.name, 'Legacy Inline 4');
  });

  it('exports and imports portable backups with duplicate detection and conflict strategies', async () => {
    const engineRepo = new EngineRepository(db);
    const vehicleRepo = new VehicleRepository(db);
    const engRepo = new EngineeringRepository(db);
    const saveRepo = new SaveRepository(db);

    await engineRepo.put(makeSampleEngine('ENG_EXP_1', 'Exported V8'));
    await vehicleRepo.put(makeSampleVehicleConfig(VEHICLES[0].id, '#224466'));
    await engRepo.put(makeSampleEngineeringConfig(VEHICLES[0].id));
    await saveRepo.put('save_exp_1', { name: 'Main Profile', appVersion: '0.1.0-phase0' });

    const exporter = new ExportService(db);
    const exported = await exporter.createBackup({ note: 'phase0-test' });
    assert.equal(exported.bundle.format, 'kinetraxis-backup');
    assert.equal(exported.bundle.integrity.counts.engines, 1);

    // Import into a clean DB
    const targetDb = createIsolatedDb('import_target');
    const importer = new ImportService(targetDb);
    const preview1 = await importer.previewBackup(exported.json);
    assert.equal(preview1.valid, true);
    assert.equal(preview1.duplicateEngineIds.length, 0);
    const apply1 = await importer.applyBackup(preview1, 'skip');
    assert.equal(apply1.applied, true);
    assert.equal(apply1.imported.engines, 1);
    assert.equal(apply1.imported.vehicles, 1);
    assert.equal(apply1.imported.engineeringConfigs, 1);
    assert.equal(apply1.imported.gameSaves, 1);

    // Re-importing should detect duplicates and respect 'skip' and 'rename'
    const preview2 = await importer.previewBackup(exported.json);
    assert.deepEqual(preview2.duplicateEngineIds, ['ENG_EXP_1']);
    const applySkip = await importer.applyBackup(preview2, 'skip');
    assert.equal(applySkip.skipped.engines, 1);
    assert.equal(applySkip.imported.engines, 0);

    const applyRename = await importer.applyBackup(preview2, 'rename');
    assert.equal(applyRename.imported.engines, 1);
    assert.equal((await new EngineRepository(targetDb).listAll()).assets.length, 2);
  });

  it('rejects malformed, future-version, and checksum-tampered backups safely', async () => {
    const importer = new ImportService(db);

    const badJson = await importer.previewBackup('{ not json');
    assert.equal(badJson.valid, false);

    const wrongFormat = await importer.previewBackup(JSON.stringify({ format: 'other', exportVersion: 1 }));
    assert.equal(wrongFormat.valid, false);

    const exporter = new ExportService(db);
    await new EngineRepository(db).put(makeSampleEngine('ENG_GOOD', 'Good'));
    const valid = await exporter.createBackup();

    const tampered = structuredClone(valid.bundle);
    tampered.payload.engines[0].name = 'Modified without checksum update';
    const tamperedPreview = await importer.previewBackup(JSON.stringify(tampered));
    assert.equal(tamperedPreview.valid, false);
    assert.ok(tamperedPreview.errors.some((e) => e.includes('checksum')));

    const futureVer = structuredClone(valid.bundle);
    (futureVer as { exportVersion: number }).exportVersion = 99;
    const futurePreview = await importer.previewBackup(JSON.stringify(futureVer));
    assert.equal(futurePreview.valid, false);
    assert.ok(futurePreview.errors.some((e) => e.includes('exportVersion')));
  });
});
