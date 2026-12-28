import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import { buildEngineBlueprintFromWorkshopConfig } from '../../src/engine/performance/EnginePerformanceBridge';
import { evaluateMechanicalEfficiency } from '../../src/engineering/engine/friction/MechanicalEfficiency';
import { evaluateInduction } from '../../src/engineering/engine/induction/BoostPressureModel';
import { evaluateIntercooler } from '../../src/engineering/engine/induction/IntercoolerModel';
import { evaluateEngineConstraints } from '../../src/engineering/engine/limits/EngineConstraints';
import { evaluateKnockRisk } from '../../src/engineering/engine/limits/KnockRiskModel';
import { evaluateSteadyStateThermalBalance } from '../../src/engineering/engine/limits/ThermalModel';

const near = (actual: number, expected: number, tol = 1e-4) => {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `Expected ${actual} within ${tol} of ${expected} (diff=${Math.abs(actual - expected)})`,
  );
};

describe('Phase 1 — Friction & Mechanical Efficiency (No Double Counting)', () => {
  it('enforces BMEP = IMEP - FMEP - PMEP strictly for reciprocating and rotary engines', () => {
    const rec = evaluateMechanicalEfficiency({
      rpm: 4000,
      displacementM3: 0.002,
      isRotary: false,
      imepPa: 1_200_000,
      indicatedTorqueNm: (1_200_000 * 0.002) / (4 * Math.PI),
      indicatedPowerWatts: ((1_200_000 * 0.002) / (4 * Math.PI)) * ((2 * Math.PI * 4000) / 60),
      meanPistonSpeedMS: (2 * 0.086 * 4000) / 60,
      estimatedPeakCylinderPressurePa: 7_000_000,
      ambientPressurePa: 101_325,
      manifoldPressurePa: 98_000,
      exhaustBackpressurePa: 115_000,
      valvesPerCylinder: 4,
    });
    assert.ok(rec.fmepPa > 0);
    assert.ok(rec.pmepPa > 0);
    near(rec.bmepPa, rec.imepPa - rec.fmepPa - rec.pmepPa, 1e-3);
    assert.ok(rec.mechanicalEfficiency > 0.5 && rec.mechanicalEfficiency < 1.0);
    assert.ok(rec.brakePowerWatts < rec.indicatedPowerWatts);

    const rot = evaluateMechanicalEfficiency({
      rpm: 6000,
      displacementM3: 0.001308,
      isRotary: true,
      imepPa: 1_050_000,
      indicatedTorqueNm: (1_050_000 * 0.001308) / (2 * Math.PI),
      indicatedPowerWatts: ((1_050_000 * 0.001308) / (2 * Math.PI)) * ((2 * Math.PI * 6000) / 60),
      meanPistonSpeedMS: 0,
      estimatedPeakCylinderPressurePa: 6_200_000,
      ambientPressurePa: 101_325,
      manifoldPressurePa: 98_000,
      exhaustBackpressurePa: 118_000,
      valvesPerCylinder: 0,
    });
    assert.equal(rot.frictionBreakdown.valvetrainPa, 0);
    near(rot.bmepPa, rot.imepPa - rot.fmepPa - rot.pmepPa, 1e-3);
  });
});

