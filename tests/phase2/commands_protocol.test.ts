import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CommandQueue,
  WORKER_PROTOCOL_ID,
  WORKER_PROTOCOL_VERSION,
  validateAndNormalizeCommand,
  validateMainToWorkerMessage,
} from '../../src/simulation/index';

describe('Phase 2 — CommandValidation & CommandQueue', () => {
  const ctx = { forwardGearCount: 6 };

  it('clamps normalized [0, 1] inputs and rejects invalid gears/types/non-finite values', () => {
    const hi = validateAndNormalizeCommand({ sequence: 1, type: 'SET_THROTTLE', value: 1.8 }, ctx);
    assert.equal(hi.valid, true);
    if (hi.valid && hi.command.type === 'SET_THROTTLE') {
      assert.equal(hi.command.value, 1);
      assert.equal(hi.clamped, true);
    }

    const lo = validateAndNormalizeCommand({ sequence: 2, type: 'SET_BRAKE', value: -0.5 }, ctx);
    assert.equal(lo.valid, true);
    if (lo.valid && lo.command.type === 'SET_BRAKE') {
      assert.equal(lo.command.value, 0);
      assert.equal(lo.clamped, true);
    }

    const nanVal = validateAndNormalizeCommand({ sequence: 3, type: 'SET_CLUTCH', value: Number.NaN }, ctx);
    assert.equal(nanVal.valid, false);

    const badGear = validateAndNormalizeCommand({ sequence: 4, type: 'SELECT_GEAR', gear: 7 }, ctx);
    assert.equal(badGear.valid, false);
    if (!badGear.valid) assert.equal(badGear.diagnostic.code, 'INVALID_GEAR');

    const revGear = validateAndNormalizeCommand({ sequence: 5, type: 'SELECT_GEAR', gear: -1 }, ctx);
    assert.equal(revGear.valid, true);
  });

  it('rejects duplicate sequences and drains deterministically by (targetTick, sequence)', () => {
    const queue = new CommandQueue();
    assert.equal(queue.enqueue({ sequence: 10, type: 'SET_THROTTLE', value: 0.4, targetTick: 5 }, ctx).accepted, true);
    assert.equal(queue.enqueue({ sequence: 10, type: 'SET_THROTTLE', value: 0.9, targetTick: 5 }, ctx).accepted, false);
    assert.equal(queue.enqueue({ sequence: 2, type: 'SET_THROTTLE', value: 0.2, targetTick: 2 }, ctx).accepted, true);
    assert.equal(queue.enqueue({ sequence: 1, type: 'SET_CLUTCH', value: 1.0, targetTick: 2 }, ctx).accepted, true);
    assert.equal(queue.enqueue({ sequence: 3, type: 'SELECT_GEAR', gear: 1, targetTick: 1 }, ctx).accepted, true);

    assert.equal(queue.depth, 4);
    const tick2 = queue.drainForTick(2);
    assert.deepEqual(
      tick2.map((c) => c.sequence),
      [3, 1, 2],
    );
    assert.equal(queue.depth, 1);

    const tick4 = queue.drainForTick(4);
    assert.equal(tick4.length, 0);

    const tick5 = queue.drainForTick(5);
    assert.equal(tick5.length, 1);
    assert.equal(tick5[0].sequence, 10);

    const diag = queue.getDiagnostics();
    assert.equal(diag.processedCount, 4);
    assert.equal(diag.duplicateCount, 1);
    assert.equal(diag.rejectedCount, 1);
  });
});

describe('Phase 2 — Web Worker Protocol Validation', () => {
  const hdr = { protocol: WORKER_PROTOCOL_ID, protocolVersion: WORKER_PROTOCOL_VERSION };

  it('accepts valid versioned messages and rejects mismatched protocol or bad payloads', () => {
    assert.equal(validateMainToWorkerMessage({ ...hdr, type: 'START' }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...hdr, type: 'PAUSE' }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...hdr, type: 'RESUME' }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...hdr, type: 'STOP' }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...hdr, type: 'RESET' }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...hdr, type: 'REQUEST_SNAPSHOT' }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...hdr, type: 'SET_THROTTLE', sequence: 1, value: 0.5 }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...hdr, type: 'SET_BRAKE', sequence: 2, value: 0.2 }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...hdr, type: 'SET_CLUTCH', sequence: 3, value: 0.8 }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...hdr, type: 'SET_HANDBRAKE', sequence: 4, value: 0.0 }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...hdr, type: 'SELECT_GEAR', sequence: 5, gear: 1 }).valid, true);
    assert.equal(validateMainToWorkerMessage({ ...hdr, type: 'SET_SIMULATION_SPEED', sequence: 6, speed: 0.5 }).valid, true);

    const badVer = validateMainToWorkerMessage({ protocol: WORKER_PROTOCOL_ID, protocolVersion: 99, type: 'START' });
    assert.equal(badVer.valid, false);
    if (!badVer.valid) assert.equal(badVer.error.code, 'PROTOCOL_VERSION_MISMATCH');

    const badInit = validateMainToWorkerMessage({ ...hdr, type: 'INITIALIZE' });
    assert.equal(badInit.valid, false);

    const badSpeed = validateMainToWorkerMessage({ ...hdr, type: 'SET_SIMULATION_SPEED', sequence: 7, speed: 42 });
    assert.equal(badSpeed.valid, false);

    const badNan = validateMainToWorkerMessage({ ...hdr, type: 'SET_THROTTLE', sequence: 8, value: Number.POSITIVE_INFINITY });
    assert.equal(badNan.valid, false);

    const badType = validateMainToWorkerMessage({ ...hdr, type: 'DELETE_WORLD' });
    assert.equal(badType.valid, false);
  });
});
