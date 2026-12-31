import type { GearIndex } from '../core/SimulationTypes';
import type { SimulationSnapshot } from '../snapshots/SimulationSnapshot';

/**
 * Single immutable tick sample of longitudinal vehicle & drivetrain state.
 * Pure read-only telemetry extracted from SimulationSnapshot — never mutates simulation state.
 */
export interface LongitudinalSample {
  readonly tick: number;
  readonly simTimeS: number;
  readonly chassisPosX: number;
  readonly longitudinalVelocityMS: number;
  readonly longitudinalAccelMS2: number;
  readonly deltaVelocityMS: number;
  readonly engineRpm: number;
  readonly engineTorqueNm: number;
  readonly clutchEngagement: number;
  readonly clutchTransmittedTorqueNm: number;
  readonly gear: GearIndex;
  readonly transmissionOutputRpm: number;
  readonly drivenWheelOmegaRadS: readonly number[];
  readonly drivenWheelDriveTorqueNm: readonly number[];
  readonly drivenWheelLongForceN: readonly number[];
  readonly drivenWheelReactionTorqueNm: readonly number[];
  readonly drivenWheelSlipRatio: readonly number[];
  readonly totalTractiveForceN: number;
  readonly throttle: number;
  readonly brake: number;
  readonly clutch: number;
}

export interface LongitudinalAnomalyCounters {
  readonly velocitySignReversals: number;
  readonly accelSignReversals: number;
  readonly alternatingForceOscillations: number;
  readonly wheelSpeedDiscontinuities: number;
  readonly rpmDiscontinuities: number;
  readonly snapshotTickRollbacks: number;
  readonly snapshotTimeRegressions: number;
  readonly chassisPositionJumps: number;
  readonly highSpeedForceSpikes: number;
  readonly highSpeedAccelReversals: number;
  readonly highSpeedSlipSpikes: number;
}

export interface LongitudinalOscillationCounters {
  readonly sampleCount: number;
  readonly accelSignReversals: number;
  readonly velocitySignReversals: number;
  readonly totalTractiveForceSignReversals: number;
  readonly drivenWheelFxSignReversals: number;
  readonly clutchTorqueSignReversals: number;
  readonly engineRpmDirectionReversals: number;
  readonly maxAbsDeltaVelocityMS: number;
  readonly minAccelMS2: number;
  readonly maxAccelMS2: number;
  readonly maxAbsClutchTorqueJumpNm: number;
  readonly maxAbsFxJumpN: number;
  readonly maxAbsRpmStep: number;
}

export interface LongitudinalDiagnosticsReport {
  readonly counters: LongitudinalOscillationCounters;
  readonly anomalies: LongitudinalAnomalyCounters;
  readonly latestSample: LongitudinalSample | null;
  readonly samples: readonly LongitudinalSample[];
}

export interface LongitudinalDiagnosticsOptions {
  /** Maximum consecutive ticks retained in ring buffer (default 240 = 2 s at 120 Hz). */
  capacity?: number;
  /** Minimum acceleration magnitude (m/s²) to count a sign reversal (avoids float noise). */
  accelNoiseThresholdMS2?: number;
  /** Minimum velocity magnitude (m/s) to count a velocity sign reversal. */
  velocityNoiseThresholdMS?: number;
  /** Minimum force magnitude (N) to count a longitudinal force sign reversal. */
  forceNoiseThresholdN?: number;
  /** Minimum clutch torque magnitude (N·m) to count a clutch torque sign reversal. */
  torqueNoiseThresholdNm?: number;
  /** Minimum consecutive RPM delta (RPM) to count an RPM direction reversal. */
  rpmNoiseThreshold?: number;
  /** Threshold for wheel angular velocity discontinuity per snapshot (rad/s). */
  wheelDiscontinuityRadS?: number;
  /** Threshold for engine RPM discontinuity per snapshot (RPM). */
  rpmDiscontinuityRpm?: number;
  /** Threshold for unexpected chassis X displacement jump per snapshot (m). */
  positionJumpM?: number;
}

