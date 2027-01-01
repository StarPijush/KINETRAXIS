import type { ParameterProvenance, StructuralMaterial } from './StructuralTypes';

const VALID_PROVENANCE = new Set<ParameterProvenance>([
  'REFERENCE_VALUE',
  'ESTIMATED',
  'PLACEHOLDER',
  'USER_CONFIGURED',
]);

export function validateStructuralMaterial(material: StructuralMaterial): StructuralMaterial {
  if (!material.id || typeof material.id !== 'string') {
    throw new RangeError('StructuralMaterial.id must be a non-empty string.');
  }
  if (!material.name || typeof material.name !== 'string') {
    throw new RangeError(`StructuralMaterial(${material.id}).name must be a non-empty string.`);
  }
  if (!Number.isFinite(material.youngsModulusPa) || material.youngsModulusPa <= 0) {
    throw new RangeError(`StructuralMaterial(${material.id}).youngsModulusPa must be finite and > 0.`);
  }
  if (!Number.isFinite(material.densityKgM3) || material.densityKgM3 <= 0) {
    throw new RangeError(`StructuralMaterial(${material.id}).densityKgM3 must be finite and > 0.`);
  }
  if (!Number.isFinite(material.tensileStrengthPa) || material.tensileStrengthPa <= 0) {
    throw new RangeError(`StructuralMaterial(${material.id}).tensileStrengthPa must be finite and > 0.`);
  }
  if (!Number.isFinite(material.compressiveStrengthPa) || material.compressiveStrengthPa <= 0) {
    throw new RangeError(`StructuralMaterial(${material.id}).compressiveStrengthPa must be finite and > 0.`);
  }
  if (!Number.isFinite(material.dampingRatio) || material.dampingRatio < 0 || material.dampingRatio > 5) {
    throw new RangeError(`StructuralMaterial(${material.id}).dampingRatio must be finite in [0, 5].`);
  }
  if (!Number.isFinite(material.failureStrain) || material.failureStrain <= 0 || material.failureStrain > 1) {
    throw new RangeError(`StructuralMaterial(${material.id}).failureStrain must be finite in (0, 1].`);
  }
  if (material.yieldTensilePa !== undefined && (!Number.isFinite(material.yieldTensilePa) || material.yieldTensilePa <= 0)) {
    throw new RangeError(`StructuralMaterial(${material.id}).yieldTensilePa must be finite and > 0.`);
  }
  if (
    material.yieldCompressivePa !== undefined &&
    (!Number.isFinite(material.yieldCompressivePa) || material.yieldCompressivePa <= 0)
  ) {
    throw new RangeError(`StructuralMaterial(${material.id}).yieldCompressivePa must be finite and > 0.`);
  }
  if (
    material.sectionBucklingFactor !== undefined &&
    (!Number.isFinite(material.sectionBucklingFactor) ||
      material.sectionBucklingFactor <= 0 ||
      material.sectionBucklingFactor > 1)
  ) {
    throw new RangeError(`StructuralMaterial(${material.id}).sectionBucklingFactor must be finite in (0, 1].`);
  }
  if (
    material.hardeningRatio !== undefined &&
    (!Number.isFinite(material.hardeningRatio) || material.hardeningRatio < 0 || material.hardeningRatio >= 1)
  ) {
    throw new RangeError(`StructuralMaterial(${material.id}).hardeningRatio must be finite in [0, 1).`);
  }
  if (!VALID_PROVENANCE.has(material.provenance)) {
    throw new RangeError(`StructuralMaterial(${material.id}).provenance '${material.provenance}' is invalid.`);
  }
  return material;
}

/**
 * Configurable baseline engineering material library (SI units).
 * Explicitly labelled with provenance status — NOT certified vehicle material test sheets.
 */
export const DEFAULT_STRUCTURAL_MATERIALS: Readonly<Record<string, StructuralMaterial>> = Object.freeze({
  mild_steel: Object.freeze(
    validateStructuralMaterial({
      id: 'mild_steel',
      name: 'Mild Carbon Steel (Reference)',
      youngsModulusPa: 200e9,
      densityKgM3: 7850,
      tensileStrengthPa: 400e6,
      compressiveStrengthPa: 250e6,
      yieldTensilePa: 250e6,
      yieldCompressivePa: 210e6,
      sectionBucklingFactor: 0.70,
      dampingRatio: 0.08,
      failureStrain: 0.20,
      hardeningRatio: 0.12,
      provenance: 'REFERENCE_VALUE',
      provenanceNote: 'Typical handbook textbook values for generic low-carbon mild steel; not certified for KX-01.',
    }),
  ),
  hsla_steel: Object.freeze(
    validateStructuralMaterial({
      id: 'hsla_steel',
      name: 'HSLA Automotive Steel (Estimated)',
      youngsModulusPa: 205e9,
      densityKgM3: 7850,
      tensileStrengthPa: 550e6,
      compressiveStrengthPa: 380e6,
      yieldTensilePa: 380e6,
      yieldCompressivePa: 310e6,
      sectionBucklingFactor: 0.65,
      dampingRatio: 0.07,
      failureStrain: 0.14,
      hardeningRatio: 0.15,
      provenance: 'ESTIMATED',
      provenanceNote: 'Representative estimated properties for high-strength low-alloy automotive structural steel.',
    }),
  ),
  aluminum_6061: Object.freeze(
    validateStructuralMaterial({
      id: 'aluminum_6061',
      name: 'Aluminum 6061-T6 (Reference)',
      youngsModulusPa: 68.9e9,
      densityKgM3: 2700,
      tensileStrengthPa: 310e6,
      compressiveStrengthPa: 276e6,
      yieldTensilePa: 276e6,
      yieldCompressivePa: 245e6,
      sectionBucklingFactor: 0.60,
      dampingRatio: 0.09,
      failureStrain: 0.12,
      hardeningRatio: 0.10,
      provenance: 'REFERENCE_VALUE',
      provenanceNote: 'Typical handbook reference properties for 6061-T6 alloy; not supplier-certified.',
    }),
  ),
  chassis_spaceframe_proto: Object.freeze(
    validateStructuralMaterial({
      id: 'chassis_spaceframe_proto',
      name: 'KX-01 Prototype Spaceframe Steel (Single Authoritative Source)',
      youngsModulusPa: 185e9,
      densityKgM3: 7800,
      tensileStrengthPa: 460e6,
      compressiveStrengthPa: 340e6,
      yieldTensilePa: 280e6,
      yieldCompressivePa: 220e6,
      sectionBucklingFactor: 0.50,
      dampingRatio: 0.12,
      failureStrain: 0.20,
      hardeningRatio: 0.15,
      provenance: 'PLACEHOLDER',
      provenanceNote:
        'Single authoritative prototype material for KX-01 spaceframe beams. Effective member limits derive as yield * area * sectionBucklingFactor (0.50 knockdown for welded hollow-tube HAZ/joint/local buckling in 1D truss). NOT certified crash data or 3D FEA.',
    }),
  ),
});

export function getStructuralMaterial(id: string): StructuralMaterial | undefined {
  return DEFAULT_STRUCTURAL_MATERIALS[id];
}
