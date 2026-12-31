import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MultiTouchControlTracker,
  computePedalTravel,
  computeSliderSteer,
  computeWheelSteer,
} from '../../src/rendering/driving/TouchInputState';
import {
  DrivingInputController,
  type DrivingCommandSink,
} from '../../src/rendering/driving/DrivingInputController';
import type { GearIndex } from '../../src/simulation/core/SimulationTypes';

function createRecordingSink() {
  const calls = {
    throttle: [] as number[],
    brake: [] as number[],
    steering: [] as number[],
    handbrake: [] as number[],
    clutch: [] as number[],
    gear: [] as GearIndex[],
  };
  const latest = {
    throttle: 0,
    brake: 0,
    steering: 0,
    handbrake: 0,
    clutch: 0,
    gear: 0 as GearIndex,
  };
  const sink: DrivingCommandSink = {
    setThrottle: (v) => {
      calls.throttle.push(v);
      latest.throttle = v;
    },
    setBrake: (v) => {
      calls.brake.push(v);
      latest.brake = v;
    },
    setSteering: (v) => {
      calls.steering.push(v);
      latest.steering = v;
    },
    setHandbrake: (v) => {
      calls.handbrake.push(v);
      latest.handbrake = v;
    },
    setClutch: (v) => {
      calls.clutch.push(v);
      latest.clutch = v;
    },
    selectGear: (g) => {
      calls.gear.push(g);
      latest.gear = g;
    },
  };
  return { sink, calls, latest };
}

function approx(actual: number, expected: number, eps = 1e-6): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `Expected ${actual} to be within ${eps} of ${expected}`,
  );
}

