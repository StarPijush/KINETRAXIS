import type { FuelDefinition, FuelId } from './ThermodynamicTypes';

/**
 * Reference automotive fuel definitions in strict SI units.
 * Values sourced from standard IC engine textbooks (Heywood, Stone) and marked
 * REFERENCE_LITERATURE (not batch-measured laboratory samples).
 */
export const FUEL_CATALOG: Record<FuelId, FuelDefinition> = {
  petrol_91: {
    id: 'petrol_91',
    name: 'Petrol (91 RON)',
    category: 'petrol',
    lowerHeatingValueJKg: 43_500_000,
    stoichAfr: 14.7,
    densityKgM3: 745,
    octaneRON: 91,
    cetaneNumber: null,
    chargeCoolingK: 4,
    flameSpeedFactor: 1.0,
    gamma: 1.35,
    provenance: 'REFERENCE_LITERATURE',
    referenceNote: 'Typical regular unleaded gasoline (Heywood Table A.1 range).',
  },
  petrol_95: {
    id: 'petrol_95',
    name: 'Petrol (95 RON)',
    category: 'petrol',
    lowerHeatingValueJKg: 43_700_000,
    stoichAfr: 14.7,
    densityKgM3: 748,
    octaneRON: 95,
    cetaneNumber: null,
    chargeCoolingK: 4,
    flameSpeedFactor: 1.0,
    gamma: 1.35,
    provenance: 'REFERENCE_LITERATURE',
    referenceNote: 'Typical European EN 228 premium unleaded gasoline.',
  },
  petrol_98: {
    id: 'petrol_98',
    name: 'Petrol (98 RON)',
    category: 'petrol',
    lowerHeatingValueJKg: 43_900_000,
    stoichAfr: 14.7,
    densityKgM3: 752,
    octaneRON: 98,
    cetaneNumber: null,
    chargeCoolingK: 5,
    flameSpeedFactor: 1.02,
    gamma: 1.35,
    provenance: 'REFERENCE_LITERATURE',
    referenceNote: 'Typical high-octane super unleaded gasoline.',
  },
  diesel: {
    id: 'diesel',
    name: 'Automotive Diesel (EN 590)',
    category: 'diesel',
    lowerHeatingValueJKg: 42_600_000,
    stoichAfr: 14.5,
    densityKgM3: 835,
    octaneRON: null,
    cetaneNumber: 51,
    chargeCoolingK: 0,
    flameSpeedFactor: 0.85,
    gamma: 1.37,
    provenance: 'REFERENCE_LITERATURE',
    referenceNote: 'Compression-ignition reference diesel fuel.',
  },
  e85: {
    id: 'e85',
    name: 'Ethanol Blend (E85)',
    category: 'ethanol-blend',
    lowerHeatingValueJKg: 29_200_000,
    stoichAfr: 9.8,
    densityKgM3: 785,
    octaneRON: 105,
    cetaneNumber: null,
    chargeCoolingK: 14,
    flameSpeedFactor: 1.08,
    gamma: 1.34,
    provenance: 'REFERENCE_LITERATURE',
    referenceNote: 'Approximate 85% ethanol / 15% petrol blend by volume.',
  },
  methanol: {
    id: 'methanol',
    name: 'Methanol (M100)',
    category: 'methanol',
    lowerHeatingValueJKg: 19_900_000,
    stoichAfr: 6.45,
    densityKgM3: 792,
    octaneRON: 109,
    cetaneNumber: null,
    chargeCoolingK: 22,
    flameSpeedFactor: 1.15,
    gamma: 1.33,
    provenance: 'REFERENCE_LITERATURE',
    referenceNote: 'Pure methanol reference properties (high latent heat of vaporization).',
  },
};

export const FUEL_LIST: readonly FuelDefinition[] = Object.values(FUEL_CATALOG);

export function getFuelDefinition(id: FuelId): FuelDefinition {
  const fuel = FUEL_CATALOG[id];
  if (!fuel) {
    throw new RangeError(`Unknown fuel definition "${String(id)}".`);
  }
  return fuel;
}

export function selectPetrolFuelByOctane(ron: number): FuelId {
  if (ron >= 98) return 'petrol_98';
  if (ron >= 94) return 'petrol_95';
  return 'petrol_91';
}

/**
 * Calculates fuel mass flow rate from air mass flow rate and air-fuel ratio:
 * ṁ_f = ṁ_a / AFR
 * Units: kg/s
 */
export function calculateFuelMassFlow(airMassFlowKgS: number, afr: number): number {
  if (!Number.isFinite(airMassFlowKgS) || airMassFlowKgS < 0) {
    throw new RangeError(`airMassFlowKgS must be finite and non-negative (got ${airMassFlowKgS}).`);
  }
  if (!Number.isFinite(afr) || afr <= 0) {
    throw new RangeError(`afr must be finite and positive (got ${afr}).`);
  }
  return airMassFlowKgS / afr;
}

/**
 * Fuel chemical energy input rate: Q_in = ṁ_f × LHV
 * Units: W (J/s)
 */
export function calculateFuelEnergyInputWatts(fuelMassFlowKgS: number, lhvJKg: number): number {
  if (!Number.isFinite(fuelMassFlowKgS) || fuelMassFlowKgS < 0) {
    throw new RangeError(`fuelMassFlowKgS must be non-negative (got ${fuelMassFlowKgS}).`);
  }
  if (!Number.isFinite(lhvJKg) || lhvJKg <= 0) {
    throw new RangeError(`lhvJKg must be positive (got ${lhvJKg}).`);
  }
  return fuelMassFlowKgS * lhvJKg;
}
