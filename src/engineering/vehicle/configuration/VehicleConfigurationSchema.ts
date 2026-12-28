import type { VehicleAssemblyGraph, AssemblyValidationSummary } from '../assembly/VehicleAssemblyGraph';
import type { ComponentRegistry } from '../registry/ComponentRegistry';
import { createKx01BaselineAssemblyGraph } from '../definitions/kx01Roadster';

export const CURRENT_ENGINEERING_SCHEMA_VERSION = 2;

export interface EngineeringPaintConfig {
  colorHex: string;
  presetId: string | null;
  finish: 'metallic' | 'gloss' | 'satin' | 'matte';
  clearcoat: number;
}

export interface EngineeringVehicleConfiguration {
  schemaVersion: 2;
  vehicleId: string;
  /** Map of assembly slotId -> installed componentId (or null if removed). */
  installedComponents: Record<string, string | null>;
  paint: EngineeringPaintConfig;
  updatedAt: number;
}

export interface ConfigMigrationResult {
  ok: boolean;
  config?: EngineeringVehicleConfiguration;
  migratedFromVersion?: number | 'legacy-studio';
  error?: string;
}

export interface ConfigRestoreResult {
  graph: VehicleAssemblyGraph;
  validation: AssemblyValidationSummary;
  appliedSlots: number;
  errors: string[];
}

const DEFAULT_PAINT: EngineeringPaintConfig = {
  colorHex: '#8b9196',
  presetId: 'tungsten-silver',
  finish: 'metallic',
  clearcoat: 0.88,
};

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

function isPaintFinish(value: unknown): value is EngineeringPaintConfig['finish'] {
  return value === 'metallic' || value === 'gloss' || value === 'satin' || value === 'matte';
}

export function createBaselineEngineeringConfig(
  vehicleId: string,
  graph: VehicleAssemblyGraph,
  paint?: Partial<EngineeringPaintConfig>,
): EngineeringVehicleConfiguration {
  const installedComponents: Record<string, string | null> = {};
  for (const node of graph.getAllNodes()) {
    installedComponents[node.slotId] = node.componentId;
  }
  return {
    schemaVersion: CURRENT_ENGINEERING_SCHEMA_VERSION,
    vehicleId,
    installedComponents,
    paint: {
      colorHex: isHexColor(paint?.colorHex) ? paint.colorHex : DEFAULT_PAINT.colorHex,
      presetId:
        typeof paint?.presetId === 'string' || paint?.presetId === null
          ? paint.presetId
          : DEFAULT_PAINT.presetId,
      finish: isPaintFinish(paint?.finish) ? paint.finish : DEFAULT_PAINT.finish,
      clearcoat:
        typeof paint?.clearcoat === 'number' && Number.isFinite(paint.clearcoat)
          ? Math.min(1, Math.max(0, paint.clearcoat))
          : DEFAULT_PAINT.clearcoat,
    },
    updatedAt: 0,
  };
}

export function serializeEngineeringConfig(config: EngineeringVehicleConfiguration): string {
  return JSON.stringify(config);
}

/**
 * Migrates older configuration versions (v1 engineering schema or legacy studio paint config)
 * forward to CURRENT_ENGINEERING_SCHEMA_VERSION (v2).
 * Rejects corrupted payloads or unknown future schema versions cleanly.
 */