/**
 * Read-only longitudinal diagnostics recorder.
 * Consumes immutable SimulationSnapshot payloads and tracks per-tick kinematics,
 * drivetrain torque continuity, oscillation/sign-reversal counters, and automatic
 * anomaly flags without touching simulation internals or altering physics state.
 */
export class LongitudinalDiagnosticsRecorder {
  private readonly capacity: number;
  private readonly accelThreshold: number;
  private readonly velocityThreshold: number;
  private readonly forceThreshold: number;
  private readonly torqueThreshold: number;
  private readonly rpmThreshold: number;
  private readonly wheelDiscontinuityThreshold: number;
  private readonly rpmDiscontinuityThreshold: number;
  private readonly positionJumpThreshold: number;

  private readonly samples: LongitudinalSample[] = [];
  private prevSample: LongitudinalSample | null = null;
  private prevRpmDelta: number | null = null;
  private prevForceSign = 0;
  private prevForceFlipTick: number | null = null;

  private sampleCount = 0;
  private accelSignReversals = 0;
  private velocitySignReversals = 0;
  private totalTractiveForceSignReversals = 0;
  private drivenWheelFxSignReversals = 0;
  private clutchTorqueSignReversals = 0;
  private engineRpmDirectionReversals = 0;
  private maxAbsDeltaVelocityMS = 0;
  private minAccelMS2 = Number.POSITIVE_INFINITY;
  private maxAccelMS2 = Number.NEGATIVE_INFINITY;
  private maxAbsClutchTorqueJumpNm = 0;
  private maxAbsFxJumpN = 0;
  private maxAbsRpmStep = 0;
  private alternatingForceOscillations = 0;
  private wheelSpeedDiscontinuities = 0;
  private rpmDiscontinuities = 0;
  private snapshotTickRollbacks = 0;
  private snapshotTimeRegressions = 0;
  private chassisPositionJumps = 0;
  private highSpeedForceSpikes = 0;
  private highSpeedAccelReversals = 0;
  private highSpeedSlipSpikes = 0;

  constructor(options: LongitudinalDiagnosticsOptions = {}) {
    this.capacity = Math.max(1, Math.floor(options.capacity ?? 240));
    this.accelThreshold = Math.max(0, options.accelNoiseThresholdMS2 ?? 0.05);
    this.velocityThreshold = Math.max(0, options.velocityNoiseThresholdMS ?? 0.01);
    this.forceThreshold = Math.max(0, options.forceNoiseThresholdN ?? 5.0);
    this.torqueThreshold = Math.max(0, options.torqueNoiseThresholdNm ?? 2.0);
    this.rpmThreshold = Math.max(0, options.rpmNoiseThreshold ?? 5.0);
    this.wheelDiscontinuityThreshold = Math.max(0, options.wheelDiscontinuityRadS ?? 15.0);
    this.rpmDiscontinuityThreshold = Math.max(0, options.rpmDiscontinuityRpm ?? 250.0);
    this.positionJumpThreshold = Math.max(0, options.positionJumpM ?? 1.5);
  }

