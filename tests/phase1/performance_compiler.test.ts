import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE_ARCHITECTURE_LIST, getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import {
  buildEngineBlueprintFromWorkshopConfig,
  compileWorkshopEngineProfile,
} from '../../src/engine/performance/EnginePerformanceBridge';
import { compileEngineRuntimeProfile } from '../../src/engineering/engine/compiler/EngineRuntimeCompiler';
import { ENGINE_MODEL_VERSION } from '../../src/engineering/engine/compiler/EngineRuntimeProfile';
import { validateRuntimeProfile } from '../../src/engineering/engine/compiler/RuntimeProfileValidation';
import { interpolateRpmTableStrict, interpolateRpmTableOrNull } from '../../src/engineering/engine/performance/PerformanceInterpolation';
import {
  calculateBsfcGKwh,
  wattsToKw,
  wattsToMechanicalHp,
  wattsToMetricPs,
} from '../../src/engineering/engine/performance/PerformanceTypes';
import { validatePerformanceCurves } from '../../src/engineering/engine/performance/PerformanceValidation';
import { calculateAngularVelocityFromRpm } from '../../src/engineering/vehicle/calculations/engineCalculations';

const near = (actual: number, expected: number, tol = 1e-4) => {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `Expected ${actual} within ${tol} of ${expected} (diff=${Math.abs(actual - expected)})`,
  );
};

describe('Phase 1 — Performance Curves & Unit Conversions', () => {
  it('enforces P = T * omega and T = BMEP * Vd / cycleFactor on every compiled sample', () => {
    for (const arch of ENGINE_ARCHITECTURE_LIST) {
      const cfg = buildDefaultEngineConfig(arch);
      const { profile } = compileWorkshopEngineProfile(cfg, arch);
      const cycleFactor = arch.isRotary ? 2 * Math.PI : 4 * Math.PI;

      const check = validatePerformanceCurves(profile.torqueCurve, profile.powerCurve);
      assert.equal(check.valid, true, `${arch.family}: ${check.errors.join('; ')}`);

      for (const s of profile.torqueCurve.samples) {
        const omega = calculateAngularVelocityFromRpm(s.rpm);
        near(s.brakePowerWatts, s.brakeTorqueNm * omega, 0.5);
        near(s.brakeTorqueNm, (s.bmepPa * profile.displacementM3) / cycleFactor, 0.05);
      }

      assert.ok(profile.peakPowerWatts > 0, `${arch.family} peak power must be > 0`);
      assert.ok(profile.peakTorqueNm > 0, `${arch.family} peak torque must be > 0`);
      assert.ok(profile.bestBsfcGKwh !== null && profile.bestBsfcGKwh > 150 && profile.bestBsfcGKwh < 650);
    }
  });

  it('converts W to kW, mechanical hp, metric PS, and BSFC accurately', () => {
    near(wattsToKw(100_000), 100, 1e-9);
    near(wattsToMechanicalHp(74_569.9872), 100, 1e-6);
    near(wattsToMetricPs(73_549.875), 100, 1e-6);
    assert.equal(calculateBsfcGKwh(0.005, 0), null);
    near(calculateBsfcGKwh(0.005, 72_000)!, (0.005 * 3600 * 1000) / 72, 1e-6);
  });

  it('does not silently extrapolate compiled lookup tables outside RPM range', () => {
    const arch = getEngineArchitecture('I4');
    const { profile } = compileWorkshopEngineProfile(buildDefaultEngineConfig(arch), arch);
    const table = profile.lookupTables.wotTorqueNmByRpm;
    assert.throws(() => interpolateRpmTableStrict(table, 100), RangeError);
    assert.throws(() => interpolateRpmTableStrict(table, profile.overRevLimitRpm + 500), RangeError);
    assert.equal(interpolateRpmTableOrNull(table, 100), null);
    assert.ok(Number.isFinite(interpolateRpmTableStrict(table, 3500)));
  });
});

describe('Phase 1 — EngineRuntimeCompiler Determinism & Validation', () => {
  it('compiles identical deterministic profiles across repeated runs and rejects invalid inputs', () => {
    const arch = getEngineArchitecture('V8');
    const cfg = buildDefaultEngineConfig(arch);
    const bp = buildEngineBlueprintFromWorkshopConfig(cfg, arch, { id: 'det-v8', name: 'Det V8' });

    const a = compileEngineRuntimeProfile(bp);
    const b = compileEngineRuntimeProfile(bp);
    assert.equal(a.modelVersion, ENGINE_MODEL_VERSION);
    assert.equal(a.peakTorqueNm, b.peakTorqueNm);
    assert.equal(a.peakPowerWatts, b.peakPowerWatts);
    assert.deepEqual(a.lookupTables.wotTorqueNmByRpm, b.lookupTables.wotTorqueNmByRpm);
    assert.equal(validateRuntimeProfile(a).valid, true);

    assert.throws(() => compileEngineRuntimeProfile({ ...bp, boreM: 0 }), RangeError);
    assert.throws(() => compileEngineRuntimeProfile({ ...bp, compressionRatio: 1.0 }), RangeError);
    assert.throws(() => compileEngineRuntimeProfile({ ...bp, redlineRpm: 500 }), RangeError);
  });
});
