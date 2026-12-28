import type { EngineFamily } from '../core/types';

export type FuelId =
  | 'petrol_91'
  | 'petrol_95'
  | 'petrol_98'
  | 'diesel'
  | 'e85'
  | 'methanol';

export type FuelCategory = 'petrol' | 'diesel' | 'ethanol-blend' | 'methanol';

export type ModelConfidence =
  | 'VERIFIED_GEOMETRY'
  | 'REFERENCE_LITERATURE'
  | 'ESTIMATED_MODEL'
  | 'ESTIMATED_APPROXIMATE'
  | 'INSUFFICIENT_DATA';

export interface FuelDefinition {
  id: FuelId;
  name: string;
  category: FuelCategory;
  /** Lower heating value in J/kg. */
  lowerHeatingValueJKg: number;
  /** Stoichiometric air-fuel ratio by mass (kg air / kg fuel). */
  stoichAfr: number;
  /** Reference liquid density at ~15 °C in kg/m³. */
  densityKgM3: number;
  /** Research Octane Number for SI fuels (null for diesel). */
  octaneRON: number | null;
  /** Cetane number for compression-ignition fuels (null for SI fuels). */
  cetaneNumber: number | null;
  /** Indicative charge-cooling temperature offset at WOT (K). */
  chargeCoolingK: number;
  /** Reference adiabatic flame speed multiplier relative to petrol = 1.0. */
  flameSpeedFactor: number;
  /** Heat ratio gamma of fresh charge mixture (approx). */
  gamma: number;
  provenance: ModelConfidence;
  referenceNote: string;
}

export interface VolumetricEfficiencyPoint {
  rpm: number;
  ve: number; // 0..1.35 (may exceed 1.0 only with ram/wave tuning or calibrated maps)
}

export interface VolumetricEfficiencyMap {
  id: string;
  label: string;
  source: 'estimated' | 'reference' | 'calibrated';
  points: readonly VolumetricEfficiencyPoint[];
}

export interface EngineInductionBlueprint {
  type:
    | 'naturally-aspirated'
    | 'single-turbo'
    | 'twin-turbo'
    | 'supercharged'
    | 'twincharged';
  targetBoostPa: number; // Gauge pressure target (0 for NA)
  wastegateLimitPa: number;
  compressorEfficiency: number; // 0..1
  turbineEfficiency: number; // 0..1
  intercoolerEffectiveness: number; // 0..1
  intercoolerPressureDropPa: number;
  /** Optional reference compressor map ID. */
  compressorMapId?: string;
}

export interface EngineBlueprint {
  id: string;
  name: string;
  architecture: EngineFamily;
  isRotary: boolean;
  cylinderOrRotorCount: number;
  /** Reciprocating bore (m) or Wankel generating radius R (m). */
  boreM: number;
  /** Reciprocating stroke (m) or Wankel eccentricity e (m). */
  strokeM: number;
  /** Reciprocating rod length (m); 0 for Wankel. */
  rodLengthM: number;
  /** Wankel rotor housing width (m); undefined for reciprocating. */
  rotaryHousingWidthM?: number;
  compressionRatio: number;
  /** Explicit chamber clearance volume override (m³); computed from CR when omitted. */
  clearanceVolumeOverrideM3?: number;
  idleRpm: number;
  redlineRpm: number;
  overRevLimitRpm: number;
  intakeValveLiftM: number;
  intakeDurationDeg: number;
  exhaustDurationDeg: number;
  valvesPerCylinder: number;
  fuelId: FuelId;
  /** Target equivalence ratio (phi = stoichAfr / actualAfr); 1.0 = stoich, >1 rich. */
  targetAfr: number;
  sparkAdvanceDeg: number;
  combustionEfficiency: number; // 0.5..0.99
  exhaustBackpressureBasePa: number;
  ambientPressurePa: number;
  ambientTemperatureK: number;
  induction: EngineInductionBlueprint;
  /** Optional explicit VE map; when omitted an architecture-based estimated map is generated. */
  veMap?: VolumetricEfficiencyMap;
  /** Mechanical & thermal supporting specs. */
  blockMaterialId: string;
  pistonMassKg: number;
  connectingRodMassKg: number;
  connectingRodYieldStrengthPa: number;
  flywheelMassKg: number;
  flywheelRadiusM: number;
  totalMassKg: number;
  estimatedInertiaKgM2: number;
  coolingCapacityWatts: number;
  oilCapacityM3: number;
  injectorFlowKgS: number;
  systemVoltageV: number;
  dimensionsM: { length: number; width: number; height: number };
  mountInterface: string;
  bellhousingInterface: string;
}

export interface ThermodynamicPointResult {
  rpm: number;
  throttle: number; // 0..1
  displacementM3: number;
  sweptPerChamberM3: number;
  clearancePerChamberM3: number;
  compressionRatio: number;
  meanPistonSpeedMS: number;
  ambientPressurePa: number;
  manifoldPressurePa: number;
  intakeTemperatureK: number;
  airDensityKgM3: number;
  volumetricEfficiency: number;
  veSource: ModelConfidence;
  airMassFlowKgS: number;
  fuelMassFlowKgS: number;
  equivalenceRatio: number;
  fuelEnergyInputWatts: number;
  idealCycleEfficiency: number;
  combustionEfficiency: number;
  burnQualityFactor: number;
  indicatedThermalEfficiency: number;
  indicatedPowerWatts: number;
  indicatedTorqueNm: number;
  imepPa: number;
  estimatedPeakCylinderPressurePa: number;
  estimatedPeakCombustionTempK: number;
  exhaustBackpressurePa: number;
  confidence: ModelConfidence;
  assumptions: string[];
}
