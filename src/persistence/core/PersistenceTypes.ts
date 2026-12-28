import type { CustomEngineAsset } from '../../engine/library/EngineLibraryTypes';
import type { VehicleConfiguration } from '../../data/customization';
import type { EngineeringVehicleConfiguration } from '../../engineering/vehicle/configuration/VehicleConfigurationSchema';

export const APP_VERSION = '0.1.0-phase0';

export type PersistenceErrorCode =
  | 'UNAVAILABLE'
  | 'QUOTA_EXCEEDED'
  | 'CORRUPTED_RECORD'
  | 'MIGRATION_FAILED'
  | 'TRANSACTION_FAILED'
  | 'NOT_FOUND'
  | 'VERSION_MISMATCH'
  | 'UNKNOWN';

export class PersistenceError extends Error {
  public readonly code: PersistenceErrorCode;
  public readonly causeDetail?: unknown;

  constructor(code: PersistenceErrorCode, message: string, causeDetail?: unknown) {
    super(message);
    this.name = 'PersistenceError';
    this.code = code;
    this.causeDetail = causeDetail;
  }
}

export interface PersistedRecordEnvelope<TPayload> {
  id: string;
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
  checksum: string;
  payload: TPayload;
}

export interface EngineRecord extends PersistedRecordEnvelope<CustomEngineAsset> {
  architecture: string;
  source: 'custom';
}

export interface VehicleConfigRecord extends PersistedRecordEnvelope<VehicleConfiguration> {
  vehicleId: string;
}

export interface EngineeringConfigRecord
  extends PersistedRecordEnvelope<EngineeringVehicleConfiguration> {
  vehicleId: string;
}

export interface GameSavePayload {
  name: string;
  description?: string;
  appVersion: string;
  activeVehicleId?: string;
  activeEngineId?: string;
  activeMapId?: string;
  notes?: string;
}

export interface GameSaveRecord extends PersistedRecordEnvelope<GameSavePayload> {
  name: string;
}

export interface MetadataRecord {
  key: string;
  value: unknown;
  updatedAt: number;
}

/**
 * Deterministic, synchronous FNV-1a 32-bit hex digest over JSON-serialized data.
 * Used for lightweight accidental-corruption detection in IndexedDB records and backups.
 */
export function computeIntegrityChecksum(value: unknown): string {
  const canonical = stableStringify(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fnv1a-${hash.toString(16).padStart(8, '0')}`;
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const pairs: string[] = [];
  for (const key of keys) {
    const v = obj[key];
    if (v === undefined) continue;
    pairs.push(`${JSON.stringify(key)}:${stableStringify(v)}`);
  }
  return `{${pairs.join(',')}}`;
}

export function wrapRecord<TPayload>(
  id: string,
  schemaVersion: number,
  payload: TPayload,
  createdAt?: number,
  updatedAt?: number,
): PersistedRecordEnvelope<TPayload> {
  const now = Date.now();
  return {
    id,
    schemaVersion,
    createdAt: createdAt ?? now,
    updatedAt: updatedAt ?? now,
    checksum: computeIntegrityChecksum(payload),
    payload: structuredClone(payload),
  };
}

export function verifyRecordIntegrity<TPayload>(
  record: PersistedRecordEnvelope<TPayload>,
): boolean {
  if (
    !record ||
    typeof record.id !== 'string' ||
    typeof record.schemaVersion !== 'number' ||
    typeof record.checksum !== 'string' ||
    record.payload === undefined
  ) {
    return false;
  }
  return computeIntegrityChecksum(record.payload) === record.checksum;
}