describe('Phase 1 — Forced Induction & Intercooler', () => {
  it('supports NA, single-turbo, twin-turbo, supercharged, and twincharged induction', () => {
    const arch = getEngineArchitecture('I4');
    const modes = ['naturally-aspirated', 'single-turbo', 'twin-turbo', 'supercharged', 'twincharged'] as const;

    for (const mode of modes) {
      const cfg = buildDefaultEngineConfig(arch);
      cfg.induction.advancedType = mode;
      cfg.induction.targetBoostPa = mode === 'naturally-aspirated' ? 0 : 100_000;
      cfg.induction.wastegateLimitPa = mode === 'naturally-aspirated' ? 0 : 180_000;
      const bp = buildEngineBlueprintFromWorkshopConfig(cfg, arch);
      const res = evaluateInduction({ blueprint: bp, rpm: 5500, throttle: 1.0 });
      assert.equal(res.type, mode);
      assert.ok(Number.isFinite(res.manifoldPressurePa) && res.manifoldPressurePa > 0);
      assert.ok(Number.isFinite(res.intakeTemperatureK) && res.intakeTemperatureK > 250);

      if (mode === 'naturally-aspirated') {
        near(res.preThrottleBoostPa, 0, 1e-6);
        near(res.parasiticPowerWatts, 0, 1e-6);
      } else {
        assert.ok(res.preThrottleBoostPa > 20_000, `${mode} should produce positive boost at 5500 RPM`);
        assert.ok(res.pressureRatio > 1.2);
      }
      if (mode === 'supercharged' || mode === 'twincharged') {
        assert.ok(res.parasiticPowerWatts > 0, `${mode} must subtract positive belt parasitic power`);
      }
      if (mode === 'single-turbo' || mode === 'twin-turbo') {
        assert.ok(res.addedExhaustBackpressurePa > 0, `${mode} must add turbine exhaust backpressure`);
        assert.ok(res.compressorStatus !== null);
        assert.equal(res.compressorStatus!.confidence, 'ESTIMATED_APPROXIMATE');
      }
    }
  });

  it('cools compressed air and applies pressure drop in intercooler model', () => {
    const ic = evaluateIntercooler({
      inletTempK: 390,
      inletPressurePa: 200_000,
      ambientTempK: 295,
      effectiveness: 0.75,
      pressureDropPa: 8_000,
      massFlowRatio: 1.0,
    });
    near(ic.outletTempK, 390 - 0.75 * (390 - 295), 1e-6);
    near(ic.outletPressurePa, 192_000, 1e-6);
  });
});

describe('Phase 1 — Knock Screening, Steady-State Thermal & Constraints', () => {
  it('flags high boost + low octane + hot intake as higher knock risk and returns INSUFFICIENT_DATA on missing params', () => {
    const arch = getEngineArchitecture('I4');
    const cfg = buildDefaultEngineConfig(arch);
    cfg.fuelAndIgnition.fuelId = 'petrol_91';
    const bp = buildEngineBlueprintFromWorkshopConfig(cfg, arch);

    const risk = evaluateKnockRisk({
      blueprint: bp,
      rpm: 3500,
      manifoldPressurePa: 220_000,
      intakeTemperatureK: 345,
      equivalenceRatio: 0.92,
    });
    assert.equal(risk.status, 'LIMIT_EXCEEDED');
    assert.equal(risk.confidence, 'ESTIMATED_APPROXIMATE');

    const missing = evaluateKnockRisk({
      blueprint: bp,
      rpm: 3500,
      manifoldPressurePa: 0,
      intakeTemperatureK: 300,
      equivalenceRatio: 1.0,
    });
    assert.equal(missing.status, 'INSUFFICIENT_DATA');
  });

  it('conserves steady-state thermal energy balance and refuses SAFE_WITHIN_MODEL when data is missing', () => {
    const thermal = evaluateSteadyStateThermalBalance({
      fuelEnergyInputWatts: 360_000,
      brakePowerWatts: 120_000,
      frictionPowerWatts: 18_000,
      coolingCapacityWatts: 85_000,
      isRotary: false,
    });
    const sum =
      thermal.brakePowerWatts +
      thermal.coolantHeatRejectionWatts +
      thermal.oilHeatRejectionWatts +
      thermal.exhaustHeatRejectionWatts +
      thermal.miscRadiationHeatWatts;
    near(sum, 360_000, 1.0);
    assert.equal(thermal.confidence, 'ESTIMATED_APPROXIMATE');

    const arch = getEngineArchitecture('I4');
    const bp = buildEngineBlueprintFromWorkshopConfig(buildDefaultEngineConfig(arch), arch);
    bp.coolingCapacityWatts = 0;
    bp.injectorFlowKgS = 0;
    const badThermal = evaluateSteadyStateThermalBalance({
      fuelEnergyInputWatts: 200_000,
      brakePowerWatts: 60_000,
      frictionPowerWatts: 10_000,
      coolingCapacityWatts: 0,
      isRotary: false,
    });
    const report = evaluateEngineConstraints({
      blueprint: bp,
      rpm: 6000,
      manifoldPressurePa: 101_325,
      fuelMassFlowKgS: 0.01,
      knockRisk: evaluateKnockRisk({
        blueprint: bp,
        rpm: 6000,
        manifoldPressurePa: 101_325,
        intakeTemperatureK: 295,
        equivalenceRatio: 1.0,
      }),
      thermal: badThermal,
    });
    assert.equal(report.overallStatus, 'INSUFFICIENT_DATA');
    assert.ok(report.insufficientDataFields.length >= 2);
  });
});
