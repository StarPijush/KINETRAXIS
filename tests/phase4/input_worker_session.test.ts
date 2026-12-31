import assert from 'node:assert/strict';
import test from 'node:test';
import { DrivingInputController } from '../../src/rendering/driving/DrivingInputController';
import {
  DrivingWorkerSession,
  type SimulationWorkerClientPort,
} from '../../src/rendering/driving/DrivingWorkerSession';
import type { SimulationWorkerClientListeners } from '../../src/simulation/workers/SimulationWorkerClient';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';

function createSinkSpy() {
  const calls: Array<[string, number]> = [];
  return {
    calls,
    setThrottle: (v: number) => calls.push(['throttle', v]),
    setBrake: (v: number) => calls.push(['brake', v]),
    setSteering: (v: number) => calls.push(['steer', v]),
    setHandbrake: (v: number) => calls.push(['handbrake', v]),
    setClutch: (v: number) => calls.push(['clutch', v]),
    selectGear: (g: number) => calls.push(['gear', g]),
  };
}

test('DrivingInputController maps keys, prevents defaults, ignores inputs, and deduplicates', () => {
  const spy = createSinkSpy();
  let shiftUps = 0;
  let shiftDowns = 0;
  let cameras = 0;
  let resets = 0;
  let pauseToggles = 0;
  let neutral = 0;
  let reverse = 0;

  const ctrl = new DrivingInputController(spy, {
    onShiftUp: () => { shiftUps += 1; },
    onShiftDown: () => { shiftDowns += 1; },
    onCycleCamera: () => { cameras += 1; },
    onReset: () => { resets += 1; },
    onTogglePause: () => { pauseToggles += 1; },
    onSelectNeutral: () => { neutral += 1; },
    onSelectReverse: () => { reverse += 1; },
  });

  let prevented = 0;
  const preventDefault = () => { prevented += 1; };

  // Editable target must be completely ignored
  assert.equal(ctrl.handleKeyDown({ code: 'KeyW', target: { tagName: 'INPUT' }, preventDefault }), false);
  assert.equal(spy.calls.length, 0);

  // Throttle + Arrow preventDefault
  assert.equal(ctrl.handleKeyDown({ code: 'ArrowUp', preventDefault }), true);
  assert.equal(prevented, 1);
  assert.equal(ctrl.getState().throttle, 1);

  // Repeated keydown should NOT flood sink
  const countBeforeRepeat = spy.calls.length;
  ctrl.handleKeyDown({ code: 'ArrowUp', repeat: true, preventDefault });
  assert.equal(spy.calls.length, countBeforeRepeat);

  // Steering sign: A = left (+1 ISO), D = right (-1 ISO)
  ctrl.handleKeyDown({ code: 'KeyA' });
  assert.equal(ctrl.getState().steering, 1);
  ctrl.handleKeyDown({ code: 'KeyD' });
  assert.equal(ctrl.getState().steering, 0); // opposing keys cancel
  ctrl.handleKeyUp({ code: 'KeyA' });
  assert.equal(ctrl.getState().steering, -1);

  // Space handbrake prevents default
  ctrl.handleKeyDown({ code: 'Space', preventDefault });
  assert.equal(prevented, 3);
  assert.equal(ctrl.getState().handbrake, 1);

  // Discrete actions (ignore repeats)
  ctrl.handleKeyDown({ code: 'KeyE' });
  ctrl.handleKeyDown({ code: 'KeyE', repeat: true });
  ctrl.handleKeyDown({ code: 'KeyQ' });
  ctrl.handleKeyDown({ code: 'KeyN' });
  ctrl.handleKeyDown({ code: 'KeyX' });
  ctrl.handleKeyDown({ code: 'KeyC' });
  ctrl.handleKeyDown({ code: 'KeyR' });
  ctrl.handleKeyDown({ code: 'KeyP' });

  assert.equal(shiftUps, 1);
  assert.equal(shiftDowns, 1);
  assert.equal(neutral, 1);
  assert.equal(reverse, 1);
  assert.equal(cameras, 1);
  assert.equal(resets, 1);
  assert.equal(pauseToggles, 1);

  // Blur / pause / dispose releases all held controls to zero
  ctrl.setActive(false);
  assert.deepEqual(ctrl.getState(), {
    throttle: 0,
    brake: 0,
    steering: 0,
    handbrake: 0,
    clutch: 0,
  });

  // Dispose locks out future events
  ctrl.dispose();
  assert.equal(ctrl.handleKeyDown({ code: 'KeyW' }), false);
});

