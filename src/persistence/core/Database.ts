import {
  KINETRAXIS_DB_NAME,
  KINETRAXIS_DB_VERSION,
  STORE_NAMES,
  type ActiveStoreName,
} from './DatabaseSchema';
import {
  runDatabaseMigrations,
  type DatabaseMigrationStep,
} from './DatabaseMigrations';
import { PersistenceError, type MetadataRecord } from './PersistenceTypes';

export interface DatabaseOpenOptions {
  dbName?: string;
  version?: number;
  indexedDbFactory?: IDBFactory;
  migrations?: readonly DatabaseMigrationStep[];
}

function classifyIdbError(err: unknown, fallbackMessage: string): PersistenceError {
  if (err instanceof PersistenceError) return err;
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  const msg = err instanceof Error ? err.message : fallbackMessage;
  if (name === 'QuotaExceededError' || /quota/i.test(msg)) {
    return new PersistenceError('QUOTA_EXCEEDED', `Storage quota exceeded: ${msg}`, err);
  }
  return new PersistenceError('TRANSACTION_FAILED', msg || fallbackMessage, err);
}

/**
 * Promise helper wrapping a single IDBRequest.
 */
export function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(classifyIdbError(request.error, 'IndexedDB request failed.'));
  });
}

/**
 * Unified, versioned IndexedDB database manager.
 * Supports injectable IDBFactory for isolated Node testing with fake-indexeddb.
 */
export class KinetraxisDatabase {
  public readonly dbName: string;
  public readonly version: number;
  private readonly factory: IDBFactory | undefined;
  private readonly migrations: readonly DatabaseMigrationStep[] | undefined;
  private db: IDBDatabase | null = null;
  private openPromise: Promise<IDBDatabase> | null = null;

  constructor(options?: DatabaseOpenOptions) {
    this.dbName = options?.dbName ?? KINETRAXIS_DB_NAME;
    this.version = options?.version ?? KINETRAXIS_DB_VERSION;
    this.factory =
      options?.indexedDbFactory ??
      (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis
        ? globalThis.indexedDB
        : undefined);
    this.migrations = options?.migrations;
  }

  public isSupported(): boolean {
    return Boolean(this.factory);
  }

  public async open(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    if (this.openPromise) return this.openPromise;

    if (!this.factory) {
      throw new PersistenceError(
        'UNAVAILABLE',
        'IndexedDB is not available in this browser or runtime context.',
      );
    }

    this.openPromise = new Promise<IDBDatabase>((resolve, reject) => {
      try {
        const req = this.factory!.open(this.dbName, this.version);

        req.onupgradeneeded = (event) => {
          const db = req.result;
          const tx = req.transaction;
          if (!tx) {
            reject(
              new PersistenceError('MIGRATION_FAILED', 'Missing upgrade transaction during open.'),
            );
            return;
          }
          try {
            runDatabaseMigrations(
              db,
              tx,
              event.oldVersion,
              event.newVersion ?? this.version,
              this.migrations,
            );
          } catch (err) {
            tx.abort();
            reject(
              new PersistenceError(
                'MIGRATION_FAILED',
                err instanceof Error ? err.message : 'Database schema migration failed.',
                err,
              ),
            );
          }
        };

        req.onsuccess = () => {
          this.db = req.result;
          this.db.onversionchange = () => {
            this.close();
          };
          resolve(this.db);
        };

        req.onerror = () => {
          this.openPromise = null;
          reject(classifyIdbError(req.error, 'Failed to open IndexedDB database.'));
        };

        req.onblocked = () => {
          this.openPromise = null;
          reject(
            new PersistenceError(
              'TRANSACTION_FAILED',
              'Database open blocked by another active tab or connection.',
            ),
          );
        };
      } catch (err) {
        this.openPromise = null;
        reject(classifyIdbError(err, 'Failed to open IndexedDB database.'));
      }
    });

    return this.openPromise;
  }

  public close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    this.openPromise = null;
  }

  /**
   * Executes a multi-store atomic transaction.
   * Any thrown error aborts the transaction and rolls back ALL writes cleanly.
   */
  public async runTransaction<T>(
    storeNames: ActiveStoreName | ActiveStoreName[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T> | T,
  ): Promise<T> {
    const db = await this.open();
    const names = Array.isArray(storeNames) ? storeNames : [storeNames];
    const tx = db.transaction(names, mode);

    const completion = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(classifyIdbError(tx.error, 'IndexedDB transaction failed.'));
      tx.onabort = () =>
        reject(
          classifyIdbError(
            tx.error ?? new Error('Transaction aborted and rolled back.'),
            'IndexedDB transaction aborted.',
          ),
        );
    });

    let result: T;
    try {
      result = await work(tx);
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore if already aborted
      }
      await completion.catch(() => {
        // Re-throw original cause below
      });
      throw classifyIdbError(err, 'IndexedDB transaction rolled back.');
    }

    await completion;
    return result;
  }

  public async getMetadata<T = unknown>(key: string): Promise<T | undefined> {
    return this.runTransaction(STORE_NAMES.metadata, 'readonly', async (tx) => {
      const store = tx.objectStore(STORE_NAMES.metadata);
      const record = (await requestToPromise(store.get(key))) as MetadataRecord | undefined;
      return record ? (record.value as T) : undefined;
    });
  }

  public async setMetadata(key: string, value: unknown): Promise<void> {
    await this.runTransaction(STORE_NAMES.metadata, 'readwrite', async (tx) => {
      const store = tx.objectStore(STORE_NAMES.metadata);
      const record: MetadataRecord = { key, value, updatedAt: Date.now() };
      await requestToPromise(store.put(record));
    });
  }

  public async deleteDatabase(): Promise<void> {
    this.close();
    if (!this.factory) return;
    await new Promise<void>((resolve, reject) => {
      const req = this.factory!.deleteDatabase(this.dbName);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(classifyIdbError(req.error, 'Failed to delete database.'));
      req.onblocked = () => resolve();
    });
  }
}

let sharedDatabase: KinetraxisDatabase | null = null;

export function getSharedDatabase(): KinetraxisDatabase {
  if (!sharedDatabase) {
    sharedDatabase = new KinetraxisDatabase();
  }
  return sharedDatabase;
}
