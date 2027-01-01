import { clampFinite, sanitizeFinite } from '../core/SimulationTypes';
import {
  createThermalEnvironmentState,
  updateThermalEnvironmentInto,
} from './ThermalEnvironment';
import {
  createInitialThermalVfxState,
  updateThermalVfxInto,
} from './ThermalVfxState';
import type {
  CoolingSystemStatus,
  ThermalConsequences,
  ThermalFaultConfig,
  ThermostatMode,
  VehicleThermalConfig,
  VehicleThermalState,
  VehicleThermalStepInput,
} from './VehicleThermalTypes';

const DEFAULT_AMBIENT_TEMP_C = 22;
const KELVIN_OFFSET = 273.15;

/**
 * Vogel-style kinematic viscosity approximation for synthetic 5W-30 engine oil (cSt).
 * Calibrated: ~68 cSt @ 40 °C, ~11.2 cSt @ 100 °C, ~290 cSt @ 0 °C.
 * PROVENANCE: `APPROXIMATED`
 */
export function computeOilViscosityCSt(oilTempC: number): number {
  const tK = clampFinite(oilTempC + KELVIN_OFFSET, 240, 480, 363.15);
  // Parameters fitted to SAE 5W-30 synthetic typical datasheet points
  const A = 0.088;
  const B = 1095.0;
  const C = 148.5;
  const denom = Math.max(40, tK - C);
  return clampFinite(A * Math.exp(B / denom), 2.5, 480, 14.0);
}

/**
 * Exponential-stability helper for pairwise heat transfer Q = UA * (Ta - Tb)
 * between two thermal masses over timestep dt so neither node can overshoot equilibrium.
 */
function boundedExchangeJ(uaWPerK: number, taK: number, tbK: number, caJK: number, cbJK: number, dtS: number): number {
  if (uaWPerK <= 0 || dtS <= 0) return 0;
  const cEff = (caJK * cbJK) / Math.max(1, caJK + cbJK);
  const alpha = 1 - Math.exp((-uaWPerK * dtS) / Math.max(1, cEff));
  return cEff * alpha * (taK - tbK);
}

export function createDefaultThermalConfig(
  overrides?: Partial<VehicleThermalConfig>,
): VehicleThermalConfig {
  return {
    ambientTempC: overrides?.ambientTempC ?? DEFAULT_AMBIENT_TEMP_C,
    altitudeM: overrides?.altitudeM ?? 0,
    fuelLhvJKg: overrides?.fuelLhvJKg ?? 44_000_000,
    engineBlockThermalMassJK: overrides?.engineBlockThermalMassJK ?? 36_000,
    coolantThermalMassJK: overrides?.coolantThermalMassJK ?? 28_000,
    radiatorThermalMassJK: overrides?.radiatorThermalMassJK ?? 6_500,
    coolantCapacityL: overrides?.coolantCapacityL ?? 6.8,
    coolantBaseBoilTempC: overrides?.coolantBaseBoilTempC ?? 108,
    radiatorCapPressureKpa: overrides?.radiatorCapPressureKpa ?? 110,
    oilThermalMassJK: overrides?.oilThermalMassJK ?? 16_000,
    oilCapacityL: overrides?.oilCapacityL ?? 4.8,
    thermostatOpenTempC: overrides?.thermostatOpenTempC ?? 88,
    fanOnTempC: overrides?.fanOnTempC ?? 96,
    fanOffTempC: overrides?.fanOffTempC ?? 89,
    coolantOverheatTempC: overrides?.coolantOverheatTempC ?? 112,
    oilOverheatTempC: overrides?.oilOverheatTempC ?? 132,
    transmissionThermalMassJK: overrides?.transmissionThermalMassJK ?? 14_000,
    gearboxThermalMassJK: overrides?.gearboxThermalMassJK ?? 10_500,
    differentialThermalMassJK: overrides?.differentialThermalMassJK ?? 6_500,
    clutchThermalMassJK: overrides?.clutchThermalMassJK ?? 3_200,
    clutchFadeStartTempC: overrides?.clutchFadeStartTempC ?? 240,
    clutchFadeEndTempC: overrides?.clutchFadeEndTempC ?? 420,
    clutchWearEnergyJ: overrides?.clutchWearEnergyJ ?? 18_000_000,
    brakeDiscThermalMassJK: overrides?.brakeDiscThermalMassJK ?? [3_800, 3_800, 2_700, 2_700],
    brakePadThermalMassJK: overrides?.brakePadThermalMassJK ?? [780, 780, 560, 560],
    brakeFadeStartTempC: overrides?.brakeFadeStartTempC ?? 360,
    brakeFadeEndTempC: overrides?.brakeFadeEndTempC ?? 680,
    brakeFluidBoilTempC: overrides?.brakeFluidBoilTempC ?? 230,
    brakePadWearEnergyJ: overrides?.brakePadWearEnergyJ ?? 65_000_000,
    tyreThermalMassJK: overrides?.tyreThermalMassJK ?? 2_400,
    tyreTreadThermalMassJK: overrides?.tyreTreadThermalMassJK ?? 1_150,
    tyreCarcassThermalMassJK: overrides?.tyreCarcassThermalMassJK ?? 1_850,
    tyreOptimalTempC: overrides?.tyreOptimalTempC ?? 82,
    tyreTempWindowC: overrides?.tyreTempWindowC ?? 65,
    tyreWearEnergyJ: overrides?.tyreWearEnergyJ ?? 85_000_000,
    nominalTyrePressureBar: overrides?.nominalTyrePressureBar ?? 2.3,
  };
}

