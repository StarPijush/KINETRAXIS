import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import { compileWorkshopEngineProfile } from '../../src/engine/performance/EnginePerformanceBridge';
import { buildFactoryEnginePresets } from '../../src/engine/presets/enginePresets';
import { getDrivetrainPreset } from '../../src/engineering/drivetrain/DifferentialDefinition';
import { compileDrivetrainRuntimeProfile } from '../../src/engineering/drivetrain/DrivetrainCompiler';
import { calculateRpmAfterUpshift } from '../../src/engineering/drivetrain/GearRatioCalculator';
import { calculateEngineRpmAtSpeedMS, calculateVehicleSpeedKmh, calculateVehicleSpeedMS, calculateVehicleSpeedMph } from '../../src/engineering/drivetrain/VehicleSpeedCalculator';
import { calculateWheelTorqueNm } from '../../src/engineering/drivetrain/WheelTorqueCalculator';
import { evaluateVehicleEngineCompatibility } from '../../src/integration/garage/EngineInstallationService';

const near = (actual: number, expected: number, tol = 1e-4) => {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `Expected ${actual} within ${tol} of ${expected} (diff=${Math.abs(actual - expected)})`,
  );
};

describe('Phase 1 — Drivetrain Engineering Domain', () => {
  it('computes wheel torque, road speed (m/s, km/h, mph), inverse RPM, and shift RPM drops', () => {
    const preset = getDrivetrainPreset('KX01_6MT_STD');
    const overall1 = preset.gearbox.forwardRatios[0] * preset.differential.finalDriveRatio;
    const eff = preset.gearbox.efficiency * preset.differential.efficiency;

    near(calculateWheelTorqueNm(250, overall1, eff), 250 * overall1 * eff, 1e-6);

    const vMS = calculateVehicleSpeedMS(6000, overall1, preset.loadedWheelRadiusM);
    const vKmh = calculateVehicleSpeedKmh(6000, overall1, preset.loadedWheelRadiusM);
    const vMph = calculateVehicleSpeedMph(6000, overall1, preset.loadedWheelRadiusM);
    near(vKmh, vMS * 3.6, 1e-6);
    near(vMph, vMS * 2.2369362920544, 1e-5);
    near(calculateEngineRpmAtSpeedMS(vMS, overall1, preset.loadedWheelRadiusM), 6000, 1e-4);

    const rpmAfterShift = calculateRpmAfterUpshift(7000, 3.62, 2.18);
    near(rpmAfterShift, 7000 * (2.18 / 3.62), 1e-4);
  });

  it('compiles a valid DrivetrainRuntimeProfile with descending speeds-inverse progression', () => {
    const preset = getDrivetrainPreset('KX01_6MT_HD');
    const dt = compileDrivetrainRuntimeProfile({
      preset,
      engineRedlineRpm: 7200,
      enginePeakTorqueNm: 420,
    });
    assert.equal(dt.gears.length, 6);
    for (let i = 1; i < dt.gears.length; i++) {
      assert.ok(dt.gears[i].speedAtRedlineKmh > dt.gears[i - 1].speedAtRedlineKmh);
      assert.ok(dt.gears[i].wheelTorqueAtPeakEngineTorqueNm < dt.gears[i - 1].wheelTorqueAtPeakEngineTorqueNm);
    }
    assert.equal(dt.gears[dt.gears.length - 1].rpmAfterUpshift, null);
  });
});

describe('Phase 1 — Garage Integration & Legacy Config Compatibility', () => {
  it('populates real compiled torque, power, redline, and cooling demand on Garage compatibility reports', () => {
    const presets = buildFactoryEnginePresets();
    const na = presets.find((p) => p.id === 'KX01_ENG_I4_2000_NA')!;
    const turbo = presets.find((p) => p.id === 'KX01_ENG_I4_2000_TURBO')!;

    const naReport = evaluateVehicleEngineCompatibility(na, 'kx-01-roadster');
    const turboReport = evaluateVehicleEngineCompatibility(turbo, 'kx-01-roadster');

    assert.equal(naReport.compatibility.status, 'COMPATIBLE');
    assert.ok(naReport.peakPowerWatts > 80_000);
    assert.ok(naReport.peakTorqueNm > 150);
    assert.ok(naReport.coolantHeatRejectionWatts > 0);
    assert.ok(turboReport.peakPowerWatts > naReport.peakPowerWatts);
    assert.ok(turboReport.peakTorqueNm > naReport.peakTorqueNm);
  });

  it('compiles legacy v1 EngineWorkshopConfig lacking optional Phase 1 fields cleanly', () => {
    const arch = getEngineArchitecture('I4');
    const legacyCfg = buildDefaultEngineConfig(arch);
    delete legacyCfg.fuelAndIgnition.fuelId;
    delete legacyCfg.fuelAndIgnition.targetAfr;
    delete legacyCfg.induction.advancedType;
    delete legacyCfg.drivetrainPresetId;

    const { profile } = compileWorkshopEngineProfile(legacyCfg, arch);
    assert.ok(profile.peakPowerWatts > 0);
    assert.ok(profile.peakTorqueNm > 0);
  });
});
