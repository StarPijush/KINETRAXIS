import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  VehicleThermalSystem,
  computeOilViscosityCSt,
} from '../../src/simulation/thermal/VehicleThermalSystem';
import type { VehicleThermalStepInput } from '../../src/simulation/thermal/VehicleThermalTypes';
import { VehicleDamageSystem } from '../../src/simulation/damage/VehicleDamageSystem';
import { mapThermalVfxForQuality } from '../../src/rendering/driving/ThermalVfxAdapter';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';

const DT = 1 / 120;

function baseInput(overrides?: Partial<VehicleThermalStepInput>): VehicleThermalStepInput {
  return {
    dtS: DT,
    vehicleSpeedMS: 0,
    engineRpm: 850,
    engineRunning: true,
    ignitionOn: true,
    fuelFlowKgS: 0.00035,
    engineNetPowerW: 2500,
    engineBoostGaugePa: 0,
    coolingHealthFactor: 1,
    engineHealthFactor: 1,
    clutchSlipPowerW: 0,
    drivetrainLossPowerW: 0,
    brakePowerW: [0, 0, 0, 0],
    tyreSlipPowerW: [0, 0, 0, 0],
    wheelNormalLoadsN: [3400, 3400, 3000, 3000],
    roadCoolingScale: 1,
    roadTyreWearScale: 1,
    ambientTempC: 22,
    ...overrides,
  };
}

function stepSeconds(
  sys: VehicleThermalSystem,
  seconds: number,
  input: Partial<VehicleThermalStepInput> | ((t: number) => Partial<VehicleThermalStepInput>),
): void {
  const ticks = Math.round(seconds / DT);
  for (let i = 0; i < ticks; i += 1) {
    const patch = typeof input === 'function' ? input(i * DT) : input;
    sys.step(baseInput(patch));
  }
}

