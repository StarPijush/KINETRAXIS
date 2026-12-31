import type { SimulationSnapshot, VehicleSnapshot } from '../../simulation/snapshots/SimulationSnapshot';
import {
  lerpAngleRad,
  normalizeQuatInto,
  slerpQuatInto,
  type QuatLike,
  type Vec3Like,
} from './CoordinateMapping';

const TWO_PI = Math.PI * 2;
const MAX_BUFFER_SIZE = 16;

export interface InterpolatedWheelPose {
  readonly index: 0 | 1 | 2 | 3;
  readonly corner: 'FL' | 'FR' | 'RL' | 'RR';
  readonly radiusM: number;
  hubPositionWorldM: Vec3Like;
  steerAngleRad: number;
  spinAngleRad: number;
  angularVelocityRadS: number;
  suspensionCompressionM: number;
  suspensionCompressionRatio: number;
  normalForceN: number;
  inContact: boolean;
  slipRatio: number;
  slipAngleRad: number;
}

export interface InterpolatedVehiclePose {
  tick: number;
  simTimeS: number;
  alpha: number;
  positionWorldM: Vec3Like;
  orientation: QuatLike;
  linearVelocityWorldMS: Vec3Like;
  angularVelocityWorldRadS: Vec3Like;
  forwardSpeedMS: number;
  lateralSpeedMS: number;
  totalSpeedMS: number;
  rollAngleRad: number;
  pitchAngleRad: number;
  yawAngleRad: number;
  yawRateRadS: number;
  steerInput: number;
  engineRpm: number;
  selectedGear: number;
  throttle: number;
  brake: number;
  handbrake: number;
  wheels: [
    InterpolatedWheelPose,
    InterpolatedWheelPose,
    InterpolatedWheelPose,
    InterpolatedWheelPose,
  ];
}

interface BufferedSnapshot {
  snapshot: SimulationSnapshot;
  receivedAtMs: number;
}

function isFiniteVec3(v: unknown): v is Vec3Like {
  if (!v || typeof v !== 'object') return false;
  const o = v as Vec3Like;
  return Number.isFinite(o.x) && Number.isFinite(o.y) && Number.isFinite(o.z);
}

function isFiniteQuat(q: unknown): q is QuatLike {
  if (!q || typeof q !== 'object') return false;
  const o = q as QuatLike;
  if (!Number.isFinite(o.x) || !Number.isFinite(o.y) || !Number.isFinite(o.z) || !Number.isFinite(o.w)) {
    return false;
  }
  const lenSq = o.x * o.x + o.y * o.y + o.z * o.z + o.w * o.w;
  return lenSq > 1e-10;
}

function isValidVehicleSnapshot(vehicle: VehicleSnapshot | undefined): vehicle is VehicleSnapshot {
  if (!vehicle) return false;
  if (!isFiniteVec3(vehicle.positionWorldM)) return false;
  if (!isFiniteQuat(vehicle.orientation)) return false;
  if (!isFiniteVec3(vehicle.linearVelocityWorldMS)) return false;
  if (!isFiniteVec3(vehicle.angularVelocityWorldRadS)) return false;
  if (!Array.isArray(vehicle.wheels) || vehicle.wheels.length !== 4) return false;
  for (let i = 0; i < 4; i += 1) {
    const w = vehicle.wheels[i];
    if (!w || !isFiniteVec3(w.hubPositionWorldM)) return false;
    if (!Number.isFinite(w.radiusM) || w.radiusM <= 0) return false;
    if (!Number.isFinite(w.spinAngleRad) || !Number.isFinite(w.steerAngleRad)) return false;
  }
  return true;
}

