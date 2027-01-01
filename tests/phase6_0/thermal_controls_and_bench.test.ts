import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import type { SimulationConfig } from '../../src/simulation/core/SimulationConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import { VehicleThermalSystem } from '../../src/simulation/thermal/VehicleThermalSystem';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import {
  WORKER_PROTOCOL_ID,
  WORKER_PROTOCOL_VERSION,
  validateMainToWorkerMessage,
} from '../../src/simulation/workers/SimulationWorkerProtocol';

function createRuntime(cfgOverrides?: Partial<SimulationConfig>) {
  const arch = getEngineArchitecture('I4');
  const engCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engCfg, arch, {
    id: 'kx01_p60_th',
    name: 'KX-01 I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engCfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();
  const sim = new SimulationRuntime();
  sim.initialize({
    engineProfile,
    drivetrainProfile,
    vehicleConfig,
    config: { fixedHz: 120, snapshotEveryTicks: 1, ...cfgOverrides },
  });
  sim.start();
  let seq = 1;
  const cmd = (payload: Record<string, unknown>) => {
    const res = sim.enqueueCommand({ sequence: seq++, ...payload });
    assert.equal(res.accepted, true, `Command ${String(payload.type)} rejected`);
  };
  return { sim, cmd };
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

describe('Phase 6.0 — Thermal Coupling, Driver Controls, Telemetry, Determinism & 120 Hz Benchmark (AE–AJ)', () => {
  it('AE. coolant/oil/intake/exhaust temperatures rise under load and oil pressure drops with thinning oil', () => {
    const th = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const startOilC = th.state.oilTempC;
    const startCoolantC = th.state.coolantTempC;
    let pWarm = 0;
    let pHot = 0;

    for (let i = 0; i < 600; i += 1) {
      th.step({
        dtS: 0.05,
        vehicleSpeedMS: 25,
        engineRpm: 5000,
        engineRunning: true,
        fuelFlowKgS: 0.015,
        engineNetPowerW: 140_000,
        engineBoostGaugePa: 80_000,
        clutchSlipPowerW: 0,
        drivetrainLossPowerW: 6000,
        brakePowerW: [0, 0, 0, 0],
        tyreSlipPowerW: [100, 100, 500, 500],
        wheelNormalLoadsN: [3200, 3200, 3200, 3200],
        roadCoolingScale: 1.0,
        roadTyreWearScale: 1.0,
        coolingHealthFactor: 0.55,
      });
      if (i === 40) pWarm = th.state.oilPressureKpa;
      if (i === 599) pHot = th.state.oilPressureKpa;
    }

    assert.ok(th.state.coolantTempC > startCoolantC + 15);
    assert.ok(th.state.oilTempC > startOilC + 15);
    assert.ok(th.state.exhaustTempC > 450);
    assert.ok(th.state.intakeTempC > 30);
    assert.ok(pHot < pWarm, `expected oil pressure thinning drop: hot=${pHot} < warm=${pWarm}`);
  });

  it('AF. clutch slip heating induces thermal fade and accumulates friction-disc wear', () => {
    const th = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const startTemp = th.state.clutchTempC;
    let cons = th.getConsequences();
    for (let i = 0; i < 400; i += 1) {
      cons = th.step({
        dtS: 0.05,
        vehicleSpeedMS: 4,
        engineRpm: 4500,
        engineRunning: true,
        fuelFlowKgS: 0.008,
        engineNetPowerW: 60_000,
        engineBoostGaugePa: 0,
        clutchSlipPowerW: 55_000,
        drivetrainLossPowerW: 1000,
        brakePowerW: [0, 0, 0, 0],
        tyreSlipPowerW: [0, 0, 0, 0],
        wheelNormalLoadsN: [3200, 3200, 3200, 3200],
        roadCoolingScale: 1.0,
        roadTyreWearScale: 1.0,
      });
    }
    assert.ok(th.state.clutchTempC > startTemp + 200);
    assert.ok(cons.clutchOverheated);
    assert.ok(cons.clutchThermalCapacityFactor < 0.7);
    assert.ok(th.state.clutchWear > 0.05);
  });

  it('AG. repeated heavy braking heats discs, fades pads, and boils DOT 4 brake fluid', () => {
    const th = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    let cons = th.getConsequences();
    for (let i = 0; i < 1600; i += 1) {
      cons = th.step({
        dtS: 0.05,
        vehicleSpeedMS: 12,
        engineRpm: 2500,
        engineRunning: true,
        fuelFlowKgS: 0.002,
        engineNetPowerW: 5000,
        engineBoostGaugePa: 0,
        clutchSlipPowerW: 0,
        drivetrainLossPowerW: 500,
        brakePowerW: [95_000, 95_000, 50_000, 50_000],
        tyreSlipPowerW: [0, 0, 0, 0],
        wheelNormalLoadsN: [3200, 3200, 3200, 3200],
        roadCoolingScale: 1.0,
        roadTyreWearScale: 1.0,
      });
    }
    assert.ok(th.state.brakeDiscTempC[0] > 600);
    assert.ok(cons.brakeFadeFactor[0] < 0.65);
    assert.ok(cons.brakeFluidBoiling, 'expected brake fluid boiling vapor lock');
    assert.ok(cons.brakeFluidFactor < 0.85);
    assert.ok(th.state.brakePadWear[0] > 0.05);
  });

  it('AH. tyre slip heats tread, degrades grip on overheat, accumulates wear, and punctures physically', () => {
    const th = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    for (let i = 0; i < 500; i += 1) {
      th.step({
        dtS: 0.05,
        vehicleSpeedMS: 20,
        engineRpm: 5000,
        engineRunning: true,
        fuelFlowKgS: 0.01,
        engineNetPowerW: 90_000,
        engineBoostGaugePa: 0,
        clutchSlipPowerW: 0,
        drivetrainLossPowerW: 2000,
        brakePowerW: [0, 0, 0, 0],
        tyreSlipPowerW: [0, 0, 30_000, 30_000],
        wheelNormalLoadsN: [3200, 3200, 3200, 3200],
        roadCoolingScale: 1.0,
        roadTyreWearScale: 1.2,
      });
    }
    assert.ok(th.state.tyreTempC[2] > 100);
    assert.ok(th.state.tyreWear[2] > 0.005);

    th.punctureTyre(2, 0.35);
    const cons = th.getConsequences();
    assert.equal(th.state.tyrePunctured[2], true);
    assert.ok(cons.tyreGripFactor[2] < 0.6);
    assert.ok(cons.tyreRollingResistanceFactor[2] >= 3.5);
    assert.ok(cons.tyreRadiusOffsetM[2] < -0.04);
  });

  it('AI. transmission oil temperature rises from real gearbox & differential mechanical losses', () => {
    const th = new VehicleThermalSystem({ ambientTempC: 22 }, true);
    const startT = th.state.transmissionTempC;
    for (let i = 0; i < 600; i += 1) {
      th.step({
        dtS: 0.05,
        vehicleSpeedMS: 20,
        engineRpm: 5500,
        engineRunning: true,
        fuelFlowKgS: 0.012,
        engineNetPowerW: 120_000,
        engineBoostGaugePa: 0,
        clutchSlipPowerW: 0,
        drivetrainLossPowerW: 14_000,
        brakePowerW: [0, 0, 0, 0],
        tyreSlipPowerW: [0, 0, 0, 0],
        wheelNormalLoadsN: [3200, 3200, 3200, 3200],
        roadCoolingScale: 1.0,
        roadTyreWearScale: 1.0,
      });
    }
    assert.ok(th.state.transmissionTempC > startT + 15);
  });

  it('AJ. validates worker protocol, executes all new commands, emits DrivingTelemetrySnapshot, replays deterministically, and benchmarks 120 Hz', () => {
    // 1. Worker protocol validation accepts valid Phase 6.0 messages and rejects invalid ones
    const header = { protocol: WORKER_PROTOCOL_ID, protocolVersion: WORKER_PROTOCOL_VERSION };
    assert.equal(validateMainToWorkerMessage({ ...header, type: 'SET_IGNITION', sequence: 1, on: false }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...header, type: 'SET_IGNITION', sequence: 1, on: 'yes' }).valid, false);
    assert.equal(validateMainToWorkerMessage({ ...header, type: 'SHUTDOWN_ENGINE', sequence: 2 }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...header, type: 'GEAR_UP', sequence: 3 }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...header, type: 'GEAR_DOWN', sequence: 4 }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...header, type: 'SET_SURFACE', sequence: 5, surfaceId: 'snow' }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...header, type: 'SET_SURFACE', sequence: 5, surfaceId: 'lava' }).valid, false);
    assert.equal(validateMainToWorkerMessage({ ...header, type: 'SET_ABS_ENABLED', sequence: 6, enabled: false }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...header, type: 'SET_DIFFERENTIAL_TYPE', sequence: 7, differentialType: 'lsd' }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...header, type: 'SET_DIFFERENTIAL_TYPE', sequence: 7, differentialType: 'magic' }).valid, false);

    // 2. End-to-end runtime command flow & telemetry snapshot integrity
    const runScenario = () => {
      const { sim, cmd } = createRuntime();
      cmd({ type: 'SET_SURFACE', surfaceId: 'gravel' });
      cmd({ type: 'SET_DIFFERENTIAL_TYPE', differentialType: 'lsd' });
      cmd({ type: 'SET_ABS_ENABLED', enabled: false });
      cmd({ type: 'SET_CLUTCH', value: 1 });
      sim.stepDeterministicTicks(2);
      cmd({ type: 'GEAR_UP' });
      sim.stepDeterministicTicks(2);
      cmd({ type: 'SET_CLUTCH', value: 0 });
      cmd({ type: 'SET_THROTTLE', value: 0.65 });
      sim.stepDeterministicTicks(120);
      cmd({ type: 'SET_CLUTCH', value: 1 });
      sim.stepDeterministicTicks(2);
      cmd({ type: 'GEAR_UP' });
      sim.stepDeterministicTicks(2);
      cmd({ type: 'SET_CLUTCH', value: 0 });
      sim.stepDeterministicTicks(60);
      return sim.createSnapshot();
    };

    const run1 = runScenario();
    const run2 = runScenario();
    assert.equal(run1.selectedGear, 2);
    assert.equal(run1.telemetry!.roadSurfaceId, 'gravel');
    assert.equal(run1.telemetry!.differentialType, 'lsd');
    assert.equal(run1.telemetry!.absEnabled, false);
    assert.equal(Object.isFrozen(run1.telemetry), true);
    assert.equal(run1.vehicle!.diagnostics.forwardSpeedMS, run2.vehicle!.diagnostics.forwardSpeedMS);
    assert.equal(run1.telemetry!.coolantTempC, run2.telemetry!.coolantTempC);
    assert.equal(run1.telemetry!.tyreTempC[2], run2.telemetry!.tyreTempC[2]);

    // 3. Honest 120 Hz performance benchmark (median / p95 / max / outliers)
    const { sim, cmd } = createRuntime();
    cmd({ type: 'SET_CLUTCH', value: 1 });
    sim.stepDeterministicTicks(2);
    cmd({ type: 'GEAR_UP' });
    cmd({ type: 'SET_CLUTCH', value: 0 });
    cmd({ type: 'SET_THROTTLE', value: 0.7 });
    sim.stepDeterministicTicks(20); // warm-up

    const durationsMs: number[] = [];
    for (let i = 0; i < 240; i += 1) {
      const t0 = performance.now();
      sim.stepDeterministicTicks(1);
      durationsMs.push(performance.now() - t0);
    }
    const sorted = [...durationsMs].sort((a, b) => a - b);
    const med = percentile(sorted, 0.5);
    const p95 = percentile(sorted, 0.95);
    const max = sorted[sorted.length - 1];
    const outliers = durationsMs.filter((d) => d > 8.3333).length;
    console.log(
      `[Phase 6.0 120 Hz Benchmark — 240 ticks, budget=8.333ms] med=${med.toFixed(4)}ms p95=${p95.toFixed(4)}ms max=${max.toFixed(4)}ms outliers=${outliers}`,
    );
    assert.ok(med < 2.0, `median step ${med.toFixed(3)}ms exceeds 2.0ms target`);
    assert.ok(p95 < 4.0, `p95 step ${p95.toFixed(3)}ms exceeds 4.0ms target`);
  });
});
