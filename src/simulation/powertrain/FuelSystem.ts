/**
 * Phase 6.2 Fuel Tank & Fuel Consumption System.
 *
 * Strictly independent of React and Babylon.js.
 *
 * PROVENANCE:
 * - Instantaneous fuel mass flow `fuelFlowKgS` is consumed directly from the
 *   authoritative Phase 1 `EngineRuntimeProfile.lookupTables.wotFuelFlowKgSByRpm`
 *   via `EngineRuntime.evaluateTorque()`. No arbitrary time-based drain constant.
 * - Tank capacity (55 L), gasoline density (0.745 kg/L), and cranking prime flow
 *   are explicitly tagged `ESTIMATED_APPROXIMATE`.
 */

import { clampFinite } from '../core/SimulationTypes';

export type FuelType = 'gasoline' | 'diesel' | 'e85';

export interface FuelTankConfig {
  readonly fuelType: FuelType;
  readonly confidence: 'ESTIMATED_APPROXIMATE';
  /** Maximum tank volume (L). */
  readonly capacityLiters: number;
  /** Initial fill level [0..1] (default 1.0 = full). */
  readonly initialLevelFraction: number;
  /** Fuel mass density (kg/L). Gasoline ~0.745, Diesel ~0.832, E85 ~0.785. */
  readonly densityKgPerL: number;
  /** Cranking prime enrichment flow (kg/s) while starter spins & ignition ON. */
  readonly crankingPrimeFlowKgS: number;
  /** Low-fuel warning threshold fraction [0..1] (default 0.12). */
  readonly lowFuelThresholdFraction: number;
}

export interface FuelRuntimeState {
  fuelLiters: number;
  initialFuelLiters: number;
  fuelMassKg: number;
  initialFuelMassKg: number;
  fuelLevelPct: number;
  fuelEmpty: boolean;
  lowFuelWarning: boolean;
  fuelFlowKgS: number;
  fuelFlowLPerH: number;
  cumulativeFuelConsumedL: number;
  cumulativeDistanceKm: number;
  instantConsumptionLPer100Km: number | null;
  averageConsumptionLPer100Km: number | null;
  estimatedRangeKm: number | null;
}

export const FUEL_DENSITY_KG_PER_L: Readonly<Record<FuelType, number>> = Object.freeze({
  gasoline: 0.745,
  diesel: 0.832,
  e85: 0.785,
});

export function createDefaultFuelTankConfig(
  overrides?: Partial<FuelTankConfig>,
): FuelTankConfig {
  const fuelType: FuelType = overrides?.fuelType ?? 'gasoline';
  const densityKgPerL = overrides?.densityKgPerL ?? FUEL_DENSITY_KG_PER_L[fuelType];
  const capacityLiters = clampFinite(overrides?.capacityLiters ?? 55, 5, 250, 55);
  const initialLevelFraction = clampFinite(overrides?.initialLevelFraction ?? 1.0, 0, 1, 1.0);
  const crankingPrimeFlowKgS = Math.max(0, overrides?.crankingPrimeFlowKgS ?? 0.00035);
  const lowFuelThresholdFraction = clampFinite(
    overrides?.lowFuelThresholdFraction ?? 0.12,
    0.02,
    0.4,
    0.12,
  );
  return Object.freeze({
    fuelType,
    confidence: 'ESTIMATED_APPROXIMATE',
    capacityLiters,
    initialLevelFraction,
    densityKgPerL,
    crankingPrimeFlowKgS,
    lowFuelThresholdFraction,
  });
}

export interface FuelStepInput {
  readonly dtS: number;
  readonly engineFuelFlowKgS: number;
  readonly starterActive: boolean;
  readonly ignitionOn: boolean;
  readonly vehicleSpeedMS: number;
}

export class FuelSystem {
  public readonly config: FuelTankConfig;
  public readonly state: FuelRuntimeState;

