import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { GroundPlane } from '../../src/simulation/contact/GroundPlane';
import { createKxpgTerrainField } from '../../src/simulation/contact/TerrainField';
import { VehicleDamageSystem } from '../../src/simulation/damage/VehicleDamageSystem';
import { identityQuat, vec3 } from '../../src/simulation/dynamics/CoordinateTransforms';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import { ROAD_SURFACES, type RoadSurfaceId } from '../../src/simulation/surfaces/RoadSurfaceTypes';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';

describe('Phase 6.2 — Unified Terrain Field & Defect Regressions', () => {
  it('Scenario I & J: GroundPlane delegates height, normal, and surfaceId directly to TerrainField', () => {
    const field = createKxpgTerrainField(0);
    const ground = new GroundPlane({ heightM: 0, frictionCoefficient: 0.95 });
    ground.setTerrainField(field);

    assert.equal(ground.sampleHeightM(50, 0), 0);
    assert.equal(ground.sampleSurfaceAt(50, 0).id, 'dry_asphalt');

    const crestH = ground.sampleHeightM(57.5, 108);
    assert.ok(Math.abs(crestH - 2.4) < 1e-4, `Expected hill crest 2.4 m, got ${crestH}`);

    const normal = { x: 0, y: 0, z: 0 };
    ground.sampleNormalInto(32, 108, normal);
    assert.ok(
      normal.x < -0.02 && normal.z > 0.8,
      `Expected uphill slope normal pointing -X/+Z, got ${JSON.stringify(normal)}`,
    );
    assert.ok(Math.abs(Math.hypot(normal.x, normal.y, normal.z) - 1) < 1e-5);
  });

  it('Scenario K: KXPG-01 terrain field includes all 9 RoadSurfaceId materials with monotonic friction hierarchy', () => {
    const field = createKxpgTerrainField(0);
    const found = new Set<RoadSurfaceId>();
    for (const z of field.config.zones) {
      found.add(z.surfaceId);
    }
    const required: RoadSurfaceId[] = [
      'dry_asphalt',
      'wet_asphalt',
      'gravel',
      'dirt',
      'mud',
      'sand',
      'grass',
      'snow',
      'ice',
    ];
    for (const id of required) {
      assert.ok(found.has(id), `Missing RoadSurfaceId zone: ${id}`);
    }

    assert.ok(ROAD_SURFACES.dry_asphalt.peakFrictionMu > ROAD_SURFACES.wet_asphalt.peakFrictionMu);
    assert.ok(ROAD_SURFACES.wet_asphalt.peakFrictionMu > ROAD_SURFACES.gravel.peakFrictionMu);
    assert.ok(ROAD_SURFACES.snow.peakFrictionMu > ROAD_SURFACES.ice.peakFrictionMu);
  });

  it('Scenario L: Vehicle braking with ABS decelerates smoothly with zero NaN', () => {
    const arch = getEngineArchitecture('I4');
    const engineCfg = buildDefaultEngineConfig(arch);
    const { profile: engineProfile } = compileWorkshopEngineProfile(engineCfg, arch, {
      id: 'kx01_p62_brake',
      name: 'KX-01 P6.2 Brake Test',
    });
    const drivetrainProfile = compileWorkshopDrivetrainProfile(engineCfg, engineProfile);
    const vehicleConfig = createKx01VehicleConfig();

    const runtime = new SimulationRuntime();
    runtime.initialize({
      engineProfile,
      drivetrainProfile,
      vehicleConfig,
      config: { fixedHz: 120, enableAbs: true },
    });
    runtime.start();

    let seq = 1;
    const cmd = (payload: Record<string, unknown>) => {
      const res = runtime.enqueueCommand({ ...payload, sequence: seq++ });
      assert.equal(res.accepted, true);
    };

    cmd({ type: 'SET_CLUTCH', value: 1 });
    runtime.stepDeterministicTicks(2);
    cmd({ type: 'SELECT_GEAR', gear: 1 });
    runtime.stepDeterministicTicks(2);
    cmd({ type: 'SET_THROTTLE', value: 1 });
    for (let i = 1; i <= 24; i += 1) {
      cmd({ type: 'SET_CLUTCH', value: 1 - i / 24 });
      runtime.stepDeterministicTicks(1);
    }
    runtime.stepDeterministicTicks(260);
    const speedBeforeBrake = runtime.createSnapshot().vehicle!.diagnostics.forwardSpeedMS;
    assert.ok(speedBeforeBrake > 5, `Expected speed > 5 m/s before braking, got ${speedBeforeBrake}`);

    cmd({ type: 'SET_THROTTLE', value: 0 });
    cmd({ type: 'SET_BRAKE', value: 1 });
    cmd({ type: 'SET_CLUTCH', value: 1 });
    runtime.stepDeterministicTicks(240);

    const speedAfterBrake = runtime.createSnapshot().vehicle!.diagnostics.forwardSpeedMS;
    assert.ok(Number.isFinite(speedAfterBrake));
    assert.ok(
      speedAfterBrake < speedBeforeBrake * 0.4,
      `Expected strong braking: ${speedAfterBrake} vs ${speedBeforeBrake}`,
    );
  });

  it('Scenario M: front collision damages engine_cooling ONCE (no propagation double-stacking)', () => {
    const dmg = new VehicleDamageSystem('hybrid_test');
    const pose = {
      positionWorldM: vec3(0, 0, 0.45),
      orientation: identityQuat(),
      linearVelocityWorldMS: vec3(0, 0, 0),
      angularVelocityWorldRadS: vec3(0, 0, 0),
    };

    const hits = dmg.processCollisionEvent(
      {
        bodyAId: 'kx01_chassis',
        bodyBId: 'barrier_wall',
        pointWorldM: vec3(1.85, 0, 0.45),
        normalWorld: vec3(-1, 0, 0),
        penetrationM: 0.05,
        normalImpulseNS: 7000,
        frictionImpulseNS: 0,
      },
      'kx01_chassis',
      pose,
      10,
      10 / 120,
    );
    assert.ok(hits > 0);
    const coolingHistory = dmg.manager.getEvents().filter((e) => e.componentId === 'engine_cooling');
    assert.equal(
      coolingHistory.length,
      1,
      `Expected engine_cooling to be damaged once per collision event, got ${coolingHistory.length}`,
    );
  });

  it('Scenario N: detached wheel subtracts 21.5 kg from effective vehicle mass and resets cleanly', () => {
    const dmg = new VehicleDamageSystem('hybrid_test');
    assert.equal(dmg.modifiers.detachedMassKg, 0);

    const pose = {
      positionWorldM: vec3(0, 0, 0.45),
      orientation: identityQuat(),
      linearVelocityWorldMS: vec3(0, 0, 0),
      angularVelocityWorldRadS: vec3(0, 0, 0),
    };
    dmg.applyComponentDamage({
      componentId: 'wheel_assembly_fl',
      damageType: 'impact',
      severity: 1.5,
      appliedImpulseNS: 12000,
      tick: 12,
      simTimeS: 0.1,
      impactLocationLocalM: vec3(1.25, 0.78, 0.315),
      sourceEventKey: 'test_detach',
    });
    dmg.propagation.processDetachments(dmg.manager, pose, 12, 0.1);
    dmg.recomputeModifiers();

    const detached = dmg.propagation.getDetachedBodies();
    assert.ok(detached.length >= 1, 'Expected at least 1 detached wheel body');
    assert.ok(
      (dmg.modifiers.detachedMassKg ?? 0) >= 21.0,
      `Expected detachedMassKg >= 21 kg, got ${dmg.modifiers.detachedMassKg}`,
    );

    dmg.resetAll();
    assert.equal(dmg.modifiers.detachedMassKg, 0);
    assert.equal(dmg.propagation.getDetachedBodies().length, 0);
  });
});