  /** Extracts a read-only LongitudinalSample from a SimulationSnapshot and updates counters. */
  public recordSnapshot(snapshot: SimulationSnapshot): Readonly<LongitudinalSample> {
    const vehicle = snapshot.vehicle;
    const vx = vehicle
      ? vehicle.diagnostics.forwardSpeedMS
      : snapshot.estimatedLongitudinalSpeedMS;
    const ax = vehicle ? vehicle.diagnostics.longitudinalAccelMS2 : 0;

    const drivenWheelOmegaRadS: number[] = [];
    const drivenWheelDriveTorqueNm: number[] = [];
    const drivenWheelLongForceN: number[] = [];
    const drivenWheelReactionTorqueNm: number[] = [];
    const drivenWheelSlipRatio: number[] = [];

    if (vehicle) {
      for (let i = 0; i < vehicle.wheels.length; i += 1) {
        const w = vehicle.wheels[i];
        if (w.isDriven) {
          drivenWheelOmegaRadS.push(w.angularVelocityRadS);
          drivenWheelDriveTorqueNm.push(w.driveTorqueNm);
          drivenWheelLongForceN.push(w.longitudinalForceN);
          drivenWheelReactionTorqueNm.push(w.tyreReactionTorqueNm);
          drivenWheelSlipRatio.push(w.slipRatio);
        }
      }
    } else {
      for (let i = 0; i < snapshot.wheels.length; i += 1) {
        const w = snapshot.wheels[i];
        if (w.isDriven) {
          drivenWheelOmegaRadS.push(w.angularVelocityRadS);
          drivenWheelDriveTorqueNm.push(w.driveTorqueNm);
          drivenWheelLongForceN.push(w.tractiveForceN);
          drivenWheelReactionTorqueNm.push(0);
          drivenWheelSlipRatio.push(0);
        }
      }
    }

    const deltaVelocityMS = this.prevSample ? vx - this.prevSample.longitudinalVelocityMS : 0;

    const chassisPosX = vehicle ? vehicle.positionWorldM.x : 0;
    const sample: LongitudinalSample = Object.freeze({
      tick: snapshot.tick,
      simTimeS: snapshot.simTimeS,
      chassisPosX,
      longitudinalVelocityMS: vx,
      longitudinalAccelMS2: ax,
      deltaVelocityMS,
      engineRpm: snapshot.engineRpm,
      engineTorqueNm: snapshot.engineTorqueNm,
      clutchEngagement: snapshot.clutchEngagement,
      clutchTransmittedTorqueNm: snapshot.clutchTransmittedTorqueNm,
      gear: snapshot.selectedGear,
      transmissionOutputRpm: snapshot.transmissionOutputRpm,
      drivenWheelOmegaRadS: Object.freeze(drivenWheelOmegaRadS),
      drivenWheelDriveTorqueNm: Object.freeze(drivenWheelDriveTorqueNm),
      drivenWheelLongForceN: Object.freeze(drivenWheelLongForceN),
      drivenWheelReactionTorqueNm: Object.freeze(drivenWheelReactionTorqueNm),
      drivenWheelSlipRatio: Object.freeze(drivenWheelSlipRatio),
      totalTractiveForceN: snapshot.totalTractiveForceN,
      throttle: snapshot.throttle,
      brake: snapshot.brake,
      clutch: snapshot.clutch,
    });

    this.sampleCount += 1;
    if (ax < this.minAccelMS2) this.minAccelMS2 = ax;
    if (ax > this.maxAccelMS2) this.maxAccelMS2 = ax;

    if (this.prevSample) {
      const p = this.prevSample;
      const absDv = Math.abs(deltaVelocityMS);
      if (absDv > this.maxAbsDeltaVelocityMS) this.maxAbsDeltaVelocityMS = absDv;

      if (snapshot.tick < p.tick) {
        this.snapshotTickRollbacks += 1;
      }
      if (snapshot.simTimeS < p.simTimeS - 1e-9) {
        this.snapshotTimeRegressions += 1;
      }
      if (Math.abs(chassisPosX - p.chassisPosX) > this.positionJumpThreshold) {
        this.chassisPositionJumps += 1;
      }

      if (
        Math.abs(p.longitudinalAccelMS2) > this.accelThreshold &&
        Math.abs(ax) > this.accelThreshold &&
        Math.sign(p.longitudinalAccelMS2) !== Math.sign(ax)
      ) {
        this.accelSignReversals += 1;
      }

      if (
        Math.abs(p.longitudinalVelocityMS) > this.velocityThreshold &&
        Math.abs(vx) > this.velocityThreshold &&
        Math.sign(p.longitudinalVelocityMS) !== Math.sign(vx)
      ) {
        this.velocitySignReversals += 1;
      }

      if (Math.abs(sample.totalTractiveForceN) > this.forceThreshold) {
        const curForceSign = Math.sign(sample.totalTractiveForceN);
        if (this.prevForceSign !== 0 && curForceSign !== this.prevForceSign) {
          this.totalTractiveForceSignReversals += 1;
          if (
            this.prevForceFlipTick !== null &&
            Math.abs(sample.tick - this.prevForceFlipTick) <= 3
          ) {
            this.alternatingForceOscillations += 1;
          }
          this.prevForceFlipTick = sample.tick;
        }
        this.prevForceSign = curForceSign;
      }

      const clutchJump = Math.abs(
        sample.clutchTransmittedTorqueNm - p.clutchTransmittedTorqueNm,
      );
      if (clutchJump > this.maxAbsClutchTorqueJumpNm) {
        this.maxAbsClutchTorqueJumpNm = clutchJump;
      }
      if (
        Math.abs(p.clutchTransmittedTorqueNm) > this.torqueThreshold &&
        Math.abs(sample.clutchTransmittedTorqueNm) > this.torqueThreshold &&
        Math.sign(p.clutchTransmittedTorqueNm) !== Math.sign(sample.clutchTransmittedTorqueNm)
      ) {
        this.clutchTorqueSignReversals += 1;
      }

      const count = Math.min(p.drivenWheelLongForceN.length, sample.drivenWheelLongForceN.length);
      for (let i = 0; i < count; i += 1) {
        const pf = p.drivenWheelLongForceN[i];
        const cf = sample.drivenWheelLongForceN[i];
        const jump = Math.abs(cf - pf);
        if (jump > this.maxAbsFxJumpN) this.maxAbsFxJumpN = jump;
        if (
          Math.abs(pf) > this.forceThreshold &&
          Math.abs(cf) > this.forceThreshold &&
          Math.sign(pf) !== Math.sign(cf)
        ) {
          this.drivenWheelFxSignReversals += 1;
        }
      }

      const wCount = Math.min(p.drivenWheelOmegaRadS.length, sample.drivenWheelOmegaRadS.length);
      for (let i = 0; i < wCount; i += 1) {
        if (
          Math.abs(sample.drivenWheelOmegaRadS[i] - p.drivenWheelOmegaRadS[i]) >
          this.wheelDiscontinuityThreshold
        ) {
          this.wheelSpeedDiscontinuities += 1;
          break;
        }
      }

      // High-speed-specific anomaly counters (> 30 km/h, steady throttle, no gear change)
      const isHighSpeed = Math.abs(vx) > 30 / 3.6;
      const sameGear = sample.gear === p.gear && sample.gear >= 1;
      const steadyPositiveThrottle =
        sample.throttle > 0.15 && Math.abs(sample.throttle - p.throttle) < 0.05 && sample.brake < 0.05;
      if (isHighSpeed && sameGear && steadyPositiveThrottle) {
        if (
          Math.abs(p.longitudinalAccelMS2) > this.accelThreshold &&
          Math.abs(ax) > this.accelThreshold &&
          Math.sign(p.longitudinalAccelMS2) !== Math.sign(ax)
        ) {
          this.highSpeedAccelReversals += 1;
        }
        for (let i = 0; i < count; i += 1) {
          if (Math.abs(sample.drivenWheelLongForceN[i] - p.drivenWheelLongForceN[i]) > 400) {
            this.highSpeedForceSpikes += 1;
            break;
          }
        }
        const slipCount = Math.min(p.drivenWheelSlipRatio.length, sample.drivenWheelSlipRatio.length);
        for (let i = 0; i < slipCount; i += 1) {
          if (Math.abs(sample.drivenWheelSlipRatio[i] - p.drivenWheelSlipRatio[i]) > 0.05) {
            this.highSpeedSlipSpikes += 1;
            break;
          }
        }
      }

      const rpmDelta = sample.engineRpm - p.engineRpm;
      const absRpmDelta = Math.abs(rpmDelta);
      if (absRpmDelta > this.maxAbsRpmStep) this.maxAbsRpmStep = absRpmDelta;
      if (absRpmDelta > this.rpmDiscontinuityThreshold) {
        this.rpmDiscontinuities += 1;
      }
      if (
        this.prevRpmDelta !== null &&
        Math.abs(this.prevRpmDelta) > this.rpmThreshold &&
        absRpmDelta > this.rpmThreshold &&
        Math.sign(this.prevRpmDelta) !== Math.sign(rpmDelta)
      ) {
        this.engineRpmDirectionReversals += 1;
      }
      this.prevRpmDelta = rpmDelta;
    } else if (Math.abs(sample.totalTractiveForceN) > this.forceThreshold) {
      this.prevForceSign = Math.sign(sample.totalTractiveForceN);
    }

    this.prevSample = sample;
    this.samples.push(sample);
    if (this.samples.length > this.capacity) {
      this.samples.shift();
    }

    return sample;
  }