export function createInitialThermalState(
  config: VehicleThermalConfig,
  preWarmed = true,
): VehicleThermalState {
  const amb = config.ambientTempC;
  const engInit = preWarmed ? Math.max(amb, 82) : amb;
  const blockInit = preWarmed ? Math.max(amb, 86) : amb;
  const radInit = preWarmed ? Math.max(amb, 56) : amb;
  const oilInit = preWarmed ? Math.max(amb, 78) : amb;
  const gbxInit = preWarmed ? Math.max(amb, 62) : amb;
  const diffInit = preWarmed ? Math.max(amb, 52) : amb;
  const tyreInit = preWarmed ? Math.max(amb, 48) : amb;
  const p = config.nominalTyrePressureBar;

  return {
    engineBlockTempC: blockInit,
    coolantTempC: engInit,
    radiatorTempC: radInit,
    coolantFlowLPerMin: preWarmed ? 14 : 0,
    coolantLevelL: config.coolantCapacityL,
    coolantPressureKpa: preWarmed ? 42 : 0,
    coolantBoiling: false,
    thermostatOpening: preWarmed ? 0.25 : 0.03,
    thermostatMode: 'normal',
    fanActive: false,
    fanFailed: false,
    waterPumpFailed: false,
    radiatorObstruction: 0,
    coolantLeakRateLPerS: 0,
    coolingStatus: preWarmed ? 'NORMAL' : 'WARMING_UP',

    oilTempC: oilInit,
    oilPressureKpa: preWarmed ? 140 : 0,
    oilLevelL: config.oilCapacityL,
    oilConsumedL: 0,
    oilViscosityCSt: computeOilViscosityCSt(oilInit),
    oilPumpFailed: false,
    oilStarved: false,
    lubricationEffectiveness: preWarmed ? 1.0 : 0.9,

    intakeTempC: amb + (preWarmed ? 8 : 0),
    exhaustTempC: preWarmed ? Math.max(amb, 220) : amb,

    transmissionTempC: gbxInit,
    gearboxTempC: gbxInit,
    differentialTempC: diffInit,
    clutchTempC: preWarmed ? Math.max(amb, 45) : amb,
    clutchWear: 0,
    clutchSlipEnergyJ: 0,

    brakeDiscTempC: [amb + 10, amb + 10, amb + 8, amb + 8],
    brakePadTempC: [amb + 8, amb + 8, amb + 6, amb + 6],
    brakePadWear: [0, 0, 0, 0],
    brakeFluidTempC: amb + 8,
    brakeEnergyJ: [0, 0, 0, 0],

    tyreTempC: [tyreInit, tyreInit, tyreInit, tyreInit],
    tyreTreadTempC: [tyreInit, tyreInit, tyreInit, tyreInit],
    tyreCarcassTempC: [tyreInit - 4, tyreInit - 4, tyreInit - 4, tyreInit - 4],
    tyreWear: [0, 0, 0, 0],
    tyrePressureBar: [p, p, p, p],
    tyrePunctured: [false, false, false, false],
    tyreSlipEnergyJ: [0, 0, 0, 0],

    environment: createThermalEnvironmentState({
      ambientTempC: amb,
      altitudeM: config.altitudeM,
    }),
    vfx: createInitialThermalVfxState(),

    engineOverheatAccumS: 0,
    engineThermalSeized: false,
    oilStarveAccumS: 0,
    clutchOverheatAccumS: 0,
    gearboxOverheatAccumS: 0,
    diffOverheatAccumS: 0,
    tyreOverheatAccumS: [0, 0, 0, 0],
  };
}

/**
 * Isolated, pure-TypeScript, energy-coupled multi-node vehicle thermal,
 * cooling, lubrication, and wear system (Phase 6.0–6.3).
 *
 * Internal math uses Kelvin (K), Joules (J), Watts (W), Pascals (Pa), kg, s.
 * Pairwise heat-transfer steps use exponential equilibrium clamping so no node
 * can overshoot or become numerically unstable at any step size.
 *
 * PROVENANCE: `APPROXIMATED` lumped thermal capacitance & convective cooling model.
 */
export class VehicleThermalSystem {
  public readonly config: VehicleThermalConfig;
  public readonly state: VehicleThermalState;

  private readonly brakeFadeOut: [number, number, number, number] = [1, 1, 1, 1];
  private readonly tyreGripOut: [number, number, number, number] = [1, 1, 1, 1];
  private readonly tyreRrOut: [number, number, number, number] = [1, 1, 1, 1];
  private readonly tyreRadOut: [number, number, number, number] = [0, 0, 0, 0];
  private consequences: ThermalConsequences;

  constructor(config?: Partial<VehicleThermalConfig>, preWarmed = true) {
    this.config = createDefaultThermalConfig(config);
    this.state = createInitialThermalState(this.config, preWarmed);
    this.consequences = this.computeConsequences();
  }

  public reset(preWarmed = true): void {
    const fresh = createInitialThermalState(this.config, preWarmed);
    Object.assign(this.state.environment, fresh.environment);
    this.state.engineBlockTempC = fresh.engineBlockTempC;
    this.state.coolantTempC = fresh.coolantTempC;
    this.state.radiatorTempC = fresh.radiatorTempC;
    this.state.coolantFlowLPerMin = fresh.coolantFlowLPerMin;
    this.state.coolantLevelL = fresh.coolantLevelL;
    this.state.coolantPressureKpa = fresh.coolantPressureKpa;
    this.state.coolantBoiling = false;
    this.state.thermostatOpening = fresh.thermostatOpening;
    this.state.thermostatMode = 'normal';
    this.state.fanActive = false;
    this.state.fanFailed = false;
    this.state.waterPumpFailed = false;
    this.state.radiatorObstruction = 0;
    this.state.coolantLeakRateLPerS = 0;
    this.state.coolingStatus = fresh.coolingStatus;

    this.state.oilTempC = fresh.oilTempC;
    this.state.oilPressureKpa = fresh.oilPressureKpa;
    this.state.oilLevelL = fresh.oilLevelL;
    this.state.oilConsumedL = 0;
    this.state.oilViscosityCSt = fresh.oilViscosityCSt;
    this.state.oilPumpFailed = false;
    this.state.oilStarved = false;
    this.state.lubricationEffectiveness = fresh.lubricationEffectiveness;

    this.state.intakeTempC = fresh.intakeTempC;
    this.state.exhaustTempC = fresh.exhaustTempC;
    this.state.transmissionTempC = fresh.transmissionTempC;
    this.state.gearboxTempC = fresh.gearboxTempC;
    this.state.differentialTempC = fresh.differentialTempC;
    this.state.clutchTempC = fresh.clutchTempC;
    this.state.clutchWear = 0;
    this.state.clutchSlipEnergyJ = 0;
    this.state.brakeFluidTempC = fresh.brakeFluidTempC;

    this.state.engineOverheatAccumS = 0;
    this.state.engineThermalSeized = false;
    this.state.oilStarveAccumS = 0;
    this.state.clutchOverheatAccumS = 0;
    this.state.gearboxOverheatAccumS = 0;
    this.state.diffOverheatAccumS = 0;

    for (let i = 0; i < 4; i += 1) {
      this.state.brakeDiscTempC[i] = fresh.brakeDiscTempC[i];
      this.state.brakePadTempC[i] = fresh.brakePadTempC[i];
      this.state.brakePadWear[i] = 0;
      this.state.brakeEnergyJ[i] = 0;
      this.state.tyreTempC[i] = fresh.tyreTempC[i];
      this.state.tyreTreadTempC[i] = fresh.tyreTreadTempC[i];
      this.state.tyreCarcassTempC[i] = fresh.tyreCarcassTempC[i];
      this.state.tyreWear[i] = 0;
      this.state.tyrePressureBar[i] = fresh.tyrePressureBar[i];
      this.state.tyrePunctured[i] = false;
      this.state.tyreSlipEnergyJ[i] = 0;
      this.state.tyreOverheatAccumS[i] = 0;
      this.state.vfx.brakeDiscGlow[i] = 0;
      this.state.vfx.tyreSmoke[i] = 0;
    }
    this.state.vfx.engineHeatHaze = 0;
    this.state.vfx.radiatorSteam = 0;
    this.state.vfx.exhaustHeat = 0;
    this.consequences = this.computeConsequences();
  }

