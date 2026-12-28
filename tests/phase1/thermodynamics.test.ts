import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE_ARCHITECTURE_LIST, getEngineArchitecture } from '../../src/engine/architecture/engineArchitectures';
import { buildDefaultEngineConfig } from '../../src/engine/library/EngineLibraryTypes';
import { buildEngineBlueprintFromWorkshopConfig } from '../../src/engine/performance/EnginePerformanceBridge';
import { calculateAirDensity, calculateAirMassFlow } from '../../src/engineering/engine/thermodynamics/AirflowModel';
import { evaluateCombustion } from '../../src/engineering/engine/thermodynamics/CombustionModel';
import { computeCompressionGeometry, calculateIdealOttoEfficiency, calculateIdealDieselEfficiency } from '../../src/engineering/engine/thermodynamics/CompressionModel';
import { evaluateEngineThermodynamics } from '../../src/engineering/engine/thermodynamics/EngineThermodynamics';
import { FUEL_CATALOG, FUEL_LIST, calculateFuelEnergyInputWatts, calculateFuelMassFlow, getFuelDefinition } from '../../src/engineering/engine/thermodynamics/FuelModel';
import { buildEstimatedVeMap, interpolateVeMap } from '../../src/engineering/engine/thermodynamics/VolumetricEfficiency';

const near = (actual: number, expected: number, tol = 1e-6) => {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `Expected ${actual} within ${tol} of ${expected} (diff=${Math.abs(actual - expected)})`,
  );
};

describe('Phase 1 — Fuels & Provenance', () => {
  it('defines reference literature fuels with positive LHV and stoich AFR', () => {
    assert.equal(FUEL_LIST.length, 6);
    for (const fuel of FUEL_LIST) {
      assert.equal(fuel.provenance, 'REFERENCE_LITERATURE');
      assert.ok(fuel.lowerHeatingValueJKg > 15_000_000);
      assert.ok(fuel.stoichAfr > 5 && fuel.stoichAfr < 16);
      assert.ok(fuel.densityKgM3 > 600);
    }
    near(calculateFuelMassFlow(0.1, 14.7), 0.1 / 14.7, 1e-9);
    near(calculateFuelEnergyInputWatts(0.01, FUEL_CATALOG.petrol_95.lowerHeatingValueJKg), 437_000, 1e-6);
  });

  it('rejects non-positive AFR and negative mass flow', () => {
    assert.throws(() => calculateFuelMassFlow(-0.01, 14.7), RangeError);
    assert.throws(() => calculateFuelMassFlow(0.1, 0), RangeError);
    assert.throws(() => getFuelDefinition('jet_a1' as never), RangeError);
  });
});

describe('Phase 1 — Compression, VE & Airflow', () => {
  it('computes compression geometry accurately for all 11 architectures including Wankel rotary', () => {
    for (const arch of ENGINE_ARCHITECTURE_LIST) {
      const cfg = buildDefaultEngineConfig(arch);
      const bp = buildEngineBlueprintFromWorkshopConfig(cfg, arch);
      const geom = computeCompressionGeometry(bp);
      assert.ok(geom.totalDisplacementM3 > 0);
      assert.ok(geom.clearancePerChamberM3 > 0);
      near(geom.compressionRatio, bp.compressionRatio, 1e-5);
      if (arch.isRotary) {
        assert.ok(geom.geometryNote.toLowerCase().includes('wankel'));
      }
    }
  });

  it('computes Otto and Diesel ideal cycle efficiencies within physical bounds', () => {
    const otto10 = calculateIdealOttoEfficiency(10, 1.35);
    const otto12 = calculateIdealOttoEfficiency(12, 1.35);
    assert.ok(otto10 > 0.4 && otto10 < 0.75);
    assert.ok(otto12 > otto10);
    const diesel18 = calculateIdealDieselEfficiency(18, 2.0, 1.37);
    assert.ok(diesel18 > 0.5 && diesel18 < 0.8);
  });

  it('throws on VE map queries outside validated RPM range (no silent extrapolation)', () => {
    const arch = getEngineArchitecture('I4');
    const bp = buildEngineBlueprintFromWorkshopConfig(buildDefaultEngineConfig(arch), arch);
    const veMap = buildEstimatedVeMap(bp);
    assert.equal(veMap.source, 'estimated');
    const maxRpm = veMap.points[veMap.points.length - 1].rpm;
    assert.throws(() => interpolateVeMap(veMap, -100), RangeError);
    assert.throws(() => interpolateVeMap(veMap, maxRpm + 1000), RangeError);
    const mid = interpolateVeMap(veMap, 4000);
    assert.ok(mid.ve > 0.5 && mid.ve <= 1.35);
  });

  it('computes ideal-gas air density and 4-stroke vs Wankel mass airflow', () => {
    const rho = calculateAirDensity(101_325, 293.15);
    near(rho, 1.204, 0.01);
    const flow4s = calculateAirMassFlow({
      totalDisplacementM3: 0.002,
      airDensityKgM3: rho,
      volumetricEfficiency: 0.9,
      rpm: 6000,
      isRotary: false,
    });
    const flowRotary = calculateAirMassFlow({
      totalDisplacementM3: 0.002,
      airDensityKgM3: rho,
      volumetricEfficiency: 0.9,
      rpm: 6000,
      isRotary: true,
    });
    near(flowRotary, flow4s * 2, 1e-9);
  });
});

describe('Phase 1 — Combustion & Indicated Thermodynamics', () => {
  it('caps indicated thermal efficiency strictly below Carnot ceiling and matches IMEP = cycleFactor * T / Vd', () => {
    const fuel = getFuelDefinition('petrol_95');
    const vd = 0.002;
    const res = evaluateCombustion({
      fuel,
      rpm: 5000,
      totalDisplacementM3: vd,
      compressionRatio: 11,
      intakePressurePa: 101_325,
      intakeTemperatureK: 295,
      airMassFlowKgS: 0.085,
      fuelMassFlowKgS: 0.085 / 12.8,
      equivalenceRatio: 14.7 / 12.8,
      combustionEfficiency: 0.92,
      sparkAdvanceDeg: 20,
      isRotary: false,
    });
    assert.ok(res.indicatedThermalEfficiency > 0 && res.indicatedThermalEfficiency < 0.65);
    assert.ok(res.indicatedPowerWatts > 0);
    const expectedImep = (4 * Math.PI * res.indicatedTorqueNm) / vd;
    near(res.imepPa, expectedImep, 1e-3);
  });

  it('produces valid finite thermodynamic results across all 11 architectures', () => {
    for (const arch of ENGINE_ARCHITECTURE_LIST) {
      const bp = buildEngineBlueprintFromWorkshopConfig(buildDefaultEngineConfig(arch), arch);
      const out = evaluateEngineThermodynamics({
        blueprint: bp,
        rpm: Math.min(4500, bp.redlineRpm),
        throttle: 1.0,
        manifoldPressurePa: 101_325,
        intakeTemperatureK: 293.15,
        exhaustBackpressurePa: 112_000,
      });
      assert.ok(Number.isFinite(out.indicatedPowerWatts) && out.indicatedPowerWatts > 0);
      assert.ok(Number.isFinite(out.imepPa) && out.imepPa > 0);
      assert.equal(out.confidence, 'ESTIMATED_MODEL');
    }
  });
});
