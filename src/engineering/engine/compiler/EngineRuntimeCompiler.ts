import { evaluateEngineOperatingPoint } from '../performance/EngineOperatingPoint';
import { generatePowerCurve } from '../performance/PowerCurveGenerator';
import { generateTorqueCurve } from '../performance/TorqueCurveGenerator';
import { validatePerformanceCurves } from '../performance/PerformanceValidation';
import { computeCompressionGeometry } from '../thermodynamics/CompressionModel';
import type { EngineBlueprint } from '../thermodynamics/ThermodynamicTypes';
import { ENGINE_MODEL_VERSION, type EngineRuntimeProfile } from './EngineRuntimeProfile';
import { validateRuntimeProfile } from './RuntimeProfileValidation';

/**
 * Deterministically compiles an EngineBlueprint into an immutable EngineRuntimeProfile.
 * Rejects invalid physical inputs (non-positive bore/stroke/CR/redline).
 */
export function compileEngineRuntimeProfile(
  blueprint: EngineBlueprint,
  options?: { stepRpm?: number },
): EngineRuntimeProfile {
  if (!Number.isFinite(blueprint.boreM) || blueprint.boreM <= 0) {
    throw new RangeError(`boreM must be finite and positive (got ${blueprint.boreM}).`);
  }
  if (!Number.isFinite(blueprint.strokeM) || blueprint.strokeM <= 0) {
    throw new RangeError(`strokeM must be finite and positive (got ${blueprint.strokeM}).`);
  }
  if (!Number.isFinite(blueprint.compressionRatio) || blueprint.compressionRatio <= 1) {
    throw new RangeError(`compressionRatio must be > 1 (got ${blueprint.compressionRatio}).`);
  }
  if (!Number.isFinite(blueprint.idleRpm) || blueprint.idleRpm <= 0) {
    throw new RangeError(`idleRpm must be positive (got ${blueprint.idleRpm}).`);
  }
  if (!Number.isFinite(blueprint.redlineRpm) || blueprint.redlineRpm <= blueprint.idleRpm) {
    throw new RangeError(
      `redlineRpm (${blueprint.redlineRpm}) must exceed idleRpm (${blueprint.idleRpm}).`,
    );
  }

  const geom = computeCompressionGeometry(blueprint);
  const stepRpm = options?.stepRpm ?? 250;

  const torqueCurve = generateTorqueCurve(blueprint, { throttle: 1.0, stepRpm });
  const powerCurve = generatePowerCurve(torqueCurve, geom.totalDisplacementM3);

  const curveCheck = validatePerformanceCurves(torqueCurve, powerCurve);
  if (!curveCheck.valid) {
    throw new Error(`Performance curve validation failed: ${curveCheck.errors.join('; ')}`);
  }

  const peakPowerOperatingPoint = evaluateEngineOperatingPoint(
    blueprint,
    powerCurve.peakPowerRpm,
    1.0,
  );
  const peakTorqueOperatingPoint = evaluateEngineOperatingPoint(
    blueprint,
    torqueCurve.peakTorqueRpm,
    1.0,
  );
  const redlineOperatingPoint = evaluateEngineOperatingPoint(
    blueprint,
    blueprint.redlineRpm,
    1.0,
  );

  let maxFuelMassFlowKgS = 0;
  let bestBsfcGKwh: number | null = null;
  for (const s of torqueCurve.samples) {
    if (s.fuelMassFlowKgS > maxFuelMassFlowKgS) maxFuelMassFlowKgS = s.fuelMassFlowKgS;
    if (s.bsfcGKwh !== null && (bestBsfcGKwh === null || s.bsfcGKwh < bestBsfcGKwh)) {
      bestBsfcGKwh = s.bsfcGKwh;
    }
  }

  const profile: EngineRuntimeProfile = {
    modelVersion: ENGINE_MODEL_VERSION,
    id: blueprint.id,
    name: blueprint.name,
    architecture: blueprint.architecture,
    isRotary: blueprint.isRotary,
    displacementM3: geom.totalDisplacementM3,
    compressionRatio: geom.compressionRatio,
    fuelId: blueprint.fuelId,
    inductionType: blueprint.induction.type,
    idleRpm: torqueCurve.idleRpm,
    redlineRpm: blueprint.redlineRpm,
    overRevLimitRpm: torqueCurve.overRevLimitRpm,
    peakTorqueNm: torqueCurve.peakTorqueNm,
    peakTorqueRpm: torqueCurve.peakTorqueRpm,
    peakPowerWatts: powerCurve.peakPowerWatts,
    peakPowerRpm: powerCurve.peakPowerRpm,
    redlinePowerWatts: powerCurve.redlinePowerWatts,
    specificPowerKwPerL: powerCurve.specificPowerKwPerL,
    peakBmepPa: torqueCurve.peakBmepPa,
    maxFuelMassFlowKgS,
    bestBsfcGKwh,
    estimatedMassKg: blueprint.totalMassKg,
    estimatedInertiaKgM2: blueprint.estimatedInertiaKgM2,
    lookupTables: {
      wotTorqueNmByRpm: torqueCurve.samples.map((s) => ({ rpm: s.rpm, value: s.brakeTorqueNm })),
      wotPowerWattsByRpm: powerCurve.samples.map((s) => ({ rpm: s.rpm, value: s.brakePowerWatts })),
      wotBsfcGKwhByRpm: torqueCurve.samples
        .filter((s) => s.bsfcGKwh !== null)
        .map((s) => ({ rpm: s.rpm, value: s.bsfcGKwh as number })),
      wotBoostPaByRpm: torqueCurve.samples.map((s) => ({ rpm: s.rpm, value: s.boostGaugePa })),
      wotFuelFlowKgSByRpm: torqueCurve.samples.map((s) => ({ rpm: s.rpm, value: s.fuelMassFlowKgS })),
      wotVolumetricEfficiencyByRpm: torqueCurve.samples.map((s) => ({
        rpm: s.rpm,
        value: s.volumetricEfficiency,
      })),
    },
    torqueCurve,
    powerCurve,
    peakPowerOperatingPoint,
    redlineOperatingPoint,
    thermalAtPeakPower: peakPowerOperatingPoint.thermal,
    knockAtPeakTorque: peakTorqueOperatingPoint.knockRisk,
    constraintsAtRedline: redlineOperatingPoint.constraints,
    mountInterface: blueprint.mountInterface,
    bellhousingInterface: blueprint.bellhousingInterface,
    dimensionsM: { ...blueprint.dimensionsM },
    coolingCapacityWatts: blueprint.coolingCapacityWatts,
    systemVoltageV: blueprint.systemVoltageV,
    provenance: {
      overallConfidence:
        blueprint.induction.type === 'naturally-aspirated'
          ? 'ESTIMATED_MODEL'
          : 'ESTIMATED_APPROXIMATE',
      notes: [
        'Mean-value steady-state thermodynamic & friction model (Phase 1).',
        'VE map is estimated from architecture & valvetrain geometry unless calibrated map supplied.',
        'Knock risk & thermal balance are preliminary steady-state screening estimates.',
        ...(blueprint.induction.type !== 'naturally-aspirated'
          ? ['Compressor envelope uses generic reference map (not manufacturer-verified).']
          : []),
      ],
      modelScope:
        'Steady-state SI engineering prediction only; not CFD, FEA, or experimentally dyno-validated.',
    },
  };

  const check = validateRuntimeProfile(profile);
  if (!check.valid) {
    throw new Error(`EngineRuntimeProfile validation failed: ${check.errors.join('; ')}`);
  }

  return profile;
}