function createEmptyWheelPose(index: 0 | 1 | 2 | 3, corner: 'FL' | 'FR' | 'RL' | 'RR'): InterpolatedWheelPose {
  return {
    index,
    corner,
    radiusM: 0.317,
    hubPositionWorldM: { x: 0, y: 0, z: 0 },
    steerAngleRad: 0,
    spinAngleRad: 0,
    angularVelocityRadS: 0,
    suspensionCompressionM: 0,
    suspensionCompressionRatio: 0,
    normalForceN: 0,
    inContact: false,
    slipRatio: 0,
    slipAngleRad: 0,
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3Into(a: Readonly<Vec3Like>, b: Readonly<Vec3Like>, t: number, out: Vec3Like): void {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
}

/**
 * Unwraps wheel spinAngleRad across modulo-2π wrap boundaries using the wheel's
 * angular velocity sign so forward-spinning wheels never snap backward visually.
 */
function lerpWheelSpinRad(prevSpin: number, currSpin: number, avgOmega: number, alpha: number): number {
  let delta = currSpin - prevSpin;
  if (avgOmega > 0 && delta < -Math.PI) {
    delta += TWO_PI;
  } else if (avgOmega < 0 && delta > Math.PI) {
    delta -= TWO_PI;
  }
  return prevSpin + delta * alpha;
}

/**
 * Bounded jitter-buffered SnapshotInterpolator bridging worker snapshot cadence (e.g. 60 Hz)
 * to variable display refresh rates (60/120/144+ Hz) with zero per-frame pose allocation.
 *
 * Design:
 * - During startup/small buffer (< 3 snapshots), uses direct bounded [0, 1] interpolation
 *   between the latest two snapshots for minimal latency.
 * - During continuous driving (>= 3 buffered snapshots), advances a monotonic simulation-time
 *   playhead (`renderSimTimeS`) buffered slightly behind the latest received snapshot
 *   (~1.25 snapshot intervals, clamped [16 ms, 55 ms]) with gentle clock-rate drift correction.
 *   This eliminates alternating frame stutters caused by Web Worker `setInterval` arrival jitter.
 * - Strictly clamps to latest snapshot when stalled/paused (never extrapolates or overshoots).
 * - Snaps immediately on reset or tick rollback (no phantom rewind lerp).
 * - Never masks genuine physics oscillation — strictly interpolates actual snapshot poses.
 */
export class SnapshotInterpolator {
  private readonly buffer: BufferedSnapshot[] = [];
  private estimatedIntervalMs = 1000 / 60;
  private rejectedCount = 0;

  private renderSimTimeS: number | null = null;
  private lastSampleNowMs: number | null = null;
  private totalUniqueSnapshots = 0;

  private readonly scratchQuatA: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
  private readonly scratchQuatB: QuatLike = { x: 0, y: 0, z: 0, w: 1 };

  private readonly output: InterpolatedVehiclePose = {
    tick: 0,
    simTimeS: 0,
    alpha: 1,
    positionWorldM: { x: 0, y: 0, z: 0 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    linearVelocityWorldMS: { x: 0, y: 0, z: 0 },
    angularVelocityWorldRadS: { x: 0, y: 0, z: 0 },
    forwardSpeedMS: 0,
    lateralSpeedMS: 0,
    totalSpeedMS: 0,
    rollAngleRad: 0,
    pitchAngleRad: 0,
    yawAngleRad: 0,
    yawRateRadS: 0,
    steerInput: 0,
    engineRpm: 0,
    selectedGear: 0,
    throttle: 0,
    brake: 0,
    handbrake: 0,
    wheels: [
      createEmptyWheelPose(0, 'FL'),
      createEmptyWheelPose(1, 'FR'),
      createEmptyWheelPose(2, 'RL'),
      createEmptyWheelPose(3, 'RR'),
    ],
  };

  public hasSnapshot(): boolean {
    return this.buffer.length > 0;
  }

  public getLatestSnapshot(): SimulationSnapshot | null {
    return this.buffer.length > 0 ? this.buffer[this.buffer.length - 1].snapshot : null;
  }

  public getRejectedCount(): number {
    return this.rejectedCount;
  }

  public getLastReceivedAtMs(): number {
    return this.buffer.length > 0 ? this.buffer[this.buffer.length - 1].receivedAtMs : 0;
  }

  public reset(): void {
    this.buffer.length = 0;
    this.estimatedIntervalMs = 1000 / 60;
    this.renderSimTimeS = null;
    this.lastSampleNowMs = null;
    this.totalUniqueSnapshots = 0;
  }

  public push(snapshot: SimulationSnapshot, receivedAtMs: number): boolean {
    if (!snapshot || typeof snapshot !== 'object') {
      this.rejectedCount += 1;
      return false;
    }
    if (!Number.isFinite(snapshot.tick) || !Number.isFinite(snapshot.simTimeS)) {
      this.rejectedCount += 1;
      return false;
    }
    if (!isValidVehicleSnapshot(snapshot.vehicle)) {
      this.rejectedCount += 1;
      return false;
    }

    const latest = this.buffer.length > 0 ? this.buffer[this.buffer.length - 1] : null;

    // First snapshot or reset/tick rollback: snap immediately to prevent cross-reset blend
    if (
      latest === null ||
      snapshot.tick < latest.snapshot.tick ||
      snapshot.simTimeS < latest.snapshot.simTimeS
    ) {
      this.buffer.length = 0;
      this.buffer.push({ snapshot, receivedAtMs });
      this.renderSimTimeS = snapshot.simTimeS;
      this.lastSampleNowMs = receivedAtMs;
      this.totalUniqueSnapshots = 1;
      return true;
    }

    // Duplicate tick (e.g. paused snapshot poll): replace latest cleanly without collapsing interval
    if (snapshot.tick === latest.snapshot.tick) {
      latest.snapshot = snapshot;
      latest.receivedAtMs = receivedAtMs;
      return true;
    }

    const wallDeltaMs = receivedAtMs - latest.receivedAtMs;
    const simDeltaMs = (snapshot.simTimeS - latest.snapshot.simTimeS) * 1000;
    const candidateMs = simDeltaMs > 1 && simDeltaMs < 250 ? simDeltaMs : wallDeltaMs;
    if (candidateMs >= 4 && candidateMs <= 200) {
      this.estimatedIntervalMs = this.estimatedIntervalMs * 0.75 + candidateMs * 0.25;
    }

    this.buffer.push({ snapshot, receivedAtMs });
    if (this.buffer.length > MAX_BUFFER_SIZE) {
      this.buffer.shift();
    }
    this.totalUniqueSnapshots += 1;
    return true;
  }

  /**
   * Samples the interpolated pose at `nowMs`. Returns `null` before first valid snapshot.
   * Returned object is reused across calls (read-only snapshot for the current render frame).
   */
  public sample(nowMs: number, paused = false): Readonly<InterpolatedVehiclePose> | null {
    const len = this.buffer.length;
    if (len === 0) return null;

    const latestEntry = this.buffer[len - 1];
    const latestSnap = latestEntry.snapshot;

    if (paused || len === 1) {
      this.renderSimTimeS = latestSnap.simTimeS;
      this.lastSampleNowMs = nowMs;
      this.writeInterpolatedPose(latestSnap, latestSnap, 1);
      return this.output;
    }

    // Startup / small-buffer mode (2 snapshots): direct bounded [0, 1] interpolation
    if (this.totalUniqueSnapshots < 3 || len < 3) {
      const prevEntry = this.buffer[len - 2];
      const interval = Math.max(4, this.estimatedIntervalMs);
      const elapsed = nowMs - latestEntry.receivedAtMs;
      const alpha = elapsed <= 0 ? 0 : elapsed >= interval ? 1 : elapsed / interval;
      this.renderSimTimeS = lerp(prevEntry.snapshot.simTimeS, latestSnap.simTimeS, alpha);
      this.lastSampleNowMs = nowMs;
      this.writeInterpolatedPose(prevEntry.snapshot, latestSnap, alpha);
      return this.output;
    }

    // Continuous jitter-buffered playhead mode
    const oldestSnap = this.buffer[0].snapshot;
    const intervalS = Math.max(0.004, this.estimatedIntervalMs / 1000);
    // Keep ~2.5 snapshot intervals (~42 ms at 60 Hz) buffered so single worker timer
    // coalescing bursts never starve the playhead into freeze→lurch clamping at high speed.
    const targetDelayS = Math.max(0.032, Math.min(0.085, intervalS * 2.5));
    const targetSimTimeS = Math.max(oldestSnap.simTimeS, latestSnap.simTimeS - targetDelayS);

    if (this.renderSimTimeS === null || this.lastSampleNowMs === null) {
      this.renderSimTimeS = targetSimTimeS;
      this.lastSampleNowMs = nowMs;
    } else {
      const rawDtS = (nowMs - this.lastSampleNowMs) / 1000;
      const dtS = rawDtS > 0 && rawDtS < 0.25 ? rawDtS : 0;
      this.lastSampleNowMs = nowMs;

      if (dtS > 0) {
        // Gentle proportional clock-rate steering keeps playhead smoothly centered
        // inside the buffer without jumping backward or surging on jittered packets.
        const errorS = targetSimTimeS - this.renderSimTimeS;
        let rate = 1.0 + errorS * 2.5;
        if (rate < 0.92) rate = 0.92;
        else if (rate > 1.08) rate = 1.08;

        const nextTimeS = this.renderSimTimeS + dtS * rate;
        // Strictly monotonic forward advance (never rewind inside a continuous drive)
        this.renderSimTimeS = Math.max(this.renderSimTimeS, nextTimeS);
      }

      // If buffer fell far behind (e.g. tab backgrounded), snap smoothly forward to target
      if (latestSnap.simTimeS - this.renderSimTimeS > 0.25) {
        this.renderSimTimeS = targetSimTimeS;
      }
      // Never extrapolate past latest received snapshot
      if (this.renderSimTimeS > latestSnap.simTimeS) {
        this.renderSimTimeS = latestSnap.simTimeS;
      }
      // If oldest evicted past playhead, clamp forward to oldest available
      if (this.renderSimTimeS < oldestSnap.simTimeS) {
        this.renderSimTimeS = oldestSnap.simTimeS;
      }
    }

    // Locate bracketing snapshots [a, b] around renderSimTimeS
    let aSnap = oldestSnap;
    let bSnap = latestSnap;
    for (let i = 0; i < len - 1; i += 1) {
      const left = this.buffer[i].snapshot;
      const right = this.buffer[i + 1].snapshot;
      if (this.renderSimTimeS >= left.simTimeS && this.renderSimTimeS <= right.simTimeS) {
        aSnap = left;
        bSnap = right;
        break;
      }
    }

    const spanS = bSnap.simTimeS - aSnap.simTimeS;
    const alpha =
      spanS > 1e-6
        ? Math.max(0, Math.min(1, (this.renderSimTimeS - aSnap.simTimeS) / spanS))
        : 1;

    this.writeInterpolatedPose(aSnap, bSnap, alpha);
    return this.output;
  }

  private writeInterpolatedPose(
    prev: SimulationSnapshot,
    curr: SimulationSnapshot,
    alpha: number,
  ): void {
    const prevV = prev.vehicle!;
    const currV = curr.vehicle!;

    this.output.tick = curr.tick;
    this.output.simTimeS = lerp(prev.simTimeS, curr.simTimeS, alpha);
    this.output.alpha = alpha;

    lerpVec3Into(prevV.positionWorldM, currV.positionWorldM, alpha, this.output.positionWorldM);
    normalizeQuatInto(prevV.orientation, this.scratchQuatA);
    normalizeQuatInto(currV.orientation, this.scratchQuatB);
    slerpQuatInto(this.scratchQuatA, this.scratchQuatB, alpha, this.output.orientation);

    lerpVec3Into(prevV.linearVelocityWorldMS, currV.linearVelocityWorldMS, alpha, this.output.linearVelocityWorldMS);
    lerpVec3Into(prevV.angularVelocityWorldRadS, currV.angularVelocityWorldRadS, alpha, this.output.angularVelocityWorldRadS);

    const prevD = prevV.diagnostics;
    const currD = currV.diagnostics;
    this.output.forwardSpeedMS = lerp(prevD.forwardSpeedMS, currD.forwardSpeedMS, alpha);
    this.output.lateralSpeedMS = lerp(prevD.lateralSpeedMS, currD.lateralSpeedMS, alpha);
    this.output.totalSpeedMS = lerp(prevD.totalSpeedMS, currD.totalSpeedMS, alpha);
    this.output.rollAngleRad = lerp(prevD.rollAngleRad, currD.rollAngleRad, alpha);
    this.output.pitchAngleRad = lerp(prevD.pitchAngleRad, currD.pitchAngleRad, alpha);
    this.output.yawAngleRad = lerpAngleRad(prevD.yawAngleRad, currD.yawAngleRad, alpha);
    this.output.yawRateRadS = lerp(prevD.yawRateRadS, currD.yawRateRadS, alpha);

    this.output.steerInput = lerp(prevV.steerInput, currV.steerInput, alpha);
    this.output.engineRpm = lerp(prev.engineRpm, curr.engineRpm, alpha);
    this.output.selectedGear = curr.selectedGear;
    this.output.throttle = curr.throttle;
    this.output.brake = curr.brake;
    this.output.handbrake = curr.handbrake;

    for (let i = 0; i < 4; i += 1) {
      const pw = prevV.wheels[i];
      const cw = currV.wheels[i];
      const outW = this.output.wheels[i];
      (outW as { radiusM: number }).radiusM = cw.radiusM;
      lerpVec3Into(pw.hubPositionWorldM, cw.hubPositionWorldM, alpha, outW.hubPositionWorldM);
      outW.steerAngleRad = lerp(pw.steerAngleRad, cw.steerAngleRad, alpha);
      const avgOmega = 0.5 * (pw.angularVelocityRadS + cw.angularVelocityRadS);
      outW.spinAngleRad = lerpWheelSpinRad(pw.spinAngleRad, cw.spinAngleRad, avgOmega, alpha);
      outW.angularVelocityRadS = lerp(pw.angularVelocityRadS, cw.angularVelocityRadS, alpha);
      outW.suspensionCompressionM = lerp(pw.suspensionCompressionM, cw.suspensionCompressionM, alpha);
      outW.suspensionCompressionRatio = lerp(pw.suspensionCompressionRatio, cw.suspensionCompressionRatio, alpha);
      outW.normalForceN = lerp(pw.normalForceN, cw.normalForceN, alpha);
      outW.inContact = cw.inContact;
      outW.slipRatio = lerp(pw.slipRatio, cw.slipRatio, alpha);
      outW.slipAngleRad = lerp(pw.slipAngleRad, cw.slipAngleRad, alpha);
    }
  }

  public getDiagnostics(): {
    prevTick: number | null;
    currTick: number | null;
    estimatedIntervalMs: number;
    rejectedCount: number;
    bufferedCount: number;
    renderSimTimeS: number | null;
  } {
    const len = this.buffer.length;
    return {
      prevTick: len >= 2 ? this.buffer[len - 2].snapshot.tick : len === 1 ? this.buffer[0].snapshot.tick : null,
      currTick: len > 0 ? this.buffer[len - 1].snapshot.tick : null,
      estimatedIntervalMs: this.estimatedIntervalMs,
      rejectedCount: this.rejectedCount,
      bufferedCount: len,
      renderSimTimeS: this.renderSimTimeS,
    };
  }
}
