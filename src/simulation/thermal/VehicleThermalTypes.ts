/**
 * Types for the KINETRAXIS Phase 6.0–6.3 lumped-parameter, energy-coupled
 * vehicle thermal, cooling, lubrication, and wear subsystem.
 *
 * Internal calculations use Kelvin (K), Joules (J), Watts (W), Pascals (Pa),
 * kg, and seconds (s). Public state/telemetry exposes °C, kPa, bar, and L/min
 * for automotive readability and backwards compatibility.
 *
 * PROVENANCE:
 * - Engine cooling circuit, oil viscosity curve, gearbox/differential split,
 *   2-node brake disc/pad, and 2-node tyre tread/carcass models are explicitly
 *   classified as `APPROXIMATED` lumped thermal capacitance models.
 * - Fluid capacities, thermal masses, and warning thresholds are `ESTIMATED`
 *   representative values for a ~1300 kg naturally aspirated / turbo I4 sports roadster.
 */

import type { ThermalEnvironmentState } from './ThermalEnvironment';
import type { ThermalVisualEffectsState } from './ThermalVfxState';

export type Tuple4 = [number, number, number, number];
export type BoolTuple4 = [boolean, boolean, boolean, boolean];

export type ThermostatMode = 'normal' | 'stuck_open' | 'stuck_closed';

export type CoolingSystemStatus =
  | 'WARMING_UP'
  | 'NORMAL'
  | 'OVERHEATING'
  | 'BOILING'
  | 'LOW_COOLANT'
  | 'FAULT';

export interface ThermalFaultConfig {
  waterPumpFailed?: boolean;
  thermostatMode?: ThermostatMode;
  fanFailed?: boolean;
  radiatorObstruction?: number; // [0..1]
  coolantLeakRateLPerS?: number; // >= 0
  oilPumpFailed?: boolean;
}

export interface VehicleThermalConfig {
  /** Ambient air temperature (°C). */
  readonly ambientTempC: number;
  /** Test site altitude above sea level (m). */
  readonly altitudeM: number;
  /** Fuel lower heating value (J/kg, gasoline ≈ 44e6). */
  readonly fuelLhvJKg: number;
  /** Engine block + cylinder head thermal mass (J/K). */
  readonly engineBlockThermalMassJK: number;
  /** Engine coolant thermal mass at full capacity (J/K). */
  readonly coolantThermalMassJK: number;
  /** Radiator core thermal mass (J/K). */
  readonly radiatorThermalMassJK: number;
  /** Nominal coolant circuit capacity including expansion reservoir (L). */
  readonly coolantCapacityL: number;
  /** Engine coolant atmospheric boiling point (°C, 50/50 glycol mix ≈ 108 °C). */
  readonly coolantBaseBoilTempC: number;
  /** Radiator cap relief gauge pressure (kPa, typical ~110 kPa ≈ 1.1 bar). */
  readonly radiatorCapPressureKpa: number;
  /** Engine oil thermal mass at full sump (J/K). */
  readonly oilThermalMassJK: number;
  /** Nominal engine oil sump capacity (L). */
  readonly oilCapacityL: number;
  /** Thermostat opening onset temperature (°C). */
  readonly thermostatOpenTempC: number;
  /** Electric radiator fan switch-on coolant temperature (°C). */
  readonly fanOnTempC: number;
  /** Electric radiator fan switch-off coolant temperature (°C, hysteresis). */
  readonly fanOffTempC: number;
  /** Engine coolant overheat warning threshold (°C). */
  readonly coolantOverheatTempC: number;
  /** Engine oil overheat warning threshold (°C). */
  readonly oilOverheatTempC: number;
  /** Combined transmission thermal mass (legacy fallback, J/K). */
  readonly transmissionThermalMassJK: number;
  /** Gearbox casing + gear oil thermal mass (J/K). */
  readonly gearboxThermalMassJK: number;
  /** Differential housing + hypoid oil thermal mass (J/K). */
  readonly differentialThermalMassJK: number;
  /** Clutch friction assembly thermal mass (J/K). */
  readonly clutchThermalMassJK: number;
  /** Clutch temperature where thermal fade begins (°C). */
  readonly clutchFadeStartTempC: number;
  /** Clutch temperature where severe glaze/failure begins (°C). */
  readonly clutchFadeEndTempC: number;
  /** Cumulative slip energy to reach clutch wear = 1.0 (J). */
  readonly clutchWearEnergyJ: number;
  /** Brake rotor thermal mass per corner (J/K). */
  readonly brakeDiscThermalMassJK: readonly [number, number, number, number];
  /** Brake pad thermal mass per corner (J/K). */
  readonly brakePadThermalMassJK: readonly [number, number, number, number];
  /** Brake pad thermal fade onset (°C). */
  readonly brakeFadeStartTempC: number;
  /** Brake pad severe fade temperature (°C). */
  readonly brakeFadeEndTempC: number;
  /** Brake fluid dry boiling point (°C, DOT 4 ≈ 230 °C). */
  readonly brakeFluidBoilTempC: number;
  /** Cumulative braking work per corner to reach pad wear = 1.0 (J). */
  readonly brakePadWearEnergyJ: number;
  /** Legacy tyre thermal mass per corner (J/K). */
  readonly tyreThermalMassJK: number;
  /** Tyre tread rubber thermal mass per corner (J/K). */
  readonly tyreTreadThermalMassJK: number;
  /** Tyre carcass/belt + internal air thermal mass per corner (J/K). */
  readonly tyreCarcassThermalMassJK: number;
  /** Optimal tyre grip temperature (°C). */
  readonly tyreOptimalTempC: number;
  /** Tyre temperature Gaussian/quadratic half-width (°C). */
  readonly tyreTempWindowC: number;
  /** Cumulative tyre slip energy to reach wear = 1.0 (J). */
  readonly tyreWearEnergyJ: number;
  /** Nominal cold/reference inflation pressure (bar). */
  readonly nominalTyrePressureBar: number;
}

