import type { CombinedContactMaterial, ContactMaterial } from './CollisionTypes';

/**
 * Configurable initial contact materials for Phase 5.1 testing and simulation.
 * Values are reasonable engineering starting estimates — NOT experimentally validated
 * vehicle crash/tribology measurements.
 */
export const DEFAULT_CONTACT_MATERIALS = Object.freeze({
  concrete: Object.freeze<ContactMaterial>({
    id: 'concrete',
    restitution: 0.12,
    staticFriction: 0.78,
    dynamicFriction: 0.62,
  }),
  asphalt: Object.freeze<ContactMaterial>({
    id: 'asphalt',
    restitution: 0.10,
    staticFriction: 0.85,
    dynamicFriction: 0.68,
  }),
  metal: Object.freeze<ContactMaterial>({
    id: 'metal',
    restitution: 0.22,
    staticFriction: 0.42,
    dynamicFriction: 0.30,
  }),
  rubber: Object.freeze<ContactMaterial>({
    id: 'rubber',
    restitution: 0.55,
    staticFriction: 0.95,
    dynamicFriction: 0.80,
  }),
  wood: Object.freeze<ContactMaterial>({
    id: 'wood',
    restitution: 0.25,
    staticFriction: 0.55,
    dynamicFriction: 0.42,
  }),
});

export function validateContactMaterial(material: ContactMaterial): ContactMaterial {
  if (!material.id || typeof material.id !== 'string') {
    throw new RangeError('ContactMaterial.id must be a non-empty string.');
  }
  if (!Number.isFinite(material.restitution) || material.restitution < 0 || material.restitution > 1) {
    throw new RangeError(
      `ContactMaterial(${material.id}).restitution must be finite in [0, 1] (got ${material.restitution}).`,
    );
  }
  if (!Number.isFinite(material.staticFriction) || material.staticFriction < 0) {
    throw new RangeError(
      `ContactMaterial(${material.id}).staticFriction must be finite and >= 0 (got ${material.staticFriction}).`,
    );
  }
  if (!Number.isFinite(material.dynamicFriction) || material.dynamicFriction < 0) {
    throw new RangeError(
      `ContactMaterial(${material.id}).dynamicFriction must be finite and >= 0 (got ${material.dynamicFriction}).`,
    );
  }
  if (material.dynamicFriction > material.staticFriction) {
    throw new RangeError(
      `ContactMaterial(${material.id}).dynamicFriction (${material.dynamicFriction}) must not exceed staticFriction (${material.staticFriction}).`,
    );
  }
  return material;
}

/**
 * Combines two materials deterministically (symmetric: combine(A, B) == combine(B, A)).
 *
 * Rules:
 * - Restitution: conservative minimum `min(eA, eB)` so stiff metallic chassis contacts
 *   against concrete/asphalt do not exhibit unrealistic rubber-like rebound.
 * - Friction (static & dynamic): geometric mean `sqrt(muA * muB)`, matching common
 *   realtime rigid-body engine practice while clamping dynamic <= static.
 */
export function combineContactMaterials(
  a: ContactMaterial,
  b: ContactMaterial,
): CombinedContactMaterial {
  const restitution = Math.min(a.restitution, b.restitution);
  const staticFriction = Math.sqrt(Math.max(0, a.staticFriction * b.staticFriction));
  const rawDynamic = Math.sqrt(Math.max(0, a.dynamicFriction * b.dynamicFriction));
  return {
    restitution,
    staticFriction,
    dynamicFriction: Math.min(staticFriction, rawDynamic),
  };
}