  public getReport(): LongitudinalDiagnosticsReport {
    return Object.freeze({
      counters: Object.freeze({
        sampleCount: this.sampleCount,
        accelSignReversals: this.accelSignReversals,
        velocitySignReversals: this.velocitySignReversals,
        totalTractiveForceSignReversals: this.totalTractiveForceSignReversals,
        drivenWheelFxSignReversals: this.drivenWheelFxSignReversals,
        clutchTorqueSignReversals: this.clutchTorqueSignReversals,
        engineRpmDirectionReversals: this.engineRpmDirectionReversals,
        maxAbsDeltaVelocityMS: this.maxAbsDeltaVelocityMS,
        minAccelMS2: Number.isFinite(this.minAccelMS2) ? this.minAccelMS2 : 0,
        maxAccelMS2: Number.isFinite(this.maxAccelMS2) ? this.maxAccelMS2 : 0,
        maxAbsClutchTorqueJumpNm: this.maxAbsClutchTorqueJumpNm,
        maxAbsFxJumpN: this.maxAbsFxJumpN,
        maxAbsRpmStep: this.maxAbsRpmStep,
      }),
      anomalies: Object.freeze({
        velocitySignReversals: this.velocitySignReversals,
        accelSignReversals: this.accelSignReversals,
        alternatingForceOscillations: this.alternatingForceOscillations,
        wheelSpeedDiscontinuities: this.wheelSpeedDiscontinuities,
        rpmDiscontinuities: this.rpmDiscontinuities,
        snapshotTickRollbacks: this.snapshotTickRollbacks,
        snapshotTimeRegressions: this.snapshotTimeRegressions,
        chassisPositionJumps: this.chassisPositionJumps,
        highSpeedForceSpikes: this.highSpeedForceSpikes,
        highSpeedAccelReversals: this.highSpeedAccelReversals,
        highSpeedSlipSpikes: this.highSpeedSlipSpikes,
      }),
      latestSample: this.prevSample,
      samples: Object.freeze(this.samples.slice()),
    });
  }

