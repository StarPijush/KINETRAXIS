import { getFuelDefinition } from '../thermodynamics/FuelModel';
import type { EngineBlueprint, ModelConfidence } from '../thermodynamics/ThermodynamicTypes';

export type EngineeringLimitStatus =
  | 'SAFE_WITHIN_MODEL'
  | 'CAUTION'
  | 'LIMIT_EXCEEDED'
  | 'INSUFFICIENT_DATA';

export interface KnockRiskResult {
  status: EngineeringLimitStatus;
  /** Approximate dimensionless knock index (0 = very low risk, >= 1.0 = risk threshold exceeded). */
  riskIndex: number;
  requiredOctaneEstimate: number | null;
  availableOctaneRON: number | null;
  confidence: ModelConfidence;
  disclaimer: string;
  factors: string[];
}

/**
 * Preliminary approximate knock risk evaluator for spark-ignition engines.
 *
 * Explicitly labeled ESTIMATED_APPROXIMATE — this is NOT an experimentally validated
 * Livengood-Wu or CFD detonation solver. Missing essential parameters return
 * INSUFFICIENT_DATA rather than SAFE_WITHIN_MODEL.
 */
export function evaluateKnockRisk(params: {
  blueprint: EngineBlueprint;
  rpm: number;
  manifoldPressurePa: number;
  intakeTemperatureK: number;
  equivalenceRatio: number;
}): KnockRiskResult {
  const { blueprint, rpm, manifoldPressurePa, intakeTemperatureK, equivalenceRatio } = params;
  const fuel = getFuelDefinition(blueprint.fuelId);

  if (fuel.category === 'diesel') {
    return {
      status: 'SAFE_WITHIN_MODEL',
      riskIndex: 0,
      requiredOctaneEstimate: null,
      availableOctaneRON: null,
      confidence: 'ESTIMATED_APPROXIMATE',
      disclaimer:
        'Diesel engines use compression ignition; SI knock index does not apply (combustion noise/ignition delay not modeled).',
      factors: ['Compression-ignition fuel selected.'],
    };
  }

  if (
    fuel.octaneRON === null ||
    !Number.isFinite(blueprint.compressionRatio) ||
    !Number.isFinite(manifoldPressurePa) ||
    !Number.isFinite(intakeTemperatureK) ||
    manifoldPressurePa <= 0 ||
    intakeTemperatureK <= 0
  ) {
    return {
      status: 'INSUFFICIENT_DATA',
      riskIndex: 0,
      requiredOctaneEstimate: null,
      availableOctaneRON: fuel.octaneRON,
      confidence: 'INSUFFICIENT_DATA',
      disclaimer: 'Cannot evaluate approximate knock risk due to missing octane or charge-state parameters.',
      factors: ['Missing essential input parameter(s).'],
    };
  }

  const pressureBarAbs = manifoldPressurePa / 100_000;
  const cr = blueprint.compressionRatio;
  const intakeDeltaC = Math.max(-20, intakeTemperatureK - 298.15);

  // Approximate effective octane requirement heuristic (educational screening only)
  const requiredOctaneEstimate =
    82 +
    Math.max(0, cr - 8.5) * 4.2 +
    Math.max(0, pressureBarAbs - 1.0) * 14.5 +
    Math.max(0, intakeDeltaC) * 0.22 +
    Math.max(0, blueprint.sparkAdvanceDeg - 18) * 0.45 -
    Math.max(0, equivalenceRatio - 1.0) * 12.0 -
    (rpm > 4500 ? Math.min(2.5, (rpm - 4500) / 1500) : 0) +
    (blueprint.isRotary ? 2.5 : 0);

  const marginRon = fuel.octaneRON - requiredOctaneEstimate;
  const riskIndex = Math.max(0, 1 - marginRon / 18);

  const factors: string[] = [];
  if (cr >= 11.5) factors.push(`High static CR (${cr.toFixed(1)}:1).`);
  if (pressureBarAbs > 1.4) factors.push(`Elevated manifold pressure (${pressureBarAbs.toFixed(2)} bar abs).`);
  if (intakeTemperatureK > 328.15) factors.push(`Hot intake charge (${(intakeTemperatureK - 273.15).toFixed(1)} °C).`);
  if (equivalenceRatio < 0.96) factors.push(`Lean mixture (φ = ${equivalenceRatio.toFixed(2)}).`);
  if (blueprint.sparkAdvanceDeg > 26) factors.push(`Aggressive timing (${blueprint.sparkAdvanceDeg.toFixed(1)}° BTDC).`);
  if (factors.length === 0) factors.push('Charge temperature, CR, and fuel octane sit within screening margin.');

  let status: EngineeringLimitStatus = 'SAFE_WITHIN_MODEL';
  if (marginRon < -1.0) {
    status = 'LIMIT_EXCEEDED';
  } else if (marginRon < 3.5) {
    status = 'CAUTION';
  }

  return {
    status,
    riskIndex,
    requiredOctaneEstimate,
    availableOctaneRON: fuel.octaneRON,
    confidence: 'ESTIMATED_APPROXIMATE',
    disclaimer:
      'Preliminary screening index only — NOT experimentally validated detonation prediction.',
    factors,
  };
}