export interface VehicleThermalState {
  // Engine cooling circuit (Phase 6.3.1)
  engineBlockTempC: number;
  coolantTempC: number;
  radiatorTempC: number;
  coolantFlowLPerMin: number;
  coolantLevelL: number;
  coolantPressureKpa: number;
  coolantBoiling: boolean;
  thermostatOpening: number; // [0..1]
  thermostatMode: ThermostatMode;
  fanActive: boolean;
  fanFailed: boolean;
  waterPumpFailed: boolean;
  radiatorObstruction: number; // [0..1]
  coolantLeakRateLPerS: number;
  coolingStatus: CoolingSystemStatus;
  // Engine oil & lubrication (Phase 6.3.2)
  oilTempC: number;
  /** Derived oil pressure from RPM, viscosity, oil level, pump, and health (kPa). */
  oilPressureKpa: number;
  oilLevelL: number;
  oilConsumedL: number;
  /** Kinematic viscosity approximation (cSt, mm²/s) for 5W-30 synthetic. */
  oilViscosityCSt: number;
  oilPumpFailed: boolean;
  oilStarved: boolean;
  /** Normalized lubrication effectiveness [0..1]. */
  lubricationEffectiveness: number;
  // Intake & exhaust
  intakeTempC: number;
  exhaustTempC: number;
  // Transmission & differential (Phase 6.3.3)
  transmissionTempC: number; // Mirrors gearboxTempC for backwards compatibility
  gearboxTempC: number;
  differentialTempC: number;
  clutchTempC: number;
  clutchWear: number;
  clutchSlipEnergyJ: number;
  // Brakes 2-node disc + pad (Phase 6.3.4)
  brakeDiscTempC: Tuple4;
  brakePadTempC: Tuple4;
  brakePadWear: Tuple4;
  brakeFluidTempC: number;
  brakeEnergyJ: Tuple4;
  // Tyres 2-node tread + carcass (Phase 6.3.5)
  tyreTempC: Tuple4; // Mirrors tyreTreadTempC for backwards compatibility
  tyreTreadTempC: Tuple4;
  tyreCarcassTempC: Tuple4;
  tyreWear: Tuple4;
  tyrePressureBar: Tuple4;
  tyrePunctured: BoolTuple4;
  tyreSlipEnergyJ: Tuple4;
  // Shared environment & simulation-driven visual effects (Phase 6.3.6 & 6.3.9)
  environment: ThermalEnvironmentState;
  vfx: ThermalVisualEffectsState;
  // Thermal exposure persistence accumulators for deterministic failure/damage (Phase 6.3.7)
  engineOverheatAccumS: number;
  engineThermalSeized: boolean;
  oilStarveAccumS: number;
  clutchOverheatAccumS: number;
  gearboxOverheatAccumS: number;
  diffOverheatAccumS: number;
  tyreOverheatAccumS: Tuple4;
}

