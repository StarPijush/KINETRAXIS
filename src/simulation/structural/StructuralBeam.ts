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

export function createStructuralBeamSpec(spec: StructuralBeamSpec): StructuralBeamSpec {
  return validateStructuralBeamSpec({
    ...spec,
    mode: spec.mode ?? 'normal',
  });
}
