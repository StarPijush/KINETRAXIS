import type { ModelConfidence } from '../thermodynamics/ThermodynamicTypes';
import type { EngineeringLimitStatus } from './KnockRiskModel';

/**
 * Steady-state energy balance thermal foundation (NOT transient warm-up or CFD).
 *
 * Typical IC engine fuel energy partition (Heywood Ch. 12 reference ranges):
 *   Q_fuel = P_brake + Q_coolant + Q_oil + Q_exhaust + Q_misc
 *
 * Friction power converts primarily into oil/coolant heat; remaining non-brake energy
 * partitions between exhaust enthalpy, coolant jacket rejection, and radiative/misc losses.
 */
export interface SteadyStateThermalResult {
  fuelEnergyInputWatts: number;
  brakePowerWatts: number;
  coolantHeatRejectionWatts: number;
  oilHeatRejectionWatts: number;
  exhaustHeatRejectionWatts: number;
  miscRadiationHeatWatts: number;
  totalRejectedToCoolingSystemWatts: number;
  coolingCapacityWatts: number;
  coolingMarginWatts: number;
  coolingUtilizationRatio: number;
  status: EngineeringLimitStatus;
  confidence: ModelConfidence;
  disclaimer: string;
}

export function evaluateSteadyStateThermalBalance(params: {
  fuelEnergyInputWatts: number;
  brakePowerWatts: number;
  frictionPowerWatts: number;
  coolingCapacityWatts: number;
  isRotary: boolean;
}): SteadyStateThermalResult {
  const {
    fuelEnergyInputWatts,
    brakePowerWatts,
    frictionPowerWatts,
    coolingCapacityWatts,
    isRotary,
  } = params;

  if (!Number.isFinite(coolingCapacityWatts) || coolingCapacityWatts <= 0) {
    return {
      fuelEnergyInputWatts,
      brakePowerWatts,
      coolantHeatRejectionWatts: 0,
      oilHeatRejectionWatts: 0,
      exhaustHeatRejectionWatts: 0,
      miscRadiationHeatWatts: 0,
      totalRejectedToCoolingSystemWatts: 0,
      coolingCapacityWatts: 0,
      coolingMarginWatts: 0,
      coolingUtilizationRatio: 0,
      status: 'INSUFFICIENT_DATA',
      confidence: 'INSUFFICIENT_DATA',
      disclaimer: 'Steady-state thermal check requires positive coolingCapacityWatts.',
    };
  }

  const qFuel = Math.max(0, fuelEnergyInputWatts);
  const pBrake = Math.max(0, brakePowerWatts);
  const qRemainder = Math.max(0, qFuel - pBrake);

  // Oil receives ~55% of mechanical friction dissipation; coolant receives the rest plus cylinder wall flux
  const oilFromFriction = Math.min(qRemainder, Math.max(0, frictionPowerWatts) * 0.55);
  const nonOilRemainder = Math.max(0, qRemainder - oilFromFriction);

  // Wankel housings run hotter walls and typically reject a larger fraction to coolant + oil.
  // Yields radiator cooling load of ~0.62–0.70× brake power (~16–19% of fuel energy, Heywood Fig. 12-1).
  const coolantShare = isRotary ? 0.28 : 0.21;
  const miscShare = 0.09;

  const coolantHeatRejectionWatts = nonOilRemainder * coolantShare;
  const miscRadiationHeatWatts = nonOilRemainder * miscShare;
  const oilHeatRejectionWatts = oilFromFriction + nonOilRemainder * (isRotary ? 0.04 : 0.02);

  // Adjust exhaust down slightly so energy balance sums exactly to qFuel
  const adjustedExhaustWatts = Math.max(
    0,
    qFuel - pBrake - coolantHeatRejectionWatts - oilHeatRejectionWatts - miscRadiationHeatWatts,
  );

  // Radiator/oil cooler combined effective cooling load (oil heat is partially rejected to coolant/oil cooler)
  const totalRejectedToCoolingSystemWatts = coolantHeatRejectionWatts + oilHeatRejectionWatts * 0.55;
  const coolingMarginWatts = coolingCapacityWatts - totalRejectedToCoolingSystemWatts;
  const coolingUtilizationRatio = totalRejectedToCoolingSystemWatts / coolingCapacityWatts;

  let status: EngineeringLimitStatus = 'SAFE_WITHIN_MODEL';
  if (coolingUtilizationRatio > 1.0) {
    status = 'LIMIT_EXCEEDED';
  } else if (coolingUtilizationRatio > 0.85) {
    status = 'CAUTION';
  }

  return {
    fuelEnergyInputWatts: qFuel,
    brakePowerWatts: pBrake,
    coolantHeatRejectionWatts,
    oilHeatRejectionWatts,
    exhaustHeatRejectionWatts: adjustedExhaustWatts,
    miscRadiationHeatWatts,
    totalRejectedToCoolingSystemWatts,
    coolingCapacityWatts,
    coolingMarginWatts,
    coolingUtilizationRatio,
    status,
    confidence: 'ESTIMATED_APPROXIMATE',
    disclaimer:
      'Steady-state energy partition estimate only; does NOT simulate transient warm-up, boiling, or coolant flow CFD.',
  };
}