describe('Phase 4.2.1 — Multitouch Control Tracker & Analogue Pedals', () => {
  it('1. supports simultaneous steering wheel and throttle with independent pointerIds', () => {
    const tracker = new MultiTouchControlTracker();
    assert.equal(tracker.begin('wheel', 101, 0), true);
    assert.equal(tracker.begin('throttle', 202, 0.35), true);

    assert.equal(tracker.update('wheel', 101, 0.6), true);
    assert.equal(tracker.update('throttle', 202, 0.72), true);

    const snap = tracker.getSnapshot();
    approx(snap.steering, 0.6);
    approx(snap.throttle, 0.72);
    assert.equal(tracker.getActiveCount(), 2);
    assert.equal(tracker.getOwner('wheel'), 101);
    assert.equal(tracker.getOwner('throttle'), 202);
  });

  it('2. supports simultaneous steering and brake with independent pointerIds', () => {
    const tracker = new MultiTouchControlTracker();
    assert.equal(tracker.begin('wheel', 11, 0), true);
    assert.equal(tracker.begin('brake', 22, 0.4), true);

    assert.equal(tracker.update('wheel', 11, -0.5), true);
    assert.equal(tracker.update('brake', 22, 0.85), true);

    const snap = tracker.getSnapshot();
    approx(snap.steering, -0.5);
    approx(snap.brake, 0.85);
    assert.equal(snap.throttle, 0);
  });

  it('3. supports simultaneous accelerator and clutch with independent pointerIds', () => {
    const tracker = new MultiTouchControlTracker();
    assert.equal(tracker.begin('throttle', 1, 0.5), true);
    assert.equal(tracker.begin('clutch', 2, 0.9), true);

    const snap = tracker.getSnapshot();
    approx(snap.throttle, 0.5);
    approx(snap.clutch, 0.9);
    assert.equal(tracker.getActiveCount(), 2);
  });

  it('4. supports 3+ simultaneous pointers (steering + throttle + clutch + handbrake)', () => {
    const tracker = new MultiTouchControlTracker();
    assert.equal(tracker.begin('wheel', 1, 0.25), true);
    assert.equal(tracker.begin('throttle', 2, 0.6), true);
    assert.equal(tracker.begin('clutch', 3, 1), true);
    assert.equal(tracker.begin('handbrake', 4, 1), true);

    assert.equal(tracker.getActiveCount(), 4);
    const snap = tracker.getSnapshot();
    approx(snap.steering, 0.25);
    approx(snap.throttle, 0.6);
    approx(snap.clutch, 1);
    approx(snap.handbrake, 1);
  });

  it('5. prevents a single pointerId from claiming two controls simultaneously', () => {
    const tracker = new MultiTouchControlTracker();
    assert.equal(tracker.begin('throttle', 7, 0.5), true);
    assert.equal(tracker.begin('brake', 7, 0.8), false);

    assert.equal(tracker.getControlForPointer(7), 'throttle');
    approx(tracker.getValue('throttle'), 0.5);
    assert.equal(tracker.getValue('brake'), 0);
  });

  it('6. prevents a second pointerId from stealing an already-owned control', () => {
    const tracker = new MultiTouchControlTracker();
    assert.equal(tracker.begin('throttle', 10, 0.4), true);
    assert.equal(tracker.begin('throttle', 20, 1.0), false);
    assert.equal(tracker.update('throttle', 20, 0.99), false);

    assert.equal(tracker.getOwner('throttle'), 10);
    approx(tracker.getValue('throttle'), 0.4);
  });

  it('7. releasing one pointer does not release other active controls', () => {
    const tracker = new MultiTouchControlTracker();
    tracker.begin('wheel', 1, 0.45);
    tracker.begin('throttle', 2, 0.8);
    tracker.begin('clutch', 3, 0.6);

    assert.equal(tracker.end('throttle', 2), true);

    const snap = tracker.getSnapshot();
    assert.equal(snap.throttle, 0);
    approx(snap.steering, 0.45);
    approx(snap.clutch, 0.6);
    assert.equal(tracker.getActiveCount(), 2);
  });

  it('8. ignores mismatched pointerId on pointerup/end', () => {
    const tracker = new MultiTouchControlTracker();
    tracker.begin('brake', 50, 0.65);

    assert.equal(tracker.end('brake', 99), false);
    approx(tracker.getValue('brake'), 0.65);
    assert.equal(tracker.getOwner('brake'), 50);
  });

  it('9. pointercancel resets only the cancelled control', () => {
    const tracker = new MultiTouchControlTracker();
    tracker.begin('wheel', 1, -0.7);
    tracker.begin('throttle', 2, 0.55);

    assert.equal(tracker.cancel('wheel', 1), true);

    assert.equal(tracker.getOwner('wheel'), null);
    assert.equal(tracker.getOwner('throttle'), 2);
    approx(tracker.getValue('throttle'), 0.55);
  });

  it('10. lostpointercapture checks pointerId and resets only matching control', () => {
    const tracker = new MultiTouchControlTracker();
    tracker.begin('throttle', 31, 0.4);
    tracker.begin('brake', 32, 0.9);

    // Wrong pointerId must be ignored
    assert.equal(tracker.lostCapture('throttle', 999), false);
    approx(tracker.getValue('throttle'), 0.4);

    // Matching pointerId resets only throttle
    assert.equal(tracker.lostCapture('throttle', 31), true);
    assert.equal(tracker.getValue('throttle'), 0);
    approx(tracker.getValue('brake'), 0.9);
  });

  it('11. tracks steerLeft and steerRight buttons independently with pointerIds', () => {
    const tracker = new MultiTouchControlTracker();
    assert.equal(tracker.begin('steerLeft', 10, 1), true);
    assert.equal(tracker.getSteering(), 1);

    // Second finger holds steerRight while steerLeft is held -> neutral 0
    assert.equal(tracker.begin('steerRight', 20, 1), true);
    assert.equal(tracker.getSteering(), 0);

    // Stray pointerup must not affect either button
    assert.equal(tracker.end('steerLeft', 20), false);
    assert.equal(tracker.getSteering(), 0);

    // Releasing steerRight returns smoothly to full left (+1)
    assert.equal(tracker.end('steerRight', 20), true);
    assert.equal(tracker.getSteering(), 1);

    assert.equal(tracker.end('steerLeft', 10), true);
    assert.equal(tracker.getSteering(), 0);
  });

  it('12. maps pedal travel accurately for 0%, 10%, 25%, 50%, 75%, and 100% with no 0.08 floor', () => {
    const top = 100;
    const height = 200; // bottom = 300
    assert.equal(computePedalTravel(300, top, height), 0);
    approx(computePedalTravel(280, top, height), 0.1);
    approx(computePedalTravel(250, top, height), 0.25);
    approx(computePedalTravel(200, top, height), 0.5);
    approx(computePedalTravel(150, top, height), 0.75);
    assert.equal(computePedalTravel(100, top, height), 1);
  });

  it('13. clamps out-of-bounds pedal coordinates and guards NaN / zero height', () => {
    assert.equal(computePedalTravel(360, 100, 200), 0);
    assert.equal(computePedalTravel(40, 100, 200), 1);
    assert.equal(computePedalTravel(150, 100, 0), 0);
    assert.equal(computePedalTravel(150, 100, -50), 0);
    assert.equal(computePedalTravel(Number.NaN, 100, 200), 0);
    assert.equal(computePedalTravel(150, Number.POSITIVE_INFINITY, 200), 0);
  });

  it('14. handles smooth progressive accelerator drag and release to exact 0', () => {
    const tracker = new MultiTouchControlTracker();
    const { sink, latest } = createRecordingSink();
    const input = new DrivingInputController(sink);

    const top = 400;
    const height = 100;
    const samples = [500, 475, 450, 425, 400, 460, 500];
    const expected = [0, 0.25, 0.5, 0.75, 1, 0.4, 0];

    tracker.begin('throttle', 5, computePedalTravel(samples[0], top, height));
    input.setTouchThrottle(tracker.getValue('throttle'));
    assert.equal(latest.throttle, expected[0]);

    for (let i = 1; i < samples.length; i += 1) {
      const val = computePedalTravel(samples[i], top, height);
      tracker.update('throttle', 5, val);
      input.setTouchThrottle(tracker.getValue('throttle'));
      approx(latest.throttle, expected[i]);
    }

    tracker.end('throttle', 5);
    input.setTouchThrottle(tracker.getValue('throttle'));
    assert.equal(latest.throttle, 0);
  });

  it('15. handles progressive brake modulation (0/25/50/75/100%) and release to 0', () => {
    const { sink, latest } = createRecordingSink();
    const input = new DrivingInputController(sink);
    const tracker = new MultiTouchControlTracker();

    const top = 300;
    const height = 80;
    tracker.begin('brake', 8, computePedalTravel(380, top, height));
    input.setTouchBrake(tracker.getValue('brake'));
    assert.equal(latest.brake, 0);

    for (const frac of [0.25, 0.5, 0.75, 1.0]) {
      const pointerY = top + height - frac * height;
      const value = computePedalTravel(pointerY, top, height);
      tracker.update('brake', 8, value);
      input.setTouchBrake(value);
      approx(latest.brake, frac);
    }

    tracker.end('brake', 8);
    input.setTouchBrake(tracker.getValue('brake'));
    assert.equal(latest.brake, 0);
  });

  it('16. handles progressive clutch modulation (0/50/100%) and release to 0', () => {
    const { sink, latest } = createRecordingSink();
    const input = new DrivingInputController(sink);
    const tracker = new MultiTouchControlTracker();

    const top = 200;
    const height = 100;
    tracker.begin('clutch', 9, computePedalTravel(300, top, height));
    input.setTouchClutch(tracker.getValue('clutch'));
    assert.equal(latest.clutch, 0);

    tracker.update('clutch', 9, computePedalTravel(250, top, height));
    input.setTouchClutch(tracker.getValue('clutch'));
    approx(latest.clutch, 0.5);

    tracker.update('clutch', 9, computePedalTravel(200, top, height));
    input.setTouchClutch(tracker.getValue('clutch'));
    assert.equal(latest.clutch, 1);

    tracker.end('clutch', 9);
    input.setTouchClutch(tracker.getValue('clutch'));
    assert.equal(latest.clutch, 0);
  });

  it('17. steering wheel stays active while throttle is held and wraps smoothly across ±PI', () => {
    const tracker = new MultiTouchControlTracker();
    tracker.begin('throttle', 2, 0.65);
    tracker.begin('wheel', 1, 0);

    // Drag counter-clockwise crossing from -170° to +170° (-20° net CCW -> +LEFT steering)
    const startRad = (-170 * Math.PI) / 180;
    const currRad = (170 * Math.PI) / 180;
    const steer = computeWheelSteer(startRad, currRad, 0);
    assert.ok(steer > 0.15 && steer < 0.2, `Expected gentle LEFT steer (~0.167), got ${steer}`);

    tracker.update('wheel', 1, steer);
    approx(tracker.getSteering(), steer);
    approx(tracker.getValue('throttle'), 0.65);
  });

  it('18. steering slider maps left=+1, center=0, right=-1 (ISO 8855)', () => {
    assert.equal(computeSliderSteer(100, 100, 200), 1);
    assert.equal(computeSliderSteer(200, 100, 200), 0);
    assert.equal(computeSliderSteer(300, 100, 200), -1);
    assert.equal(computeSliderSteer(50, 100, 200), 1);
    assert.equal(computeSliderSteer(350, 100, 200), -1);
    assert.equal(computeSliderSteer(200, 100, 0), 0);
  });

  it('19. gear selection and shifts never interrupt active steering, throttle, or clutch', () => {
    let shiftUpCount = 0;
    let shiftDownCount = 0;
    const { sink, latest } = createRecordingSink();
    const input = new DrivingInputController(sink, {
      onShiftUp: () => {
        shiftUpCount += 1;
      },
      onShiftDown: () => {
        shiftDownCount += 1;
      },
    });

    input.setTouchSteering(0.55);
    input.setTouchThrottle(0.75);
    input.setTouchClutch(0.4);

    input.selectGear(2);
    input.shiftUp();
    input.shiftDown();

    assert.equal(latest.gear, 2);
    assert.equal(shiftUpCount, 1);
    assert.equal(shiftDownCount, 1);
    approx(latest.steering, 0.55);
    approx(latest.throttle, 0.75);
    approx(latest.clutch, 0.4);
  });

  it('20. always dispatches exact 0, 1, and -1 boundaries even when delta is below epsilon', () => {
    const { sink, latest } = createRecordingSink();
    const input = new DrivingInputController(sink, {}, { epsilon: 0.01 });

    // Micro-throttle above epsilon, then drop to exact 0 (delta < epsilon)
    input.setTouchThrottle(0.02);
    approx(latest.throttle, 0.02);
    input.setTouchThrottle(0.005); // within epsilon, held
    input.setTouchThrottle(0); // MUST still dispatch exact 0!
    assert.equal(latest.throttle, 0);

    // Rise near 1, then snap to exact 1 (delta < epsilon)
    input.setTouchBrake(0.995);
    input.setTouchBrake(1);
    assert.equal(latest.brake, 1);

    // Steer near -1, then snap to exact -1 (delta < epsilon)
    input.setTouchSteering(-0.995);
    input.setTouchSteering(-1);
    assert.equal(latest.steering, -1);

    // Return to exact 0
    input.setTouchSteering(-0.005);
    input.setTouchSteering(0);
    assert.equal(latest.steering, 0);
  });

  it('21. releaseAll, pause (setActive false), and dispose clear all pointers and controls cleanly', () => {
    const tracker = new MultiTouchControlTracker();
    tracker.begin('wheel', 1, 0.6);
    tracker.begin('throttle', 2, 0.9);
    tracker.begin('brake', 3, 0.3);
    tracker.begin('clutch', 4, 0.5);
    tracker.begin('handbrake', 5, 1);

    tracker.releaseAll();
    assert.equal(tracker.getActiveCount(), 0);
    const snap = tracker.getSnapshot();
    assert.equal(snap.throttle, 0);
    assert.equal(snap.brake, 0);
    assert.equal(snap.clutch, 0);
    assert.equal(snap.handbrake, 0);
    assert.equal(snap.steering, 0);

    const { sink, latest } = createRecordingSink();
    const input = new DrivingInputController(sink);
    input.setTouchThrottle(0.8);
    input.setTouchSteering(-0.4);
    input.setTouchClutch(0.7);
    input.setTouchHandbrake(1);

    // Pause clears everything
    input.setActive(false);
    assert.equal(latest.throttle, 0);
    assert.equal(latest.steering, 0);
    assert.equal(latest.clutch, 0);
    assert.equal(latest.handbrake, 0);

    // Re-activate, hold again, then dispose
    input.setActive(true);
    input.setTouchBrake(0.65);
    assert.equal(latest.brake, 0.65);
    input.dispose();
    assert.equal(latest.brake, 0);
    // Post-dispose inputs are ignored
    input.setTouchThrottle(1);
    assert.equal(latest.throttle, 0);
  });
});