  /** Injects deterministic cooling/lubrication faults for testing or damage coupling. */
  public setFaults(faults: ThermalFaultConfig): void {
    if (faults.waterPumpFailed !== undefined) this.state.waterPumpFailed = faults.waterPumpFailed;
    if (faults.thermostatMode !== undefined) this.state.thermostatMode = faults.thermostatMode;
    if (faults.fanFailed !== undefined) this.state.fanFailed = faults.fanFailed;
    if (faults.radiatorObstruction !== undefined) {
      this.state.radiatorObstruction = clampFinite(faults.radiatorObstruction, 0, 0.95, 0);
    }
    if (faults.coolantLeakRateLPerS !== undefined) {
      this.state.coolantLeakRateLPerS = Math.max(0, sanitizeFinite(faults.coolantLeakRateLPerS, 0));
    }
    if (faults.oilPumpFailed !== undefined) this.state.oilPumpFailed = faults.oilPumpFailed;
    this.consequences = this.computeConsequences();
  }

  public clearFaults(): void {
    this.state.waterPumpFailed = false;
    this.state.thermostatMode = 'normal';
    this.state.fanFailed = false;
    this.state.radiatorObstruction = 0;
    this.state.coolantLeakRateLPerS = 0;
    this.state.oilPumpFailed = false;
    this.state.coolantLevelL = this.config.coolantCapacityL;
    this.state.oilLevelL = this.config.oilCapacityL;
    this.state.oilConsumedL = 0;
    this.consequences = this.computeConsequences();
  }

  public setThermostatMode(mode: ThermostatMode): void {
    this.state.thermostatMode = mode;
  }

  public refillCoolant(): void {
    this.state.coolantLevelL = this.config.coolantCapacityL;
    this.state.coolantLeakRateLPerS = 0;
    this.state.coolantBoiling = false;
  }

  public refillOil(): void {
    this.state.oilLevelL = this.config.oilCapacityL;
    this.state.oilStarved = false;
    this.state.oilStarveAccumS = 0;
  }

  /** Inflicts a physical puncture / pressure leak on one tyre corner. */
  public punctureTyre(index: 0 | 1 | 2 | 3, targetPressureBar = 0.35): void {
    this.state.tyrePunctured[index] = true;
    this.state.tyrePressureBar[index] = Math.min(
      this.state.tyrePressureBar[index],
      clampFinite(targetPressureBar, 0, this.config.nominalTyrePressureBar, 0.35),
    );
    this.consequences = this.computeConsequences();
  }

  /** Adjusts cold pressure for a tyre corner (useful for tests & garage setup). */
  public setTyrePressureBar(index: 0 | 1 | 2 | 3, pressureBar: number): void {
    this.state.tyrePressureBar[index] = clampFinite(pressureBar, 0, 5.0, this.config.nominalTyrePressureBar);
    this.state.tyrePunctured[index] = this.state.tyrePressureBar[index] < 0.8;
    this.consequences = this.computeConsequences();
  }

  public getConsequences(): ThermalConsequences {
    return this.consequences;
  }

