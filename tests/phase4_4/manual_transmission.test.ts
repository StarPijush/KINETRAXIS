import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { DrivingWorkerSession, type SimulationWorkerClientPort } from '../../src/rendering/driving/DrivingWorkerSession';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import type { SimulationWorkerClientListeners } from '../../src/simulation/workers/SimulationWorkerClient';

function makeProfiles() {
  const arch = getEngineArchitecture('I4');
  const engineCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engineCfg, arch, {
    id: 'p44_manual_i4',
    name: 'P4.4 Manual I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engineCfg, engineProfile);
  return { engineProfile, drivetrainProfile, vehicleConfig: createKx01VehicleConfig() };
}

function shiftWithClutch(rt: SimulationRuntime, seqStart: number, gear: number): number {
  let seq = seqStart;
  rt.enqueueCommand({ sequence: seq++, type: 'SET_CLUTCH', value: 1.0 });
  rt.enqueueCommand({ sequence: seq++, type: 'SELECT_GEAR', gear });
  rt.stepDeterministicTicks(1);
  rt.enqueueCommand({ sequence: seq++, type: 'SET_CLUTCH', value: 0.0 });
  return seq;
}

describe('Phase 4.4 — Manual Transmission & UI/Worker Validation Integrity', () => {
  it('supports Neutral selection at any time without pressing clutch', () => {
    const { engineProfile, drivetrainProfile, vehicleConfig } = makeProfiles();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    let seq = shiftWithClutch(rt, 1, 1);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.8 });
    rt.stepDeterministicTicks(120);
    assert.equal(rt.createSnapshot().selectedGear, 1);

    // Select Neutral while clutch is UP (0.0) and vehicle is moving
    rt.enqueueCommand({ sequence: seq++, type: 'SELECT_GEAR', gear: 0 });
    rt.stepDeterministicTicks(2);
    assert.equal(rt.createSnapshot().selectedGear, 0);
    assert.equal(rt.createSnapshot().lastShiftRejection, null);
  });

  it('rejects shifting into Reverse at high forward speed even when clutch is held', () => {
    const { engineProfile, drivetrainProfile, vehicleConfig } = makeProfiles();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    let seq = shiftWithClutch(rt, 1, 1);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.8 });
    rt.stepDeterministicTicks(180);
    const speed = rt.createSnapshot().vehicle!.diagnostics.forwardSpeedMS;
    assert.ok(speed > 3.0, `expected speed > 3 m/s, got ${speed}`);

    // Hold clutch and attempt Reverse while moving forward
    rt.enqueueCommand({ sequence: seq++, type: 'SET_CLUTCH', value: 1.0 });
    rt.enqueueCommand({ sequence: seq++, type: 'SELECT_GEAR', gear: -1 });
    rt.stepDeterministicTicks(4);
    const snap = rt.createSnapshot();
    assert.equal(snap.selectedGear, 1, 'must reject Reverse at forward speed');
    assert.equal(snap.lastShiftRejection?.reason, 'REVERSE_SPEED_TOO_HIGH');
    assert.ok(snap.warnings.some((w) => w.code === 'SHIFT_REJECTED'));
  });

  it('allows shifting into Reverse when stationary with clutch disengaged', () => {
    const { engineProfile, drivetrainProfile, vehicleConfig } = makeProfiles();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    let seq = shiftWithClutch(rt, 1, -1);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.6 });
    rt.stepDeterministicTicks(180);
    const snap = rt.createSnapshot();
    assert.equal(snap.selectedGear, -1);
    assert.ok(snap.vehicle!.diagnostics.forwardSpeedMS < -1.0);
  });

  it('steps cleanly through 1 -> 2 -> 3 -> 2 with clutch and drops/recovers engine RPM naturally', () => {
    const { engineProfile, drivetrainProfile, vehicleConfig } = makeProfiles();
    const rt = new SimulationRuntime(() => 0);
    rt.initialize({ engineProfile, drivetrainProfile, vehicleConfig });

    let seq = shiftWithClutch(rt, 1, 1);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.9 });
    rt.stepDeterministicTicks(200);
    const rpm1 = rt.createSnapshot().engineRpm;

    seq = shiftWithClutch(rt, seq, 2);
    rt.stepDeterministicTicks(10);
    const rpm2 = rt.createSnapshot().engineRpm;
    assert.equal(rt.createSnapshot().selectedGear, 2);
    assert.ok(rpm2 < rpm1, `upshift 1->2 should lower RPM (${rpm1.toFixed(0)} -> ${rpm2.toFixed(0)})`);

    rt.stepDeterministicTicks(240);
    seq = shiftWithClutch(rt, seq, 3);
    rt.stepDeterministicTicks(10);
    assert.equal(rt.createSnapshot().selectedGear, 3);

    // Attempt shift 3 -> 4 WITHOUT clutch -> must stay in 3
    rt.enqueueCommand({ sequence: seq++, type: 'SELECT_GEAR', gear: 4 });
    rt.stepDeterministicTicks(5);
    assert.equal(rt.createSnapshot().selectedGear, 3);
    assert.equal(rt.createSnapshot().lastShiftRejection?.reason, 'CLUTCH_NOT_DISENGAGED');

    // Now downshift 3 -> 2 WITH clutch -> accepted
    seq = shiftWithClutch(rt, seq, 2);
    rt.stepDeterministicTicks(5);
    assert.equal(rt.createSnapshot().selectedGear, 2);
    assert.equal(rt.createSnapshot().lastShiftRejection, null);
  });

  it('DrivingWorkerSession defaults to Neutral and never bypasses simulation gear validation', () => {
    const profiles = makeProfiles();
    let listeners: SimulationWorkerClientListeners = {};
    const sent: string[] = [];

    const client: SimulationWorkerClientPort = {
      connect: () => {},
      initialize: () => {},
      start: () => {},
      pause: () => {},
      resume: () => {},
      stop: () => {},
      reset: () => {},
      setThrottle: () => {},
      setBrake: () => {},
      setClutch: () => {},
      setHandbrake: () => {},
      setSteering: () => {},
      selectGear: (g) => { sent.push(`gear:${g}`); },
      restartEngine: () => {},
      dispose: () => {},
    };

    const session = new DrivingWorkerSession({
      ...profiles,
      createClient: (ls) => {
        listeners = ls;
        return client;
      },
    });
    assert.equal(session.getState().currentGear, 0, 'default starting gear must be Neutral (0)');
    session.start();
    listeners.onInitialized?.({ status: 'INITIALIZED', transportMode: 'transferable', fixedHz: 120 });

    // Request gear 2 — session forwards to worker, does NOT optimistically update UI state
    session.selectGear(2);
    assert.equal(sent[sent.length - 1], 'gear:2');
    assert.equal(session.getState().currentGear, 0);

    // Worker snapshot rejecting shift keeps UI at 0
    listeners.onSnapshot?.({ tick: 1, simTimeS: 0.01, selectedGear: 0 } as never);
    assert.equal(session.getState().currentGear, 0);

    // Worker snapshot confirming shift updates UI to 2
    listeners.onSnapshot?.({ tick: 2, simTimeS: 0.02, selectedGear: 2 } as never);
    assert.equal(session.getState().currentGear, 2);
    session.dispose();
  });
});
