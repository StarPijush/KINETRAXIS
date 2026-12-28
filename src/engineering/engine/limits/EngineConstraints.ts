import {
  calculateAngularVelocityFromRpm,
  calculateInstantaneousPistonAcceleration,
  calculateMeanPistonSpeed,
} from '../../vehicle/calculations/engineCalculations';
import type { EngineBlueprint } from '../thermodynamics/ThermodynamicTypes';
import type { EngineeringLimitStatus, KnockRiskResult } from './KnockRiskModel';
import type { SteadyStateThermalResult } from './ThermalModel';

export interface ConstraintCheckItem {
  id: string;
  label: string;
  value: number | null;
  limit: number | null;
  unit: string;
  status: EngineeringLimitStatus;
  note: string;
}

export interface EngineConstraintsReport {
  overallStatus: EngineeringLimitStatus;
  items: ConstraintCheckItem[];
  warnings: string[];
  criticals: string[];
  insufficientDataFields: string[];
}

/**
 * Evaluates physical and screening constraints at a given operating point (typically redline WOT).
 * Never returns SAFE_WITHIN_MODEL when essential input data is missing.
 */
export function evaluateEngineConstraints(params: {
  blueprint: EngineBlueprint;
  rpm: number;
  manifoldPressurePa: number;
  fuelMassFlowKgS: number;
  knockRisk: KnockRiskResult;
  thermal: SteadyStateThermalResult;
  compressorWarnings?: readonly string[];
}): EngineConstraintsReport {
  const {
    blueprint,
    rpm,
    manifoldPressurePa,
    fuelMassFlowKgS,
    knockRisk,
    thermal,
    compressorWarnings = [],
  } = params;

  const items: ConstraintCheckItem[] = [];
  const insufficientDataFields: string[] = [];

  // 1. Speed limit check
  items.push({
    id: 'rpm_limit',
    label: 'Engine Speed',
    value: rpm,
    limit: blueprint.redlineRpm,
    unit: 'RPM',
    status:
      rpm > blueprint.overRevLimitRpm
        ? 'LIMIT_EXCEEDED'
        : rpm > blueprint.redlineRpm
          ? 'CAUTION'
          : 'SAFE_WITHIN_MODEL',
    note: `Redline ${blueprint.redlineRpm} RPM, over-rev cutoff ${blueprint.overRevLimitRpm} RPM.`,
  });

  // 2. Reciprocating kinematics & rod tensile stress estimate
  if (!blueprint.isRotary) {
    const up = calculateMeanPistonSpeed(blueprint.strokeM, rpm);
    items.push({
      id: 'mean_piston_speed',
      label: 'Mean Piston Speed',
      value: up,
      limit: 25,
      unit: 'm/s',
      status: up > 25 ? 'LIMIT_EXCEEDED' : up > 21 ? 'CAUTION' : 'SAFE_WITHIN_MODEL',
      note: 'Typical sustained street ceiling ~21 m/s; motorsport ~25 m/s.',
    });

    if (blueprint.rodLengthM > blueprint.strokeM * 0.5 && blueprint.pistonMassKg > 0 && blueprint.connectingRodMassKg > 0) {
      const omega = calculateAngularVelocityFromRpm(rpm);
      // Peak tensile inertia occurs at TDC (crankAngle = 0)
      const peakAccelMS2 = Math.abs(
        calculateInstantaneousPistonAcceleration(0, omega, blueprint.strokeM * 0.5, blueprint.rodLengthM),
      );
      const reciprocatingMassKg = blueprint.pistonMassKg + blueprint.connectingRodMassKg * 0.33;
      const peakTensileForceN = reciprocatingMassKg * peakAccelMS2;
      // Indicative shank cross-section area (~1.9 cm² scaled slightly with bore)
      const approxRodAreaM2 = Math.max(1.2e-4, Math.PI * 0.25 * Math.pow(blueprint.boreM * 0.19, 2));
      const approxStressPa = peakTensileForceN / approxRodAreaM2;
      const yieldPa = blueprint.connectingRodYieldStrengthPa;

      if (!Number.isFinite(yieldPa) || yieldPa <= 0) {
        insufficientDataFields.push('connectingRodYieldStrengthPa');
        items.push({
          id: 'rod_tensile_stress',
          label: 'Estimated Rod Tensile Stress (TDC)',
          value: approxStressPa / 1e6,
          limit: null,
          unit: 'MPa',
          status: 'INSUFFICIENT_DATA',
          note: 'Missing connectingRodYieldStrengthPa; cannot verify factor of safety.',
        });
      } else {
        const utilization = approxStressPa / yieldPa;
        items.push({
          id: 'rod_tensile_stress',
          label: 'Estimated Rod Tensile Stress (TDC)',
          value: approxStressPa / 1e6,
          limit: (yieldPa * 0.65) / 1e6,
          unit: 'MPa',
          status:
            utilization > 0.65
              ? 'LIMIT_EXCEEDED'
              : utilization > 0.45
                ? 'CAUTION'
                : 'SAFE_WITHIN_MODEL',
          note: 'Approximate inertia-only screening stress (excludes fatigue/buckling FEA).',
        });
      }
    } else {
      insufficientDataFields.push('pistonMassKg/connectingRodMassKg/rodLengthM');
      items.push({
        id: 'rod_tensile_stress',
        label: 'Estimated Rod Tensile Stress (TDC)',
        value: null,
        limit: null,
        unit: 'MPa',
        status: 'INSUFFICIENT_DATA',
        note: 'Reciprocating mass or valid rod length missing.',
      });
    }
  }

  // 3. Static compression ratio sanity check
  const maxSafeCr = blueprint.fuelId === 'diesel' ? 23 : 14.5;
  items.push({
    id: 'compression_ratio',
    label: 'Static Compression Ratio',
    value: blueprint.compressionRatio,
    limit: maxSafeCr,
    unit: ':1',
    status:
      blueprint.compressionRatio > maxSafeCr
        ? 'LIMIT_EXCEEDED'
        : blueprint.compressionRatio > maxSafeCr - 1.5
          ? 'CAUTION'
          : 'SAFE_WITHIN_MODEL',
    note: `Screening ceiling for ${blueprint.fuelId === 'diesel' ? 'diesel' : 'spark-ignition'} architecture.`,
  });

  // 4. Boost / manifold pressure check
  const gaugeBoostBar = Math.max(0, (manifoldPressurePa - blueprint.ambientPressurePa) / 100_000);
  const wastegateBar = Math.max(0, blueprint.induction.wastegateLimitPa / 100_000);
  if (blueprint.induction.type !== 'naturally-aspirated') {
    items.push({
      id: 'boost_pressure',
      label: 'Manifold Gauge Boost',
      value: gaugeBoostBar,
      limit: wastegateBar,
      unit: 'bar',
      status:
        gaugeBoostBar > wastegateBar + 0.08
          ? 'LIMIT_EXCEEDED'
          : gaugeBoostBar > 2.2
            ? 'CAUTION'
            : 'SAFE_WITHIN_MODEL',
      note: `Wastegate/bypass limit ${wastegateBar.toFixed(2)} bar gauge.`,
    });
  }

  // 5. Fuel injector delivery capacity
  const totalInjectorCapacityKgS = blueprint.injectorFlowKgS * blueprint.cylinderOrRotorCount;
  if (!Number.isFinite(totalInjectorCapacityKgS) || totalInjectorCapacityKgS <= 0) {
    insufficientDataFields.push('injectorFlowKgS');
    items.push({
      id: 'fuel_delivery',
      label: 'Fuel Injector Duty Cycle',
      value: null,
      limit: 85,
      unit: '%',
      status: 'INSUFFICIENT_DATA',
      note: 'Missing positive injectorFlowKgS capacity.',
    });
  } else {
    const dutyPct = (fuelMassFlowKgS / totalInjectorCapacityKgS) * 100;
    items.push({
      id: 'fuel_delivery',
      label: 'Fuel Injector Duty Cycle',
      value: dutyPct,
      limit: 85,
      unit: '%',
      status: dutyPct > 100 ? 'LIMIT_EXCEEDED' : dutyPct > 85 ? 'CAUTION' : 'SAFE_WITHIN_MODEL',
      note: 'Target <= 85% duty cycle for reliable fueling headroom.',
    });
  }

  // 6. Steady-state cooling capacity
  items.push({
    id: 'cooling_margin',
    label: 'Steady-State Cooling Utilization',
    value: thermal.status === 'INSUFFICIENT_DATA' ? null : thermal.coolingUtilizationRatio * 100,
    limit: 100,
    unit: '%',
    status: thermal.status,
    note: thermal.disclaimer,
  });
  if (thermal.status === 'INSUFFICIENT_DATA') {
    insufficientDataFields.push('coolingCapacityWatts');
  }

  // 7. Knock risk screening
  items.push({
    id: 'knock_risk',
    label: 'Approximate Knock Risk Index',
    value: knockRisk.status === 'INSUFFICIENT_DATA' ? null : knockRisk.riskIndex,
    limit: 1.0,
    unit: 'idx',
    status: knockRisk.status,
    note: knockRisk.disclaimer,
  });
  if (knockRisk.status === 'INSUFFICIENT_DATA') {
    insufficientDataFields.push('fuelOctane/chargeState');
  }

  const warnings: string[] = [...compressorWarnings];
  const criticals: string[] = [];

  for (const item of items) {
    if (item.status === 'LIMIT_EXCEEDED') {
      criticals.push(`${item.label} exceeded (${item.value?.toFixed(2) ?? 'N/A'} ${item.unit} vs ${item.limit?.toFixed(2) ?? 'N/A'} ${item.unit}).`);
    } else if (item.status === 'CAUTION') {
      warnings.push(`${item.label} caution (${item.value?.toFixed(2) ?? 'N/A'} ${item.unit}).`);
    }
  }

  let overallStatus: EngineeringLimitStatus = 'SAFE_WITHIN_MODEL';
  if (criticals.length > 0) {
    overallStatus = 'LIMIT_EXCEEDED';
  } else if (insufficientDataFields.length > 0) {
    overallStatus = 'INSUFFICIENT_DATA';
  } else if (warnings.length > 0) {
    overallStatus = 'CAUTION';
  }

  return {
    overallStatus,
    items,
    warnings,
    criticals,
    insufficientDataFields,
  };
}
