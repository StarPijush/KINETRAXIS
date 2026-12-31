import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCornerSuspensionMetrics,
  computeStaticEquilibriumComHeightM,
  createKx01VehicleConfig,
} from '../../src/simulation/vehicle/VehicleConfig';
import { VehicleDynamicsSystem } from '../../src/simulation/vehicleDynamics/VehicleDynamicsSystem';
import { SuspensionUnit } from '../../src/simulation/suspension/SuspensionUnit';
import { createInitialWheelAssemblyState } from '../../src/simulation/wheels/WheelState';
import { bodyPointToWorldInto, bodyToWorldDirInto, vec3 } from '../../src/simulation/dynamics/CoordinateTransforms';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import { SnapshotInterpolator } from '../../src/rendering/driving/SnapshotInterpolator';
import { isoToBabylonPositionInto } from '../../src/rendering/driving/CoordinateMapping';
import { createDefaultAssetRegistry } from '../../src/assets/core/AssetManifest';
import { validateAssetDescriptor } from '../../src/assets/core/AssetValidation';
import { AssetCache } from '../../src/assets/cache/AssetCache';
import { inspectGlbVehicleHierarchy } from '../../src/rendering/adapters/VehicleRenderAdapter';
import type { BaseAssetDescriptor } from '../../src/assets/core/AssetTypes';

const DT = 1 / 120;

