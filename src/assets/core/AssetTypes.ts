import type { TransformSI, Vector3SI } from '../../engineering/core/units';

/**
 * Supported modular 3D asset container formats.
 */
export type AssetFormat = 'glb' | 'gltf';

export type AssetCategory = 'vehicle' | 'engine' | 'component' | 'environment' | 'fixture';

/**
 * KINETRAXIS internal coordinate convention (ISO 8855):
 *   +X forward, +Y left, +Z up, linear dimensions in metres.
 *
 * Standard glTF 2.0 assets use right-handed +Y up, +Z forward (or -Z forward).
 * Assets authored outside ISO 8855 MUST supply an explicit `importTransform`
 * rather than being silently mutated.
 */
export type CoordinateConvention = 'iso8855' | 'gltf-y-up' | 'custom';

export type AssetLoadStatus =
  | 'registered'
  | 'pending'
  | 'loading'
  | 'loaded'
  | 'failed'
  | 'cancelled'
  | 'disposed';

export type AssetErrorCode =
  | 'PENDING_ASSET_REF'
  | 'INVALID_URL'
  | 'UNSUPPORTED_FORMAT'
  | 'NETWORK_OR_NOT_FOUND'
  | 'ABORTED'
  | 'PARSE_ERROR'
  | 'VALIDATION_FAILED'
  | 'UNKNOWN';

export interface AssetLoadError {
  code: AssetErrorCode;
  assetId: string;
  url: string;
  message: string;
  details?: string;
}

export interface AssetLoadProgress {
  assetId: string;
  loadedBytes: number;
  totalBytes: number | null;
  fraction: number | null;
}

export interface AssetBoundingBoxSI {
  min: Vector3SI;
  max: Vector3SI;
  size: Vector3SI;
}

export interface InspectedNodeSummary {
  id: string;
  name: string;
  parentName: string | null;
  position: Vector3SI;
  rotation: Vector3SI;
  scale: Vector3SI;
}

export interface InspectedMeshSummary {
  id: string;
  name: string;
  materialName: string | null;
  vertexCount: number;
  indexCount: number;
  hasGeometry: boolean;
  boundingBox: AssetBoundingBoxSI | null;
}

export interface InspectedMaterialSummary {
  name: string;
  kind: string;
}

export interface AssetSceneInspection {
  format: AssetFormat;
  url: string;
  rootNodes: string[];
  nodes: InspectedNodeSummary[];
  meshes: InspectedMeshSummary[];
  materials: InspectedMaterialSummary[];
  bounds: AssetBoundingBoxSI | null;
}

export type ValidationSeverity = 'error' | 'warning' | 'info';

export interface AssetValidationIssue {
  severity: ValidationSeverity;
  code: string;
  message: string;
  nodeOrMesh?: string;
}

export interface AssetValidationReport {
  assetId: string;
  url: string;
  valid: boolean;
  coordinateConvention: CoordinateConvention;
  importTransformApplied: boolean;
  issues: AssetValidationIssue[];
  errorCount: number;
  warningCount: number;
}

export type AssetImportStatus =
  | 'pending-external-asset'
  | 'procedural-active'
  | 'license-review-required'
  | 'ready-verified'
  | 'rejected';

export interface AssetLicenseInfo {
  /** SPDX identifier or human-readable licence name (e.g. 'CC0-1.0', 'CC-BY-4.0', 'Proprietary'). */
  name: string;
  /** Original creator or studio attribution name. */
  author: string;
  /** Source URL or distribution origin. */
  sourceUrl?: string;
  attributionRequired: boolean;
  attributionText?: string;
  commercialUseAllowed: boolean;
  modificationAllowed: boolean;
  /** ISO date when licence terms were verified (omit if not yet verified). */
  verifiedAtIso?: string;
}

/**
 * Canonical base descriptor for any registered 3D asset.
 */
