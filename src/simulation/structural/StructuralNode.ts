import { isFiniteVec3 } from '../dynamics/CoordinateTransforms';
import type { StructuralNodeSpec } from './StructuralTypes';

export function validateStructuralNodeSpec(spec: StructuralNodeSpec): StructuralNodeSpec {
  if (!spec || typeof spec !== 'object') {
    throw new RangeError('StructuralNodeSpec must be an object.');
  }
  if (!spec.id || typeof spec.id !== 'string' || spec.id.trim().length === 0) {
    throw new RangeError('StructuralNode.id must be a non-empty string.');
  }
  if (!spec.groupId || typeof spec.groupId !== 'string' || spec.groupId.trim().length === 0) {
    throw new RangeError(`StructuralNode(${spec.id}).groupId must be a non-empty string.`);
  }
  if (!spec.position || !isFiniteVec3(spec.position)) {
    throw new RangeError(`StructuralNode(${spec.id}).position must be finite.`);
  }
  if (spec.restPosition && !isFiniteVec3(spec.restPosition)) {
    throw new RangeError(`StructuralNode(${spec.id}).restPosition must be finite.`);
  }
  if (spec.velocity && !isFiniteVec3(spec.velocity)) {
    throw new RangeError(`StructuralNode(${spec.id}).velocity must be finite.`);
  }

  const isFixed = Boolean(spec.isFixed);
  if (!Number.isFinite(spec.massKg) || (!isFixed && spec.massKg <= 0) || (isFixed && spec.massKg < 0)) {
    throw new RangeError(
      `StructuralNode(${spec.id}).massKg must be finite and ${isFixed ? '>= 0 for fixed nodes' : '> 0 for dynamic nodes'} (got ${spec.massKg}).`,
    );
  }
  if (spec.collision?.radiusM !== undefined) {
    if (!Number.isFinite(spec.collision.radiusM) || spec.collision.radiusM <= 0) {
      throw new RangeError(`StructuralNode(${spec.id}).collision.radiusM must be finite and > 0.`);
    }
  }
  return spec;
}

export function createStructuralNodeSpec(
  options: StructuralNodeSpec,
): StructuralNodeSpec {
  return validateStructuralNodeSpec({
    ...options,
    isFixed: Boolean(options.isFixed),
    position: { ...options.position },
    restPosition: options.restPosition ? { ...options.restPosition } : { ...options.position },
    velocity: options.velocity ? { ...options.velocity } : { x: 0, y: 0, z: 0 },
  });
}