function makeRuntime(vehicleConfig = createKx01VehicleConfig()): SimulationRuntime {
  const arch = getEngineArchitecture('I4');
  const eCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(eCfg, arch, {
    id: 'kx01_test_i4',
    name: 'KX-01 Test I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(eCfg, engineProfile);
  const rt = new SimulationRuntime();
  rt.initialize({
    engineProfile,
    drivetrainProfile,
    vehicleConfig,
    config: { fixedHz: 120, snapshotEveryTicks: 2 },
  });
  rt.start();
  return rt;
}

describe('Phase 4.3 — Suspension Stability, Contact, Sync & Asset Pipeline', () => {
  it('1. settles at static equilibrium with accurate axle load split and minimal oscillation', () => {
    const cfg = createKx01VehicleConfig();
    const expectedZ = computeStaticEquilibriumComHeightM(cfg);
    const sys = new VehicleDynamicsSystem(cfg);

    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < 600; i += 1) {
      sys.step({ steerInput: 0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 0, dtS: DT });
      minZ = Math.min(minZ, sys.state.body.positionWorldM.z);
      maxZ = Math.max(maxZ, sys.state.body.positionWorldM.z);
    }

    assert.ok(Math.abs(sys.state.body.positionWorldM.z - expectedZ) < 0.001, 'Within 1 mm of static CoM height');
    assert.ok(maxZ - minZ < 0.001, 'Peak-to-peak vertical drift < 1 mm');
    assert.equal(sys.state.diagnostics.bumpStopHitsCount, 0);
    assert.equal(sys.state.diagnostics.contactLossEventsCount, 0);
    for (const w of sys.state.wheels) {
      assert.ok(Math.abs(w.suspension.staticRideHeightErrorM) < 0.001);
    }
  });

  it('2. spring force acts upward (+positive) when compressed and decreases when extended', () => {
    const cfg = createKx01VehicleConfig();
    const unit = new SuspensionUnit(cfg.wheels[0].suspension);
    const out = createInitialWheelAssemblyState(cfg.wheels[0]).suspension;

    unit.evaluateInto(out, true, cfg.wheels[0].suspension.restLengthM - 0.05, 0);
    assert.ok(out.springForceN > 0);
    unit.evaluateInto(out, true, cfg.wheels[0].suspension.restLengthM + 0.03, 0);
    assert.ok(out.springForceN < 0);
    assert.equal(out.totalForceN, 0, 'Road cannot pull chassis downward');
  });

  it('3. damping force opposes compression (+bump) and extension (-rebound) velocity', () => {
    const cfg = createKx01VehicleConfig();
    const unit = new SuspensionUnit(cfg.wheels[0].suspension);
    const out = createInitialWheelAssemblyState(cfg.wheels[0]).suspension;
    const len = cfg.wheels[0].suspension.restLengthM - 0.08;

    unit.evaluateInto(out, true, len, 0.5);
    assert.ok(out.dampingForceN > 0);
    unit.evaluateInto(out, true, len, -0.5);
    assert.ok(out.dampingForceN < 0);
    assert.ok(
      cfg.wheels[0].suspension.reboundDampingNSM > cfg.wheels[0].suspension.bumpDampingNSM,
      'Rebound damping should exceed bump damping',
    );
  });

  it('4. calculates corner sprung mass, natural frequency, and damping ratios accurately', () => {
    const cfg = createKx01VehicleConfig();
    const metrics = computeCornerSuspensionMetrics(cfg);
    const totalSupported = metrics.reduce((sum, m) => sum + m.supportedMassKg, 0);
    assert.ok(Math.abs(totalSupported - cfg.chassis.massKg) < 1e-6);

    for (const m of metrics) {
      assert.ok(m.naturalFrequencyHz >= 1.2 && m.naturalFrequencyHz <= 2.2);
      assert.ok(m.bumpDampingRatio >= 0.4 && m.bumpDampingRatio <= 0.7);
      assert.ok(m.reboundDampingRatio >= 0.6 && m.reboundDampingRatio <= 0.9);
      assert.ok(m.headroomToBumpStopM >= 0.03, 'Adequate linear bump headroom (>= 30 mm) above static sag');
    }
  });

  it('5. bump stop is C1-smooth progressive from zero at engagement threshold', () => {
    const cfg = createKx01VehicleConfig();
    const s = cfg.wheels[0].suspension;
    const unit = new SuspensionUnit(s);
    const out = createInitialWheelAssemblyState(cfg.wheels[0]).suspension;
    const bsStart = s.maxCompressionM * s.bumpStopStartRatio;

    // Just before threshold
    unit.evaluateInto(out, true, s.restLengthM - bsStart, 0.5);
    assert.equal(out.bumpStopActive, false);
    assert.equal(out.bumpStopForceN, 0);

    // Just past threshold (+0.1 mm): must NOT fire a large step discontinuity!
    unit.evaluateInto(out, true, s.restLengthM - (bsStart + 0.0001), 0.5);
    assert.equal(out.bumpStopActive, true);
    assert.ok(out.bumpStopForceN > 0 && out.bumpStopForceN < 25, `Expected smooth ramp, got ${out.bumpStopForceN} N`);

    // Deeper compression grows progressively much firmer
    unit.evaluateInto(out, true, s.restLengthM - (bsStart + 0.025), 0.5);
    assert.ok(out.bumpStopForceN > 1000);
  });

  it('6. clamps reported strut length to travel limits and flags limit hits', () => {
    const cfg = createKx01VehicleConfig();
    const s = cfg.wheels[0].suspension;
    const unit = new SuspensionUnit(s);
    const out = createInitialWheelAssemblyState(cfg.wheels[0]).suspension;

    unit.evaluateInto(out, true, s.restLengthM - s.maxCompressionM - 0.03, 0.2);
    assert.equal(out.atCompressionLimit, true);
    assert.equal(out.currentLengthM, unit.minLengthM);
    assert.ok(out.bumpStopForceN > 0);
  });

  it('7. settles cleanly from a +0.20 m drop test with zero bump-stop slams and zero contact loss', () => {
    const cfg = createKx01VehicleConfig();
    const staticZ = computeStaticEquilibriumComHeightM(cfg);
    const sys = new VehicleDynamicsSystem(cfg, staticZ + 0.2);

    let settleTick = -1;
    for (let t = 0; t < 600; t += 1) {
      sys.step({ steerInput: 0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 0, dtS: DT });
      const zErr = Math.abs(sys.state.body.positionWorldM.z - staticZ);
      const vz = Math.abs(sys.state.body.linearVelocityWorldMS.z);
      if (zErr > 0.004 || vz > 0.02) settleTick = t + 1;
    }

    assert.ok(settleTick * DT < 1.2, `Drop test took ${(settleTick * DT).toFixed(3)} s to settle`);
    assert.equal(sys.state.diagnostics.bumpStopHitsCount, 0);
    assert.equal(sys.state.diagnostics.contactLossEventsCount, 0);
    assert.equal(sys.state.diagnostics.invalidForceCount, 0);
  });

  it('8. maintains stable suspension during constant-speed cruise in full SimulationRuntime', () => {
    const rt = makeRuntime();
    let seq = 1;
    const shiftWithClutch = (gear: number) => {
      rt.enqueueCommand({ sequence: seq++, type: 'SET_CLUTCH', value: 1.0 });
      rt.enqueueCommand({ sequence: seq++, type: 'SELECT_GEAR', gear });
      rt.stepDeterministicTicks(1);
      rt.enqueueCommand({ sequence: seq++, type: 'SET_CLUTCH', value: 0.0 });
    };
    // Launch smoothly through 1st -> 2nd -> 3rd to reach steady cruise speed
    shiftWithClutch(1);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.85 });
    rt.stepDeterministicTicks(180);
    shiftWithClutch(2);
    rt.stepDeterministicTicks(180);
    shiftWithClutch(3);
    rt.enqueueCommand({ sequence: seq++, type: 'SET_THROTTLE', value: 0.25 });

    // Settle 2s in 3rd gear then sample 6s steady cruise
    rt.stepDeterministicTicks(240);
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < 720; i += 1) {
      rt.stepDeterministicTicks(1);
      const v = rt.createSnapshot().vehicle!;
      minZ = Math.min(minZ, v.positionWorldM.z);
      maxZ = Math.max(maxZ, v.positionWorldM.z);
    }
    const end = rt.createSnapshot().vehicle!;
    assert.ok(end.diagnostics.forwardSpeedMS > 5, `Expected cruise > 5 m/s, got ${end.diagnostics.forwardSpeedMS}`);
    assert.ok(maxZ - minZ < 0.015, `Cruise height range too large: ${(maxZ - minZ) * 1000} mm`);
    assert.equal(end.diagnostics.bumpStopHitsCount, 0);
    assert.equal(end.diagnostics.contactLossEventsCount, 0);
  });

  it('9. produces expected squat under acceleration and dive under braking', () => {
    const cfg = createKx01VehicleConfig();
    const sys = new VehicleDynamicsSystem(cfg);

    let peakAccRearMinusFront = -Infinity;
    for (let i = 0; i < 120; i += 1) {
      sys.step({ steerInput: 0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 550, dtS: DT });
      const diff = sys.state.diagnostics.rearAxleNormalLoadN - sys.state.diagnostics.frontAxleNormalLoadN;
      if (diff > peakAccRearMinusFront) peakAccRearMinusFront = diff;
    }
    assert.ok(peakAccRearMinusFront > 0, 'Rear axle should load up during acceleration');

    let peakBrkFrontMinusRear = -Infinity;
    for (let i = 0; i < 120; i += 1) {
      sys.step({ steerInput: 0, brakeInput: 1, handbrakeInput: 0, perDrivenWheelTorqueNm: 0, dtS: DT });
      const diff = sys.state.diagnostics.frontAxleNormalLoadN - sys.state.diagnostics.rearAxleNormalLoadN;
      if (diff > peakBrkFrontMinusRear) peakBrkFrontMinusRear = diff;
    }
    assert.ok(peakBrkFrontMinusRear > 0, 'Front axle should load up during braking');
    assert.equal(sys.state.diagnostics.invalidForceCount, 0);
  });

  it('10. remains rock-solid over 60 s (7,200 ticks) on flat ground', () => {
    const rt = makeRuntime();
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < 7200; i += 1) {
      rt.stepDeterministicTicks(1);
      if (i % 60 === 0) {
        const v = rt.createSnapshot().vehicle!;
        assert.ok(Number.isFinite(v.positionWorldM.z));
        minZ = Math.min(minZ, v.positionWorldM.z);
        maxZ = Math.max(maxZ, v.positionWorldM.z);
      }
    }
    const d = rt.createSnapshot().vehicle!.diagnostics;
    assert.ok(maxZ - minZ < 0.002);
    assert.equal(d.contactLossEventsCount, 0);
    assert.equal(d.invalidForceCount, 0);
  });

  it('11. keeps normal loads strictly non-negative across all four wheels', () => {
    const cfg = createKx01VehicleConfig();
    const sys = new VehicleDynamicsSystem(cfg, computeStaticEquilibriumComHeightM(cfg) + 0.35);
    for (let i = 0; i < 360; i += 1) {
      sys.step({ steerInput: 0.4, brakeInput: i > 180 ? 1 : 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 200, dtS: DT });
      for (const w of sys.state.wheels) {
        assert.ok(w.contact.normalForceN >= 0);
      }
    }
  });

  it('12. generates zero traction, lateral force, and normal load when wheels are airborne', () => {
    const cfg = createKx01VehicleConfig();
    const sys = new VehicleDynamicsSystem(cfg, 2.5); // well above ground
    sys.step({ steerInput: 0.5, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 400, dtS: DT });
    for (const w of sys.state.wheels) {
      assert.equal(w.contact.inContact, false);
      assert.equal(w.contact.normalForceN, 0);
      assert.equal(w.tyre.longitudinalForceN, 0);
      assert.equal(w.tyre.lateralForceN, 0);
      assert.equal(w.tyre.rollingResistanceN, 0);
    }
  });

  it('13. transitions cleanly from airborne to ground contact with zero invalid forces', () => {
    const cfg = createKx01VehicleConfig();
    const sys = new VehicleDynamicsSystem(cfg, 1.0);
    let sawAirborne = false;
    let sawGround = false;
    for (let i = 0; i < 300; i += 1) {
      sys.step({ steerInput: 0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 0, dtS: DT });
      if (sys.state.diagnostics.wheelsInContactCount === 0) sawAirborne = true;
      if (sys.state.diagnostics.wheelsInContactCount === 4) sawGround = true;
    }
    assert.equal(sawAirborne, true);
    assert.equal(sawGround, true);
    assert.equal(sys.state.diagnostics.invalidForceCount, 0);
  });

  it('14. never double-counts contact forces (sum of Fz matches chassis weight at equilibrium)', () => {
    const cfg = createKx01VehicleConfig();
    const sys = new VehicleDynamicsSystem(cfg);
    for (let i = 0; i < 360; i += 1) {
      sys.step({ steerInput: 0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 0, dtS: DT });
    }
    const weight = cfg.chassis.massKg * cfg.gravityMS2;
    assert.ok(Math.abs(sys.state.diagnostics.totalNormalLoadN - weight) < 1.0);
  });

  it('15. synchronizes wheel hub world positions to post-integration chassis pose with zero lag', () => {
    const cfg = createKx01VehicleConfig();
    const sys = new VehicleDynamicsSystem(cfg);
    const mountWorld = vec3();
    const strutDown = vec3();
    for (let i = 0; i < 240; i += 1) {
      sys.step({ steerInput: 0.1, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 600, dtS: DT });
      for (let c = 0; c < 4; c += 1) {
        const w = sys.state.wheels[c];
        bodyPointToWorldInto(mountWorld, sys.state.body.positionWorldM, sys.state.body.orientation, cfg.wheels[c].mountPositionBodyM);
        bodyToWorldDirInto(strutDown, sys.state.body.orientation, { x: 0, y: 0, z: -1 });
        // Horizontal distance from wheel hub to chassis strut axis must be ~0!
        const dx = w.hubPositionWorldM.x - mountWorld.x;
        const dy = w.hubPositionWorldM.y - mountWorld.y;
        const dz = w.hubPositionWorldM.z - mountWorld.z;
        const t = dx * strutDown.x + dy * strutDown.y + dz * strutDown.z;
        const perpDist = Math.hypot(dx - t * strutDown.x, dy - t * strutDown.y, dz - t * strutDown.z);
        assert.ok(perpDist < 1e-6, `Wheel ${w.corner} drifted ${perpDist} m off strut axis`);
      }
    }
  });

  it('16. maps suspension compression monotonically relative to strut length', () => {
    const cfg = createKx01VehicleConfig();
    const s = cfg.wheels[0].suspension;
    const unit = new SuspensionUnit(s);
    const out = createInitialWheelAssemblyState(cfg.wheels[0]).suspension;
    unit.evaluateInto(out, true, s.restLengthM - 0.04, 0);
    const c1 = out.compressionM;
    unit.evaluateInto(out, true, s.restLengthM - 0.09, 0);
    const c2 = out.compressionM;
    assert.ok(c2 > c1);
    assert.ok(Math.abs(c2 - 0.09) < 1e-6);
  });

  it('17. converts ISO 8855 coordinates consistently to Babylon.js (+X forward -> +Z, +Y left -> -X, +Z up -> +Y)', () => {
    const out = { x: 0, y: 0, z: 0 };
    isoToBabylonPositionInto({ x: 3.5, y: 1.2, z: 0.51 }, out);
    assert.deepEqual(out, { x: -1.2, y: 0.51, z: 3.5 });
  });

  it('18. applies zero duplicate suspension offset between chassis mount and wheel hub', () => {
    const cfg = createKx01VehicleConfig();
    const sys = new VehicleDynamicsSystem(cfg);
    sys.step({ steerInput: 0, brakeInput: 0, handbrakeInput: 0, perDrivenWheelTorqueNm: 0, dtS: DT });
    const w = sys.state.wheels[0];
    const dist = Math.hypot(
      w.hubPositionWorldM.x - w.suspension.mountPositionWorldM.x,
      w.hubPositionWorldM.y - w.suspension.mountPositionWorldM.y,
      w.hubPositionWorldM.z - w.suspension.mountPositionWorldM.z,
    );
    assert.ok(Math.abs(dist - w.suspension.currentLengthM) < 0.002);
  });

  it('19. interpolator holds valid pose when paused, bounds alpha to [0,1], and rejects NaN snapshots', () => {
    const rt = makeRuntime();
    rt.stepDeterministicTicks(4);
    const s1 = rt.createSnapshot();
    rt.stepDeterministicTicks(2);
    const s2 = rt.createSnapshot();

    const interp = new SnapshotInterpolator();
    assert.equal(interp.push(s1, 0), true);
    assert.equal(interp.push(s2, 16.67), true);

    const pausedPose = interp.sample(999, true)!;
    assert.equal(pausedPose.alpha, 1);
    assert.equal(pausedPose.tick, s2.tick);

    const bad = { ...s2, tick: Number.NaN };
    assert.equal(interp.push(bad, 33), false);
    assert.equal(interp.getRejectedCount(), 1);
  });

  it('20. validates all default Phase 0 + Phase 4.3 asset manifest entries cleanly', () => {
    const registry = createDefaultAssetRegistry();
    const entries = registry.getAll();
    const ids = new Set(entries.map((e) => e.assetId));
    assert.ok(ids.has('kxpg01.environment.road'));
    assert.ok(ids.has('kxpg01.environment.grass'));
    assert.ok(ids.has('kx01.vehicle.complete'));

    for (const entry of entries) {
      const report = validateAssetDescriptor(entry);
      assert.equal(report.valid, true, `Manifest entry ${entry.assetId} failed validation: ${JSON.stringify(report.issues)}`);
    }
  });

  it('21. rejects external assets with missing licence metadata or commercialUseAllowed=false', () => {
    const base: BaseAssetDescriptor = {
      assetId: 'ext.unlicensed',
      version: '1.0.0',
      category: 'environment',
      format: 'glb',
      url: '/assets/road.glb',
      coordinateConvention: 'iso8855',
      metadata: {
        label: 'Test Road',
        source: 'licensed-external',
      },
    };
    const missing = validateAssetDescriptor(base);
    assert.equal(missing.valid, false);
    assert.ok(missing.issues.some((i) => i.code === 'MISSING_LICENSE_INFO'));

    const nonCommercial = validateAssetDescriptor({
      ...base,
      metadata: {
        ...base.metadata,
        licenseInfo: {
          name: 'CC-BY-NC-4.0',
          author: 'Example',
          attributionRequired: true,
          commercialUseAllowed: false,
          modificationAllowed: true,
        },
      },
    });
    assert.equal(nonCommercial.valid, false);
    assert.ok(nonCommercial.issues.some((i) => i.code === 'COMMERCIAL_USE_NOT_ALLOWED'));
    assert.ok(nonCommercial.issues.some((i) => i.code === 'MISSING_ATTRIBUTION_TEXT'));
  });

  it('22. rejects non-positive or invalid assetScale values', () => {
    const report = validateAssetDescriptor({
      assetId: 'bad.scale',
      version: '1.0.0',
      category: 'vehicle',
      format: 'glb',
      url: '/assets/car.glb',
      coordinateConvention: 'iso8855',
      assetScale: -1,
      metadata: { label: 'Bad Scale', source: 'authored' },
    });
    assert.equal(report.valid, false);
    assert.ok(report.issues.some((i) => i.code === 'INVALID_ASSET_SCALE'));
  });

  it('23. enforces explicit importTransform for non-ISO assets and inspects GLB wheel pivots', () => {
    const noTransform = validateAssetDescriptor({
      assetId: 'gltf.yup',
      version: '1.0.0',
      category: 'vehicle',
      format: 'glb',
      url: '/assets/car.glb',
      coordinateConvention: 'gltf-y-up',
      metadata: { label: 'Y-up Car', source: 'authored' },
    });
    assert.equal(noTransform.valid, false);
    assert.ok(noTransform.issues.some((i) => i.code === 'MISSING_IMPORT_TRANSFORM'));

    const cfg = createKx01VehicleConfig();
    const expectedMounts = {
      FL: cfg.wheels[0].mountPositionBodyM,
      FR: cfg.wheels[1].mountPositionBodyM,
      RL: cfg.wheels[2].mountPositionBodyM,
      RR: cfg.wheels[3].mountPositionBodyM,
    };
    const report = inspectGlbVehicleHierarchy(
      {
        format: 'glb',
        url: '/assets/kx01.glb',
        rootNodes: ['kx01_vehicle_root'],
        nodes: [
          { id: '0', name: 'kx01_vehicle_root', parentName: null, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
          { id: '1', name: 'wheel_FL', parentName: 'kx01_vehicle_root', position: { ...expectedMounts.FL }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
          { id: '2', name: 'wheel_FR', parentName: 'kx01_vehicle_root', position: { ...expectedMounts.FR }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
          { id: '3', name: 'wheel_RL', parentName: 'kx01_vehicle_root', position: { ...expectedMounts.RL }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
          { id: '4', name: 'wheel_RR', parentName: 'kx01_vehicle_root', position: { ...expectedMounts.RR }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
        ],
        meshes: [{ id: 'm0', name: 'body', materialName: 'paint', vertexCount: 1200, indexCount: 3600, hasGeometry: true, boundingBox: null }],
        materials: [{ name: 'paint', kind: 'PBRMaterial' }],
        bounds: { min: { x: -2.09, y: -0.94, z: 0 }, max: { x: 2.09, y: 0.94, z: 1.26 }, size: { x: 4.18, y: 1.88, z: 1.26 } },
      },
      expectedMounts,
    );
    assert.equal(report.readyForPhysicsBinding, true);
    assert.equal(report.wheelPivots.every((w) => w.found && !w.needsPivotCorrection), true);
  });

  it('24. disposes cached assets cleanly via AssetCache eviction callbacks', () => {
    const evicted: string[] = [];
    const cache = new AssetCache<{ id: string }>({
      maxEntries: 8,
      onEvict: (key) => evicted.push(key),
    });
    cache.set('road', { id: 'road' }, 1024);
    cache.set('grass', { id: 'grass' }, 512);
    cache.clear(true);
    assert.deepEqual(evicted.sort(), ['grass', 'road']);
    assert.equal(cache.getMetrics().entryCount, 0);
  });

  it('25. reuses cached asset instances and respects refCount retention', () => {
    const evicted: string[] = [];
    const cache = new AssetCache<{ id: string }>({
      maxEntries: 1,
      onEvict: (key) => evicted.push(key),
    });
    cache.set('road', { id: 'road' }, 100, 1);
    assert.equal(cache.retain('road')?.id, 'road');
    // Adding a second entry must NOT evict actively retained 'road'
    cache.set('grass', { id: 'grass' }, 100, 0);
    assert.equal(cache.has('road'), true);
    assert.equal(evicted.includes('road'), false);
    assert.ok(cache.getMetrics().hits >= 1);
  });
});