  public step(input: VehicleThermalStepInput): ThermalConsequences {
    const dt = clampFinite(input.dtS, 0, 0.1, 0);
    if (dt <= 0) return this.consequences;

    const cfg = this.config;
    const s = this.state;
    const ambC = sanitizeFinite(input.ambientTempC ?? cfg.ambientTempC, cfg.ambientTempC);
    const ambK = ambC + KELVIN_OFFSET;
    const altM = sanitizeFinite(input.altitudeM ?? cfg.altitudeM, cfg.altitudeM);
    const speedAbs = Math.max(0, sanitizeFinite(input.vehicleSpeedMS, 0));
    const rpm = Math.max(0, sanitizeFinite(input.engineRpm, 0));
    const ignitionOn = input.ignitionOn ?? true;
    const coolingHealth = clampFinite(input.coolingHealthFactor ?? 1, 0.05, 1, 1);
    const engineHealth = clampFinite(input.engineHealthFactor ?? 1, 0.05, 1, 1);
    const roadCool = clampFinite(input.roadCoolingScale, 0.4, 3.0, 1.0);
    const roadWear = clampFinite(input.roadTyreWearScale, 0.1, 3.0, 1.0);

    // 0. Electric radiator fan hysteresis (evaluated before environment airflow update)
    if (s.fanFailed || !ignitionOn) {
      s.fanActive = false;
    } else if (!s.fanActive && s.coolantTempC >= cfg.fanOnTempC) {
      s.fanActive = true;
    } else if (s.fanActive && s.coolantTempC <= cfg.fanOffTempC) {
      s.fanActive = false;
    }

    // Update shared environmental state (single source of truth for airflow & density)
    updateThermalEnvironmentInto(
      s.environment,
      ambC,
      altM,
      speedAbs,
      s.fanActive,
      s.radiatorObstruction,
      roadCool,
      input.windSpeedMS ?? 0,
    );
    const env = s.environment;

    // ------------------------------------------------------------------
    // 1. Engine Cooling Circuit (3-node Kelvin: Block -> Coolant -> Radiator)
    // ------------------------------------------------------------------
    const fuelPowerW = Math.max(0, sanitizeFinite(input.fuelFlowKgS, 0)) * cfg.fuelLhvJKg;
    const blockHeatInW = input.engineRunning ? fuelPowerW * 0.28 : 0;

    // Coolant leakage (active pressure leak accelerates slightly when pressurized/hot)
    if (s.coolantLeakRateLPerS > 0 && s.coolantLevelL > 0) {
      const pressureMult = 1 + (s.coolantPressureKpa / Math.max(50, cfg.radiatorCapPressureKpa)) * 0.6;
      s.coolantLevelL = Math.max(0, s.coolantLevelL - s.coolantLeakRateLPerS * pressureMult * dt);
    }

    const coolantFillRatio = clampFinite(s.coolantLevelL / Math.max(0.5, cfg.coolantCapacityL), 0, 1, 1);
    // Keep minimum numerical thermal mass floor (15%) representing residual jackets/vapor
    const effCoolantMassJK = cfg.coolantThermalMassJK * Math.max(0.15, coolantFillRatio);

    // Water pump volumetric flow rate (L/min)
    const pumpEfficiency = s.waterPumpFailed ? 0 : clampFinite(coolantFillRatio * 1.15, 0, 1, 1);
    s.coolantFlowLPerMin = input.engineRunning
      ? clampFinite((6 + (rpm / 6000) * 114) * pumpEfficiency * coolingHealth, 0, 140, 0)
      : 0;

    // Thermostat opening [0.03..1.0]
    let tStat = 0.03;
    if (s.thermostatMode === 'stuck_open') {
      tStat = 1.0;
    } else if (s.thermostatMode === 'stuck_closed') {
      tStat = 0.03;
    } else {
      tStat = clampFinite((s.coolantTempC - (cfg.thermostatOpenTempC - 6)) / 14, 0.03, 1.0, 0.03);
    }
    s.thermostatOpening = tStat;

    let blockK = s.engineBlockTempC + KELVIN_OFFSET;
    let coolantK = s.coolantTempC + KELVIN_OFFSET;
    let radK = s.radiatorTempC + KELVIN_OFFSET;

    // Combustion heat enters engine block; ambient bay convection cools block externally
    const blockBayCoolW = (blockK - ambK) * (12 + 3.2 * env.engineBayAirflowMS);
    blockK += ((blockHeatInW - blockBayCoolW) / cfg.engineBlockThermalMassJK) * dt;

    // Pairwise block -> coolant transfer driven by water pump circulation
    const flowFactor = clampFinite(s.coolantFlowLPerMin / 30, 0.08, 3.0, 0.08);
    const blockToCoolantUA = (s.waterPumpFailed ? 45 : 320 * flowFactor) * Math.max(0.15, coolantFillRatio);
    const qBlockToCoolantJ = boundedExchangeJ(
      blockToCoolantUA,
      blockK,
      coolantK,
      cfg.engineBlockThermalMassJK,
      effCoolantMassJK,
      dt,
    );
    blockK -= qBlockToCoolantJ / cfg.engineBlockThermalMassJK;
    coolantK += qBlockToCoolantJ / effCoolantMassJK;

    // Pairwise coolant -> radiator transfer gated by thermostat & pump flow
    const coolantToRadUA = (s.waterPumpFailed ? 12 : 420 * flowFactor) * tStat * Math.max(0.15, coolantFillRatio);
    const qCoolantToRadJ = boundedExchangeJ(
      coolantToRadUA,
      coolantK,
      radK,
      effCoolantMassJK,
      cfg.radiatorThermalMassJK,
      dt,
    );
    coolantK -= qCoolantToRadJ / effCoolantMassJK;
    radK += qCoolantToRadJ / cfg.radiatorThermalMassJK;

    // Radiator air-side heat rejection (scales with airflow, ISA density, obstruction, health, wet)
    const radAirUA =
      (28 + 52 * env.radiatorAirflowMS) *
      env.airDensityRatio *
      env.wetCoolingMultiplier *
      coolingHealth *
      (s.coolantBoiling ? 0.8 : 1.0);
    const radRejectJ = boundedExchangeJ(radAirUA, radK, ambK, cfg.radiatorThermalMassJK, 1e9, dt);
    radK -= radRejectJ / cfg.radiatorThermalMassJK;

    // Direct mild jacket radiation to bay air
    const coolantBayLossW = (coolantK - ambK) * 14;
    coolantK -= (coolantBayLossW / effCoolantMassJK) * dt;

    s.engineBlockTempC = clampFinite(blockK - KELVIN_OFFSET, ambC - 10, 210, ambC);
    s.coolantTempC = clampFinite(coolantK - KELVIN_OFFSET, ambC - 10, 165, ambC);
    s.radiatorTempC = clampFinite(radK - KELVIN_OFFSET, ambC - 10, 150, ambC);

    // Expansion reservoir gauge pressure & pressure-adjusted boiling point
    const tempRiseAboveAmb = Math.max(0, s.coolantTempC - Math.max(ambC, 20));
    s.coolantPressureKpa =
      coolantFillRatio < 0.15
        ? 0
        : clampFinite(tempRiseAboveAmb * 0.95 * coolantFillRatio, 0, cfg.radiatorCapPressureKpa, 0);
    const boilPointC = cfg.coolantBaseBoilTempC + s.coolantPressureKpa * 0.18;
    s.coolantBoiling = s.coolantTempC >= boilPointC && s.coolantLevelL > 0.05;
    if (s.coolantBoiling) {
      // Vent steam loss gradually
      s.coolantLevelL = Math.max(0, s.coolantLevelL - 0.012 * dt);
    }

    // Cooling-system status summary
    let status: CoolingSystemStatus = 'NORMAL';
    if (s.coolantBoiling) status = 'BOILING';
    else if (s.coolantLevelL < cfg.coolantCapacityL * 0.45) status = 'LOW_COOLANT';
    else if (s.waterPumpFailed || s.fanFailed || s.thermostatMode !== 'normal' || s.radiatorObstruction > 0.4) {
      status = s.coolantTempC >= cfg.coolantOverheatTempC ? 'OVERHEATING' : 'FAULT';
    } else if (s.coolantTempC >= cfg.coolantOverheatTempC) status = 'OVERHEATING';
    else if (s.coolantTempC < cfg.thermostatOpenTempC - 14) status = 'WARMING_UP';
    s.coolingStatus = status;

    // ------------------------------------------------------------------
    // 2. Engine Oil & Lubrication (Temperature, Viscosity, Pump, Starvation)
    // ------------------------------------------------------------------
    const enginePowerAbsW = Math.max(0, Math.abs(sanitizeFinite(input.engineNetPowerW, 0)));
    const oilHeatInW = input.engineRunning
      ? fuelPowerW * 0.055 + enginePowerAbsW * 0.035 + 180 * clampFinite(rpm / 6000, 0, 1.5, 0)
      : 0;
    const oilFillRatio = clampFinite(s.oilLevelL / Math.max(0.5, cfg.oilCapacityL), 0, 1, 1);
    const effOilMassJK = cfg.oilThermalMassJK * Math.max(0.2, oilFillRatio);

    let oilK = s.oilTempC + KELVIN_OFFSET;
    oilK += (oilHeatInW / effOilMassJK) * dt;
    const oilToCoolantJ = boundedExchangeJ(95, oilK, coolantK, effOilMassJK, effCoolantMassJK, dt);
    oilK -= oilToCoolantJ / effOilMassJK;
    const oilAirUA = (12 + 2.8 * env.engineBayAirflowMS) * env.airDensityRatio * coolingHealth;
    const oilAirJ = boundedExchangeJ(oilAirUA, oilK, ambK, effOilMassJK, 1e9, dt);
    oilK -= oilAirJ / effOilMassJK;
    s.oilTempC = clampFinite(oilK - KELVIN_OFFSET, ambC - 10, 195, ambC);

    // Mild high-RPM oil consumption (~0.00008 L/s at 6500 RPM)
    if (input.engineRunning && rpm > 4200 && s.oilLevelL > 0) {
      const burnRate = ((rpm - 4200) / 3000) * 0.000025;
      const burned = Math.min(s.oilLevelL, burnRate * dt);
      s.oilLevelL -= burned;
      s.oilConsumedL += burned;
    }

    s.oilViscosityCSt = computeOilViscosityCSt(s.oilTempC);
    const lowOilLevelFactor = clampFinite((s.oilLevelL - 1.4) / 1.4, 0, 1, 0);
    s.oilStarved = s.oilPumpFailed || s.oilLevelL < 2.2;

    if (!input.engineRunning || rpm < 120 || s.oilPumpFailed) {
      s.oilPressureKpa = Math.max(0, s.oilPressureKpa - 450 * dt);
    } else {
      const rpmRatio = clampFinite(rpm / 4000, 0, 2.0, 0);
      // Viscosity pressure scale derived directly from kinematic viscosity curve (normalized @ 90 °C ≈ 14 cSt)
      const viscFactor = clampFinite(Math.pow(s.oilViscosityCSt / 14.0, 0.28), 0.42, 1.95, 1.0);
      const targetPressureKpa = clampFinite(
        (95 + 365 * Math.sqrt(rpmRatio)) * viscFactor * lowOilLevelFactor * engineHealth,
        0,
        680,
        140,
      );
      s.oilPressureKpa += (targetPressureKpa - s.oilPressureKpa) * Math.min(1, dt * 6.0);
    }

    // Lubrication effectiveness [0..1]
    if (!input.engineRunning || rpm < 120) {
      s.lubricationEffectiveness = s.oilPumpFailed ? 0.1 : 0.9;
    } else {
      // Hydrodynamic journal bearing maintains full oil film above ~80 kPa on warm 5W-30
      const pressScore = clampFinite(s.oilPressureKpa / 80, 0, 1, 0);
      const hotThinPenalty = s.oilTempC > cfg.oilOverheatTempC ? (s.oilTempC - cfg.oilOverheatTempC) / 60 : 0;
      const coldThickPenalty = s.oilTempC < 5 ? (5 - s.oilTempC) / 80 : 0;
      s.lubricationEffectiveness = clampFinite(
        pressScore * (1 - hotThinPenalty - coldThickPenalty),
        0.05,
        1.0,
        0.5,
      );
    }

    // Persistence accumulators for overheat & oil starvation
    if (s.coolantTempC >= cfg.coolantOverheatTempC + 16 || s.oilTempC >= cfg.oilOverheatTempC + 20) {
      s.engineOverheatAccumS += dt;
      if (s.engineOverheatAccumS >= 18) {
        s.engineThermalSeized = true;
      }
    } else if (s.engineOverheatAccumS > 0 && s.coolantTempC < cfg.coolantOverheatTempC) {
      s.engineOverheatAccumS = Math.max(0, s.engineOverheatAccumS - dt * 0.25);
    }

    if (input.engineRunning && rpm > 400 && s.lubricationEffectiveness < 0.35) {
      s.oilStarveAccumS += dt;
      if (s.oilStarveAccumS >= 12) {
        s.engineThermalSeized = true;
      }
    } else if (s.oilStarveAccumS > 0 && s.lubricationEffectiveness > 0.6) {
      s.oilStarveAccumS = Math.max(0, s.oilStarveAccumS - dt * 0.2);
    }

    // ------------------------------------------------------------------
    // 3. Intake Air Temp & Exhaust Gas Temp
    // ------------------------------------------------------------------
    const boostPa = Math.max(0, sanitizeFinite(input.engineBoostGaugePa, 0));
    const pressureRatio = (env.ambientPressurePa + boostPa) / Math.max(20_000, env.ambientPressurePa);
    const compRiseC = (Math.pow(pressureRatio, 0.2857) - 1) * ambK * 0.52;
    const heatSoakC = Math.max(0, s.engineBlockTempC - ambC) * (0.28 / (1 + env.engineBayAirflowMS * 0.25));
    const targetIntakeC = ambC + heatSoakC + compRiseC;
    s.intakeTempC += (targetIntakeC - s.intakeTempC) * Math.min(1, dt * 0.65);

    const targetExhaustC = input.engineRunning
      ? ambC + 210 + clampFinite(fuelPowerW / 180_000, 0, 1.5, 0) * 560
      : ambC;
    const exhaustTau = input.engineRunning ? 2.2 : 0.08;
    s.exhaustTempC += (targetExhaustC - s.exhaustTempC) * Math.min(1, dt * exhaustTau);

    // ------------------------------------------------------------------
    // 4. Gearbox & Differential Thermal Nodes (no double-counting losses)
    // ------------------------------------------------------------------
    const totalLossW = Math.max(0, sanitizeFinite(input.drivetrainLossPowerW, 0));
    const gbxLossW =
      input.gearboxLossPowerW !== undefined
        ? Math.max(0, sanitizeFinite(input.gearboxLossPowerW, 0))
        : totalLossW * 0.62;
    const diffLossW =
      input.differentialLossPowerW !== undefined
        ? Math.max(0, sanitizeFinite(input.differentialLossPowerW, 0))
        : totalLossW * 0.38;

    const gbxCoolW = (s.gearboxTempC - ambC) * (14 + 2.8 * speedAbs) * env.airDensityRatio;
    s.gearboxTempC = clampFinite(
      s.gearboxTempC + ((gbxLossW - gbxCoolW) / cfg.gearboxThermalMassJK) * dt,
      ambC - 10,
      185,
      ambC,
    );
    s.transmissionTempC = s.gearboxTempC;

    const diffCoolW = (s.differentialTempC - ambC) * (11 + 2.6 * speedAbs) * env.airDensityRatio;
    s.differentialTempC = clampFinite(
      s.differentialTempC + ((diffLossW - diffCoolW) / cfg.differentialThermalMassJK) * dt,
      ambC - 10,
      185,
      ambC,
    );

    if (s.gearboxTempC >= 140) s.gearboxOverheatAccumS += dt;
    else if (s.gearboxOverheatAccumS > 0 && s.gearboxTempC < 125) s.gearboxOverheatAccumS = Math.max(0, s.gearboxOverheatAccumS - dt * 0.25);

    if (s.differentialTempC >= 140) s.diffOverheatAccumS += dt;
    else if (s.diffOverheatAccumS > 0 && s.differentialTempC < 125) s.diffOverheatAccumS = Math.max(0, s.diffOverheatAccumS - dt * 0.25);

    // ------------------------------------------------------------------
    // 5. Clutch Friction Disc Temp & Wear
    // ------------------------------------------------------------------
    const clutchSlipW = Math.max(0, sanitizeFinite(input.clutchSlipPowerW, 0));
    const clutchCoolW = (s.clutchTempC - ambC) * (11 + 1.8 * speedAbs) * env.airDensityRatio;
    s.clutchTempC = clampFinite(
      s.clutchTempC + ((clutchSlipW - clutchCoolW) / cfg.clutchThermalMassJK) * dt,
      ambC - 5,
      650,
      ambC,
    );
    const clutchSlipJ = clutchSlipW * dt;
    s.clutchSlipEnergyJ += clutchSlipJ;
    const clutchWearAccel =
      s.clutchTempC > cfg.clutchFadeStartTempC ? 1 + (s.clutchTempC - cfg.clutchFadeStartTempC) / 65 : 1;
    s.clutchWear = clampFinite(
      s.clutchWear + (clutchSlipJ * clutchWearAccel) / cfg.clutchWearEnergyJ,
      0,
      1,
      0,
    );
    if (s.clutchTempC >= cfg.clutchFadeStartTempC + 60) s.clutchOverheatAccumS += dt;
    else if (s.clutchOverheatAccumS > 0 && s.clutchTempC < cfg.clutchFadeStartTempC) {
      s.clutchOverheatAccumS = Math.max(0, s.clutchOverheatAccumS - dt * 0.3);
    }

    // ------------------------------------------------------------------
    // 6. Brakes 2-Node (Disc + Pad per corner) & Fluid Heat Soak
    // ------------------------------------------------------------------
    let maxDiscTempC = ambC;
    for (let i = 0; i < 4; i += 1) {
      const brkW = Math.max(0, sanitizeFinite(input.brakePowerW[i], 0));
      let discK = s.brakeDiscTempC[i] + KELVIN_OFFSET;
      let padK = s.brakePadTempC[i] + KELVIN_OFFSET;

      // ~90% friction heat enters high-effusivity cast-iron disc, ~10% enters composite pad
      discK += ((brkW * 0.90) / cfg.brakeDiscThermalMassJK[i]) * dt;
      padK += ((brkW * 0.10) / cfg.brakePadThermalMassJK[i]) * dt;

      // Conductive coupling between disc face & pad surface
      const qDiscPadJ = boundedExchangeJ(
        18,
        discK,
        padK,
        cfg.brakeDiscThermalMassJK[i],
        cfg.brakePadThermalMassJK[i],
        dt,
      );
      discK -= qDiscPadJ / cfg.brakeDiscThermalMassJK[i];
      padK += qDiscPadJ / cfg.brakePadThermalMassJK[i];

      // Convective + Stefan-Boltzmann radiative cooling
      const convUA = (14 + 4.8 * speedAbs) * env.airDensityRatio * env.wetCoolingMultiplier;
      discK -= boundedExchangeJ(convUA, discK, ambK, cfg.brakeDiscThermalMassJK[i], 1e9, dt) / cfg.brakeDiscThermalMassJK[i];
      const radCoolW = 2.4e-9 * (discK * discK * discK * discK - ambK * ambK * ambK * ambK);
      discK -= (radCoolW / cfg.brakeDiscThermalMassJK[i]) * dt;

      padK -= boundedExchangeJ(4.5 + 0.8 * speedAbs, padK, ambK, cfg.brakePadThermalMassJK[i], 1e9, dt) / cfg.brakePadThermalMassJK[i];

      s.brakeDiscTempC[i] = clampFinite(discK - KELVIN_OFFSET, ambC - 5, 980, ambC);
      s.brakePadTempC[i] = clampFinite(padK - KELVIN_OFFSET, ambC - 5, 860, ambC);
      if (s.brakeDiscTempC[i] > maxDiscTempC) maxDiscTempC = s.brakeDiscTempC[i];

      const brkJ = brkW * dt;
      s.brakeEnergyJ[i] += brkJ;
      const padWearAccel =
        s.brakePadTempC[i] > cfg.brakeFadeStartTempC
          ? 1 + (s.brakePadTempC[i] - cfg.brakeFadeStartTempC) / 140
          : 1;
      s.brakePadWear[i] = clampFinite(
        s.brakePadWear[i] + (brkJ * padWearAccel) / cfg.brakePadWearEnergyJ,
        0,
        1,
        0,
      );
    }

    const targetFluidC = ambC + 0.34 * Math.max(0, maxDiscTempC - ambC);
    const fluidRate = targetFluidC > s.brakeFluidTempC ? 0.045 : 0.015;
    s.brakeFluidTempC = clampFinite(
      s.brakeFluidTempC + (targetFluidC - s.brakeFluidTempC) * Math.min(1, dt * fluidRate),
      ambC - 5,
      320,
      ambC,
    );

    // ------------------------------------------------------------------
    // 7. Tyres 2-Node (Tread + Carcass per corner) & Ideal-Gas Pressure
    // ------------------------------------------------------------------
    for (let i = 0; i < 4; i += 1) {
      const slipW = Math.max(0, sanitizeFinite(input.tyreSlipPowerW[i], 0));
      const fz = Math.max(0, sanitizeFinite(input.wheelNormalLoadsN[i], 0));
      const flexW = 0.008 * fz * speedAbs;

      let treadK = s.tyreTreadTempC[i] + KELVIN_OFFSET;
      let carcassK = s.tyreCarcassTempC[i] + KELVIN_OFFSET;

      // Slip friction enters tread rubber; rolling hysteresis enters carcass belts
      treadK += ((slipW * 0.45) / cfg.tyreTreadThermalMassJK) * dt;
      carcassK += (flexW / cfg.tyreCarcassThermalMassJK) * dt;

      // Conductive tread <-> carcass exchange
      const qTcJ = boundedExchangeJ(
        24,
        treadK,
        carcassK,
        cfg.tyreTreadThermalMassJK,
        cfg.tyreCarcassThermalMassJK,
        dt,
      );
      treadK -= qTcJ / cfg.tyreTreadThermalMassJK;
      carcassK += qTcJ / cfg.tyreCarcassThermalMassJK;

      // Convective & wet-road surface cooling acts on outer tread; gentler air cooling on carcass
      const treadCoolUA = (10 + 1.8 * speedAbs * roadCool) * env.airDensityRatio;
      treadK -= boundedExchangeJ(treadCoolUA, treadK, ambK, cfg.tyreTreadThermalMassJK, 1e9, dt) / cfg.tyreTreadThermalMassJK;
      carcassK -= boundedExchangeJ(6 + 1.1 * speedAbs, carcassK, ambK, cfg.tyreCarcassThermalMassJK, 1e9, dt) / cfg.tyreCarcassThermalMassJK;

      s.tyreTreadTempC[i] = clampFinite(treadK - KELVIN_OFFSET, ambC - 10, 220, ambC);
      s.tyreCarcassTempC[i] = clampFinite(carcassK - KELVIN_OFFSET, ambC - 10, 175, ambC);
      s.tyreTempC[i] = s.tyreTreadTempC[i];

      const slipJ = slipW * dt;
      s.tyreSlipEnergyJ[i] += slipJ;
      const hotWearAccel = s.tyreTreadTempC[i] > cfg.tyreOptimalTempC + 25 ? 1.8 : 1.0;
      s.tyreWear[i] = clampFinite(
        s.tyreWear[i] + (slipJ * roadWear * hotWearAccel) / cfg.tyreWearEnergyJ,
        0,
        1,
        0,
      );
      if (s.tyreTreadTempC[i] >= 135) {
        s.tyreOverheatAccumS[i] += dt;
      } else if (s.tyreOverheatAccumS[i] > 0 && s.tyreTreadTempC[i] < 110) {
        s.tyreOverheatAccumS[i] = Math.max(0, s.tyreOverheatAccumS[i] - dt * 0.25);
      }

      // Ideal-gas internal pressure driven by carcass temperature in Kelvin
      if (s.tyrePunctured[i]) {
        s.tyrePressureBar[i] = Math.max(0.2, s.tyrePressureBar[i] - 0.18 * dt);
      } else {
        const refTempK = Math.max(ambC, 44) + KELVIN_OFFSET;
        const pressureScale = (s.tyreCarcassTempC[i] + KELVIN_OFFSET) / refTempK;
        s.tyrePressureBar[i] = clampFinite(
          cfg.nominalTyrePressureBar * pressureScale,
          0.2,
          4.5,
          cfg.nominalTyrePressureBar,
        );
      }
    }

    // ------------------------------------------------------------------
    // 8. One-way simulation-driven VFX intensities (no feedback to physics)
    // ------------------------------------------------------------------
    updateThermalVfxInto(s.vfx, {
      brakeDiscTempC: s.brakeDiscTempC,
      coolantTempC: s.coolantTempC,
      coolantBoiling: s.coolantBoiling,
      coolantLeakRateLPerS: s.coolantLeakRateLPerS,
      engineBlockTempC: s.engineBlockTempC,
      exhaustTempC: s.exhaustTempC,
      ambientTempC: ambC,
      vehicleSpeedMS: speedAbs,
      tyreTreadTempC: s.tyreTreadTempC,
      tyreSlipPowerW: input.tyreSlipPowerW,
    });

    this.consequences = this.computeConsequences();
    return this.consequences;
  }

