import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import {
  SNAPSHOT_PROTOCOL_ID,
  SNAPSHOT_SCHEMA_VERSION,
  SharedMemoryTransport,
  SimulationRuntime,
  TransferableTransport,
  isSharedArrayBufferTransportAvailable,
} from '../../src/simulation/index';

function makeStockProfiles() {
  const arch = getEngineArchitecture('I4');
  const cfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(cfg, arch, {
    id: 'det-i4',
    name: 'Det I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(cfg, engineProfile);
  return { engineProfile, drivetrainProfile };
}

describe('Phase 2 — Determinism, Snapshots & Numerical Safety', () => {
  it('replays identical command sequences to bit-exact deterministic state', () => {
    const { engineProfile, drivetrainProfile } = makeStockProfiles();
    const runReplay = () => {
      const rt = new SimulationRuntime(() => 0);
      rt.initialize({ engineProfile, drivetrainProfile });
      rt.enqueueCommand({ sequence: 1, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
      rt.enqueueCommand({ sequence: 2, type: 'SET_THROTTLE', value: 0.85, targetTick: 10 });
      rt.enqueueCommand({ sequence: 3, type: 'SET_CLUTCH', value: 0.5, targetTick: 20 });
      rt.enqueueCommand({ sequence: 4, type: 'SET_CLUTCH', value: 0.0, targetTick: 60 });
      rt.enqueueCommand({ sequence: 5, type: 'SELECT_GEAR', gear: 2, targetTick: 180 });
      rt.enqueueCommand({ sequence: 6, type: 'SET_BRAKE', value: 0.4, targetTick: 300 });
      rt.stepDeterministicTicks(360);
      return rt.createSnapshot();
    };

    const a = runReplay();
    const b = runReplay();
    assert.equal(a.protocol, SNAPSHOT_PROTOCOL_ID);
    assert.equal(a.version, SNAPSHOT_SCHEMA_VERSION);
    assert.equal(Object.isFrozen(a), true);
    assert.equal(a.tick, b.tick);
    assert.equal(a.simTimeS, b.simTimeS);
    assert.equal(a.engineRpm, b.engineRpm);
    assert.equal(a.engineTorqueNm, b.engineTorqueNm);
    assert.equal(a.enginePowerWatts, b.enginePowerWatts);
    assert.equal(a.transmissionOutputRpm, b.transmissionOutputRpm);
    assert.equal(a.totalTractiveForceN, b.totalTractiveForceN);
    assert.deepEqual(a.wheelAngularVelocitiesRadS, b.wheelAngularVelocitiesRadS);
    assert.deepEqual(a.wheelTorquesNm, b.wheelTorquesNm);
  });

  it('rejects invalid profiles cleanly and resets back to deterministic initial state', () => {
    const { engineProfile, drivetrainProfile } = makeStockProfiles();
    const rt = new SimulationRuntime();
    const invalidEngine = { ...engineProfile, displacementM3: -1 };
    assert.throws(() => rt.initialize({ engineProfile: invalidEngine, drivetrainProfile }));
    assert.equal(rt.status, 'ERROR');

    rt.initialize({ engineProfile, drivetrainProfile });
    assert.equal(rt.status, 'INITIALIZED');
    rt.enqueueCommand({ sequence: 1, type: 'SET_THROTTLE', value: 1.0, targetTick: 1 });
    rt.stepDeterministicTicks(60);
    assert.ok(rt.getCurrentTick() === 60);

    rt.reset();
    assert.equal(rt.getCurrentTick(), 0);
    assert.equal(rt.status, 'INITIALIZED');
    assert.equal(rt.createSnapshot().engineRpm, engineProfile.idleRpm);
  });

  it('maintains finite numerical outputs under extreme inputs (zero NaN/Infinity)', () => {
    const { engineProfile, drivetrainProfile } = makeStockProfiles();
    const rt = new SimulationRuntime();
    rt.initialize({ engineProfile, drivetrainProfile, config: { enableRevLimiter: false } });
    rt.enqueueCommand({ sequence: 1, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
    rt.enqueueCommand({ sequence: 2, type: 'SET_THROTTLE', value: 99, targetTick: 1 }); // clamped to 1
    rt.enqueueCommand({ sequence: 3, type: 'SET_BRAKE', value: -5, targetTick: 1 }); // clamped to 0
    rt.stepDeterministicTicks(1200); // 10 simulated seconds at 120 Hz
    const snap = rt.createSnapshot();
    assert.ok(Number.isFinite(snap.engineRpm));
    assert.ok(Number.isFinite(snap.engineTorqueNm));
    assert.ok(Number.isFinite(snap.enginePowerWatts));
    assert.ok(Number.isFinite(snap.totalTractiveForceN));
    assert.ok(snap.wheelAngularVelocitiesRadS.every(Number.isFinite));
  });
});

describe('Phase 2 — Snapshot Transports & 120 Hz Benchmark', () => {
  it('packs, unpacks, and recycles Transferable ArrayBuffers with minimal allocations', () => {
    const { engineProfile, drivetrainProfile } = makeStockProfiles();
    const rt = new SimulationRuntime();
    rt.initialize({ engineProfile, drivetrainProfile });
    rt.enqueueCommand({ sequence: 1, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
    rt.enqueueCommand({ sequence: 2, type: 'SET_THROTTLE', value: 0.7, targetTick: 1 });
    rt.stepDeterministicTicks(60);

    const snap = rt.createSnapshot();
    const transport = new TransferableTransport(2);
    const p1 = transport.pack(snap);
    assert.equal(p1.allocatedNew, true);
    const u1 = transport.unpack(p1.frame.buffer);
    assert.equal(u1.tick, snap.tick);
    assert.equal(u1.engineRpm, snap.engineRpm);
    assert.equal(u1.selectedGear, snap.selectedGear);
    assert.equal(u1.totalTractiveForceN, snap.totalTractiveForceN);

    assert.equal(transport.recycle(p1.frame.buffer), true);
    const p2 = transport.pack(snap);
    assert.equal(p2.allocatedNew, false);
    assert.equal(transport.allocationCount, 1);
    assert.equal(transport.reuseCount, 1);
  });

  it('handles optional SharedArrayBuffer seqlock transport safely', () => {
    // Check environment flag never throws
    const available = isSharedArrayBufferTransportAvailable();
    assert.equal(typeof available, 'boolean');

    if (typeof SharedArrayBuffer !== 'undefined') {
      const { engineProfile, drivetrainProfile } = makeStockProfiles();
      const rt = new SimulationRuntime();
      rt.initialize({ engineProfile, drivetrainProfile });
      rt.stepDeterministicTicks(12);
      const snap = rt.createSnapshot();
      const sab = new SharedMemoryTransport();
      sab.publish(snap);
      const read = sab.readLatest();
      assert.ok(read !== null);
      assert.equal(read!.tick, snap.tick);
      assert.equal(read!.engineRpm, snap.engineRpm);
    }
  });

  it('measures real 120 Hz powertrain runtime throughput (12,000 ticks = 100 simulated seconds)', () => {
    const { engineProfile, drivetrainProfile } = makeStockProfiles();
    const rt = new SimulationRuntime();
    rt.initialize({ engineProfile, drivetrainProfile });
    rt.enqueueCommand({ sequence: 1, type: 'SELECT_GEAR', gear: 1, targetTick: 1 });
    rt.enqueueCommand({ sequence: 2, type: 'SET_THROTTLE', value: 0.8, targetTick: 1 });
    rt.enqueueCommand({ sequence: 3, type: 'SELECT_GEAR', gear: 2, targetTick: 240 });
    rt.enqueueCommand({ sequence: 4, type: 'SELECT_GEAR', gear: 3, targetTick: 600 });

    const t0 = performance.now();
    rt.stepDeterministicTicks(12_000);
    const totalMs = performance.now() - t0;
    const diag = rt.getDiagnosticsReport();
    const achievedHz = (12_000 / Math.max(0.001, totalMs)) * 1000;

    console.log(
      `[PHASE2 BENCH] 12,000 ticks in ${totalMs.toFixed(2)} ms | ` +
        `avg=${diag.avgTickDurationMs.toFixed(4)} ms | p95=${diag.p95TickDurationMs.toFixed(4)} ms | ` +
        `max=${diag.maxTickDurationMs.toFixed(4)} ms | achieved=${Math.round(achievedHz).toLocaleString()} Hz | ` +
        `util=${(diag.workerUtilizationRatio * 100).toFixed(3)}%`,
    );

    assert.ok(achievedHz > 120, `Expected >120 Hz throughput, measured ${achievedHz.toFixed(1)} Hz`);
    assert.equal(diag.overloadCount, 0);
  });
});
