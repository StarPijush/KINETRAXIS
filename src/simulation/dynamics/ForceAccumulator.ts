import {
  crossVec3Into,
  isFiniteVec3,
  setVec3,
  vec3,
  type Vec3,
} from './CoordinateTransforms';

/**
 * Reusable zero-allocation force & torque accumulator in world space.
 * Moments are accumulated around the rigid-body Centre of Mass (CoM).
 */
export class ForceAccumulator {
  public readonly forceWorld: Vec3 = vec3();
  public readonly torqueWorld: Vec3 = vec3();

  private readonly scratchLeverArm: Vec3 = vec3();
  private readonly scratchMoment: Vec3 = vec3();

  public clear(): void {
    setVec3(this.forceWorld, 0, 0, 0);
    setVec3(this.torqueWorld, 0, 0, 0);
  }

  /** Adds a pure force at the CoM (world frame, N). */
  public addForceWorld(fx: number, fy: number, fz: number): void {
    if (!Number.isFinite(fx) || !Number.isFinite(fy) || !Number.isFinite(fz)) return;
    this.forceWorld.x += fx;
    this.forceWorld.y += fy;
    this.forceWorld.z += fz;
  }

  /** Adds a pure torque around the CoM (world frame, N·m). */
  public addTorqueWorld(tx: number, ty: number, tz: number): void {
    if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz)) return;
    this.torqueWorld.x += tx;
    this.torqueWorld.y += ty;
    this.torqueWorld.z += tz;
  }

  /**
   * Adds a force applied at a world-space point:
   *   F += F_world
   *   τ += (p_world - com_world) × F_world
   */
  public addForceAtWorldPoint(force: Vec3, pointWorld: Vec3, comWorld: Vec3): void {
    if (!isFiniteVec3(force) || !isFiniteVec3(pointWorld) || !isFiniteVec3(comWorld)) return;
    this.forceWorld.x += force.x;
    this.forceWorld.y += force.y;
    this.forceWorld.z += force.z;

    this.scratchLeverArm.x = pointWorld.x - comWorld.x;
    this.scratchLeverArm.y = pointWorld.y - comWorld.y;
    this.scratchLeverArm.z = pointWorld.z - comWorld.z;

    crossVec3Into(this.scratchMoment, this.scratchLeverArm, force);
    this.torqueWorld.x += this.scratchMoment.x;
    this.torqueWorld.y += this.scratchMoment.y;
    this.torqueWorld.z += this.scratchMoment.z;
  }
}
