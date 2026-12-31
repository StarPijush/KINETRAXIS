import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DrivingInputController, type DrivingCommandSink } from '../../src/rendering/driving/DrivingInputController';
import { SnapshotInterpolator } from '../../src/rendering/driving/SnapshotInterpolator';
import { CommandQueue } from '../../src/simulation/commands/CommandQueue';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';

describe('Phase 4.4.1 — Input, command ordering & snapshot interpolation consistency', () => {
  it('1. held throttle sends one continuous value with zero spurious start/stop resets', () => {
    const throttleEvents: number[] = [];
    const sink: DrivingCommandSink = {
      setThrottle: (v) => throttleEvents.push(v),
      setBrake: () => {},
      setSteering: () => {},
      setHandbrake: () => {},
      setClutch: () => {},
      selectGear: () => {},
    };
    const ctrl = new DrivingInputController(sink);

    // Hold W key and receive multiple browser auto-repeat events
    ctrl.handleKeyDown({ code: 'KeyW', repeat: false });
    ctrl.handleKeyDown({ code: 'KeyW', repeat: true });
    ctrl.handleKeyDown({ code: 'KeyW', repeat: true });
    // Simultaneously steer with touch without dropping throttle
    ctrl.setTouchSteering(0.4);
    ctrl.releaseTouchControl('steering');
    ctrl.setTouchThrottle(0.6);
    ctrl.releaseTouchControl('throttle'); // Keyboard W is still held!

    assert.deepEqual(throttleEvents, [1], 'held keyboard throttle must not drop or re-trigger');
    ctrl.handleKeyUp({ code: 'KeyW' });
    assert.deepEqual(throttleEvents, [1, 0]);
  });

  it('2. CommandQueue enforces strict sequence deduplication and deterministic ordering', () => {
    const q = new CommandQueue();
    const ctx = { forwardGearCount: 6 };
    const r1 = q.enqueue({ protocol: 'KX_CMD_V1', version: 1, timestampMs: 1, sequence: 10, type: 'SET_THROTTLE', value: 0.4, targetTick: 5 }, ctx);
    const r2 = q.enqueue({ protocol: 'KX_CMD_V1', version: 1, timestampMs: 2, sequence: 10, type: 'SET_THROTTLE', value: 0.0, targetTick: 5 }, ctx);
    const r3 = q.enqueue({ protocol: 'KX_CMD_V1', version: 1, timestampMs: 3, sequence: 11, type: 'SET_THROTTLE', value: 0.8, targetTick: 5 }, ctx);

    assert.equal(r1.accepted, true);
    assert.equal(r2.accepted, false);
    assert.equal(r2.diagnostic?.code, 'DUPLICATE_SEQUENCE');
    assert.equal(r3.accepted, true);

    const drained = q.drainForTick(5);
    assert.equal(drained.length, 2);
    assert.equal(drained[0].sequence, 10);
    assert.equal(drained[1].sequence, 11);
  });

  it('3. SnapshotInterpolator produces strictly monotonic forward position with zero backward visual jumps', () => {
    const arch = getEngineArchitecture('I4');
    const engCfg = buildDefaultEngineConfig(arch);
    const { profile: engineProfile } = compileWorkshopEngineProfile(engCfg, arch, {
      id: 'kx01_p441_interp',
      name: 'KX-01 I4',
    });
    const drivetrainProfile = compileWorkshopDrivetrainProfile(engCfg, engineProfile);
    const vehicleConfig = createKx01VehicleConfig();

    const sim = new SimulationRuntime();
    sim.initialize({
      engineProfile,
      drivetrainProfile,
      vehicleConfig,
      config: { fixedHz: 120, snapshotEveryTicks: 2 },
    });
    sim.start();
    let seq = 1;
    const cmd = (p: Record<string, unknown>) =>
      sim.enqueueCommand({ protocol: 'KX_CMD_V1', version: 1, timestampMs: seq, sequence: seq++, ...p });

    sim.stepDeterministicTicks(10);
    cmd({ type: 'SET_CLUTCH', value: 1 });
    sim.stepDeterministicTicks(2);
    cmd({ type: 'SELECT_GEAR', gear: 1 });
    sim.stepDeterministicTicks(2);
    cmd({ type: 'SET_CLUTCH', value: 0 });
    sim.stepDeterministicTicks(2);
    cmd({ type: 'SET_THROTTLE', value: 0.8 });

    const interp = new SnapshotInterpolator();
    let simMs = 0;
    let prevX = -Infinity;
    let prevSpeed = -Infinity;

    for (let snapIdx = 0; snapIdx < 120; snapIdx += 1) {
      sim.stepDeterministicTicks(2); // 60 Hz snapshots
      simMs += 1000 / 60;
      interp.push(sim.createSnapshot(), simMs);

      // Sample twice per snapshot interval (simulating 120 Hz display)
      for (const offset of [0, 8]) {
        const pose = interp.sample(simMs + offset, false);
        assert.ok(pose !== null);
        assert.ok(pose.positionWorldM.x >= prevX - 1e-9, `backward position jump ${pose.positionWorldM.x} < ${prevX}`);
        assert.ok(pose.forwardSpeedMS >= prevSpeed - 0.05, `backward speed oscillation ${pose.forwardSpeedMS} < ${prevSpeed}`);
        prevX = pose.positionWorldM.x;
        prevSpeed = pose.forwardSpeedMS;
      }
    }
    assert.ok(prevX > 4.0);
  });
});