export function migrateEngineeringConfig(
  raw: unknown,
  registry: ComponentRegistry,
): ConfigMigrationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Configuration payload must be a JSON object.' };
  }

  const record = raw as Record<string, unknown>;

  // Already current schema version (v2)
  if (record.schemaVersion === 2) {
    if (typeof record.vehicleId !== 'string' || !record.vehicleId.trim()) {
      return { ok: false, error: 'Configuration v2 is missing vehicleId.' };
    }
    if (!record.installedComponents || typeof record.installedComponents !== 'object') {
      return { ok: false, error: 'Configuration v2 is missing installedComponents map.' };
    }
    const rawPaint = (record.paint ?? {}) as Partial<EngineeringPaintConfig>;
    const normalizedComponents: Record<string, string | null> = {};
    for (const [slotId, compId] of Object.entries(record.installedComponents as Record<string, unknown>)) {
      if (compId === null || typeof compId === 'string') {
        normalizedComponents[slotId] = compId;
      }
    }
    return {
      ok: true,
      config: {
        schemaVersion: 2,
        vehicleId: record.vehicleId,
        installedComponents: normalizedComponents,
        paint: {
          colorHex: isHexColor(rawPaint.colorHex) ? rawPaint.colorHex : DEFAULT_PAINT.colorHex,
          presetId:
            typeof rawPaint.presetId === 'string' || rawPaint.presetId === null
              ? rawPaint.presetId
              : DEFAULT_PAINT.presetId,
          finish: isPaintFinish(rawPaint.finish) ? rawPaint.finish : DEFAULT_PAINT.finish,
          clearcoat:
            typeof rawPaint.clearcoat === 'number' && Number.isFinite(rawPaint.clearcoat)
              ? Math.min(1, Math.max(0, rawPaint.clearcoat))
              : DEFAULT_PAINT.clearcoat,
        },
        updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : 0,
      },
    };
  }

  // Migrate v1 -> v2 (v1 stored flat `parts` map and `paintHex`/`paintFinish` keys)
  if (record.schemaVersion === 1) {
    const vehicleId = typeof record.vehicleId === 'string' ? record.vehicleId : 'KX-01';
    const baseline = createKx01BaselineAssemblyGraph(registry);
    const baselineConfig = createBaselineEngineeringConfig(vehicleId, baseline);
    const legacyParts =
      record.parts && typeof record.parts === 'object'
        ? (record.parts as Record<string, unknown>)
        : {};
    for (const [slotId, compId] of Object.entries(legacyParts)) {
      if (compId === null || typeof compId === 'string') {
        baselineConfig.installedComponents[slotId] = compId;
      }
    }
    baselineConfig.paint = {
      colorHex: isHexColor(record.paintHex) ? record.paintHex : baselineConfig.paint.colorHex,
      presetId: null,
      finish: isPaintFinish(record.paintFinish) ? record.paintFinish : baselineConfig.paint.finish,
      clearcoat:
        typeof record.clearcoat === 'number' && Number.isFinite(record.clearcoat)
          ? Math.min(1, Math.max(0, record.clearcoat))
          : baselineConfig.paint.clearcoat,
    };
    baselineConfig.updatedAt = typeof record.updatedAt === 'number' ? record.updatedAt : 0;
    return { ok: true, config: baselineConfig, migratedFromVersion: 1 };
  }

  // Reject unknown future schema versions
  if (typeof record.schemaVersion === 'number' && record.schemaVersion > CURRENT_ENGINEERING_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported future configuration schemaVersion ${record.schemaVersion} (max supported: ${CURRENT_ENGINEERING_SCHEMA_VERSION}).`,
    };
  }

  // Migrate legacy studio VehicleConfiguration (no schemaVersion, has paintColor/paintFinish)
  if ('paintColor' in record && 'paintFinish' in record) {
    const rawVehicleId = typeof record.vehicleId === 'string' ? record.vehicleId : 'KX-01';
    const vehicleId = rawVehicleId === 'kx-01-roadster' ? 'KX-01' : rawVehicleId;
    const baseline = createKx01BaselineAssemblyGraph(registry);
    const migrated = createBaselineEngineeringConfig(vehicleId, baseline, {
      colorHex: isHexColor(record.paintColor) ? record.paintColor : DEFAULT_PAINT.colorHex,
      presetId:
        typeof record.paintPresetId === 'string' || record.paintPresetId === null
          ? record.paintPresetId
          : null,
      finish: isPaintFinish(record.paintFinish) ? record.paintFinish : DEFAULT_PAINT.finish,
      clearcoat:
        typeof record.clearcoat === 'number' && Number.isFinite(record.clearcoat)
          ? record.clearcoat
          : DEFAULT_PAINT.clearcoat,
    });
    migrated.updatedAt = typeof record.updatedAt === 'number' ? record.updatedAt : 0;
    return { ok: true, config: migrated, migratedFromVersion: 'legacy-studio' };
  }

  return { ok: false, error: 'Unrecognized vehicle configuration format.' };
}

export function deserializeEngineeringConfig(
  json: string,
  registry: ComponentRegistry,
): ConfigMigrationResult {
  try {
    const parsed = JSON.parse(json) as unknown;
    return migrateEngineeringConfig(parsed, registry);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON payload.',
    };
  }
}

/**
 * Restores a serialized EngineeringVehicleConfiguration onto a fresh baseline assembly graph
 * and runs full compatibility & mass validation.
 */
export function restoreConfigToAssemblyGraph(
  config: EngineeringVehicleConfiguration,
  registry: ComponentRegistry,
): ConfigRestoreResult {
  const graph = createKx01BaselineAssemblyGraph(registry);
  const errors: string[] = [];
  let appliedSlots = 0;

  // Apply component overrides directly first so interdependent swaps restore deterministically,
  // then validate the complete assembled graph.
  for (const [slotId, componentId] of Object.entries(config.installedComponents)) {
    const node = graph.getNode(slotId);
    if (!node) {
      errors.push(`Unknown slot "${slotId}" ignored during restore.`);
      continue;
    }
    if (componentId !== null && !registry.has(componentId)) {
      errors.push(`Unknown component "${componentId}" for slot "${slotId}"; kept baseline.`);
      continue;
    }
    node.componentId = componentId;
    appliedSlots += 1;
  }

  graph.recomputeWorldTransforms();
  const validation = graph.validateAssembly();
  return { graph, validation, appliedSlots, errors };
}
