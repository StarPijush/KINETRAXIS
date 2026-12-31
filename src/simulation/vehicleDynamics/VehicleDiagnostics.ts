import {
  eulerZYXFromQuat,
  lengthVec3,
  vec3,
  worldToBodyDirInto,
  type Vec3,
} from '../dynamics/CoordinateTransforms';
import type { VehicleDiagnosticsState, VehicleSimulationState } from '../vehicle/VehicleState';

/**
 * Updates body-frame kinematics, attitude angles, axle/side load distribution,
 * and contact counts for telemetry snapshots and tests.
 * Zero-allocation via scratch vectors.
 */
export class VehicleDiagnosticsUpdater {
  private readonly scratchBodyVel: Vec3 = vec3();
  private readonly scratchBodyAcc: Vec3 = vec3();
  private readonly scratchBodyOmega: Vec3 = vec3();
  private readonly prevNormalLoads: [number, number, number, number] = [0, 0, 0, 0];
  private readonly prevContacts: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  private hasPrevSample = false;

  public resetHistory(): void {
    this.prevNormalLoads[0] = 0;
    this.prevNormalLoads[1] = 0;
    this.prevNormalLoads[2] = 0;
    this.prevNormalLoads[3] = 0;
    this.prevContacts[0] = false;
    this.prevContacts[1] = false;
    this.prevContacts[2] = false;
    this.prevContacts[3] = false;
    this.hasPrevSample = false;
  }

  public update(
    state: VehicleSimulationState,
    sanitizationsAdded: number,
    expectedStaticSagsM?: readonly [number, number, number, number],
    maxCompressionsM?: readonly [number, number, number, number],
    maxExtensionsM?: readonly [number, number, number, number],
  ): VehicleDiagnosticsState {
    const body = state.body;
    const d = state.diagnostics;

    worldToBodyDirInto(this.scratchBodyVel, body.orientation, body.linearVelocityWorldMS);
    worldToBodyDirInto(this.scratchBodyAcc, body.orientation, body.linearAccelerationWorldMS2);
    worldToBodyDirInto(this.scratchBodyOmega, body.orientation, body.angularVelocityWorldRadS);

    const euler = eulerZYXFromQuat(body.orientation);

    d.forwardSpeedMS = this.scratchBodyVel.x;
    d.lateralSpeedMS = this.scratchBodyVel.y;
    d.verticalSpeedMS = this.scratchBodyVel.z;
    d.totalSpeedMS = lengthVec3(body.linearVelocityWorldMS);
    d.rollAngleRad = euler.rollRad;
    d.pitchAngleRad = euler.pitchRad;
    d.yawAngleRad = euler.yawRad;
    d.yawRateRadS = this.scratchBodyOmega.z;
    d.longitudinalAccelMS2 = this.scratchBodyAcc.x;
    d.lateralAccelMS2 = this.scratchBodyAcc.y;

    let frontLoad = 0;
    let rearLoad = 0;
    let leftLoad = 0;
    let rightLoad = 0;
    let contactCount = 0;

    for (let i = 0; i < 4; i += 1) {
      const w = state.wheels[i];
      const susp = w.suspension;
      const inContact = w.contact.inContact;
      const fz = inContact ? w.contact.normalForceN : 0;
      if (inContact) contactCount += 1;
      if (w.isFront) frontLoad += fz;
      else rearLoad += fz;
      if (w.isLeft) leftLoad += fz;
      else rightLoad += fz;

      // Per-wheel read-only diagnostics
      if (expectedStaticSagsM) {
        susp.staticRideHeightErrorM = susp.compressionM - expectedStaticSagsM[i];
      }
      if (maxCompressionsM && maxExtensionsM) {
        if (susp.compressionM >= 0) {
          susp.travelUtilization = Math.min(1, susp.compressionM / Math.max(1e-4, maxCompressionsM[i]));
        } else {
          susp.travelUtilization = Math.min(1, Math.abs(susp.compressionM) / Math.max(1e-4, maxExtensionsM[i]));
        }
      }

      // Aggregate diagnostic counters
      if (susp.compressionM > d.maxCompressionM) d.maxCompressionM = susp.compressionM;
      if (-susp.compressionM > d.maxExtensionM) d.maxExtensionM = -susp.compressionM;
      if (susp.atCompressionLimit || (inContact && susp.atExtensionLimit)) {
        d.travelLimitHitsCount += 1;
      }
      if (susp.bumpStopActive) d.bumpStopHitsCount += 1;
      if (fz > d.maxNormalLoadN) d.maxNormalLoadN = fz;

      if (
        !Number.isFinite(susp.springForceN) ||
        !Number.isFinite(susp.dampingForceN) ||
        !Number.isFinite(susp.bumpStopForceN) ||
        !Number.isFinite(susp.totalForceN) ||
        !Number.isFinite(w.contact.normalForceN)
      ) {
        d.invalidForceCount += 1;
      }

      if (this.hasPrevSample) {
        if (this.prevContacts[i] && !inContact) {
          d.contactLossEventsCount += 1;
        }
        const deltaFz = Math.abs(fz - this.prevNormalLoads[i]);
        if (deltaFz > d.maxNormalLoadDeltaN) d.maxNormalLoadDeltaN = deltaFz;
      }
      this.prevNormalLoads[i] = fz;
      this.prevContacts[i] = inContact;
    }
    this.hasPrevSample = true;

    d.frontAxleNormalLoadN = frontLoad;
    d.rearAxleNormalLoadN = rearLoad;
    d.leftSideNormalLoadN = leftLoad;
    d.rightSideNormalLoadN = rightLoad;
    d.totalNormalLoadN = frontLoad + rearLoad;
    d.wheelsInContactCount = contactCount;
    d.numericalSanitizationsCount += sanitizationsAdded;

    return d;
  }
}
