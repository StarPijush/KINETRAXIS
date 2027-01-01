import type { StructuralBeamMode, StructuralBeamSpec, StructuralMaterial } from './StructuralTypes';

const VALID_BEAM_MODES = new Set<StructuralBeamMode>([
  'normal',
  'tension_only',
  'compression_only',
  'link',
]);

export function validateStructuralBeamSpec(spec: StructuralBeamSpec): StructuralBeamSpec {
  if (!spec || typeof spec !== 'object') {
    throw new RangeError('StructuralBeamSpec must be an object.');
  }
  if (!spec.id || typeof spec.id !== 'string' || spec.id.trim().length === 0) {
    throw new RangeError('StructuralBeam.id must be a non-empty string.');
  }
  if (!spec.nodeAId || typeof spec.nodeAId !== 'string') {
    throw new RangeError(`StructuralBeam(${spec.id}).nodeAId must be a non-empty string.`);
  }
  if (!spec.nodeBId || typeof spec.nodeBId !== 'string') {
    throw new RangeError(`StructuralBeam(${spec.id}).nodeBId must be a non-empty string.`);
  }
  if (spec.nodeAId === spec.nodeBId) {
    throw new RangeError(
      `StructuralBeam(${spec.id}) must never connect node '${spec.nodeAId}' to itself.`,
    );
  }
  if (spec.restLengthM !== undefined && (!Number.isFinite(spec.restLengthM) || spec.restLengthM <= 0)) {
    throw new RangeError(`StructuralBeam(${spec.id}).restLengthM must be finite and > 0.`);
  }
  if (spec.stiffnessNM !== undefined && (!Number.isFinite(spec.stiffnessNM) || spec.stiffnessNM <= 0)) {
    throw new RangeError(`StructuralBeam(${spec.id}).stiffnessNM must be finite and > 0.`);
  }
  if (!Number.isFinite(spec.dampingNSM) || spec.dampingNSM < 0) {
    throw new RangeError(`StructuralBeam(${spec.id}).dampingNSM must be finite and >= 0.`);
  }
  if (
    spec.crossSectionAreaM2 !== undefined &&
    (!Number.isFinite(spec.crossSectionAreaM2) || spec.crossSectionAreaM2 <= 0)
  ) {
    throw new RangeError(`StructuralBeam(${spec.id}).crossSectionAreaM2 must be finite and > 0.`);
  }
  if (!Number.isFinite(spec.maxTensionN) || spec.maxTensionN <= 0) {
    throw new RangeError(`StructuralBeam(${spec.id}).maxTensionN must be finite and > 0.`);
  }
  if (!Number.isFinite(spec.maxCompressionN) || spec.maxCompressionN <= 0) {
    throw new RangeError(`StructuralBeam(${spec.id}).maxCompressionN must be finite and > 0.`);
  }
  if (spec.breakStrain !== undefined && (!Number.isFinite(spec.breakStrain) || spec.breakStrain <= 0)) {
    throw new RangeError(`StructuralBeam(${spec.id}).breakStrain must be finite and > 0.`);
  }
  const mode = spec.mode ?? 'normal';
  if (!VALID_BEAM_MODES.has(mode)) {
    throw new RangeError(`StructuralBeam(${spec.id}).mode '${mode}' is invalid.`);
  }
  return spec;
}

/** Computes analytical 1D axial rod stiffness k = E * A / L0 (N/m). */
export function computeAxialStiffnessNM(
  material: StructuralMaterial,
  crossSectionAreaM2: number,
  restLengthM: number,
): number {
  if (restLengthM <= 0 || crossSectionAreaM2 <= 0) {
    throw new RangeError('Axial stiffness requires strictly positive area and rest length.');
  }
  return (material.youngsModulusPa * crossSectionAreaM2) / restLengthM;
}

export interface DerivedBeamLimits {
  readonly maxTensionN: number;
  readonly maxCompressionN: number;
  readonly breakStrain: number;
  readonly hardeningRatio: number;
  readonly fractureStressMultiplier: number;
  readonly effectiveTensionStressPa: number;
  readonly effectiveCompressionStressPa: number;
}

/**
 * Derives authoritative 1D beam yield, fracture, and hardening limits directly from
 * a single `StructuralMaterial` definition and member cross-sectional area (SI units).
 * Eliminates duplicated hardcoded force limits in vehicle chassis manifests.
 */
export function deriveBeamLimitsFromMaterial(
  material: StructuralMaterial,
  crossSectionAreaM2: number,
  options?: {
    tensionSectionFactor?: number;
    compressionSectionFactor?: number;
  },
): DerivedBeamLimits {
  if (!Number.isFinite(crossSectionAreaM2) || crossSectionAreaM2 <= 0) {
    throw new RangeError('deriveBeamLimitsFromMaterial requires crossSectionAreaM2 > 0.');
  }
  const baseFactor = material.sectionBucklingFactor ?? 1.0;
  const fT = options?.tensionSectionFactor ?? baseFactor;
  const fC = options?.compressionSectionFactor ?? baseFactor;
  if (!Number.isFinite(fT) || fT <= 0 || fT > 1) {
    throw new RangeError(`Invalid tensionSectionFactor ${fT}; must be in (0, 1].`);
  }
  if (!Number.isFinite(fC) || fC <= 0 || fC > 1) {
    throw new RangeError(`Invalid compressionSectionFactor ${fC}; must be in (0, 1].`);
  }

  const yieldT = material.yieldTensilePa ?? material.tensileStrengthPa;
  const yieldC = material.yieldCompressivePa ?? material.compressiveStrengthPa;
  const effectiveTensionStressPa = yieldT * fT;
  const effectiveCompressionStressPa = yieldC * fC;
  const ratioT = material.tensileStrengthPa / yieldT;
  const ratioC = material.compressiveStrengthPa / yieldC;

  return {
    maxTensionN: effectiveTensionStressPa * crossSectionAreaM2,
    maxCompressionN: effectiveCompressionStressPa * crossSectionAreaM2,
    breakStrain: material.failureStrain,
    hardeningRatio: material.hardeningRatio ?? 0.15,
    fractureStressMultiplier: Math.max(1.15, Math.min(ratioT, ratioC) > 1 ? Math.max(ratioT, ratioC) : 1.6),
    effectiveTensionStressPa,
    effectiveCompressionStressPa,
  };
}

export function createStructuralBeamSpec(spec: StructuralBeamSpec): StructuralBeamSpec {
  return validateStructuralBeamSpec({
    ...spec,
    mode: spec.mode ?? 'normal',
  });
}
