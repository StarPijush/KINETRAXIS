import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import {
  DamageManager,
  PowertrainSystem,
  StructuralSolver,
  VehicleDamageSystem,
  VehicleForcePipeline,
  buildKX01StructuralChassis,
  createDefaultSimulationConfig,
  createInitialPowertrainState,
  createInitialVehicleState,
  createKx01VehicleConfig,
} from '../../src/simulation/index';

const DT = 1 / 120;

function makeStockPowertrain() {
  const arch = getEngineArchitecture('I4');
  const cfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(cfg, arch, {
    id: 'kx01-dmg-i4',
    name: 'KX-01 I4 Test',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(cfg, engineProfile);
  const simCfg = createDefaultSimulationConfig();
  return {
    pt: new PowertrainSystem(engineProfile, drivetrainProfile, simCfg),
    simCfg,
    engineProfile,
    drivetrainProfile,
  };
}

describe('Phase 5.4.1 — Damage Architecture & Component Condition Model', () => {
  it('registers validated components, rejects duplicates/invalid specs, and enforces monotonic transitions', () => {
    const mgr = new DamageManager();
    mgr.registerComponent({
      id: 'comp_a',
      name: 'Component A',
      category: 'suspension',
      massKg: 5,
      damageThreshold: 0.1,
      failureThreshold: 1.0,
      impulseScaleNS: 5000,
      detachable: true,
      repairable: true,
      structuralRefs: [],
      localPositionM: { x: 1, y: 0.5, z: 0 },
    });

    assert.throws(() =>
      mgr.registerComponent({
        id: 'comp_a',
        name: 'Dup',
        category: 'suspension',
        massKg: 5,
        damageThreshold: 0.1,
        failureThreshold: 1.0,
        impulseScaleNS: 5000,
        detachable: false,
        repairable: true,
        structuralRefs: [],
        localPositionM: { x: 0, y: 0, z: 0 },
      }),
    );
    assert.throws(() =>
      mgr.registerComponent({
        id: 'bad_mass',
        name: 'Bad',
        category: 'suspension',
        massKg: 0,
        damageThreshold: 0.1,
        failureThreshold: 1.0,
        impulseScaleNS: 5000,
        detachable: false,
        repairable: true,
        structuralRefs: [],
        localPositionM: { x: 0, y: 0, z: 0 },
      }),
    );

    const e1 = mgr.applyDamage({
      componentId: 'comp_a',
      damageType: 'impact',
      appliedImpulseNS: 1000,
      severity: 0.2,
      tick: 1,
      simTimeS: DT,
      sourceEventKey: 'hit_1',
    });
    assert.equal(e1?.newCondition, 'worn');

    // Duplicate source key is rejected
    const dup = mgr.applyDamage({
      componentId: 'comp_a',
      damageType: 'impact',
      appliedImpulseNS: 1000,
      severity: 0.5,
      tick: 1,
      simTimeS: DT,
      sourceEventKey: 'hit_1',
    });
    assert.equal(dup, null);

    // Advance to damaged -> critical -> failed
    assert.equal(mgr.applyDamage({ componentId: 'comp_a', damageType: 'impact', appliedImpulseNS: 1500, severity: 0.25, tick: 2, simTimeS: DT * 2 })?.newCondition, 'damaged');
    assert.equal(mgr.applyDamage({ componentId: 'comp_a', damageType: 'impact', appliedImpulseNS: 1500, severity: 0.30, tick: 3, simTimeS: DT * 3 })?.newCondition, 'critical');
    const failEvt = mgr.applyDamage({ componentId: 'comp_a', damageType: 'impact', appliedImpulseNS: 2500, severity: 0.40, tick: 4, simTimeS: DT * 4 });
    assert.equal(failEvt?.newCondition, 'failed');
    assert.ok(failEvt?.failureReason);

    // Repeated failure event prevented
    assert.equal(mgr.applyDamage({ componentId: 'comp_a', damageType: 'impact', appliedImpulseNS: 2500, severity: 0.5, tick: 5, simTimeS: DT * 5 }), null);

    // Repair restores single component cleanly
    assert.equal(mgr.repairComponent('comp_a'), true);
    assert.equal(mgr.getComponent('comp_a')?.condition, 'healthy');
    assert.equal(mgr.getComponent('comp_a')?.damageAccumulation, 0);
  });
});

describe('Phase 5.4.2 — Suspension, Wheel & Tyre Damage Consequences', () => {
  it('alters spring force, damping, collapse, tyre grip/pressure, bearing drag, and detached zero-force behavior', () => {
    const vCfg = createKx01VehicleConfig();
    const pipeHealthy = new VehicleForcePipeline(vCfg);
    const pipeDmg = new VehicleForcePipeline(vCfg);

    // Default rigid_body mode returns undefined modifiers (bit-exact unchanged)
    const dmgSys = new VehicleDamageSystem('rigid_body');
    assert.equal(dmgSys.getActiveModifiers(), undefined);

    dmgSys.setMode('hybrid_test');
    const sBase = createInitialVehicleState(vCfg);
    const sSusp = createInitialVehicleState(vCfg);

    // Asymmetric FL spring + damper failure
    dmgSys.applyComponentDamage({ componentId: 'susp_spring_fl', damageType: 'impact', severity: 1.0, tick: 1, simTimeS: DT });
    dmgSys.applyComponentDamage({ componentId: 'susp_damper_fl', damageType: 'impact', severity: 1.0, tick: 1, simTimeS: DT });
    assert.equal(dmgSys.modifiers.corners[0].suspCollapsed, true);
    assert.ok(dmgSys.modifiers.corners[0].springFactor < 0.3);
    assert.ok(dmgSys.modifiers.corners[0].dampingFactor < 0.2);

    for (let i = 0; i < 60; i += 1) {
      pipeHealthy.execute(sBase, { steerInput: 0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 0, dtS: DT });
      pipeDmg.execute(sSusp, { steerInput: 0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 0, dtS: DT, damageModifiers: dmgSys.getActiveModifiers() });
    }
    assert.ok(Math.abs(sSusp.diagnostics.rollAngleRad - sBase.diagnostics.rollAngleRad) > 1e-3, 'Collapsed FL corner must alter roll attitude');
    assert.ok(sSusp.wheels[0].suspension.springForceN < sBase.wheels[0].suspension.springForceN * 0.3, 'Collapsed FL spring must lose >70% force');
    assert.equal(sSusp.wheels[0].suspension.atCompressionLimit, true, 'Collapsed FL strut must sit at compression limit');

    // Tyre puncture & bearing drag
    dmgSys.resetAll();
    dmgSys.applyComponentDamage({ componentId: 'tyre_rr', damageType: 'puncture', severity: 0.65, tick: 2, simTimeS: DT * 2 });
    dmgSys.applyComponentDamage({ componentId: 'wheel_bearing_rl', damageType: 'impact', severity: 0.85, tick: 2, simTimeS: DT * 2 });
    assert.equal(dmgSys.modifiers.corners[3].tyrePunctured, true);
    assert.ok(dmgSys.modifiers.corners[3].tyrePressureRatio < 0.5);
    assert.ok(dmgSys.modifiers.corners[3].tyreGripFactor < 0.6);
    assert.ok(dmgSys.modifiers.corners[2].bearingDragAddNm > 15);

    // Wheel detachment zeroes road contact and forces
    dmgSys.applyComponentDamage({ componentId: 'wheel_assembly_fr', damageType: 'impact', severity: 1.2, tick: 3, simTimeS: DT * 3 });
    dmgSys.propagation.processDetachments(dmgSys.manager, {
      positionWorldM: sBase.body.positionWorldM,
      orientation: sBase.body.orientation,
      linearVelocityWorldMS: { x: 10, y: 0, z: 0 },
      angularVelocityWorldRadS: { x: 0, y: 0, z: 0 },
    }, 3, DT * 3);
    dmgSys.recomputeModifiers();
    assert.equal(dmgSys.modifiers.corners[1].wheelDetached, true);
    const sDet = createInitialVehicleState(vCfg);
    pipeDmg.execute(sDet, { steerInput: 0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 0, dtS: DT, damageModifiers: dmgSys.getActiveModifiers() });
    assert.equal(sDet.wheels[1].contact.inContact, false);
    assert.equal(sDet.wheels[1].contact.normalForceN, 0);
    assert.equal(sDet.wheels[1].suspension.totalForceN, 0);

    // Full reset restores healthy behavior
    dmgSys.resetAll();
    assert.equal(dmgSys.modifiers.corners[1].wheelDetached, false);
    assert.equal(dmgSys.modifiers.corners[0].suspCollapsed, false);
    assert.equal(dmgSys.modifiers.corners[3].tyrePunctured, false);
  });
});

describe('Phase 5.4.3 — Steering & Chassis Structural Damage Coupling', () => {
  it('reduces steering authority, adds offset, fails steering, and syncs directly from Phase 5.3 structural state', () => {
    const vCfg = createKx01VehicleConfig();
    const pipe = new VehicleForcePipeline(vCfg);
    const dmgSys = new VehicleDamageSystem('hybrid_test');

    // Damaged steering linkage -> reduced authority + alignment offset
    dmgSys.applyComponentDamage({ componentId: 'steer_rack', damageType: 'impact', severity: 0.65, tick: 1, simTimeS: DT, impactLocationLocalM: { x: 1.32, y: 0.4, z: -0.08 } });
    assert.ok(dmgSys.modifiers.steerAuthorityFactor < 0.8);
    assert.ok(Math.abs(dmgSys.modifiers.steerOffsetRad) > 0.01);

    const sStraight = createInitialVehicleState(vCfg);
    for (let i = 0; i < 40; i += 1) {
      pipe.execute(sStraight, { steerInput: 0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 0, dtS: DT, damageModifiers: dmgSys.getActiveModifiers() });
    }
    assert.ok(Math.abs(sStraight.steering.centerAngleRad) > 0.01, 'Steering offset must pull road wheels even at zero input');

    // Failed rack disables steering updates cleanly
    dmgSys.applyComponentDamage({ componentId: 'steer_rack', damageType: 'impact', severity: 0.6, tick: 2, simTimeS: DT * 2 });
    assert.equal(dmgSys.modifiers.steerFailed, true);
    const lockedAngle = sStraight.steering.centerAngleRad;
    pipe.execute(sStraight, { steerInput: 1.0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 0, dtS: DT, damageModifiers: dmgSys.getActiveModifiers() });
    assert.equal(sStraight.steering.centerAngleRad, lockedAngle);

    // Sync from real Phase 5.3 StructuralSolver fractures
    dmgSys.resetAll();
    const chassis = buildKX01StructuralChassis({ pinAxleMounts: true });
    const solver = new StructuralSolver(
      chassis.graph,
      { substeps: 2, constraintIterations: 10, enablePlasticity: true, enableBeamBreaking: true },
      true,
      { bendingConstraints: chassis.bendingConstraints, torsionConstraints: chassis.torsionConstraints, mountMappings: chassis.mountMappings },
    );
    for (let i = 0; i < 45; i += 1) {
      if (solver.getDiagnostics().brokenBeamCount === 0) {
        for (const n of chassis.regionNodes.frontBumper) solver.addNodeForce(n, { x: -350_000, y: 0, z: 0 });
      }
      solver.step(DT);
    }
    assert.ok(solver.getDiagnostics().brokenBeamCount > 0);
    const synced = dmgSys.syncFromStructuralSolver(solver, 45, 45 * DT);
    assert.ok(synced > 0, 'Structural fractures must propagate directly into VehicleDamageSystem');
    assert.ok(dmgSys.getDiagnostics().damageEventCount > 0);
  });
});

describe('Phase 5.4.4 — Engine & Drivetrain Damage Integration', () => {
  it('applies engine torque loss, lubrication shutdown, clutch/gearbox/diff/driveshaft failures to PowertrainSystem', () => {
    const { pt, simCfg, engineProfile, drivetrainProfile } = makeStockPowertrain();
    const dmgSys = new VehicleDamageSystem('hybrid_test');

    const runOne = (useDmg: boolean) => {
      const st = createInitialPowertrainState(engineProfile, drivetrainProfile);
      st.engine.status = 'RUNNING';
      st.engine.rpm = 3500;
      st.engine.angularVelocityRadS = (3500 * Math.PI * 2) / 60;
      st.gearbox.selectedGear = 2;
      st.gearbox.activeRatio = drivetrainProfile.gearbox.forwardRatios[1];
      st.controls.requestedGear = 2;
      st.controls.throttle = 0.85;
      st.controls.clutch = 0;
      return pt.stepPowertrainForVehicle({
        state: st,
        config: simCfg,
        averageDrivenWheelOmegaRadS: 20,
        vehicleMassKg: 1280,
        wheelRadiusM: 0.315,
        wheelInertiaKgM2: 1.15,
        damageModifiers: useDmg ? dmgSys.getActiveModifiers()?.powertrain : undefined,
        dtS: DT,
        tick: 1,
      });
    };

    const base = runOne(false);
    assert.ok(base.perWheelDriveTorqueNm > 50);

    // Partial engine + clutch + gearbox damage lowers delivered wheel torque
    dmgSys.applyComponentDamage({ componentId: 'engine_block', damageType: 'overload', severity: 0.5, tick: 1, simTimeS: DT });
    dmgSys.applyComponentDamage({ componentId: 'clutch', damageType: 'wear', severity: 0.5, tick: 1, simTimeS: DT });
    dmgSys.applyComponentDamage({ componentId: 'gearbox', damageType: 'impact', severity: 0.5, tick: 1, simTimeS: DT });
    const damaged = runOne(true);
    assert.ok(damaged.perWheelDriveTorqueNm < base.perWheelDriveTorqueNm * 0.75);
    assert.equal(dmgSys.modifiers.powertrain.gearboxMaxGear, 4);

    // Driveshaft failure disconnects torque delivery completely
    dmgSys.applyComponentDamage({ componentId: 'driveshaft', damageType: 'impact', severity: 1.1, tick: 2, simTimeS: DT * 2 });
    const brokenShaft = runOne(true);
    assert.equal(brokenShaft.perWheelDriveTorqueNm, 0);
    assert.equal(dmgSys.modifiers.powertrain.drivelineConnected, false);

    // Lubrication failure shuts down engine cleanly
    dmgSys.resetAll();
    dmgSys.applyComponentDamage({ componentId: 'engine_lubrication', damageType: 'lubrication', severity: 1.0, tick: 3, simTimeS: DT * 3 });
    assert.equal(dmgSys.modifiers.powertrain.engineShutdown, true);
    assert.equal(dmgSys.modifiers.powertrain.engineTorqueFactor, 0);
  });
});
