# KINETRAXIS — Persistence Architecture (Phase 0)

## 1. Overview
Phase 0 replaces fragmented `localStorage`-only storage with a unified, versioned **IndexedDB** database (`kinetraxis_db`, version `1`) wrapped in atomic rollback transactions, deterministic integrity checksums, safe legacy migration, and portable JSON export/import.

`SettingsService` remains in `localStorage` (`kinetraxis.settings.v1`) because lightweight UI preferences do not require IndexedDB overhead.

## 2. Database Schema (`kinetraxis_db` v1)
| Object Store | Key Path | Indexes | Record Schema Version | Contents |
|---|---|---|---|---|
| `engines` | `id` | `updatedAt`, `architecture` | `1` | Custom Engine Workshop assets (`CustomEngineAsset`). |
| `vehicles` | `id` | `vehicleId` (unique), `updatedAt` | `1` | Vehicle customization configurations (`VehicleConfiguration`). |
| `engineering_configs` | `id` | `vehicleId` (unique), `updatedAt` | `2` | Modular KX-01 engineering assembly configs. |
| `game_saves` | `id` | `updatedAt`, `name` | `1` | Game save slot envelopes. |
| `metadata` | `key` | — | — | Migration status & backup timestamps. |

**Reserved Future Stores (NOT implemented in Phase 0):** `company_saves`, `sandbox_states`, `replays`, `world_data`, `manufacturing_data`.

## 3. Data Integrity & Transactions
- Every record envelope contains `{ id, schemaVersion, createdAt, updatedAt, checksum, payload }`.
- Checksums use deterministic canonicalized **FNV-1a 32-bit** hashing (`computeIntegrityChecksum`) to detect accidental tampering or corruption on read.
- `KinetraxisDatabase.runTransaction()` aborts the IndexedDB transaction on any thrown error, guaranteeing atomic rollback across multiple object stores.
- Quota errors are classified explicitly as `PersistenceError('QUOTA_EXCEEDED', ...)`.

## 4. Legacy `localStorage` Migration (`LocalStorageMigration.ts`)
Migrates:
- `kinetraxis.engineLibrary.v1` → `engines`
- `kinetraxis.vehicleConfigs.v1` → `vehicles`
- `kinetraxis.engineeringConfig.v2.*` → `engineering_configs`

Safety guarantees:
1. Validates every record before writing.
2. Writes atomically in a single multi-store transaction without overwriting existing IDs.
3. Re-reads and verifies checksums of every written record **after commit**.
4. Marks completion in `metadata` (`migration.localStorage.v1`).
5. **Preserves original `localStorage` keys** until manually cleared.
6. Fully idempotent and safe to retry.

## 5. Portable Backup Export / Import (`kinetraxis-backup` v1)
- JSON envelope includes `format`, `exportVersion`, `appVersion`, `exportedAt`, `schemaVersions`, `integrity` (algorithm, FNV-1a checksum, record counts), and `payload`.
- Imports always run **preview → confirm → atomic apply**:
  - Validates JSON syntax, format ID, schema/export versions, checksum, individual records, and internal duplicates.
  - Detects conflicts against local database records and supports `skip`, `rename` (engines & saves), or `overwrite`.
  - Never silently overwrites existing user data.
  - Accessible in **Settings → System → Local Configuration**.

## 6. Testing
Run `npx tsx --test tests/phase0/persistence.test.ts` (uses isolated in-memory `fake-indexeddb`, never touching real browser data).