  constructor(config?: Partial<FuelTankConfig>) {
    this.config = createDefaultFuelTankConfig(config);
    const initialLiters = this.config.capacityLiters * this.config.initialLevelFraction;
    const initialMassKg = initialLiters * this.config.densityKgPerL;
    this.state = {
      fuelLiters: initialLiters,
      initialFuelLiters: initialLiters,
      fuelMassKg: initialMassKg,
      initialFuelMassKg: initialMassKg,
      fuelLevelPct: (initialLiters / this.config.capacityLiters) * 100,
      fuelEmpty: initialLiters <= 1e-6,
      lowFuelWarning:
        this.config.capacityLiters > 0 &&
        initialLiters / this.config.capacityLiters <= this.config.lowFuelThresholdFraction,
      fuelFlowKgS: 0,
      fuelFlowLPerH: 0,
      cumulativeFuelConsumedL: 0,
      cumulativeDistanceKm: 0,
      instantConsumptionLPer100Km: null,
      averageConsumptionLPer100Km: null,
      estimatedRangeKm: null,
    };
  }

  public hasFuel(): boolean {
    return this.state.fuelLiters > 1e-6;
  }

  /**
   * Returns delta mass relative to initial fill level (kg).
   * Adding this to `VehicleConfig.chassis.massKg` guarantees:
   *  - Zero shift on baseline tests starting at the initial fill.
   *  - Exact physical mass reduction as fuel burns.
   *  - Exact mass restoration on refuelling.
   *  - Zero double-counting of fuel mass.
   */
  public getFuelMassDeltaKg(): number {
    return this.state.fuelMassKg - this.state.initialFuelMassKg;
  }

  public step(input: FuelStepInput): void {
    const dtS = Number.isFinite(input.dtS) && input.dtS > 0 ? input.dtS : 0;
    const vAbsMS = Number.isFinite(input.vehicleSpeedMS) ? Math.abs(input.vehicleSpeedMS) : 0;

    // Accumulate travelled distance in km for real consumption & range estimates
    if (dtS > 0 && vAbsMS > 0.05) {
      this.state.cumulativeDistanceKm += (vAbsMS * dtS) / 1000;
    }

    // Determine effective fuel mass flow from authoritative engine runtime output
    let flowKgS = 0;
    if (this.hasFuel() && input.ignitionOn) {
      if (input.starterActive) {
        flowKgS = this.config.crankingPrimeFlowKgS;
      } else if (Number.isFinite(input.engineFuelFlowKgS) && input.engineFuelFlowKgS > 0) {
        flowKgS = input.engineFuelFlowKgS;
      }
    }

    const density = this.config.densityKgPerL;
    const requestedKg = flowKgS * dtS;
    const actualKg = Math.min(this.state.fuelMassKg, Math.max(0, requestedKg));
    const actualL = actualKg / density;

    this.state.fuelMassKg = Math.max(0, this.state.fuelMassKg - actualKg);
    this.state.fuelLiters = this.state.fuelMassKg / density;
    this.state.cumulativeFuelConsumedL += actualL;
    this.state.fuelEmpty = this.state.fuelLiters <= 1e-6;
    if (this.state.fuelEmpty) {
      this.state.fuelLiters = 0;
      this.state.fuelMassKg = 0;
    }

    const effectiveFlowKgS = dtS > 0 ? actualKg / dtS : 0;
    this.state.fuelFlowKgS = effectiveFlowKgS;
    this.state.fuelFlowLPerH = (effectiveFlowKgS / density) * 3600;
    this.state.fuelLevelPct = (this.state.fuelLiters / this.config.capacityLiters) * 100;
    this.state.lowFuelWarning =
      this.state.fuelLiters / this.config.capacityLiters <= this.config.lowFuelThresholdFraction;

    // Instantaneous consumption (L/100km) only when moving meaningfully (>= 1.0 m/s)
    const speedKmH = vAbsMS * 3.6;
    if (speedKmH >= 3.6) {
      this.state.instantConsumptionLPer100Km = Math.min(
        199.9,
        (this.state.fuelFlowLPerH / speedKmH) * 100,
      );
    } else {
      this.state.instantConsumptionLPer100Km = null;
    }

    // Average consumption (L/100km) once >= 20 m driven
    if (this.state.cumulativeDistanceKm >= 0.02 && this.state.cumulativeFuelConsumedL > 0) {
      const avg = (this.state.cumulativeFuelConsumedL / this.state.cumulativeDistanceKm) * 100;
      this.state.averageConsumptionLPer100Km = Number.isFinite(avg)
        ? Math.min(199.9, Math.max(0.1, avg))
        : null;
    } else {
      this.state.averageConsumptionLPer100Km = null;
    }

    // Remaining range estimate (km) based strictly on measured average consumption
    if (this.state.fuelEmpty) {
      this.state.estimatedRangeKm = 0;
    } else if (
      this.state.averageConsumptionLPer100Km !== null &&
      this.state.averageConsumptionLPer100Km > 0.1
    ) {
      this.state.estimatedRangeKm =
        (this.state.fuelLiters / this.state.averageConsumptionLPer100Km) * 100;
    } else {
      this.state.estimatedRangeKm = null;
    }
  }

