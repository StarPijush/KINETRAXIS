import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import { FuelSystem } from '../../src/simulation/powertrain/FuelSystem';
import { getTyreParametersById } from '../../src/simulation/tyres/TyreParameters';
import { evaluateTyreForcesInto } from '../../src/simulation/tyres/TyreForces';
import { createInitialTyreState } from '../../src/simulation/tyres/TyreState';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';

function makeRuntime() {
  const arch = getEngineArchitecture('I4');
  const engineCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engineCfg, arch, {
    id: 'kx01_p62_i4',
    name: 'KX-01 P6.2 Test I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engineCfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();

  const runtime = new SimulationRuntime();
  runtime.initialize({
    engineProfile,
    drivetrainProfile,
    vehicleConfig,
    config: {
      fixedHz: 120,
      shiftMode: 'mechanical_realistic',
      reverseLockoutType: 'blocker_ring',
      enableThermalSystem: true,
      enableThermalConsequences: true,
      enableAbs: true,
    },
  });
  runtime.start();

  let seq = 1;
  const cmd = (payload: Record<string, unknown>) => {
    const res = runtime.enqueueCommand({ ...payload, sequence: seq++ });
    assert.equal(res.accepted, true, `Command rejected: ${JSON.stringify(payload)}`);
  };
  const step = (ticks: number) => runtime.stepDeterministicTicks(ticks);
  const snap = () => runtime.createSnapshot();

  return { runtime, vehicleConfig, cmd, step, snap };
}

describe('Phase 6.2 — Fuel Tank & Consumption System', () => {
  it('Scenario A: idle fuel drain consumes fuel continuously from authoritative engine flow', () => {
    const { step, snap } = makeRuntime();
    const initial = snap().telemetry;
    assert.ok(initial && initial.fuelLiters !== undefined);
    const startL = initial.fuelLiters;
    assert.ok(startL > 50);

    // Step 10 seconds at idle (1200 ticks at 120 Hz)
    step(1200);

    const after = snap().telemetry!;
    assert.ok(after.fuelLiters! < startL, `Expected idle fuel drain: ${after.fuelLiters} < ${startL}`);
    assert.ok(after.fuelFlowLPerH! > 0, 'Expected positive idle fuel flow (L/h)');
    assert.equal(after.fuelEmpty, false);
    assert.ok(after.fuelMassKg! < initial.fuelMassKg!);
  });

  it('Scenario B: high-load throttle drains more fuel per second than idle', () => {
    const idleRun = makeRuntime();
    const loadRun = makeRuntime();

    loadRun.cmd({ type: 'SET_CLUTCH', value: 1.0 });
    loadRun.step(2);
    loadRun.cmd({ type: 'SELECT_GEAR', gear: 1 });
    loadRun.step(2);
    loadRun.cmd({ type: 'SET_THROTTLE', value: 1.0 });
    for (let i = 1; i <= 24; i += 1) {
      loadRun.cmd({ type: 'SET_CLUTCH', value: 1 - i / 24 });
      loadRun.step(1);
    }

    idleRun.step(600);
    loadRun.step(572);

    const idleL = idleRun.snap().telemetry!.fuelLiters!;
    const loadL = loadRun.snap().telemetry!.fuelLiters!;
    const idleBurned = 55 - idleL;
    const loadBurned = 55 - loadL;
    assert.ok(
      loadBurned > idleBurned * 1.5,
      `Expected load burn (${loadBurned.toFixed(4)}L) > 1.5x idle burn (${idleBurned.toFixed(4)}L)`,
    );
  });

  it('Scenario C: empty tank stalls the engine and rejects starter crank with FUEL_EMPTY', () => {
    const { runtime, cmd, step, snap } = makeRuntime();
    runtime.getWorld()!.fuelSystem.setFuelLiters(0.0001);

    step(360);

    const emptySnap = snap();
    assert.equal(emptySnap.telemetry?.fuelEmpty, true);
    assert.equal(emptySnap.telemetry?.fuelLiters, 0);
    assert.ok(emptySnap.engineRpm < 100, `Expected stalled RPM < 100, got ${emptySnap.engineRpm}`);

    cmd({ type: 'START_ENGINE' });
    step(400);

    const crankSnap = snap();
    assert.equal(crankSnap.starterLastFeedback?.reason, 'FUEL_EMPTY');
    assert.equal(crankSnap.telemetry?.fuelEmpty, true);
  });

  it('Scenario D: refuel restores fuel, clears FUEL_EMPTY, preserves exact mass conservation, and allows restart', () => {
    const fuel = new FuelSystem({ capacityLiters: 55, initialLevelFraction: 1.0 });
    assert.equal(fuel.getFuelMassDeltaKg(), 0);
    fuel.setFuelLiters(10);
    const expectedDelta = (10 - 55) * 0.745;
    assert.ok(Math.abs(fuel.getFuelMassDeltaKg() - expectedDelta) < 1e-6);
    const added = fuel.refuel();
    assert.ok(Math.abs(added - 45) < 1e-6);
    assert.ok(Math.abs(fuel.getFuelMassDeltaKg()) < 1e-6);

    const { runtime, cmd, step, snap } = makeRuntime();
    runtime.getWorld()!.fuelSystem.setFuelLiters(0);
    step(120);
    assert.equal(snap().telemetry?.fuelEmpty, true);

    cmd({ type: 'REFUEL', liters: 20 });
    step(2);
    cmd({ type: 'START_ENGINE' });
    step(240);

    const after = snap();
    assert.equal(after.telemetry?.fuelEmpty, false);
    assert.ok((after.telemetry?.fuelLiters ?? 0) > 19);
    assert.ok(after.engineRpm > 500, `Expected engine running after refuel & start, got ${after.engineRpm} RPM`);
  });
});

describe('Phase 6.2 — Tyre Relaxation-Length Dynamics', () => {
  it('Scenario E: lateral force exhibits smooth transient relaxation rather than instantaneous step', () => {
    const { vehicleConfig } = makeRuntime();
    const params = getTyreParametersById(vehicleConfig.wheels[0].tyreParameterId);
    const state = createInitialTyreState();
    const input = {
      inContact: true,
      normalLoadN: 3600,
      roadFrictionMu: 1.0,
      wheelOmegaRadS: 20 / 0.315,
      wheelRadiusM: 0.315,
      localLongVelocityMS: 20,
      localLatVelocityMS: 2.5,
      relaxationDtS: 1 / 120,
    };

    evaluateTyreForcesInto(state, input, params);
    const firstStepFy = Math.abs(state.lateralForceN);
    const targetFy = Math.abs(state.targetLatForceN ?? 0);
    assert.ok(targetFy > 1000, 'Expected substantial steady-state lateral force');
    assert.ok(firstStepFy > 0 && firstStepFy < targetFy * 0.85, 'Expected smooth relaxation on step 1');

    for (let i = 0; i < 15; i += 1) {
      evaluateTyreForcesInto(state, input, params);
    }
    assert.ok(Math.abs(state.lateralForceN) > targetFy * 0.85, 'Expected convergence toward steady-state lateral force');
  });

  it('Scenario F: braking longitudinal force relaxes smoothly and respects friction limit', () => {
    const { vehicleConfig } = makeRuntime();
    const params = getTyreParametersById(vehicleConfig.wheels[0].tyreParameterId);
    const state = createInitialTyreState();
    const input = {
      inContact: true,
      normalLoadN: 4000,
      roadFrictionMu: 0.95,
      wheelOmegaRadS: 10 / 0.315,
      wheelRadiusM: 0.315,
      localLongVelocityMS: 25,
      localLatVelocityMS: 0,
      relaxationDtS: 1 / 120,
    };

    evaluateTyreForcesInto(state, input, params);
    const firstFx = state.longitudinalForceN;
    const targetFx = state.targetLongForceN ?? 0;
    assert.ok(targetFx < -1000);
    assert.ok(firstFx < 0 && Math.abs(firstFx) < Math.abs(targetFx) * 0.85);

    for (let i = 0; i < 15; i += 1) {
      evaluateTyreForcesInto(state, input, params);
    }
    assert.ok(Math.abs(state.longitudinalForceN) > Math.abs(targetFx) * 0.85);
  });

  it('Scenario G: combined slip stays strictly bounded by Coulomb friction circle', () => {
    const { vehicleConfig } = makeRuntime();
    const params = getTyreParametersById(vehicleConfig.wheels[0].tyreParameterId);
    const state = createInitialTyreState();
    const normalLoadN = 3500;
    const roadFrictionMu = 0.85;

    for (let i = 0; i < 30; i += 1) {
      evaluateTyreForcesInto(
        state,
        {
          inContact: true,
          normalLoadN,
          roadFrictionMu,
          wheelOmegaRadS: i % 2 === 0 ? 120 : -30,
          wheelRadiusM: 0.315,
          localLongVelocityMS: 18,
          localLatVelocityMS: i % 3 === 0 ? 8 : -8,
          relaxationDtS: 1 / 120,
        },
        params,
      );
      const maxF = state.effectiveFrictionMu * normalLoadN + 1e-3;
      const mag = Math.hypot(state.longitudinalForceN, state.lateralForceN);
      assert.ok(mag <= maxF, `Combined force ${mag} exceeded friction circle ${maxF}`);
    }
  });

  it('Scenario H: reverse motion produces symmetric relaxation magnitude', () => {
    const { vehicleConfig } = makeRuntime();
    const params = getTyreParametersById(vehicleConfig.wheels[0].tyreParameterId);
    const fwd = createInitialTyreState();
    const rev = createInitialTyreState();

    evaluateTyreForcesInto(
      fwd,
      {
        inContact: true,
        normalLoadN: 3400,
        roadFrictionMu: 1.0,
        wheelOmegaRadS: 12 / 0.315,
        wheelRadiusM: 0.315,
        localLongVelocityMS: 15,
        localLatVelocityMS: 1.5,
        relaxationDtS: 1 / 120,
      },
      params,
    );
    evaluateTyreForcesInto(
      rev,
      {
        inContact: true,
        normalLoadN: 3400,
        roadFrictionMu: 1.0,
        wheelOmegaRadS: -12 / 0.315,
        wheelRadiusM: 0.315,
        localLongVelocityMS: -15,
        localLatVelocityMS: 1.5,
        relaxationDtS: 1 / 120,
      },
      params,
    );

    assert.ok(
      Math.abs(Math.abs(fwd.longitudinalForceN) - Math.abs(rev.longitudinalForceN)) < 1.0,
      'Expected symmetric Fx relaxation magnitude in forward vs reverse',
    );
    assert.ok(
      Math.abs(Math.abs(fwd.lateralForceN) - Math.abs(rev.lateralForceN)) < 1.0,
      'Expected symmetric Fy relaxation magnitude in forward vs reverse',
    );
  });
});