  public reset(): void {
    this.samples.length = 0;
    this.prevSample = null;
    this.prevRpmDelta = null;
    this.prevForceSign = 0;
    this.prevForceFlipTick = null;
    this.sampleCount = 0;
    this.accelSignReversals = 0;
    this.velocitySignReversals = 0;
    this.totalTractiveForceSignReversals = 0;
    this.drivenWheelFxSignReversals = 0;
    this.clutchTorqueSignReversals = 0;
    this.engineRpmDirectionReversals = 0;
    this.maxAbsDeltaVelocityMS = 0;
    this.minAccelMS2 = Number.POSITIVE_INFINITY;
    this.maxAccelMS2 = Number.NEGATIVE_INFINITY;
    this.maxAbsClutchTorqueJumpNm = 0;
    this.maxAbsFxJumpN = 0;
    this.maxAbsRpmStep = 0;
    this.alternatingForceOscillations = 0;
    this.wheelSpeedDiscontinuities = 0;
    this.rpmDiscontinuities = 0;
    this.snapshotTickRollbacks = 0;
    this.snapshotTimeRegressions = 0;
    this.chassisPositionJumps = 0;
    this.highSpeedForceSpikes = 0;
    this.highSpeedAccelReversals = 0;
    this.highSpeedSlipSpikes = 0;
  }
}
