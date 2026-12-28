import type { EngineArchitectureSpec } from '../architecture/engineArchitectures';
import type { EngineWorkshopConfig } from '../library/EngineLibraryTypes';
import {
  calculateAngularVelocityFromRpm,
  calculateInstantaneousPistonAcceleration,
  calculateInstantaneousPistonPosition,
  calculateInstantaneousPistonVelocity,
} from '../../engineering/vehicle/calculations/engineCalculations';

export type StrokePhase = 'intake' | 'compression' | 'power' | 'exhaust';

export interface CylinderKinematicState {
  index: number;
  bankAngleRad: number;
  crankAngleLocalRad: number;
  cycleAngleLocalRad: number;
  pistonPositionM: number; // 0 = TDC, stroke = BDC
  pistonVelocityMS: number;
  pistonAccelerationMS2: number;
  conRodAngleRad: number; // oscillation angle relative to cylinder axis
  intakeValveLiftM: number;
  exhaustValveLiftM: number;
  strokePhase: StrokePhase;
  firingActive: boolean;
}

export interface RotorKinematicState {
  index: number;
  eccentricShaftAngleRad: number;
  rotorAngleRad: number; // 1/3 of eccentric shaft rotation
  firingActive: boolean;
}

export interface EngineKinematicSimulationState {
  isRunning: boolean;
  isPaused: boolean;
  rpm: number;
  slowMotionFactor: number; // 1.0 = realtime, 0.05 = 20x slow motion
  throttleFraction: number;
  crankAngleRad: number; // monotonically accumulated
  cycleAngleRad: number; // wrapped 0..4π (720°) for 4-stroke or 0..6π for rotary
  angularVelocityRadS: number;
  cylinders: CylinderKinematicState[];
  rotors: RotorKinematicState[];
  firingCylinderIndices: number[];
  /** Clear honesty metadata — thermodynamic combustion & lubrication models are not implemented yet. */
  modelCapabilities: {
    kinematics: 'IMPLEMENTED';
    combustionThermodynamics: 'NOT_IMPLEMENTED';
    torqueCurveDynamics: 'NOT_IMPLEMENTED';
    thermalLubricationModel: 'NOT_IMPLEMENTED';
  };
}

function wrapAngle(rad: number, period: number): number {
  const m = rad % period;
  return m < 0 ? m + period : m;
}

/** Smooth bell-shaped cam lift approximation over [openStart, openEnd] in radians. */
function computeValveLift(cycleAngleRad: number, openStartRad: number, durationRad: number, maxLiftM: number): number {
  const rel = wrapAngle(cycleAngleRad - openStartRad, Math.PI * 4);
  if (rel < 0 || rel > durationRad) return 0;
  const u = rel / durationRad;
  return maxLiftM * Math.pow(Math.sin(u * Math.PI), 2);
}

/**
 * Deterministic, React-free engine kinematic simulation kernel.
 * Produces identical states for identical inputs and timestep sequences.
 */
export class EngineKinematicSimulator {
  private crankAngleRad = 0;
  private isRunning = true;
  private isPaused = false;
  private rpm = 850;
  private slowMotionFactor = 0.08; // Default to readable visual inspection speed
  private throttleFraction = 0.1;

  public setRunning(running: boolean): void {
    this.isRunning = running;
  }

  public setPaused(paused: boolean): void {
    this.isPaused = paused;
  }

  public setRpm(rpm: number): void {
    this.rpm = Math.max(0, Math.min(12_000, Number.isFinite(rpm) ? rpm : 0));
  }

  public setSlowMotionFactor(factor: number): void {
    this.slowMotionFactor = Math.max(0.01, Math.min(1.0, Number.isFinite(factor) ? factor : 0.1));
  }

  public setThrottle(fraction: number): void {
    this.throttleFraction = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  }

  public setCrankAngle(rad: number): void {
    this.crankAngleRad = Number.isFinite(rad) ? rad : 0;
  }

  public reset(): void {
    this.crankAngleRad = 0;
  }

  public step(deltaSeconds: number): void {
    if (!this.isRunning || this.isPaused || deltaSeconds <= 0) return;
    const clampedDt = Math.min(0.1, deltaSeconds);
    const omega = calculateAngularVelocityFromRpm(this.rpm);
    this.crankAngleRad += omega * clampedDt * this.slowMotionFactor;
  }