describe('Phase 6.3 — Advanced Vehicle Thermal, Cooling, Lubrication & Mechanical Systems (Scenarios A–V)', () => {
  it('A. Cold engine startup and warm-up follows block > coolant > radiator hierarchy', () => {
    const sys = new VehicleThermalSystem({ ambientTempC: 20 }, false);
    assert.equal(sys.state.coolingStatus, 'WARMING_UP');
    const startTstat = sys.state.thermostatOpening;

    stepSeconds(sys, 90, {
      engineRpm: 2200,
      fuelFlowKgS: 0.0022,
      engineNetPowerW: 18_000,
      vehicleSpeedMS: 12,
    });

    assert.ok(sys.state.engineBlockTempC > 40, `Expected block to warm up, got ${sys.state.engineBlockTempC}`);
    assert.ok(
      sys.state.engineBlockTempC > sys.state.coolantTempC,
      `Expected block (${sys.state.engineBlockTempC}) > coolant (${sys.state.coolantTempC})`,
    );
    assert.ok(
      sys.state.coolantTempC >= sys.state.radiatorTempC,
      `Expected coolant (${sys.state.coolantTempC}) >= radiator (${sys.state.radiatorTempC})`,
    );
    assert.ok(
      sys.state.thermostatOpening >= startTstat,
      `Expected thermostat opening (${sys.state.thermostatOpening}) >= initial (${startTstat})`,
    );
  });

  it('B. Engine idle cooling stabilizes safely and cools down after shutdown', () => {
    const sys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    stepSeconds(sys, 60, {
      engineRpm: 850,
      fuelFlowKgS: 0.00032,
      engineNetPowerW: 1200,
      vehicleSpeedMS: 0,
    });
    const runningCoolant = sys.state.coolantTempC;
    assert.ok(runningCoolant < 105, `Idle coolant should not overheat: ${runningCoolant}`);

    stepSeconds(sys, 90, {
      engineRunning: false,
      ignitionOn: false,
      engineRpm: 0,
      fuelFlowKgS: 0,
      engineNetPowerW: 0,
      vehicleSpeedMS: 0,
    });
    assert.ok(
      sys.state.coolantTempC < runningCoolant,
      `Expected cool-down after shutdown: ${sys.state.coolantTempC} < ${runningCoolant}`,
    );
    assert.equal(sys.state.coolantFlowLPerMin, 0);
  });

  it('C. High-load engine heating raises temperatures much faster than idle', () => {
    const idleSys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const loadSys = new VehicleThermalSystem({ ambientTempC: 22 }, true);

    stepSeconds(idleSys, 30, {
      engineRpm: 850,
      fuelFlowKgS: 0.00032,
      engineNetPowerW: 1200,
      vehicleSpeedMS: 10,
    });
    stepSeconds(loadSys, 30, {
      engineRpm: 6200,
      fuelFlowKgS: 0.011,
      engineNetPowerW: 110_000,
      engineBoostGaugePa: 85_000,
      vehicleSpeedMS: 10,
    });

    assert.ok(loadSys.state.engineBlockTempC > idleSys.state.engineBlockTempC + 10);
    assert.ok(loadSys.state.coolantTempC > idleSys.state.coolantTempC + 5);
    assert.ok(loadSys.state.exhaustTempC > idleSys.state.exhaustTempC + 150);
  });

  it('D. Radiator cooling under high airflow cools faster than stationary', () => {
    const stillSys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const fastSys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    stillSys.state.engineBlockTempC = 104;
    stillSys.state.coolantTempC = 100;
    stillSys.state.radiatorTempC = 86;
    fastSys.state.engineBlockTempC = 104;
    fastSys.state.coolantTempC = 100;
    fastSys.state.radiatorTempC = 86;

    stepSeconds(stillSys, 25, { engineRpm: 2500, fuelFlowKgS: 0.0018, engineNetPowerW: 15_000, vehicleSpeedMS: 0 });
    stepSeconds(fastSys, 25, { engineRpm: 2500, fuelFlowKgS: 0.0018, engineNetPowerW: 15_000, vehicleSpeedMS: 38 });

    assert.ok(
      fastSys.state.radiatorTempC < stillSys.state.radiatorTempC,
      `Fast radiator ${fastSys.state.radiatorTempC} should be cooler than stationary ${stillSys.state.radiatorTempC}`,
    );
    assert.ok(
      fastSys.state.coolantTempC < stillSys.state.coolantTempC,
      `Fast coolant ${fastSys.state.coolantTempC} should be cooler than stationary ${stillSys.state.coolantTempC}`,
    );
  });

  it('E. Stationary electric radiator fan obeys switch-on/switch-off hysteresis', () => {
    const sys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    sys.state.coolantTempC = 97;
    sys.state.engineBlockTempC = 100;
    sys.step(baseInput({ vehicleSpeedMS: 0 }));
    assert.equal(sys.state.fanActive, true, 'Fan should switch ON at >= 96 °C');

    // Within hysteresis band (92 °C): fan remains ON
    sys.state.coolantTempC = 92;
    sys.step(baseInput({ vehicleSpeedMS: 0 }));
    assert.equal(sys.state.fanActive, true, 'Fan should stay ON inside hysteresis band');

    // Below fanOffTempC (88 °C): fan switches OFF
    sys.state.coolantTempC = 88;
    sys.step(baseInput({ vehicleSpeedMS: 0 }));
    assert.equal(sys.state.fanActive, false, 'Fan should switch OFF at <= 89 °C');
  });

  it('F. Thermostat failure: stuck_open slows warm-up, stuck_closed causes overheating', () => {
    const normalSys = new VehicleThermalSystem({ ambientTempC: 10 }, false);
    const stuckOpenSys = new VehicleThermalSystem({ ambientTempC: 10 }, false);
    const stuckClosedSys = new VehicleThermalSystem({ ambientTempC: 22 }, true);

    stuckOpenSys.setThermostatMode('stuck_open');
    stuckClosedSys.setThermostatMode('stuck_closed');

    stepSeconds(normalSys, 40, { ambientTempC: 10, engineRpm: 2000, fuelFlowKgS: 0.0022, engineNetPowerW: 16_000, vehicleSpeedMS: 25 });
    stepSeconds(stuckOpenSys, 40, { ambientTempC: 10, engineRpm: 2000, fuelFlowKgS: 0.0022, engineNetPowerW: 16_000, vehicleSpeedMS: 25 });

    assert.ok(
      stuckOpenSys.state.coolantTempC < normalSys.state.coolantTempC,
      `stuck_open (${stuckOpenSys.state.coolantTempC}) should warm slower than normal (${normalSys.state.coolantTempC})`,
    );

    stepSeconds(stuckClosedSys, 45, { engineRpm: 5500, fuelFlowKgS: 0.009, engineNetPowerW: 85_000, vehicleSpeedMS: 20 });
    assert.ok(
      stuckClosedSys.state.coolantTempC > stuckClosedSys.config.coolantOverheatTempC - 8,
      `stuck_closed should drive coolant rapidly hotter: ${stuckClosedSys.state.coolantTempC}`,
    );
  });

  it('G. Water pump failure drops coolant flow to zero and overheats block rapidly', () => {
    const healthy = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const failed = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    failed.setFaults({ waterPumpFailed: true });

    stepSeconds(healthy, 30, { engineRpm: 4800, fuelFlowKgS: 0.007, engineNetPowerW: 65_000, vehicleSpeedMS: 20 });
    stepSeconds(failed, 30, { engineRpm: 4800, fuelFlowKgS: 0.007, engineNetPowerW: 65_000, vehicleSpeedMS: 20 });

    assert.equal(failed.state.coolantFlowLPerMin, 0);
    assert.ok(failed.state.engineBlockTempC > healthy.state.engineBlockTempC + 10);
  });

  it('H. Coolant leakage reduces coolant level, triggers LOW_COOLANT/steam, and overheats', () => {
    const sys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const initialLevel = sys.state.coolantLevelL;
    sys.setFaults({ coolantLeakRateLPerS: 0.08 });

    stepSeconds(sys, 45, { engineRpm: 5200, fuelFlowKgS: 0.009, engineNetPowerW: 82_000, vehicleSpeedMS: 8 });

    assert.ok(sys.state.coolantLevelL < initialLevel - 3.0);
    assert.ok(
      sys.state.coolingStatus === 'LOW_COOLANT' ||
        sys.state.coolingStatus === 'BOILING' ||
        sys.state.coolingStatus === 'OVERHEATING',
      `Unexpected coolingStatus after major leak: ${sys.state.coolingStatus}`,
    );
    assert.ok(
      sys.state.vfx.radiatorSteam > 0 || sys.state.coolantBoiling,
      `Expected steam (${sys.state.vfx.radiatorSteam}) or boiling (${sys.state.coolantBoiling}), coolant=${sys.state.coolantTempC.toFixed(1)}C`,
    );
  });

  it('I & J. Cold oil exhibits higher viscosity and pressure than hot oil at same RPM', () => {
    const coldSys = new VehicleThermalSystem({ ambientTempC: 10 }, false);
    const hotSys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    coldSys.state.oilTempC = 15;
    hotSys.state.oilTempC = 105;

    const coldVisc = computeOilViscosityCSt(15);
    const hotVisc = computeOilViscosityCSt(105);
    assert.ok(coldVisc > hotVisc * 5, `Cold viscosity ${coldVisc} should far exceed hot ${hotVisc}`);

    // Allow oil gallery pressure to build over 1.2 s so we compare steady-state pressures
    stepSeconds(coldSys, 1.2, { ambientTempC: 10, engineRpm: 2000, fuelFlowKgS: 0.001, engineNetPowerW: 8000 });
    stepSeconds(hotSys, 1.2, { ambientTempC: 22, engineRpm: 2000, fuelFlowKgS: 0.001, engineNetPowerW: 8000 });
    const coldOut = coldSys.getConsequences();
    const hotOut = hotSys.getConsequences();

    assert.ok(coldSys.state.oilViscosityCSt > hotSys.state.oilViscosityCSt);
    assert.ok(
      coldOut.oilPressureKpa > hotOut.oilPressureKpa,
      `Cold oil P (${coldOut.oilPressureKpa}) should exceed hot oil P (${hotOut.oilPressureKpa})`,
    );
  });

  it('K. Oil pump failure / low sump causes oil starvation, reduced lube effectiveness, and extra friction', () => {
    const healthy = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const starved = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    starved.setFaults({ oilPumpFailed: true });

    // Step 0.8 s so oil gallery pressure bleeds down after pump loss
    stepSeconds(healthy, 0.8, { engineRpm: 3000 });
    stepSeconds(starved, 0.8, { engineRpm: 3000 });
    const hOut = healthy.getConsequences();
    const sOut = starved.getConsequences();

    assert.equal(sOut.oilStarved, true);
    assert.ok(sOut.lubricationEffectiveness < hOut.lubricationEffectiveness);
    assert.ok(sOut.engineFrictionAddNm > hOut.engineFrictionAddNm);
    assert.ok(sOut.oilPressureKpa < 50);
  });

  it('L. Clutch slip power heats clutch, accumulates wear, and eventually triggers thermal fade', () => {
    const sys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const t0 = sys.state.clutchTempC;

    stepSeconds(sys, 25, { clutchSlipPowerW: 45_000, engineRpm: 3500 });

    assert.ok(sys.state.clutchTempC > t0 + 150, `Expected clutch temp rise from ${t0} to ${sys.state.clutchTempC}`);
    assert.ok(sys.state.clutchWear > 0);
    const cons = sys.getConsequences();
    assert.ok(cons.clutchOverheated);
    assert.ok(cons.clutchThermalCapacityFactor < 1);
  });

  it('M & N. Gearbox and differential are distinct thermal nodes with split losses and no double counting', () => {
    const sys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const g0 = sys.state.gearboxTempC;
    const d0 = sys.state.differentialTempC;

    stepSeconds(sys, 40, {
      vehicleSpeedMS: 28,
      engineRpm: 4200,
      drivetrainLossPowerW: 9_000,
    });

    assert.ok(sys.state.gearboxTempC > g0 + 5);
    assert.ok(sys.state.differentialTempC > d0 + 3);
    assert.notEqual(sys.state.gearboxTempC, sys.state.differentialTempC);
    // Backwards compatibility alias
    assert.equal(sys.state.transmissionTempC, sys.state.gearboxTempC);
  });

  it('O. Repeated hard braking heats disc faster than pad initially', () => {
    const sys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const disc0 = sys.state.brakeDiscTempC[0];
    const pad0 = sys.state.brakePadTempC[0];

    stepSeconds(sys, 6, {
      vehicleSpeedMS: 30,
      brakePowerW: [85_000, 85_000, 35_000, 35_000],
    });

    assert.ok(sys.state.brakeDiscTempC[0] > disc0 + 60);
    assert.ok(sys.state.brakePadTempC[0] > pad0 + 15);
    assert.ok(
      sys.state.brakeDiscTempC[0] > sys.state.brakePadTempC[0],
      `Expected rotor (${sys.state.brakeDiscTempC[0]}) hotter than pad (${sys.state.brakePadTempC[0]})`,
    );
  });

  it('P. Moving airflow cools hot brakes faster than stationary without snapping to ambient', () => {
    const stillSys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const movingSys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    stillSys.state.brakeDiscTempC = [480, 480, 340, 340];
    movingSys.state.brakeDiscTempC = [480, 480, 340, 340];
    stillSys.state.brakePadTempC = [380, 380, 260, 260];
    movingSys.state.brakePadTempC = [380, 380, 260, 260];

    stepSeconds(stillSys, 20, { vehicleSpeedMS: 0 });
    stepSeconds(movingSys, 20, { vehicleSpeedMS: 32 });

    assert.ok(movingSys.state.brakeDiscTempC[0] < stillSys.state.brakeDiscTempC[0] - 20);
    assert.ok(movingSys.state.brakeDiscTempC[0] > 40, 'Should not snap instantly to ambient');
  });

  it('Q. Brake fade reduces brakeFadeFactor at high temperatures and recovers on cooling', () => {
    const sys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    sys.state.brakeDiscTempC = [650, 650, 480, 480];
    sys.state.brakePadTempC = [620, 620, 450, 450];

    const hotCons = sys.step(baseInput({ vehicleSpeedMS: 35 }));
    assert.ok(hotCons.brakeFadeFactor[0] < 0.7, `Expected strong fade, got ${hotCons.brakeFadeFactor[0]}`);
    assert.ok(sys.state.vfx.brakeDiscGlow[0] > 0.1, 'Expected disc glow intensity > 0');

    // Cool down
    stepSeconds(sys, 90, { vehicleSpeedMS: 40 });
    const coolCons = sys.getConsequences();
    assert.ok(
      coolCons.brakeFadeFactor[0] > hotCons.brakeFadeFactor[0] + 0.25,
      'Expected brake fade recovery after cooling',
    );
  });

  it('R. Tyre heating under cornering splits tread (slip) and carcass (flexion) and raises pressure', () => {
    const sys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const p0 = sys.state.tyrePressureBar[0];
    const trd0 = sys.state.tyreTreadTempC[0];
    const carc0 = sys.state.tyreCarcassTempC[0];

    stepSeconds(sys, 30, {
      vehicleSpeedMS: 28,
      tyreSlipPowerW: [12_000, 10_000, 9_000, 8_000],
      wheelNormalLoadsN: [5200, 2600, 4400, 2400],
    });

    assert.ok(sys.state.tyreTreadTempC[0] > trd0 + 20);
    assert.ok(sys.state.tyreCarcassTempC[0] > carc0 + 2);
    assert.ok(
      sys.state.tyrePressureBar[0] > p0,
      `Expected pressure rise (${sys.state.tyrePressureBar[0]} > ${p0})`,
    );
    assert.equal(sys.state.tyreTempC[0], sys.state.tyreTreadTempC[0]);
  });

  it('S. Wet road surface cools hot tyres faster than dry asphalt', () => {
    const drySys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const wetSys = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    drySys.state.tyreTreadTempC = [105, 105, 105, 105];
    wetSys.state.tyreTreadTempC = [105, 105, 105, 105];

    stepSeconds(drySys, 15, { vehicleSpeedMS: 22, roadCoolingScale: 1.0 });
    stepSeconds(wetSys, 15, { vehicleSpeedMS: 22, roadCoolingScale: 1.9 });

    assert.ok(
      wetSys.state.tyreTreadTempC[0] < drySys.state.tyreTreadTempC[0],
      `Wet tread (${wetSys.state.tyreTreadTempC[0]}) should be cooler than dry (${drySys.state.tyreTreadTempC[0]})`,
    );
  });

  it('T. Thermal damage propagation creates deterministic Phase 5.4 events without per-tick spam', () => {
    const th = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const dmg = new VehicleDamageSystem('hybrid_test');

    th.state.coolantBoiling = true;
    th.state.coolantTempC = 122;
    th.state.engineOverheatAccumS = 9.0;
    th.state.oilStarved = true;
    th.state.oilPumpFailed = true;
    th.state.oilStarveAccumS = 6.0;
    th.state.clutchTempC = 320;
    th.state.clutchOverheatAccumS = 5.0;
    th.state.gearboxTempC = 148;
    th.state.gearboxOverheatAccumS = 9.0;
    th.state.differentialTempC = 148;
    th.state.diffOverheatAccumS = 9.0;
    th.state.tyreTreadTempC[0] = 152;
    th.state.tyreOverheatAccumS[0] = 7.0;

    const first = dmg.syncThermalFailures(th.state, 1200, 10.0);
    assert.ok(first >= 7, `Expected >= 7 damage events on first thermal breach, got ${first}`);

    const second = dmg.syncThermalFailures(th.state, 1201, 10.008);
    assert.equal(second, 0, 'Same thermal episode must not spam duplicate damage events');

    assert.ok(dmg.manager.getComponent('engine_cooling')!.health < 1);
    assert.ok(dmg.manager.getComponent('engine_block')!.health < 1);
    assert.ok(dmg.manager.getComponent('engine_lubrication')!.health < 1);
    assert.ok(dmg.manager.getComponent('clutch')!.health < 1);
    assert.ok(dmg.manager.getComponent('gearbox')!.health < 1);
    assert.ok(dmg.manager.getComponent('differential')!.health < 1);
    assert.ok(dmg.manager.getComponent('tyre_fl')!.health < 1);
    assert.equal(dmg.manager.getComponent('tyre_fr')!.health, 1);
  });

  it('U. Reset and recovery cleanly restore fluids, clear faults, and reset episode flags', () => {
    const th = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const dmg = new VehicleDamageSystem('hybrid_test');

    th.setFaults({
      waterPumpFailed: true,
      oilPumpFailed: true,
      thermostatMode: 'stuck_closed',
      coolantLeakRateLPerS: 0.2,
    });
    th.state.coolantLevelL = 2.1;
    th.state.oilLevelL = 1.5;
    th.state.coolantBoiling = true;
    th.state.engineOverheatAccumS = 10;
    dmg.syncThermalFailures(th.state, 100, 1);

    th.refillCoolant();
    th.refillOil();
    th.clearFaults();
    assert.equal(th.state.coolantLevelL, th.config.coolantCapacityL);
    assert.equal(th.state.oilLevelL, th.config.oilCapacityL);
    assert.equal(th.state.waterPumpFailed, false);
    assert.equal(th.state.oilPumpFailed, false);
    assert.equal(th.state.thermostatMode, 'normal');

    th.reset(true);
    dmg.resetAll();
    assert.equal(th.state.coolantBoiling, false);
    assert.equal(th.state.engineOverheatAccumS, 0);
    assert.equal(dmg.manager.getComponent('engine_block')!.health, 1);
    assert.equal(dmg.manager.getComponent('engine_cooling')!.health, 1);
  });

  it('V. Deterministic replay produces bit-exact thermal states, VFX adapter respects quality tiers, and runtime exposes telemetry', () => {
    const run = () => {
      const sys = new VehicleThermalSystem({ ambientTempC: 24 }, true);
      for (let i = 0; i < 600; i += 1) {
        sys.step(
          baseInput({
            vehicleSpeedMS: 18 + Math.sin(i * 0.02) * 10,
            engineRpm: 3200 + Math.cos(i * 0.03) * 1500,
            fuelFlowKgS: 0.0055,
            engineNetPowerW: 52_000,
            clutchSlipPowerW: i < 120 ? 12_000 : 0,
            drivetrainLossPowerW: 4_500,
            brakePowerW: i > 300 && i < 420 ? [45_000, 45_000, 18_000, 18_000] : [0, 0, 0, 0],
            tyreSlipPowerW: [6_000, 5_500, 4_800, 4_500],
          }),
        );
      }
      return sys.state;
    };

    const a = run();
    const b = run();
    assert.equal(a.engineBlockTempC, b.engineBlockTempC);
    assert.equal(a.coolantTempC, b.coolantTempC);
    assert.equal(a.radiatorTempC, b.radiatorTempC);
    assert.equal(a.oilTempC, b.oilTempC);
    assert.equal(a.oilViscosityCSt, b.oilViscosityCSt);
    assert.equal(a.gearboxTempC, b.gearboxTempC);
    assert.equal(a.differentialTempC, b.differentialTempC);
    assert.deepEqual(a.brakeDiscTempC, b.brakeDiscTempC);
    assert.deepEqual(a.brakePadTempC, b.brakePadTempC);
    assert.deepEqual(a.tyreTreadTempC, b.tyreTreadTempC);
    assert.deepEqual(a.tyreCarcassTempC, b.tyreCarcassTempC);

    // Ensure zero NaN / non-finite outputs
    for (const val of [
      a.engineBlockTempC,
      a.coolantTempC,
      a.radiatorTempC,
      a.oilTempC,
      a.oilPressureKpa,
      a.oilViscosityCSt,
      a.gearboxTempC,
      a.differentialTempC,
      a.brakeFluidTempC,
    ]) {
      assert.ok(Number.isFinite(val), `Non-finite thermal value: ${val}`);
    }

    // Quality tier VFX scaling never feeds back into physics
    const lowFrame = mapThermalVfxForQuality(a.vfx, 'low');
    const ultraFrame = mapThermalVfxForQuality(
      {
        brakeDiscGlow: [0.8, 0.8, 0.3, 0.3],
        engineHeatHaze: 0.6,
        radiatorSteam: 0.5,
        exhaustHeat: 0.7,
        tyreSmoke: [0.4, 0.4, 0.2, 0.2],
      },
      'ultra',
    );
    assert.equal(lowFrame.enabled, false);
    assert.equal(lowFrame.radiatorSteam, 0);
    assert.equal(ultraFrame.enabled, true);
    assert.equal(ultraFrame.brakeDiscGlow[0], 0.8);

    // Verify full SimulationRuntime emits Phase 6.3 telemetry fields
    const arch = getEngineArchitecture('I4');
    const engCfg = buildDefaultEngineConfig(arch);
    const { profile: engineProfile } = compileWorkshopEngineProfile(engCfg, arch, {
      id: 'kx01_p63_th',
      name: 'KX-01 I4',
    });
    const drivetrainProfile = compileWorkshopDrivetrainProfile(engCfg, engineProfile);
    const vehicleConfig = createKx01VehicleConfig();
    const runtime = new SimulationRuntime();
    runtime.initialize({
      engineProfile,
      drivetrainProfile,
      vehicleConfig,
      config: { fixedHz: 120, snapshotEveryTicks: 1 },
    });
    runtime.start();
    runtime.stepDeterministicTicks(2);
    const snap = runtime.createSnapshot();
    assert.ok(snap?.telemetry, 'Snapshot must include telemetry');
    assert.ok(typeof snap!.telemetry!.engineBlockTempC === 'number');
    assert.ok(typeof snap!.telemetry!.radiatorTempC === 'number');
    assert.ok(typeof snap!.telemetry!.oilViscosityCSt === 'number');
    assert.ok(typeof snap!.telemetry!.gearboxTempC === 'number');
    assert.ok(typeof snap!.telemetry!.differentialTempC === 'number');
    assert.ok(Array.isArray(snap!.telemetry!.brakePadTempC));
    assert.ok(Array.isArray(snap!.telemetry!.tyreTreadTempC));
    assert.ok(Array.isArray(snap!.telemetry!.tyreCarcassTempC));
    assert.ok(snap!.telemetry!.thermalVfx !== undefined);
    assert.ok(snap!.telemetry!.thermalDiagnostics !== undefined);
    assert.equal(snap!.telemetry!.thermalDiagnostics!.allFinite, true);
    assert.equal(snap!.telemetry!.thermalDiagnostics!.invalidFieldCount, 0);
    assert.equal(snap!.telemetry!.thermalDiagnostics!.coolingSensorValid, true);
    assert.equal(snap!.telemetry!.thermalDiagnostics!.oilSensorValid, true);
  });
});