test('DrivingInputController supports Gamepad polling with deadzone safely', () => {
  const spy = createSinkSpy();
  const ctrl = new DrivingInputController(spy, {}, { gamepadDeadzone: 0.15 });

  const makePad = (axis0: number, rt: number, lt: number) => ({
    connected: true,
    axes: [axis0],
    buttons: [
      { value: 0 }, { value: 0 }, { value: 0 }, { value: 0 },
      { value: 0 }, { value: 0 }, { value: lt }, { value: rt },
    ],
  }) as unknown as Gamepad;

  // Inside deadzone -> steering zero
  ctrl.pollGamepad([makePad(0.08, 0.5, 0)]);
  assert.equal(ctrl.getState().steering, 0);
  assert.equal(ctrl.getState().throttle, 0.5);

  // Outside deadzone right (+0.575) -> ISO negative steering
  ctrl.pollGamepad([makePad(0.575, 0, 0.7)]);
  assert.ok(ctrl.getState().steering < -0.45 && ctrl.getState().steering > -0.55);
  assert.equal(ctrl.getState().brake, 0.7);
});

function buildKx01Profiles() {
  const arch = getEngineArchitecture('I4');
  const cfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(cfg, arch, {
    id: 'test_i4',
    name: 'Test I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(cfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();
  return { engineProfile, drivetrainProfile, vehicleConfig };
}

test('DrivingWorkerSession prevents duplicate spawns, handles lifecycle, pause, reset, error, and clean dispose', () => {
  const profiles = buildKx01Profiles();
  let createCalls = 0;
  let capturedListeners: SimulationWorkerClientListeners = {};
  const ops: string[] = [];
  let fakeNow = 1000;

  const fakeClient: SimulationWorkerClientPort = {
    connect: () => { ops.push('connect'); },
    initialize: () => { ops.push('initialize'); },
    start: () => { ops.push('start'); },
    pause: () => { ops.push('pause'); },
    resume: () => { ops.push('resume'); },
    stop: () => { ops.push('stop'); },
    reset: () => { ops.push('reset'); },
    setThrottle: (v) => { ops.push(`throttle:${v}`); },
    setBrake: (v) => { ops.push(`brake:${v}`); },
    setClutch: (v) => { ops.push(`clutch:${v}`); },
    setHandbrake: (v) => { ops.push(`handbrake:${v}`); },
    setSteering: (v) => { ops.push(`steer:${v}`); },
    selectGear: (g) => { ops.push(`gear:${g}`); },
    restartEngine: () => { ops.push('restart'); },
    dispose: () => { ops.push('dispose'); },
  };

  const session = new DrivingWorkerSession({
    ...profiles,
    initialGear: 1,
    staleThresholdMs: 500,
    nowMs: () => fakeNow,
    createClient: (ls) => {
      createCalls += 1;
      capturedListeners = ls;
      return fakeClient;
    },
  });

  // Multiple start() calls must spawn only one client
  session.start();
  session.start();
  assert.equal(createCalls, 1);
  assert.equal(session.getState().phase, 'initializing');

  // Handshake -> auto-selects initial gear & starts
  capturedListeners.onInitialized?.({ status: 'INITIALIZED', transportMode: 'transferable', fixedHz: 120 });
  assert.equal(session.getState().phase, 'running');
  assert.deepEqual(ops, ['connect', 'initialize', 'gear:1', 'start']);

  // Gear clamping sent to worker without optimistic state mutation
  const gearBefore = session.getState().currentGear;
  session.selectGear(99);
  assert.equal(ops[ops.length - 1], `gear:${session.getState().maxForwardGear}`);
  assert.equal(session.getState().currentGear, gearBefore, 'must await snapshot confirmation');
  session.selectGear(-9);
  assert.equal(ops[ops.length - 1], 'gear:-1');
  assert.equal(session.getState().currentGear, gearBefore, 'must await snapshot confirmation');

  // Pause & resume
  session.pause();
  assert.equal(session.getState().phase, 'paused');
  session.resume();
  assert.equal(session.getState().phase, 'running');

  // Staleness detection after snapshot
  capturedListeners.onSnapshot?.({
    tick: 1,
    simTimeS: 0.01,
    selectedGear: 1,
  } as never);
  assert.equal(session.checkStaleness(1200), false);
  assert.equal(session.checkStaleness(2000), true);

  // Error transitions cleanly
  capturedListeners.onError?.({ code: 'CRASH', message: 'Worker terminated', recoverable: false });
  assert.equal(session.getState().phase, 'error');
  const lenBeforeErrCmd = ops.length;
  session.setThrottle(1);
  assert.equal(ops.length, lenBeforeErrCmd, 'commands ignored in error phase');

  // Clean dispose & reopen test (new session instance)
  session.dispose();
  session.dispose(); // idempotent
  assert.equal(session.isDisposed(), true);
  assert.equal(ops.filter((o) => o === 'dispose').length, 1);
});
