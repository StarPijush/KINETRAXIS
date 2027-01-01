import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import type { SimulationConfig } from '../../src/simulation/core/SimulationConfig';
import { SimulationRuntime } from '../../src/simulation/runtime/SimulationRuntime';
import { createKx01VehicleConfig } from '../../src/simulation/vehicle/VehicleConfig';
import type { VehicleConfig } from '../../src/simulation/vehicle/VehicleTypes';

function createRuntime(opts?: {
  config?: Partial<SimulationConfig>;
  vehicleConfig?: VehicleConfig;
}) {
  const arch = getEngineArchitecture('I4');
  const engineCfg = buildDefaultEngineConfig(arch);
  const { profile: engineProfile } = compileWorkshopEngineProfile(engineCfg, arch, {
    id: 'kx01_p61_i4',
    name: 'KX-01 P6.1 Test I4',
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engineCfg, engineProfile);
  const vehicleConfig = opts?.vehicleConfig ?? createKx01VehicleConfig();

  const runtime = new SimulationRuntime();
  runtime.initialize({
    engineProfile,
    drivetrainProfile,
    vehicleConfig,
    config: {
      fixedHz: 120,
      shiftMode: 'mechanical_realistic',
      reverseLockoutType: 'blocker_ring',
      enableThermalSystem: true,
      enableThermalConsequences: true,
      enableAbs: true,
      ...opts?.config,
    },
  });
  runtime.start();

  let seq = 1;
  const cmd = (payload: Record<string, unknown>) => {
    const res = runtime.enqueueCommand({ ...payload, sequence: seq++ });
    assert.equal(res.accepted, true, `Command rejected: ${JSON.stringify(payload)}`);
  };
  const step = (ticks: number) => runtime.stepDeterministicTicks(ticks);
  const snap = () => runtime.createSnapshot();

  const launchFromRest = (throttle = 0.65, rampTicks = 36) => {
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(2);
    cmd({ type: 'SELECT_GEAR', gear: 1 });
    step(2);
    cmd({ type: 'SET_THROTTLE', value: throttle });
    for (let i = 1; i <= rampTicks; i += 1) {
      cmd({ type: 'SET_CLUTCH', value: 1 - i / rampTicks });
      step(1);
    }
  };

  const shiftGear = (targetGear: number, throttleAfter = 0.7) => {
    cmd({ type: 'SET_THROTTLE', value: 0.1 });
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(4);
    cmd({ type: 'SELECT_GEAR', gear: targetGear });
    step(4);
    cmd({ type: 'SET_THROTTLE', value: throttleAfter });
    for (let i = 1; i <= 16; i += 1) {
      cmd({ type: 'SET_CLUTCH', value: 1 - i / 16 });
      step(1);
    }
  };

  return { runtime, cmd, step, snap, launchFromRest, shiftGear, engineProfile };
}

describe('Phase 6.1 — Realistic Driving Validation Scenarios A–J', () => {
  it('Scenario A — Smooth city driving: start, G1->G2->G3, brake cleanly to stop', () => {
    const { cmd, step, snap, launchFromRest, shiftGear } = createRuntime();
    // Wait a moment at idle, ensure car is stationary
    step(24);
    assert.ok(Math.abs(snap().vehicle!.diagnostics.forwardSpeedMS) < 0.05);

    // Engage G1 and pull away smoothly (3.0 s)
    launchFromRest(0.65, 36);
    step(360);
    const s1 = snap();
    assert.equal(s1.selectedGear, 1);
    assert.ok(s1.vehicle!.diagnostics.forwardSpeedMS > 6.0, `Expected >6 m/s in G1, got ${s1.vehicle!.diagnostics.forwardSpeedMS}`);

    // Shift to G2 and cruise up (3.0 s)
    shiftGear(2, 0.65);
    step(360);
    const s2 = snap();
    assert.equal(s2.selectedGear, 2);
    assert.ok(s2.vehicle!.diagnostics.forwardSpeedMS > 10.5, `Expected >10.5 m/s in G2, got ${s2.vehicle!.diagnostics.forwardSpeedMS}`);

    // Shift to G3 (2.5 s)
    shiftGear(3, 0.6);
    step(300);
    const s3 = snap();
    assert.equal(s3.selectedGear, 3);
    assert.ok(s3.vehicle!.diagnostics.forwardSpeedMS > s2.vehicle!.diagnostics.forwardSpeedMS);

    // Smoothly brake to complete stop with clutch depressed (6 s allows natural RPM spool-down to idle)
    cmd({ type: 'SET_THROTTLE', value: 0 });
    cmd({ type: 'SET_CLUTCH', value: 1 });
    cmd({ type: 'SET_BRAKE', value: 0.65 });
    step(720);
    const sEnd = snap();
    assert.ok(Math.abs(sEnd.vehicle!.diagnostics.forwardSpeedMS) < 0.35, `Expected stop, got ${sEnd.vehicle!.diagnostics.forwardSpeedMS}`);
    assert.equal(sEnd.engineStatus, 'IDLE');
    assert.equal(sEnd.vehicle!.diagnostics.invalidForceCount, 0);
  });

  it('Scenario B — Hill start on 10% uphill incline: rollback without hold, climb with clutch+throttle, stall on dump', () => {
    // Part 1: Verify real gravity rollback when clutch disengaged & no brakes on 10% slope
    const rollSim = createRuntime();
    rollSim.runtime.getWorld()!.setTerrainProfile({ slopeGrade: 0.10 });
    rollSim.cmd({ type: 'SET_CLUTCH', value: 1 });
    rollSim.cmd({ type: 'SELECT_GEAR', gear: 0 });
    rollSim.step(120);
    const rollSpeed = rollSim.snap().vehicle!.diagnostics.forwardSpeedMS;
    assert.ok(rollSpeed < -0.5, `Expected downhill rollback (< -0.5 m/s) on 10% grade, got ${rollSpeed.toFixed(3)} m/s`);

    // Part 2: Successful uphill hill start using throttle + progressive clutch release
    const climbSim = createRuntime();
    climbSim.runtime.getWorld()!.setTerrainProfile({ slopeGrade: 0.10 });
    climbSim.cmd({ type: 'SET_BRAKE', value: 0.5 });
    climbSim.cmd({ type: 'SET_CLUTCH', value: 1 });
    climbSim.cmd({ type: 'SELECT_GEAR', gear: 1 });
    climbSim.step(20);
    climbSim.cmd({ type: 'SET_BRAKE', value: 0 });
    climbSim.cmd({ type: 'SET_THROTTLE', value: 0.78 });
    for (let i = 1; i <= 48; i += 1) {
      climbSim.cmd({ type: 'SET_CLUTCH', value: 1 - i / 48 });
      climbSim.step(1);
    }
    climbSim.step(240);
    const climbSnap = climbSim.snap();
    assert.ok(climbSnap.vehicle!.diagnostics.forwardSpeedMS > 2.5, `Expected uphill acceleration, got ${climbSnap.vehicle!.diagnostics.forwardSpeedMS.toFixed(2)} m/s`);
    assert.ok(climbSnap.vehicle!.positionWorldM.z > 0.7, `Expected climbing +Z height, got ${climbSnap.vehicle!.positionWorldM.z.toFixed(2)} m`);

    // Part 3: Improper operation (dump clutch with zero throttle on 10% uphill) causes real engine stall
    const stallSim = createRuntime();
    stallSim.runtime.getWorld()!.setTerrainProfile({ slopeGrade: 0.10 });
    stallSim.cmd({ type: 'SET_CLUTCH', value: 1 });
    stallSim.cmd({ type: 'SELECT_GEAR', gear: 1 });
    stallSim.step(60); // rolls slightly backward
    stallSim.cmd({ type: 'SET_THROTTLE', value: 0 });
    stallSim.cmd({ type: 'SET_CLUTCH', value: 0 }); // abrupt dump!
    stallSim.step(90);
    const stallSnap = stallSim.snap();
    assert.equal(stallSnap.engineStatus, 'STALLED', `Expected stall on uphill clutch dump, got ${stallSnap.engineStatus}`);
  });

  it('Scenario C — Manual gear shifting: verify RPM drop, slip & torque transition across G1->G2', () => {
    const { cmd, step, snap, launchFromRest } = createRuntime();
    launchFromRest(0.9, 24);
    step(320);
    const preShift = snap();
    assert.equal(preShift.selectedGear, 1);
    assert.ok(preShift.engineRpm > 3000, `Expected >3000 RPM before upshift, got ${preShift.engineRpm}`);

    // Disengage clutch -> torque drops near zero
    cmd({ type: 'SET_THROTTLE', value: 0.1 });
    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(4);
    const midShift = snap();
    assert.ok(Math.abs(midShift.clutchTransmittedTorqueNm) < 1.0, 'Clutch torque must drop to ~0 while disengaged');

    // Select G2 and re-engage
    cmd({ type: 'SELECT_GEAR', gear: 2 });
    step(4);
    cmd({ type: 'SET_THROTTLE', value: 0.8 });
    for (let i = 1; i <= 16; i += 1) {
      cmd({ type: 'SET_CLUTCH', value: 1 - i / 16 });
      step(1);
    }
    step(40);
    const postShift = snap();
    assert.equal(postShift.selectedGear, 2);
    assert.ok(postShift.engineRpm < preShift.engineRpm * 0.85, `Expected RPM drop after G1->G2 upshift (${preShift.engineRpm.toFixed(0)} -> ${postShift.engineRpm.toFixed(0)})`);
    assert.ok(postShift.clutchTransmittedTorqueNm > 40, `Expected torque re-applied after G2 engagement, got ${postShift.clutchTransmittedTorqueNm.toFixed(1)} Nm`);
  });

  it('Scenario D — Clutch abuse: holding partial clutch under load heats & wears clutch', () => {
    const { cmd, step, snap, launchFromRest } = createRuntime();
    launchFromRest(0.6, 20);
    step(60);
    const baseTemp = snap().telemetry!.clutchTempC;
    const baseWear = snap().telemetry!.clutchWear;

    // Abuse: hold brakes while slipping clutch near bite onset (pedal 0.78 -> ~12% engagement)
    // so engine revs high against locked brakes, dissipating high slip power as heat & wear.
    cmd({ type: 'SET_BRAKE', value: 0.95 });
    cmd({ type: 'SET_CLUTCH', value: 0.78 });
    cmd({ type: 'SET_THROTTLE', value: 1.0 });
    step(600); // 5 s sustained slipping

    const after = snap().telemetry!;
    assert.ok(after.clutchTempC > baseTemp + 15, `Expected clutch heating (>+15°C), got ${(after.clutchTempC - baseTemp).toFixed(1)}°C`);
    assert.ok(after.clutchWear > baseWear, `Expected clutch wear accumulation, got ${after.clutchWear}`);
    assert.ok(after.clutchSlipPowerW > 500 || after.clutchOverheated, 'Expected substantial slip power or overheat flag');
  });

  it('Scenario E — High-speed reverse attempt: blocker ring rejects, unblocked damages, zero velocity reversal', () => {
    const simBlocker = createRuntime({ config: { reverseLockoutType: 'blocker_ring' } });
    simBlocker.launchFromRest(0.95, 20);
    simBlocker.step(360);
    simBlocker.shiftGear(2, 0.95);
    simBlocker.step(240);
    const vBefore = simBlocker.snap().vehicle!.diagnostics.forwardSpeedMS;
    assert.ok(vBefore > 10, `Expected >10 m/s before reverse test, got ${vBefore.toFixed(2)} m/s`);
    simBlocker.cmd({ type: 'SET_CLUTCH', value: 1 });
    simBlocker.step(2);
    simBlocker.cmd({ type: 'SELECT_GEAR', gear: -1 });
    simBlocker.step(4);
    const bAfter = simBlocker.snap();
    assert.notEqual(bAfter.selectedGear, -1, 'Blocker ring should block high-speed reverse');
    assert.ok(bAfter.telemetry!.reverseAbuseCount >= 1);
    assert.ok(bAfter.vehicle!.diagnostics.forwardSpeedMS > vBefore * 0.85, 'Velocity must never reverse instantly');

    const simElectronic = createRuntime({ config: { reverseLockoutType: 'electronic_lockout' } });
    simElectronic.launchFromRest(0.95, 20);
    simElectronic.step(360);
    simElectronic.shiftGear(2, 0.95);
    simElectronic.step(240);
    simElectronic.cmd({ type: 'SET_CLUTCH', value: 1 });
    simElectronic.step(2);
    simElectronic.cmd({ type: 'SELECT_GEAR', gear: -1 });
    simElectronic.step(4);
    const eAfter = simElectronic.snap();
    assert.notEqual(eAfter.selectedGear, -1);
    assert.equal(eAfter.telemetry!.reverseAbuseCount, 0, 'Electronic lockout must prevent abuse load');

    const simNone = createRuntime({ config: { reverseLockoutType: 'none' } });
    simNone.launchFromRest(0.95, 20);
    simNone.step(360);
    simNone.shiftGear(2, 0.95);
    simNone.step(240);
    const vNoneBefore = simNone.snap().vehicle!.diagnostics.forwardSpeedMS;
    simNone.cmd({ type: 'SET_CLUTCH', value: 1 });
    simNone.step(2);
    simNone.cmd({ type: 'SELECT_GEAR', gear: -1 });
    simNone.step(4);
    const nAfter = simNone.snap();
    assert.equal(nAfter.selectedGear, -1, 'Unblocked gearbox permits mechanical reverse attempt');
    assert.ok(nAfter.telemetry!.synchroWear > 0.15, 'Forced high-speed reverse must damage synchros');
    assert.ok(nAfter.vehicle!.diagnostics.forwardSpeedMS > vNoneBefore * 0.8, 'No instantaneous velocity reversal');
  });

  it('Scenario F — Tight cornering: progressive lateral acceleration & slip angle build smoothly', () => {
    const { cmd, step, snap, launchFromRest, shiftGear } = createRuntime();
    launchFromRest(0.8, 20);
    step(160);
    shiftGear(2, 0.55);
    step(120);

    // Hold steady moderate left steer and verify smooth positive lateral accel & yaw rate (ISO +Y left, +Z up)
    cmd({ type: 'SET_STEERING', value: 0.45 });
    let maxLatG = 0;
    let maxYaw = 0;
    let maxSlipDeg = 0;
    for (let i = 0; i < 240; i += 1) {
      step(1);
      if (i % 10 === 0) {
        const s = snap();
        const latG = Math.abs(s.vehicle!.diagnostics.lateralAccelMS2) / 9.80665;
        maxLatG = Math.max(maxLatG, latG);
        maxYaw = Math.max(maxYaw, s.vehicle!.diagnostics.yawRateRadS);
        for (const w of s.vehicle!.wheels) {
          maxSlipDeg = Math.max(maxSlipDeg, Math.abs(w.slipAngleRad) * (180 / Math.PI));
        }
      }
    }
    assert.ok(maxLatG > 0.25, `Expected meaningful cornering lateral g (>0.25g), got ${maxLatG.toFixed(3)}g`);
    assert.ok(maxYaw > 0.15, `Expected positive left-turn yaw rate, got ${maxYaw.toFixed(3)} rad/s`);
    assert.ok(maxSlipDeg > 0.5, `Expected nonzero tyre slip angle, got ${maxSlipDeg.toFixed(2)}°`);
    assert.ok(Math.abs(snap().telemetry!.frontArbTransferN) > 20, 'Expected active front ARB transfer during cornering');
  });

  it('Scenario G — Oversteer recovery: handbrake yaw kick, countersteer + lift recovers yaw smoothly', () => {
    const { cmd, step, snap, launchFromRest, shiftGear } = createRuntime();
    launchFromRest(0.85, 20);
    step(160);
    shiftGear(2, 0.5);
    step(120);

    // Induce left-turn yaw + brief rear handbrake kick to unsettle rear
    cmd({ type: 'SET_STEERING', value: 0.6 });
    step(40);
    cmd({ type: 'SET_HANDBRAKE', value: 0.9 });
    step(28);
    cmd({ type: 'SET_HANDBRAKE', value: 0 });
    const peakYaw = snap().vehicle!.diagnostics.yawRateRadS;
    assert.ok(peakYaw > 0.25, `Expected yaw disturbance (>0.25 rad/s), got ${peakYaw.toFixed(3)}`);

    // Countersteer right + lift throttle -> yaw rate should reduce significantly below peak
    cmd({ type: 'SET_THROTTLE', value: 0.0 });
    cmd({ type: 'SET_STEERING', value: -0.55 });
    step(90);
    const recoveredYaw = snap().vehicle!.diagnostics.yawRateRadS;
    assert.ok(recoveredYaw < peakYaw * 0.5, `Expected countersteer recovery (peak=${peakYaw.toFixed(3)} -> ${recoveredYaw.toFixed(3)})`);
    assert.equal(snap().vehicle!.diagnostics.invalidForceCount, 0);
  });

  it('Scenario H — Emergency braking from high speed: ABS activates & stopping distance is physically plausible', () => {
    const runStop = (absEnabled: boolean) => {
      const sim = createRuntime({ config: { enableAbs: absEnabled } });
      sim.launchFromRest(1.0, 18);
      sim.step(360);
      sim.shiftGear(2, 1.0);
      sim.step(360);
      sim.shiftGear(3, 1.0);
      sim.step(360);

      const start = sim.snap();
      const v0 = start.vehicle!.diagnostics.forwardSpeedMS;
      const x0 = start.vehicle!.positionWorldM.x;

      sim.cmd({ type: 'SET_THROTTLE', value: 0 });
      sim.cmd({ type: 'SET_CLUTCH', value: 1 });
      sim.cmd({ type: 'SET_BRAKE', value: 1.0 });

      let absSeen = false;
      let minSlip = 0;
      for (let i = 0; i < 600; i += 1) {
        sim.step(1);
        const s = sim.snap();
        if (s.telemetry?.absActive) absSeen = true;
        for (const w of s.vehicle!.wheels) {
          if (w.slipRatio < minSlip) minSlip = w.slipRatio;
        }
        if (s.vehicle!.diagnostics.forwardSpeedMS <= 0.3) break;
      }
      const end = sim.snap();
      const dist = end.vehicle!.positionWorldM.x - x0;
      return { v0, dist, absSeen, minSlip, vEnd: end.vehicle!.diagnostics.forwardSpeedMS };
    };

    const withAbs = runStop(true);
    const noAbs = runStop(false);

    assert.ok(withAbs.v0 > 24, `Expected high speed (>24 m/s), got ${withAbs.v0.toFixed(2)} m/s`);
    assert.ok(withAbs.vEnd <= 0.35, `Expected full stop, got ${withAbs.vEnd.toFixed(2)} m/s`);
    // Physics sanity: v^2 / (2 * mu * g), mu ≈ 1.0–1.1 -> ~30–65 m at ~28–33 m/s
    const idealMin = (withAbs.v0 * withAbs.v0) / (2 * 1.25 * 9.80665);
    const idealMax = (withAbs.v0 * withAbs.v0) / (2 * 0.65 * 9.80665);
    assert.ok(
      withAbs.dist >= idealMin && withAbs.dist <= idealMax,
      `Stopping distance ${withAbs.dist.toFixed(1)}m out of physical range [${idealMin.toFixed(1)}, ${idealMax.toFixed(1)}]m for v0=${withAbs.v0.toFixed(1)}m/s`,
    );
    assert.equal(noAbs.absSeen, false, 'ABS must never activate when disabled');
    assert.ok(withAbs.absSeen || withAbs.minSlip > -0.19, 'Expected ABS activation when braking past -0.19 slip');
  });

  it('Scenario I — Uneven road: suspension compresses & rebounds over washboard bumps with finite contacts', () => {
    const { cmd, step, snap, runtime } = createRuntime();
    // Gentle repeatable washboard bumps starting at x = 8 m
    runtime.getWorld()!.setTerrainProfile({
      heightOffsetM: (x) => {
        if (x < 8 || x > 48) return 0;
        const env = Math.sin(((x - 8) / 40) * Math.PI);
        return 0.045 * env * Math.sin((x - 8) * 1.4);
      },
    });

    cmd({ type: 'SET_CLUTCH', value: 1 });
    step(2);
    cmd({ type: 'SELECT_GEAR', gear: 1 });
    step(2);
    cmd({ type: 'SET_THROTTLE', value: 0.65 });
    for (let i = 1; i <= 30; i += 1) {
      cmd({ type: 'SET_CLUTCH', value: 1 - i / 30 });
      step(1);
    }

    let minComp = Infinity;
    let maxComp = -Infinity;
    for (let i = 0; i < 420; i += 1) {
      step(1);
      if (i % 4 === 0) {
        const s = snap();
        const fl = s.vehicle!.wheels[0].suspensionCompressionM;
        minComp = Math.min(minComp, fl);
        maxComp = Math.max(maxComp, fl);
      }
    }
    const strokeSpanMm = (maxComp - minComp) * 1000;
    assert.ok(strokeSpanMm > 20, `Expected significant suspension travel over uneven road (>20 mm), got ${strokeSpanMm.toFixed(1)} mm`);
    assert.equal(snap().vehicle!.diagnostics.invalidForceCount, 0);
    assert.equal(snap().vehicle!.diagnostics.numericalSanitizationsCount, 0);
  });

  it('Scenario J — Combined manoeuvre: accelerate -> shift -> brake into corner -> exit throttle', () => {
    const { cmd, step, snap, launchFromRest, shiftGear } = createRuntime();
    launchFromRest(0.9, 20);
    step(300);
    shiftGear(2, 0.9);
    step(280);

    // Trail brake into left corner
    cmd({ type: 'SET_THROTTLE', value: 0 });
    cmd({ type: 'SET_BRAKE', value: 0.45 });
    cmd({ type: 'SET_STEERING', value: 0.35 });
    step(60);

    // Exit corner on progressive throttle, unwinding steering
    cmd({ type: 'SET_BRAKE', value: 0 });
    cmd({ type: 'SET_THROTTLE', value: 0.75 });
    for (let i = 0; i < 120; i += 1) {
      cmd({ type: 'SET_STEERING', value: 0.35 * (1 - i / 120) });
      step(1);
    }
    const end = snap();
    assert.ok(end.vehicle!.diagnostics.forwardSpeedMS > 8.0, `Expected >8 m/s exit speed, got ${end.vehicle!.diagnostics.forwardSpeedMS.toFixed(2)} m/s`);
    assert.equal(end.vehicle!.diagnostics.wheelsInContactCount, 4);
    assert.equal(end.vehicle!.diagnostics.invalidForceCount, 0);
    assert.equal(end.vehicle!.diagnostics.numericalSanitizationsCount, 0);
    assert.ok(Number.isFinite(end.telemetry!.coolantTempC));
    assert.ok(Number.isFinite(end.telemetry!.steeringAligningTorqueNm));
  });
});