  public sample(
    config: EngineWorkshopConfig,
    arch: EngineArchitectureSpec,
  ): EngineKinematicSimulationState {
    const omega = calculateAngularVelocityFromRpm(this.rpm);
    const cycleRad = arch.isRotary ? Math.PI * 6 : Math.PI * 4;
    const cycleAngleRad = wrapAngle(this.crankAngleRad, cycleRad);
    const firingCylinderIndices: number[] = [];

    if (arch.isRotary) {
      const rotors: RotorKinematicState[] = arch.cylinders.map((r) => {
        const localEcc = wrapAngle(this.crankAngleRad + r.crankPinPhaseRad, Math.PI * 6);
        const firing = localEcc < 0.25 || localEcc > Math.PI * 6 - 0.1;
        if (firing) firingCylinderIndices.push(r.index);
        return {
          index: r.index,
          eccentricShaftAngleRad: localEcc,
          rotorAngleRad: localEcc / 3, // Exact Wankel 3:1 eccentric-to-rotor ratio
          firingActive: firing,
        };
      });
      return {
        isRunning: this.isRunning,
        isPaused: this.isPaused,
        rpm: this.rpm,
        slowMotionFactor: this.slowMotionFactor,
        throttleFraction: this.throttleFraction,
        crankAngleRad: this.crankAngleRad,
        cycleAngleRad,
        angularVelocityRadS: omega,
        cylinders: [],
        rotors,
        firingCylinderIndices,
        modelCapabilities: {
          kinematics: 'IMPLEMENTED',
          combustionThermodynamics: 'NOT_IMPLEMENTED',
          torqueCurveDynamics: 'NOT_IMPLEMENTED',
          thermalLubricationModel: 'NOT_IMPLEMENTED',
        },
      };
    }

    const r = config.crankshaft.strokeM / 2;
    const L = Math.max(r * 1.05, config.connectingRod.lengthM);
    const intakeDurRad = (config.valvetrain.intakeDurationDeg * Math.PI) / 180;
    const exhaustDurRad = (config.valvetrain.exhaustDurationDeg * Math.PI) / 180;

    const cylinders: CylinderKinematicState[] = arch.cylinders.map((cyl) => {
      // Align 4-stroke cycle so TDC combustion (power start) occurs at firingPhaseRad
      const localCycle = wrapAngle(this.crankAngleRad - cyl.firingPhaseRad, Math.PI * 4);
      // Local crank angle for TDC/BDC position matches localCycle mod 2π
      const localCrank = wrapAngle(localCycle, Math.PI * 2);

      const pistonPositionM = calculateInstantaneousPistonPosition(localCrank, r, L);
      const pistonVelocityMS = calculateInstantaneousPistonVelocity(localCrank, omega, r, L);
      const pistonAccelerationMS2 = calculateInstantaneousPistonAcceleration(localCrank, omega, r, L);

      // Connecting rod angle sin(φ) = (r / L) * sin(θ)
      const sinPhi = Math.max(-0.99, Math.min(0.99, (r / L) * Math.sin(localCrank)));
      const conRodAngleRad = Math.asin(sinPhi);

      // 4-stroke phases relative to TDC firing = 0 rad:
      // 0..π: power | π..2π: exhaust | 2π..3π: intake | 3π..4π: compression
      let strokePhase: StrokePhase = 'power';
      if (localCycle < Math.PI) strokePhase = 'power';
      else if (localCycle < Math.PI * 2) strokePhase = 'exhaust';
      else if (localCycle < Math.PI * 3) strokePhase = 'intake';
      else strokePhase = 'compression';

      const firingActive = localCycle < 0.22;
      if (firingActive) firingCylinderIndices.push(cyl.index);

      const intakeValveLiftM = computeValveLift(
        localCycle,
        Math.PI * 2 - 0.12,
        intakeDurRad,
        config.valvetrain.intakeValveLiftM,
      );
      const exhaustValveLiftM = computeValveLift(
        localCycle,
        Math.PI - 0.25,
        exhaustDurRad,
        config.valvetrain.exhaustValveLiftM,
      );

      return {
        index: cyl.index,
        bankAngleRad: cyl.bankAngleRad,
        crankAngleLocalRad: localCrank,
        cycleAngleLocalRad: localCycle,
        pistonPositionM,
        pistonVelocityMS,
        pistonAccelerationMS2,
        conRodAngleRad,
        intakeValveLiftM,
        exhaustValveLiftM,
        strokePhase,
        firingActive,
      };
    });

    return {
      isRunning: this.isRunning,
      isPaused: this.isPaused,
      rpm: this.rpm,
      slowMotionFactor: this.slowMotionFactor,
      throttleFraction: this.throttleFraction,
      crankAngleRad: this.crankAngleRad,
      cycleAngleRad,
      angularVelocityRadS: omega,
      cylinders,
      rotors: [],
      firingCylinderIndices,
      modelCapabilities: {
        kinematics: 'IMPLEMENTED',
        combustionThermodynamics: 'NOT_IMPLEMENTED',
        torqueCurveDynamics: 'NOT_IMPLEMENTED',
        thermalLubricationModel: 'NOT_IMPLEMENTED',
      },
    };
  }
}
