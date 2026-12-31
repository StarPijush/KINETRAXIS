import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { createDefaultSimulationConfig } from '../../src/simulation/core/SimulationConfig';
import { createInitialPowertrainState } from '../../src/simulation/core/SimulationState';
import { GearboxRuntime } from '../../src/simulation/powertrain/GearboxRuntime';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';

function makeProfiles() {
  const arch = getEngineArchitecture('I4');
  const engineCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engineCfg, arch, {
    id: 'p44_clutch_i4',
    name: 'P4.4 Clutch I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engineCfg, engineProfile);
  return { engineProfile, drivetrainProfile, vehicleConfig: createKx01VehicleConfig() };
}

describe('Phase 4.4 — Clutch Interlock & Torque Coupling', () => {
  it('verifies clutch pedal semantics: 0 = engaged (lock), 1 = disengaged (open)', () => {
    const { engineProfile, drivetrainProfile, vehicleConfig } = makeProfiles();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    // Pedal up (0) -> engagement = 1
    rt.enqueueCommand({ sequence: 1, type: 'SET_CLUTCH', value: 0.0 });
    rt.stepDeterministicTicks(4);
    assert.equal(rt.createSnapshot().clutch, 0);
    assert.equal(rt.createSnapshot().clutchEngagement, 1);

    // Pedal down (1) -> engagement = 0
    rt.enqueueCommand({ sequence: 2, type: 'SET_CLUTCH', value: 1.0 });
    rt.stepDeterministicTicks(4);
    assert.equal(rt.createSnapshot().clutch, 1);
    assert.equal(rt.createSnapshot().clutchEngagement, 0);
  });

  it('rejects manual gear shift when clutch is engaged or below disengagement threshold', () => {
    const { engineProfile, drivetrainProfile } = makeProfiles();
    const gb = new GearboxRuntime(drivetrainProfile.gearbox);
    const state = createInitialPowertrainState(engineProfile, drivetrainProfile);
    const warnings: Array<{ code: string; severity: 'info' | 'warning' | 'critical'; message: string; tick: number }> = [];

    // clutch = 0 (pedal up, engaged)
    const okEngaged = gb.applyGearRequest(state.gearbox, 1, 0, engineProfile.redlineRpm, engineProfile.overRevLimitRpm, 10, warnings, {
      transmissionMode: 'manual',
      clutchPedalInput: 0.0,
      clutchDisengageThreshold: 0.7,
    });
    assert.equal(okEngaged, false);
    assert.equal(state.gearbox.selectedGear, 0);
    assert.equal(state.gearbox.lastShiftRejection?.reason, 'CLUTCH_NOT_DISENGAGED');
    assert.ok(warnings.some((w) => w.code === 'SHIFT_REJECTED'));

    // clutch = 0.65 (below 0.70 threshold)
    warnings.length = 0;
    const okPartial = gb.applyGearRequest(state.gearbox, 1, 0, engineProfile.redlineRpm, engineProfile.overRevLimitRpm, 11, warnings, {
      transmissionMode: 'manual',
      clutchPedalInput: 0.65,
      clutchDisengageThreshold: 0.7,
    });
    assert.equal(okPartial, false);
    assert.equal(state.gearbox.selectedGear, 0);

    // clutch = 0.75 (at/above 0.70 threshold) -> accepted
    warnings.length = 0;
    const okDisengaged = gb.applyGearRequest(state.gearbox, 1, 0, engineProfile.redlineRpm, engineProfile.overRevLimitRpm, 12, warnings, {
      transmissionMode: 'manual',
      clutchPedalInput: 0.75,
      clutchDisengageThreshold: 0.7,
    });
    assert.equal(okDisengaged, true);
    assert.equal(state.gearbox.selectedGear, 1);
    assert.equal(state.gearbox.lastShiftRejection, null);
  });

  it('rejects shift without clutch in full SimulationRuntime and latches SHIFT_REJECTED warning', () => {
    const { engineProfile, drivetrainProfile, vehicleConfig } = makeProfiles();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    // Try shifting to 1st without clutch
    rt.enqueueCommand({ sequence: 1, type: 'SELECT_GEAR', gear: 1 });
    rt.stepDeterministicTicks(10);
    const rejectedSnap = rt.createSnapshot();
    assert.equal(rejectedSnap.selectedGear, 0, 'must remain in Neutral after rejected shift');
    assert.equal(rejectedSnap.lastShiftRejection?.reason, 'CLUTCH_NOT_DISENGAGED');
    assert.ok(rejectedSnap.warnings.some((w) => w.code === 'SHIFT_REJECTED'));

    // Pressing clutch later MUST NOT silently engage the old rejected gear request!
    rt.enqueueCommand({ sequence: 2, type: 'SET_CLUTCH', value: 1.0 });
    rt.stepDeterministicTicks(10);
    assert.equal(rt.createSnapshot().selectedGear, 0, 'rejected shift must be consumed, never queued silently');

    // Warning expires deterministically after shiftWarningHoldTicks
    const cfg = createDefaultSimulationConfig();
    rt.stepDeterministicTicks(cfg.shiftWarningHoldTicks + 5);
    assert.equal(rt.createSnapshot().lastShiftRejection, null);
    assert.ok(!rt.createSnapshot().warnings.some((w) => w.code === 'SHIFT_REJECTED'));
  });

  it('preserves progressive torque transfer: zero torque when disengaged, positive torque when released', () => {
    const { engineProfile, drivetrainProfile, vehicleConfig } = makeProfiles();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    rt.enqueueCommand({ sequence: 1, type: 'SET_CLUTCH', value: 1.0 });
    rt.enqueueCommand({ sequence: 2, type: 'SELECT_GEAR', gear: 1 });
    rt.enqueueCommand({ sequence: 3, type: 'SET_THROTTLE', value: 0.7 });
    rt.stepDeterministicTicks(60);
    const disengaged = rt.createSnapshot();
    assert.equal(disengaged.selectedGear, 1);
    assert.equal(disengaged.clutchTransmittedTorqueNm, 0);
    assert.ok(disengaged.vehicle!.diagnostics.forwardSpeedMS < 0.05);

    // Slip at 50% clutch transmits partial torque
    rt.enqueueCommand({ sequence: 4, type: 'SET_CLUTCH', value: 0.5 });
    rt.stepDeterministicTicks(60);
    const slipping = rt.createSnapshot();
    assert.ok(slipping.clutchTransmittedTorqueNm > 0);
    assert.ok(slipping.vehicle!.diagnostics.forwardSpeedMS > 0.2);

    // Fully engage clutch (0.0)
    rt.enqueueCommand({ sequence: 5, type: 'SET_CLUTCH', value: 0.0 });
    rt.stepDeterministicTicks(120);
    const engaged = rt.createSnapshot();
    assert.ok(engaged.vehicle!.diagnostics.forwardSpeedMS > slipping.vehicle!.diagnostics.forwardSpeedMS);
  });
});