export interface VehicleThermalStepInput {
  readonly dtS: number;
  readonly vehicleSpeedMS: number;
  readonly engineRpm: number;
  readonly engineRunning: boolean;
  readonly ignitionOn?: boolean;
  readonly fuelFlowKgS: number;
  readonly engineNetPowerW: number;
  readonly engineBoostGaugePa: number;
  /** Optional Phase 5.4 radiator/cooling health factor [0..1]. */
  readonly coolingHealthFactor?: number;
  /** Optional Phase 5.4 oil/engine health factor [0..1]. */
  readonly engineHealthFactor?: number;
  /** Instantaneous clutch slip power |τ_c * ω_slip| (W). */
  readonly clutchSlipPowerW: number;
  /** Instantaneous gearbox + diff mechanical power loss (W). */
  readonly drivetrainLossPowerW: number;
  /** Optional explicit split for gearbox vs differential loss power (W). */
  readonly gearboxLossPowerW?: number;
  readonly differentialLossPowerW?: number;
  /** Instantaneous braking friction power per corner |τ_brk * ω_w| (W). */
  readonly brakePowerW: readonly [number, number, number, number];
  /** Instantaneous tyre contact-patch slip power per corner (W). */
  readonly tyreSlipPowerW: readonly [number, number, number, number];
  /** Instantaneous wheel normal loads per corner (N) for rolling flexion heating. */
  readonly wheelNormalLoadsN: readonly [number, number, number, number];
  /** Wheel rolling resistance coefficient multiplier / road cooling scale. */
  readonly roadCoolingScale: number;
  /** Road surface tyre wear multiplier. */
  readonly roadTyreWearScale: number;
  /** Ambient temperature override (°C). */
  readonly ambientTempC?: number;
  /** Altitude override (m). */
  readonly altitudeM?: number;
  /** Headwind speed override (m/s). */
  readonly windSpeedMS?: number;
}

export interface ThermalConsequences {
  /** Engine torque derating multiplier from coolant/oil overheat [0.35..1.0]. */
  readonly engineTorqueFactor: number;
  /** Extra internal engine friction torque from cold thick oil, starvation, or overheating (N·m). */
  readonly engineFrictionAddNm: number;
  /** Oil pressure (kPa). */
  readonly oilPressureKpa: number;
  /** Normalized lubrication effectiveness [0..1]. */
  readonly lubricationEffectiveness: number;
  /** True when coolant/oil exceeds overheat threshold. */
  readonly engineOverheated: boolean;
  /** True when coolant is boiling. */
  readonly coolantBoiling: boolean;
  /** True when oil starvation is active. */
  readonly oilStarved: boolean;
  /** True when severe overheating has caused engine seizure. */
  readonly engineThermalSeized: boolean;
  /** Cooling system status summary. */
  readonly coolingStatus: CoolingSystemStatus;
  /** Clutch capacity multiplier from thermal fade [0.15..1.0]. */
  readonly clutchThermalCapacityFactor: number;
  /** Clutch capacity multiplier from friction-disc wear [0.1..1.0]. */
  readonly clutchWearCapacityFactor: number;
  /** True when clutch exceeds fade onset temperature. */
  readonly clutchOverheated: boolean;
  /** Brake torque multiplier per corner from disc/pad thermal fade [0.25..1.0]. */
  readonly brakeFadeFactor: readonly [number, number, number, number];
  /** Shared brake torque multiplier from fluid boiling vapor lock [0.15..1.0]. */
  readonly brakeFluidFactor: number;
  /** Brake fluid boiling flag. */
  readonly brakeFluidBoiling: boolean;
  /** Transmission efficiency multiplier from gearbox/diff oil temperature [0.90..1.0]. */
  readonly transmissionEfficiencyFactor: number;
  /** Tyre grip multiplier per corner from temperature, wear, and pressure [0.35..1.08]. */
  readonly tyreGripFactor: readonly [number, number, number, number];
  /** Tyre rolling resistance multiplier per corner from pressure loss / puncture [1.0..4.5]. */
  readonly tyreRollingResistanceFactor: readonly [number, number, number, number];
  /** Tyre effective radius offset per corner from puncture/deflation (m, <= 0). */
  readonly tyreRadiusOffsetM: readonly [number, number, number, number];
}