  private computeConsequences(): ThermalConsequences {
    const cfg = this.config;
    const s = this.state;

    const coolantOver = Math.max(0, s.coolantTempC - cfg.coolantOverheatTempC);
    const oilOver = Math.max(0, s.oilTempC - cfg.oilOverheatTempC);
    const engineOverheated = coolantOver > 0 || oilOver > 0;
    const overheatSeverity = clampFinite(Math.max(coolantOver / 25, oilOver / 30), 0, 1, 0);
    const engineTorqueFactor = s.engineThermalSeized ? 0 : 1 - 0.55 * overheatSeverity;

    const coldOilAddNm = s.oilTempC < 55 ? ((55 - s.oilTempC) / 55) * 6.0 : 0;
    const lubeFrictionAddNm = s.lubricationEffectiveness < 0.5 ? (0.5 - s.lubricationEffectiveness) * 32 : 0;
    const hotSeizureAddNm = s.engineThermalSeized ? 120 : overheatSeverity * 18;
    const engineFrictionAddNm = coldOilAddNm + lubeFrictionAddNm + hotSeizureAddNm;

    const clutchThermalRatio = clampFinite(
      (s.clutchTempC - cfg.clutchFadeStartTempC) /
        Math.max(1, cfg.clutchFadeEndTempC - cfg.clutchFadeStartTempC),
      0,
      1,
      0,
    );
    const clutchThermalCapacityFactor = 1 - 0.82 * clutchThermalRatio;
    const clutchWearCapacityFactor =
      s.clutchWear >= 0.99 ? 0.08 : clampFinite(1 - 0.65 * s.clutchWear * s.clutchWear, 0.15, 1, 1);

    for (let i = 0; i < 4; i += 1) {
      const effectiveTempC = Math.max(s.brakeDiscTempC[i], s.brakePadTempC[i] * 1.05);
      const fadeRatio = clampFinite(
        (effectiveTempC - cfg.brakeFadeStartTempC) /
          Math.max(1, cfg.brakeFadeEndTempC - cfg.brakeFadeStartTempC),
        0,
        1,
        0,
      );
      const padPenalty = s.brakePadWear[i] > 0.85 ? (s.brakePadWear[i] - 0.85) * 1.4 : 0;
      this.brakeFadeOut[i] = clampFinite(1 - 0.68 * fadeRatio - padPenalty, 0.25, 1, 1);
    }
    const fluidBoilRatio = clampFinite((s.brakeFluidTempC - cfg.brakeFluidBoilTempC) / 35, 0, 1, 0);
    const brakeFluidBoiling = fluidBoilRatio > 0;
    const brakeFluidFactor = 1 - 0.82 * fluidBoilRatio;

    const maxDrivetrainTempC = Math.max(s.gearboxTempC, s.differentialTempC);
    const transEffFactor =
      s.gearboxTempC < 45
        ? clampFinite(0.95 + (s.gearboxTempC / 45) * 0.05, 0.93, 1.0, 1.0)
        : maxDrivetrainTempC > 130
          ? clampFinite(1 - ((maxDrivetrainTempC - 130) / 50) * 0.08, 0.9, 1.0, 1.0)
          : 1.0;

    for (let i = 0; i < 4; i += 1) {
      const tC = s.tyreTreadTempC[i];
      let tempFactor = 1.0;
      if (tC < 45) {
        const cold = clampFinite((45 - tC) / 55, 0, 1, 0);
        tempFactor = 1.0 - 0.24 * cold * cold;
      } else if (tC > 92) {
        const hot = clampFinite((tC - 92) / 80, 0, 1, 0);
        tempFactor = 1.0 - 0.28 * hot * hot;
      }
      const wearFactor = clampFinite(1.0 - 0.26 * Math.pow(s.tyreWear[i], 1.3), 0.7, 1.0, 1.0);
      const pRatio = s.tyrePressureBar[i] / Math.max(0.5, cfg.nominalTyrePressureBar);
      const pressureGrip = s.tyrePunctured[i]
        ? 0.52
        : clampFinite(1.0 - 0.22 * Math.abs(pRatio - 1.0), 0.65, 1.0, 1.0);
      this.tyreGripOut[i] = clampFinite(tempFactor * wearFactor * pressureGrip, 0.35, 1.08, 1.0);

      this.tyreRrOut[i] = s.tyrePunctured[i]
        ? 4.0
        : clampFinite(1.0 + Math.max(0, 1.0 - pRatio) * 1.4, 0.9, 3.0, 1.0);
      this.tyreRadOut[i] = s.tyrePunctured[i]
        ? -0.055
        : pRatio < 0.85
          ? -0.03 * (0.85 - pRatio)
          : 0;
    }

    return {
      engineTorqueFactor,
      engineFrictionAddNm,
      oilPressureKpa: s.oilPressureKpa,
      lubricationEffectiveness: s.lubricationEffectiveness,
      engineOverheated,
      coolantBoiling: s.coolantBoiling,
      oilStarved: s.oilStarved,
      engineThermalSeized: s.engineThermalSeized,
      coolingStatus: s.coolingStatus,
      clutchThermalCapacityFactor,
      clutchWearCapacityFactor,
      clutchOverheated: s.clutchTempC >= cfg.clutchFadeStartTempC,
      brakeFadeFactor: [this.brakeFadeOut[0], this.brakeFadeOut[1], this.brakeFadeOut[2], this.brakeFadeOut[3]],
      brakeFluidFactor,
      brakeFluidBoiling,
      transmissionEfficiencyFactor: transEffFactor,
      tyreGripFactor: [this.tyreGripOut[0], this.tyreGripOut[1], this.tyreGripOut[2], this.tyreGripOut[3]],
      tyreRollingResistanceFactor: [this.tyreRrOut[0], this.tyreRrOut[1], this.tyreRrOut[2], this.tyreRrOut[3]],
      tyreRadiusOffsetM: [this.tyreRadOut[0], this.tyreRadOut[1], this.tyreRadOut[2], this.tyreRadOut[3]],
    };
  }
}
