import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import {
  CollisionWorld,
  SimulationRuntime,
  VehicleDamageSystem,
  createKx01VehicleConfig,
  vec3,
} from '../../src/simulation/index';

const DT = 1 / 120;

function stats(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  const p = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  return {
    median: p(0.5),
    p95: p(0.95),
    max: s[s.length - 1],
    min: s[0],
  };
}

function makeFixtures() {
  const arch = getEngineArchitecture('I4');
  const engineCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engineCfg, arch, {
    id: 'p55_i4',
    name: 'P5.5 Validation I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engineCfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();
  return { engineProfile, drivetrainProfile, vehicleConfig };
}

describe('Phase 5.5.5 — Detached Wheel Physics Transfer & Inertia', () => {
  it('transfers exact wheel radius, width, steered world spin angular velocity, and principal wheel inertia', () => {
    const vCfg = createKx01VehicleConfig();
    const world = new CollisionWorld();
    const sys = new VehicleDamageSystem('hybrid_test');
    const pose = {
      positionWorldM: { x: 0, y: 0, z: 0.51 },
      orientation: { x: 0, y: 0, z: 0, w: 1 },
      linearVelocityWorldMS: { x: 18, y: 0, z: 0 },
      angularVelocityWorldRadS: { x: 0, y: 0, z: 0.1 },
    };
    const omegaSpin = 56.8; // ~18 m/s / 0.317 m
    const steerAngle = 0.25;

    sys.applyComponentDamage({ componentId: 'susp_arm_fl', damageType: 'impact', severity: 1.25, tick: 5, simTimeS: 5 * DT });
    const released = sys.propagation.processDetachments(sys.manager, pose, 5, 5 * DT, world, [
      {
        corner: 'FL',
        radiusM: vCfg.wheels[0].radiusM,
        widthM: vCfg.wheels[0].widthM,
        rotationalInertiaKgM2: vCfg.wheels[0].rotationalInertiaKgM2,
        angularVelocityRadS: omegaSpin,
        steerAngleRad: steerAngle,
      },
    ]);
    assert.equal(released, 1);

    const rec = sys.propagation.getDetachedBodies()[0];
    assert.equal(rec.radiusM, vCfg.wheels[0].radiusM);
    assert.equal(rec.widthM, vCfg.wheels[0].widthM);
    assert.equal(rec.rotationalInertiaKgM2, vCfg.wheels[0].rotationalInertiaKgM2);
    assert.equal(rec.collisionProxyType, 'sphere_with_wheel_inertia');

    // Expected steered spin axis rotated around +Z: (-sin(steer), cos(steer), 0) * omegaSpin
    const expectedWx = -Math.sin(steerAngle) * omegaSpin;
    const expectedWy = Math.cos(steerAngle) * omegaSpin;
    assert.ok(Math.abs(rec.angularVelocityWorldRadS!.x - expectedWx) < 1e-6);
    assert.ok(Math.abs(rec.angularVelocityWorldRadS!.y - expectedWy) < 1e-6);

    const body = world.getBody('detached_wheel_assembly_fl')!;
    assert.ok(body);
    assert.ok(Math.abs(body.bodyInverseInertia.m11 - 1 / vCfg.wheels[0].rotationalInertiaKgM2) < 1e-9);
    assert.ok(Math.abs(body.bodyInverseInertia.m00 - 1 / (0.6 * vCfg.wheels[0].rotationalInertiaKgM2)) < 1e-9);

    // Step detached body with CollisionWorld kinematic integration
    const x0 = body.positionWorldM.x;
    sys.propagation.stepDetachedBodies(DT, vCfg.gravityMS2, world, true);
    assert.ok(body.positionWorldM.x > x0, 'Detached wheel must advance forward after release');
    assert.ok(body.linearVelocityWorldMS.z < 0.35, 'Gravity must accelerate detached wheel downward');

    sys.resetAll(undefined, world);
    assert.equal(world.getBody('detached_wheel_assembly_fl'), undefined);
    assert.equal(sys.propagation.getDetachedBodies().length, 0);
  });
});

describe('Phase 5.5.6 — Full SimulationRuntime Integration & Mode Safety', () => {
  it('keeps default production rigid_body mode completely untouched with zero structural/damage overhead', () => {
    const f = makeFixtures();
    const rtA = new SimulationRuntime(() => 0);
    const rtB = new SimulationRuntime(() => 0);
    rtA.initialize(f);
    rtB.initialize({ ...f, config: { simulationMode: 'rigid_body', enableExperimentalDamage: false } });

    assert.equal(rtA.getWorld()?.structuralSolver, null);
    assert.equal(rtA.getWorld()?.damageSystem, null);
    assert.equal(rtB.getWorld()?.structuralSolver, null);
    assert.equal(rtB.getWorld()?.damageSystem, null);

    rtA.stepDeterministicTicks(60);
    rtB.stepDeterministicTicks(60);

    const snapA = rtA.createSnapshot();
    const snapB = rtB.createSnapshot();
    assert.equal(snapA.structural, undefined);
    assert.equal(snapA.damage, undefined);
    assert.deepEqual(snapA.vehicle?.positionWorldM, snapB.vehicle?.positionWorldM);
    assert.deepEqual(snapA.vehicle?.linearVelocityWorldMS, snapB.vehicle?.linearVelocityWorldMS);
  });

  it('executes full collision -> structural -> damage -> modifier -> snapshot -> pause/resume -> slow-mo -> reset -> replay in hybrid_test mode', () => {
    const makeHybridRuntime = () => {
      const f = makeFixtures();
      const colWorld = new CollisionWorld();
      colWorld.addStaticBox('wall_ahead', vec3(4.5, 0, 1.0), vec3(0.5, 4.0, 1.0));
      const rt = new SimulationRuntime(() => 0);
      rt.initialize({
        ...f,
        collisionWorld: colWorld,
        config: { simulationMode: 'hybrid_test', enableExperimentalDamage: true },
      });
      return rt;
    };

    const runTrajectory = () => {
      const rt = makeHybridRuntime();
      const w = rt.getWorld()!;
      assert.ok(w.structuralSolver && w.damageSystem && w.structuralBridge);

      rt.start();
      // Give vehicle forward velocity toward concrete wall ahead at x = 4.5 m
      w.vehicle!.state.body.linearVelocityWorldMS.x = 18;
      rt.stepDeterministicTicks(20);

      // Pause & verify zero tick/state drift while paused
      rt.pause();
      const tickAtPause = rt.getCurrentTick();
      const pausedAdvance = rt.advanceFrame(0.05);
      assert.equal(pausedAdvance.stepsExecuted, 0);
      assert.equal(rt.getCurrentTick(), tickAtPause);

      // Resume & test slow-motion scheduling (0.25x speed)
      rt.resume();
      rt.setSimulationSpeed(0.25);
      const slowReport = rt.advanceFrame(0.08); // 0.02s effective = 2 ticks @ 120 Hz
      assert.equal(slowReport.stepsExecuted, 2);
      rt.setSimulationSpeed(1.0);

      // Continue until after wall impact completes
      rt.stepDeterministicTicks(40);
      const snap = rt.createSnapshot();
      assert.ok(snap.structural, 'Expected structural snapshot in hybrid_test mode');
      assert.ok(snap.damage, 'Expected damage snapshot in hybrid_test mode');
      assert.ok(snap.damage.diagnostics.damageEventCount > 0, 'Expected real obstacle impact damage through SimulationRuntime');
      assert.ok(w.structuralSolver.getDiagnostics().maxNodeDisplacementM > 0, 'Expected real structural deformation from collision impulse');

      // Test reset recovery
      const result = {
        pos: { ...snap.vehicle!.positionWorldM },
        damageEvents: snap.damage.diagnostics.damageEventCount,
        damageComponents: snap.damage.components,
        maxDisp: w.structuralSolver.getDiagnostics().maxNodeDisplacementM,
      };
      rt.reset();
      const resetSnap = rt.createSnapshot();
      assert.equal(resetSnap.damage?.diagnostics.damageEventCount, 0);
      assert.equal(resetSnap.damage?.diagnostics.failedCount, 0);
      assert.equal(w.structuralSolver.getDiagnostics().maxNodeDisplacementM, 0);
      return result;
    };

    const r1 = runTrajectory();
    const r2 = runTrajectory();
    assert.deepEqual(r1.pos, r2.pos);
    assert.equal(r1.damageEvents, r2.damageEvents);
    assert.deepEqual(r1.damageComponents, r2.damageComponents);
    assert.equal(r1.maxDisp, r2.maxDisp);
  });
});

describe('Phase 5.5.7 — Honest Full-Pipeline Performance Benchmarks (median / p95 / max)', () => {
  it('measures cold-to-steady timings honestly against the 8.333 ms 120 Hz tick budget', () => {
    const f = makeFixtures();

    // Baseline rigid_body runtime benchmark
    const rtRigid = new SimulationRuntime(() => 0);
    rtRigid.initialize(f);
    rtRigid.start();
    const rigidTicks: number[] = [];
    for (let i = 0; i < 200; i += 1) {
      const t0 = performance.now();
      rtRigid.stepDeterministicTicks(1);
      rigidTicks.push(performance.now() - t0);
    }

    // Full hybrid_test runtime benchmark (with obstacles, structural solver, damage system)
    const colWorld = new CollisionWorld();
    colWorld.setupDefaultObstacleTestRange();
    const rtHybrid = new SimulationRuntime(() => 0);
    rtHybrid.initialize({
      ...f,
      collisionWorld: colWorld,
      config: { simulationMode: 'hybrid_test', enableExperimentalDamage: true },
    });
    rtHybrid.start();
    const hw = rtHybrid.getWorld()!;

    const colT: number[] = [];
    const strT: number[] = [];
    const dmgT: number[] = [];
    const propT: number[] = [];
    const detT: number[] = [];
    const fullCold: number[] = [];
    const fullSteady: number[] = [];

    for (let i = 0; i < 220; i += 1) {
      const t0 = performance.now();
      rtHybrid.stepDeterministicTicks(1);
      const dtMs = performance.now() - t0;
      if (i < 20) {
        fullCold.push(dtMs);
      } else {
        fullSteady.push(dtMs);
        colT.push(hw.collisionWorld.getDiagnostics().totalTimeMs);
        strT.push(hw.structuralSolver!.getDiagnostics().totalStepTimeMs);
        dmgT.push(hw.damageSystem!.getDiagnostics().totalDamageTimeMs);
        propT.push(hw.damageSystem!.getDiagnostics().propagationTimeMs);
        detT.push(hw.damageSystem!.getDiagnostics().attachmentUpdateTimeMs);
      }
    }

    const fmt = (arr: number[]) => {
      const st = stats(arr);
      return `med=${st.median.toFixed(4)}ms p95=${st.p95.toFixed(4)}ms max=${st.max.toFixed(4)}ms`;
    };

    console.log('\n[Phase 5.5.7 Honest Performance Benchmark — 120 Hz Budget = 8.3333 ms]');
    console.log(`  rigid_body_tick (all 200):     ${fmt(rigidTicks)}`);
    console.log(`  hybrid_cold_ticks (0..19):     ${fmt(fullCold)}`);
    console.log(`  hybrid_steady_tick (20..219):  ${fmt(fullSteady)}`);
    console.log(`    ├─ collisionWorld:           ${fmt(colT)}`);
    console.log(`    ├─ structuralSolver:         ${fmt(strT)}`);
    console.log(`    ├─ damageSystem:             ${fmt(dmgT)}`);
    console.log(`    ├─ propagation:              ${fmt(propT)}`);
    console.log(`    └─ detachment/kinematics:    ${fmt(detT)}`);

    assert.ok(stats(rigidTicks).median < 8.333, 'rigid_body median tick exceeded 8.333 ms');
    assert.ok(stats(fullSteady).median < 8.333, 'hybrid_test steady median tick exceeded 8.333 ms');
  });
});
