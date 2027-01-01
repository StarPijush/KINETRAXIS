import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import type { SimulationConfig } from '../../src/simulation/core/SimulationConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import {
  ROAD_SURFACE_IDS,
  ROAD_SURFACES,
} from '../../src/simulation/surfaces/RoadSurfaceTypes';
import { SuspensionUnit } from '../../src/simulation/suspension/SuspensionUnit';
import type { SuspensionState } from '../../src/simulation/suspension/SuspensionTypes';
import { computeAquaplaningFactor, evaluateTyreForcesInto } from '../../src/simulation/tyres/TyreForces';
import { getTyreParametersById } from '../../src/simulation/tyres/TyreParameters';
import { createInitialTyreState } from '../../src/simulation/tyres/TyreState';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import type { SuspensionLayout } from '../../src/simulation/vehicle/VehicleTypes';

function createRuntime(cfgOverrides?: Partial<SimulationConfig>) {
  const arch = getEngineArchitecture('I4');
  const engCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engCfg, arch, {
    id: 'kx01_p60_vd',
    name: 'KX-01 I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engCfg, engineProfile);
  const vehicleConfig = createKx01VehicleConfig();
  const sim = new SimulationRuntime();
  sim.initialize({
    engineProfile,
    drivetrainProfile,
    vehicleConfig,
    config: { fixedHz: 120, snapshotEveryTicks: 1, ...cfgOverrides },
  });
  sim.start();
  let seq = 1;
  const cmd = (payload: Record<string, unknown>) => {
    const res = sim.enqueueCommand({ sequence: seq++, ...payload });
    assert.equal(res.accepted, true, `Command ${String(payload.type)} rejected`);
  };
  return { sim, cmd, vehicleConfig };
}

describe('Phase 6.0 — Vehicle Dynamics, Surfaces, Suspension & Braking Scenarios O–AD', () => {
  it('O. Ackermann steering turns inside front wheel sharper than outside wheel', () => {
    const { sim, cmd } = createRuntime();
    cmd({ type: 'SET_STEERING', value: 1.0 });
    sim.stepDeterministicTicks(60);
    const leftSnap = sim.createSnapshot();
    assert.ok(leftSnap.vehicle!.frontLeftSteerAngleRad > leftSnap.vehicle!.frontRightSteerAngleRad);
    assert.ok(leftSnap.vehicle!.frontRightSteerAngleRad > 0);
  });

  it('P. steering rack position and front tyre self-aligning torque respond during cornering', () => {
    const { sim, cmd } = createRuntime();
    const world = sim.getWorld()!;
    world.vehicle!.state.body.linearVelocityWorldMS.x = 20;
    cmd({ type: 'SET_STEERING', value: 0.6 });
    sim.stepDeterministicTicks(30);
    const snap = sim.createSnapshot();
    assert.ok(Math.abs(snap.telemetry!.steeringRackPositionM) > 0.01);
    assert.ok(Number.isFinite(snap.telemetry!.steeringAligningTorqueNm));
    assert.ok(Math.abs(snap.telemetry!.steeringAligningTorqueNm) > 0.5, 'expected non-zero aligning torque in corner');
  });

  it('Q. speed-sensitive steering tapers maximum wheel lock at high speed', () => {
    const { sim, cmd } = createRuntime();
    const world = sim.getWorld()!;
    world.vehicle!.state.body.linearVelocityWorldMS.x = 2;
    cmd({ type: 'SET_STEERING', value: 1.0 });
    sim.stepDeterministicTicks(90);
    const lowSpeedAngle = sim.createSnapshot().vehicle!.steeringCenterAngleRad;

    world.vehicle!.state.body.linearVelocityWorldMS.x = 50;
    sim.stepDeterministicTicks(90);
    const highSpeedAngle = sim.createSnapshot().vehicle!.steeringCenterAngleRad;
    assert.ok(highSpeedAngle < lowSpeedAngle, `expected speed taper: high=${highSpeedAngle} < low=${lowSpeedAngle}`);
  });

  it('R. acceleration squats rear & braking dives front with conserved total normal load (no double counting)', () => {
    const { sim, cmd, vehicleConfig } = createRuntime();
    const expectedWeightN = vehicleConfig.chassis.massKg * vehicleConfig.gravityMS2;
    sim.stepDeterministicTicks(60);
    const staticSnap = sim.createSnapshot().vehicle!.diagnostics;
    assert.ok(Math.abs(staticSnap.totalNormalLoadN - expectedWeightN) < 400);

    cmd({ type: 'SET_CLUTCH', value: 1 });
    sim.stepDeterministicTicks(2);
    cmd({ type: 'SELECT_GEAR', gear: 1 });
    sim.stepDeterministicTicks(2);
    cmd({ type: 'SET_CLUTCH', value: 0 });
    cmd({ type: 'SET_THROTTLE', value: 1.0 });
    sim.stepDeterministicTicks(80);
    const accelSnap = sim.createSnapshot().vehicle!.diagnostics;
    assert.ok(accelSnap.rearAxleNormalLoadN > staticSnap.rearAxleNormalLoadN, 'rear load should rise on acceleration');

    cmd({ type: 'SET_THROTTLE', value: 0 });
    cmd({ type: 'SET_BRAKE', value: 1.0 });
    sim.stepDeterministicTicks(20);
    const brakeSnap = sim.createSnapshot().vehicle!.diagnostics;
    assert.ok(brakeSnap.frontAxleNormalLoadN > accelSnap.frontAxleNormalLoadN, 'front load should rise on braking');
    assert.ok(Math.abs(brakeSnap.totalNormalLoadN - expectedWeightN) < 1200);
  });

  it('S. anti-roll bar redistributes L/R normal load in cornering without adding net axle load', () => {
    const { sim, cmd } = createRuntime();
    const world = sim.getWorld()!;
    world.vehicle!.state.body.linearVelocityWorldMS.x = 22;
    cmd({ type: 'SET_STEERING', value: 0.7 });
    sim.stepDeterministicTicks(40);
    const tel = sim.createSnapshot().telemetry!;
    assert.ok(Math.abs(tel.frontArbTransferN) > 50, `expected front ARB transfer, got ${tel.frontArbTransferN}`);
    assert.ok(Math.abs(tel.rearArbTransferN) > 30, `expected rear ARB transfer, got ${tel.rearArbTransferN}`);
    const w = sim.createSnapshot().vehicle!.wheels;
    assert.ok(w[1].normalForceN > w[0].normalForceN, 'outside right wheel loads up in left turn');
  });

  it('T. all 5 suspension layouts differentiate kinematic camber & bump-steer toe gain curves', () => {
    const layouts: SuspensionLayout[] = [
      'double_wishbone',
      'multi_link',
      'macpherson',
      'torsion_beam',
      'solid_axle',
    ];
    const baseCfg = createKx01VehicleConfig().wheels[0].suspension;
    const cambers = new Map<SuspensionLayout, number>();
    const toes = new Map<SuspensionLayout, number>();

    for (const layout of layouts) {
      const unit = new SuspensionUnit({ ...baseCfg, layout });
      const st: SuspensionState = {
        restLengthM: baseCfg.restLengthM,
        currentLengthM: baseCfg.restLengthM,
        compressionM: 0,
        compressionRatio: 0,
        velocityMS: 0,
        springForceN: 0,
        dampingForceN: 0,
        bumpStopForceN: 0,
        totalForceN: 0,
        bumpStopActive: false,
        atExtensionLimit: false,
        atCompressionLimit: false,
        mountPositionWorldM: { x: 0, y: 0, z: 0 },
        strutUpDirWorld: { x: 0, y: 0, z: 1 },
        staticRideHeightErrorM: 0,
        travelUtilization: 0,
      };
      unit.evaluateInto(st, true, baseCfg.restLengthM - 0.06, 0);
      cambers.set(layout, st.camberAngleRad ?? 0);
      toes.set(layout, st.toeAngleRad ?? 0);
    }

    assert.ok(cambers.get('double_wishbone')! < cambers.get('macpherson')!);
    assert.ok(cambers.get('macpherson')! < cambers.get('torsion_beam')!);
    assert.equal(cambers.get('solid_axle'), 0);
    assert.equal(toes.get('solid_axle'), 0);
    assert.ok(toes.get('multi_link')! > toes.get('double_wishbone')!);
  });

  it('U. all 9 road surfaces exist and preserve physical friction ordering', () => {
    assert.equal(ROAD_SURFACE_IDS.length, 9);
    const mu = (id: (typeof ROAD_SURFACE_IDS)[number]) => ROAD_SURFACES[id].peakFrictionMu;
    assert.ok(mu('dry_asphalt') > mu('wet_asphalt'));
    assert.ok(mu('wet_asphalt') > mu('gravel'));
    assert.ok(mu('gravel') > mu('snow'));
    assert.ok(mu('snow') > mu('ice'));
    assert.ok(mu('dry_asphalt') > mu('dirt'));
    assert.ok(mu('dry_asphalt') > mu('grass'));
    assert.ok(mu('dry_asphalt') > mu('sand'));
    assert.ok(mu('dry_asphalt') > mu('mud'));
  });

  it('V. soft/loose surfaces (sand, mud, snow) impose higher rolling resistance & sinkage than asphalt', () => {
    assert.ok(ROAD_SURFACES.sand.rollingResistanceScale > ROAD_SURFACES.dry_asphalt.rollingResistanceScale * 3);
    assert.ok(ROAD_SURFACES.mud.sinkageDragCoeff > ROAD_SURFACES.dry_asphalt.sinkageDragCoeff);
    assert.ok(ROAD_SURFACES.snow.rollingResistanceScale > ROAD_SURFACES.dry_asphalt.rollingResistanceScale);
  });

  it('W. wet asphalt NASA Horne aquaplaning reduces grip progressively at high speed', () => {
    const low = computeAquaplaningFactor(10, 3.0, 2.3);
    const mid = computeAquaplaningFactor(24, 3.0, 2.3);
    const high = computeAquaplaningFactor(38, 3.0, 2.3);
    assert.equal(low, 1.0);
    assert.ok(mid < low && mid > 0.5);
    assert.ok(high < mid);
  });

  it('X. hydraulic brake line pressure scales proportionally with brake pedal input', () => {
    const { sim, cmd } = createRuntime();
    cmd({ type: 'SET_BRAKE', value: 0.5 });
    sim.stepDeterministicTicks(2);
    const halfBar = sim.createSnapshot().telemetry!.brakeLinePressureBar;
    cmd({ type: 'SET_BRAKE', value: 1.0 });
    sim.stepDeterministicTicks(2);
    const fullBar = sim.createSnapshot().telemetry!.brakeLinePressureBar;
    assert.ok(fullBar > halfBar * 1.8 && fullBar > 100);
  });

  it('Y. slip-ratio ABS activates on icy panic braking and prevents prolonged full wheel lockup', () => {
    const runStop = (absEnabled: boolean) => {
      const { sim, cmd } = createRuntime({ roadSurfaceId: 'ice', enableAbs: absEnabled });
      const world = sim.getWorld()!;
      world.vehicle!.state.body.linearVelocityWorldMS.x = 22;
      for (const w of world.vehicle!.state.wheels) {
        w.angularVelocityRadS = 22 / w.radiusM;
      }
      cmd({ type: 'SET_CLUTCH', value: 1 });
      cmd({ type: 'SET_BRAKE', value: 1.0 });
      let absSawActive = false;
      let lockedWheelTicks = 0;
      for (let i = 0; i < 120; i += 1) {
        sim.stepDeterministicTicks(1);
        const snap = sim.createSnapshot();
        if (snap.telemetry!.absActive) absSawActive = true;
        if (Math.abs(snap.vehicle!.wheels[0].angularVelocityRadS) < 1.0) lockedWheelTicks += 1;
      }
      return { absSawActive, lockedWheelTicks };
    };
    const withAbs = runStop(true);
    const withoutAbs = runStop(false);
    assert.equal(withAbs.absSawActive, true, 'ABS must engage on icy panic stop');
    assert.equal(withoutAbs.absSawActive, false);
    assert.ok(withAbs.lockedWheelTicks < withoutAbs.lockedWheelTicks, 'ABS must reduce wheel lockup ticks');
  });

  it('Z. handbrake locks rear wheels strongly while leaving front wheels free to roll', () => {
    const { sim, cmd } = createRuntime();
    const world = sim.getWorld()!;
    world.vehicle!.state.body.linearVelocityWorldMS.x = 18;
    for (const w of world.vehicle!.state.wheels) {
      w.angularVelocityRadS = 18 / w.radiusM;
    }
    cmd({ type: 'SET_CLUTCH', value: 1 });
    cmd({ type: 'SET_HANDBRAKE', value: 1.0 });
    sim.stepDeterministicTicks(30);
    const w = sim.createSnapshot().vehicle!.wheels;
    assert.ok(w[2].brakeTorqueNm > 400 && w[3].brakeTorqueNm > 400);
    assert.equal(w[0].brakeTorqueNm, 0);
    assert.equal(w[1].brakeTorqueNm, 0);
    assert.ok(w[2].angularVelocityRadS < w[0].angularVelocityRadS * 0.5);
  });

  it('AA. combined-slip friction circle enforces sqrt(Fx^2 + Fy^2) <= mu_eff * Fz', () => {
    const params = getTyreParametersById('kx01_summer_225_45r17');
    const out = createInitialTyreState();
    evaluateTyreForcesInto(
      out,
      {
        normalLoadN: 3600,
        roadFrictionMu: 1.0,
        inContact: true,
        wheelOmegaRadS: 90,
        wheelRadiusM: 0.317,
        localLongVelocityMS: 20,
        localLatVelocityMS: 8,
      },
      params,
    );
    const combined = Math.hypot(out.longitudinalForceN, out.lateralForceN);
    const limit = out.effectiveFrictionMu * out.normalLoadN;
    assert.ok(combined <= limit + 1e-6);
    assert.equal(out.combinedLimitApplied, true);
  });

  it('AB. cornering entry and countersteer recovery remain stable with damped yaw reversal', () => {
    const { sim, cmd } = createRuntime();
    const world = sim.getWorld()!;
    world.vehicle!.state.body.linearVelocityWorldMS.x = 24;
    cmd({ type: 'SET_STEERING', value: 0.65 });
    sim.stepDeterministicTicks(60);
    const yawLeft = sim.createSnapshot().vehicle!.diagnostics.yawRateRadS;
    assert.ok(yawLeft > 0.1);

    cmd({ type: 'SET_STEERING', value: -0.65 });
    sim.stepDeterministicTicks(120);
    const yawRight = sim.createSnapshot().vehicle!.diagnostics.yawRateRadS;
    assert.ok(yawRight < -0.1);
    assert.ok(Number.isFinite(sim.createSnapshot().vehicle!.diagnostics.totalSpeedMS));
  });

  it('AC. static camber creates zero sideways creep at rest and symmetric L/R thrust', () => {
    const { sim } = createRuntime();
    sim.stepDeterministicTicks(240);
    const snap = sim.createSnapshot();
    assert.ok(Math.abs(snap.vehicle!.positionWorldM.y) < 1e-3, `resting |y| crept: ${snap.vehicle!.positionWorldM.y}`);
    assert.ok(Math.abs(snap.vehicle!.diagnostics.yawAngleRad) < 1e-4);
  });

  it('AD. low-speed full braking holds stationary cleanly without zero-crossing chatter', () => {
    const { sim, cmd } = createRuntime();
    const world = sim.getWorld()!;
    world.vehicle!.state.body.linearVelocityWorldMS.x = 2.5;
    cmd({ type: 'SET_CLUTCH', value: 1 });
    cmd({ type: 'SET_BRAKE', value: 1.0 });
    sim.stepDeterministicTicks(180);
    const v = sim.createSnapshot().vehicle!.diagnostics.forwardSpeedMS;
    assert.ok(Math.abs(v) < 0.05, `expected full stop, got ${v}`);
  });
});