export interface BaseAssetDescriptor {
  assetId: string;
  version: string;
  category: AssetCategory;
  format: AssetFormat;
  url: string;
  coordinateConvention: CoordinateConvention;
  /** Optional explicit uniform SI scale multiplier applied on import (must be > 0). */
  assetScale?: number;
  /** Declared authored axes for pre-flight orientation checks. */
  upAxis?: 'Z' | 'Y';
  forwardAxis?: '+X' | '-X' | '+Z' | '-Z';
  /** Explicit transform applied at import boundary when convention !== 'iso8855'. */
  importTransform?: TransformSI & { scale?: Vector3SI };
  expectedRootNode?: string;
  expectedAttachmentNodes?: string[];
  expectedMaterialSlots?: string[];
  /** Human-readable provenance, import status & license metadata. */
  metadata: {
    label: string;
    description?: string;
    source: 'procedural-standin' | 'authored' | 'licensed-external' | 'test-fixture';
    importStatus?: AssetImportStatus;
    license?: string;
    licenseInfo?: AssetLicenseInfo;
    estimatedBytes?: number;
  };
}

export interface AssetLoadResult<TContainer = unknown> {
  ok: boolean;
  assetId: string;
  status: AssetLoadStatus;
  fromCache: boolean;
  durationMs: number;
  container?: TContainer;
  inspection?: AssetSceneInspection;
  validation?: AssetValidationReport;
  error?: AssetLoadError;
}

/**
 * Returns true if the URL uses an unsupported placeholder scheme such as `pending://`.
 */
export function isPendingAssetRef(url: string): boolean {
  return url.trim().toLowerCase().startsWith('pending://');
}

/**
 * Determines whether a URL can be passed to a real browser GLB/glTF loader.
 */
export function isLoadableAssetUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || isPendingAssetRef(trimmed)) return false;
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:')
  ) {
    return true;
  }
  return false;
}

export function detectAssetFormat(url: string): AssetFormat | null {
  const clean = url.split('?')[0].split('#')[0].trim().toLowerCase();
  if (clean.endsWith('.glb')) return 'glb';
  if (clean.endsWith('.gltf')) return 'gltf';
  if (clean.startsWith('data:model/gltf-binary')) return 'glb';
  if (clean.startsWith('data:model/gltf+json')) return 'gltf';
  return null;
}

/**
 * Parses a glTF 2.0 binary GLB header + JSON chunk purely in standard JS/ArrayBuffer
 * so automated tests and pre-flight validation can inspect fixtures without Babylon/GPU.
 */
export function parseGlbBinaryHeader(buffer: ArrayBuffer | Uint8Array): {
  valid: boolean;
  version?: number;
  totalLength?: number;
  json?: Record<string, unknown>;
  error?: string;
} {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 20) {
    return { valid: false, error: 'Buffer too short for a valid GLB 2.0 header.' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== 0x46546c67) {
    return { valid: false, error: `Invalid GLB magic value 0x${magic.toString(16)}.` };
  }
  const version = view.getUint32(4, true);
  if (version !== 2) {
    return { valid: false, error: `Unsupported GLB version ${version} (expected 2).` };
  }
  const totalLength = view.getUint32(8, true);
  if (totalLength > bytes.byteLength) {
    return { valid: false, error: `GLB header length (${totalLength}) exceeds buffer size (${bytes.byteLength}).` };
  }
  const jsonChunkLength = view.getUint32(12, true);
  const jsonChunkType = view.getUint32(16, true);
  if (jsonChunkType !== 0x4e4f534a) {
    return { valid: false, error: 'First GLB chunk is not JSON.' };
  }
  if (20 + jsonChunkLength > totalLength) {
    return { valid: false, error: 'GLB JSON chunk extends past declared total length.' };
  }
  try {
    const jsonBytes = bytes.subarray(20, 20 + jsonChunkLength);
    const jsonText = new TextDecoder('utf-8').decode(jsonBytes);
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    return { valid: true, version, totalLength, json: parsed };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Failed to parse GLB JSON chunk.',
    };
  }
}