  /**
   * Adds fuel (or fills tank to capacity when `liters` is omitted).
   * Returns actual liters added (always >= 0).
   */
  public refuel(liters?: number): number {
    const spaceL = Math.max(0, this.config.capacityLiters - this.state.fuelLiters);
    const requestedL =
      liters === undefined || !Number.isFinite(liters) ? spaceL : Math.max(0, liters);
    const addedL = Math.min(spaceL, requestedL);
    if (addedL <= 0) return 0;

    this.state.fuelLiters += addedL;
    this.state.fuelMassKg = this.state.fuelLiters * this.config.densityKgPerL;
    this.state.fuelLevelPct = (this.state.fuelLiters / this.config.capacityLiters) * 100;
    this.state.fuelEmpty = this.state.fuelLiters <= 1e-6;
    this.state.lowFuelWarning =
      this.state.fuelLiters / this.config.capacityLiters <= this.config.lowFuelThresholdFraction;
    if (
      this.state.averageConsumptionLPer100Km !== null &&
      this.state.averageConsumptionLPer100Km > 0.1
    ) {
      this.state.estimatedRangeKm =
        (this.state.fuelLiters / this.state.averageConsumptionLPer100Km) * 100;
    }
    return addedL;
  }

  /** Sets fuel level directly (for tests and scenario setup), clamped to [0, capacity]. */
  public setFuelLiters(liters: number): void {
    const clamped = clampFinite(liters, 0, this.config.capacityLiters, 0);
    this.state.fuelLiters = clamped;
    this.state.fuelMassKg = clamped * this.config.densityKgPerL;
    this.state.fuelLevelPct = (clamped / this.config.capacityLiters) * 100;
    this.state.fuelEmpty = clamped <= 1e-6;
    this.state.lowFuelWarning =
      clamped / this.config.capacityLiters <= this.config.lowFuelThresholdFraction;
    if (this.state.fuelEmpty) {
      this.state.estimatedRangeKm = 0;
    }
  }

  public reset(): void {
    const initialLiters = this.config.capacityLiters * this.config.initialLevelFraction;
    const initialMassKg = initialLiters * this.config.densityKgPerL;
    this.state.fuelLiters = initialLiters;
    this.state.initialFuelLiters = initialLiters;
    this.state.fuelMassKg = initialMassKg;
    this.state.initialFuelMassKg = initialMassKg;
    this.state.fuelLevelPct = (initialLiters / this.config.capacityLiters) * 100;
    this.state.fuelEmpty = initialLiters <= 1e-6;
    this.state.lowFuelWarning =
      initialLiters / this.config.capacityLiters <= this.config.lowFuelThresholdFraction;
    this.state.fuelFlowKgS = 0;
    this.state.fuelFlowLPerH = 0;
    this.state.cumulativeFuelConsumedL = 0;
    this.state.cumulativeDistanceKm = 0;
    this.state.instantConsumptionLPer100Km = null;
    this.state.averageConsumptionLPer100Km = null;
    this.state.estimatedRangeKm = null;
  }
}
