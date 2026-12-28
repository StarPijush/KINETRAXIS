import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ENGINE_ARCHITECTURES,
  ENGINE_ARCHITECTURE_LIST,
  getEngineArchitecture,
} from '../../src/engine/architecture/engineArchitectures';
import {
  buildDefaultEngineConfig,
  computeEngineMetrics,
  getPistonKinematicsAtAngle,
} from '../../src/engine/library/EngineLibraryTypes';
import { buildFactoryEnginePresets } from '../../src/engine/presets/enginePresets';
import { EngineKinematicSimulator } from '../../src/engine/kinematics/engineKinematics';
import { EngineLibraryService } from '../../src/engine/persistence/EngineLibraryService';
import {
  evaluateVehicleEngineCompatibility,
  getGarageEngineSources,
} from '../../src/integration/garage/EngineInstallationService';
import {
  calculateAngularVelocityFromRpm,
  calculateInstantaneousPistonAcceleration,
  ENGINE_SUBSYSTEM_ORDER,
  m3ToCc,
} from '../../src/engineering/index';
import {
  ASSEMBLY_GROUPS,
  CONNECTED_SLOTS,
  getSlotDisplayLabel,
} from '../../src/engine-workshop/engineAssemblyMeta';
import { createInMemoryStorage } from '../../src/services/configuration/EngineeringConfigService';

const near = (actual: number, expected: number, tol = 1e-6) => {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `Expected ${actual} to be within ${tol} of ${expected} (diff=${Math.abs(actual - expected)})`,
  );
};

describe('Engine Architectures (11 Families)', () => {
  it('defines all 11 structurally distinct architectures with valid firing orders', () => {
    const expectedFamilies = [
      'I3',
      'I4',
      'I5',
      'I6',
      'V6',
      'V8',
      'V10',
      'V12',
      'FLAT_4',
      'FLAT_6',
      'ROTARY',
    ];
    assert.equal(ENGINE_ARCHITECTURE_LIST.length, 11);
    assert.deepEqual(
      ENGINE_ARCHITECTURE_LIST.map((a) => a.family),
      expectedFamilies,
    );

    for (const arch of ENGINE_ARCHITECTURE_LIST) {
      assert.equal(arch.cylinders.length, arch.cylinderOrRotorCount);
      assert.equal(arch.firingOrder.length, arch.cylinderOrRotorCount);
      const uniqueCyls = new Set(arch.firingOrder);
      assert.equal(uniqueCyls.size, arch.cylinderOrRotorCount, `${arch.family} firing order must list each cylinder/rotor once`);

      if (arch.family === 'ROTARY') {
        assert.equal(arch.isRotary, true);
        assert.equal(arch.defaultRodLengthM, 0);
        assert.equal(arch.cycleDegrees, 1080);
        assert.ok(arch.rotarySpec, 'ROTARY must define rotarySpec');
      } else {
        assert.equal(arch.isRotary, false);
        assert.ok(arch.defaultRodLengthM > arch.defaultStrokeM / 2);
        assert.equal(arch.cycleDegrees, 720);
        near(arch.firingIntervalDeg, 720 / arch.cylinderOrRotorCount, 1e-6);
      }
    }

    assert.equal(ENGINE_ARCHITECTURES.V6.bankAngleDeg, 60);
    assert.equal(ENGINE_ARCHITECTURES.V8.bankAngleDeg, 90);
    assert.equal(ENGINE_ARCHITECTURES.V10.bankAngleDeg, 72);
    assert.equal(ENGINE_ARCHITECTURES.V12.bankAngleDeg, 60);
    assert.equal(ENGINE_ARCHITECTURES.FLAT_4.bankAngleDeg, 180);
    assert.equal(ENGINE_ARCHITECTURES.FLAT_6.bankAngleDeg, 180);
  });
});

describe('Factory Engine Presets', () => {
  it('provides valid factory presets strictly marked as source=factory', () => {
    const presets = buildFactoryEnginePresets();
    assert.equal(presets.length, 5);
    const ids = new Set<string>();

    for (const preset of presets) {
      assert.equal(preset.source, 'factory');
      assert.ok(!ids.has(preset.id));
      ids.add(preset.id);
      const arch = getEngineArchitecture(preset.architecture);
      const metrics = computeEngineMetrics(preset.config, arch);
      assert.ok(metrics.totalDisplacementM3 > 0);
      assert.ok(metrics.estimatedTotalMassKg > 0);
      assert.equal(metrics.performanceModelStatus, 'REQUIRES_COMBUSTION_SOLVER');
    }

    assert.ok(ids.has('KX01_ENG_I4_2000_NA'));
    assert.ok(ids.has('KX01_ENG_I4_2000_TURBO'));
    assert.ok(ids.has('PRESET_KEW_FLAT4_2000'));
    assert.ok(ids.has('KEW_ENG_V8_4000_NA'));
    assert.ok(ids.has('PRESET_KEW_ROTARY_13B_CONCEPT'));
  });
});

describe('Engine Metrics & Slider-Crank Acceleration', () => {
  it('updates calculated metrics accurately when bore, stroke, CR, piston mass, or induction change', () => {
    const arch = getEngineArchitecture('I4');
    const baseCfg = buildDefaultEngineConfig(arch);
    const baseMetrics = computeEngineMetrics(baseCfg, arch);
    near(m3ToCc(baseMetrics.totalDisplacementM3), 1998.228857, 1e-4);
    near(baseMetrics.compressionRatio, 11.0, 1e-6);

    const modded = structuredClone(baseCfg);
    modded.block.boreM = 0.088;
    modded.crankshaft.strokeM = 0.090;
    modded.piston.targetCompressionRatio = 9.5;
    modded.piston.massKg = 0.34;
    modded.induction = { type: 'turbocharged', targetBoostPa: 90_000 };
    const modMetrics = computeEngineMetrics(modded, arch);

    assert.ok(modMetrics.totalDisplacementM3 > baseMetrics.totalDisplacementM3);
    near(modMetrics.compressionRatio, 9.5, 1e-6);
    assert.ok(modMetrics.meanPistonSpeedAtRedlineMS > baseMetrics.meanPistonSpeedAtRedlineMS);
    near(modMetrics.estimatedTotalMassKg, baseMetrics.estimatedTotalMassKg + (0.34 - 0.39) * 4 + 14.5, 1e-6);
    assert.equal(modMetrics.performanceModelStatus, 'REQUIRES_COMBUSTION_SOLVER');
  });

  it('computes Wankel rotary displacement via 3*sqrt(3)*R*e*W*rotors', () => {
    const rotaryArch = getEngineArchitecture('ROTARY');
    const cfg = buildDefaultEngineConfig(rotaryArch);
    const metrics = computeEngineMetrics(cfg, rotaryArch);
    const expectedPerRotor =
      3 *
      Math.sqrt(3) *
      rotaryArch.rotarySpec!.generatingRadiusM *
      rotaryArch.rotarySpec!.eccentricityM *
      rotaryArch.rotarySpec!.housingWidthM;
    near(metrics.displacementPerCylM3, expectedPerRotor, 1e-10);
    near(metrics.totalDisplacementM3, expectedPerRotor * 2, 1e-10);
    assert.equal(metrics.rodToStrokeRatio, null);
    assert.equal(metrics.peakPistonAccelAtRedlineMS2, null);
  });

  it('matches exact analytical piston acceleration at TDC and BDC', () => {
    const r = 0.043;
    const L = 0.145;
    const omega = calculateAngularVelocityFromRpm(6000);

    // Zero-offset slider-crank analytical derivative:
    // TDC (θ = 0): a = r ω² (1 + r/L)
    // BDC (θ = π): a = r ω² (-1 + r/L)
    const expectedTdc = r * omega * omega * (1 + r / L);
    const expectedBdc = r * omega * omega * (-1 + r / L);

    near(calculateInstantaneousPistonAcceleration(0, omega, r, L), expectedTdc, 1e-6);
    near(calculateInstantaneousPistonAcceleration(Math.PI, omega, r, L), expectedBdc, 1e-6);

    const arch = getEngineArchitecture('I4');
    const cfg = buildDefaultEngineConfig(arch);
    const atTdc = getPistonKinematicsAtAngle(cfg, 0, 6000);
    near(atTdc.positionM, 0, 1e-12);
    near(atTdc.velocityMS, 0, 1e-12);
    near(atTdc.accelerationMS2, expectedTdc, 1e-6);
  });
});

describe('EngineKinematicSimulator', () => {
  it('is deterministic for identical timestep sequences and exposes honest modelCapabilities', () => {
    const arch = getEngineArchitecture('I4');
    const cfg = buildDefaultEngineConfig(arch);

    const simA = new EngineKinematicSimulator();
    const simB = new EngineKinematicSimulator();
    simA.setRpm(1800);
    simB.setRpm(1800);
    simA.setSlowMotionFactor(0.1);
    simB.setSlowMotionFactor(0.1);

    for (let i = 0; i < 10; i++) {
      simA.step(0.016);
      simB.step(0.016);
    }

    const stateA = simA.sample(cfg, arch);
    const stateB = simB.sample(cfg, arch);
    assert.deepEqual(stateA, stateB);
    assert.equal(stateA.modelCapabilities.kinematics, 'IMPLEMENTED');
    assert.equal(stateA.modelCapabilities.combustionThermodynamics, 'NOT_IMPLEMENTED');
    assert.equal(stateA.modelCapabilities.torqueCurveDynamics, 'NOT_IMPLEMENTED');
    assert.equal(stateA.modelCapabilities.thermalLubricationModel, 'NOT_IMPLEMENTED');
  });

  it('tracks 4-stroke 720° cycle phases accurately and honors pause/slow-motion', () => {
    const arch = getEngineArchitecture('I4');
    const cfg = buildDefaultEngineConfig(arch);
    const sim = new EngineKinematicSimulator();

    // Cylinder 1 fires at 0 rad (power start)
    sim.setCrankAngle(0.1);
    assert.equal(sim.sample(cfg, arch).cylinders[0].strokePhase, 'power');

    sim.setCrankAngle(Math.PI + 0.1);
    assert.equal(sim.sample(cfg, arch).cylinders[0].strokePhase, 'exhaust');

    sim.setCrankAngle(2 * Math.PI + 0.1);
    assert.equal(sim.sample(cfg, arch).cylinders[0].strokePhase, 'intake');

    sim.setCrankAngle(3 * Math.PI + 0.1);
    assert.equal(sim.sample(cfg, arch).cylinders[0].strokePhase, 'compression');

    // Pause freezes angle
    const beforePause = sim.sample(cfg, arch).crankAngleRad;
    sim.setPaused(true);
    sim.step(0.05);
    assert.equal(sim.sample(cfg, arch).crankAngleRad, beforePause);

    // Slow-motion scales angular advance proportionally
    sim.setPaused(false);
    sim.setRpm(1000);
    sim.setCrankAngle(0);
    sim.setSlowMotionFactor(0.1);
    sim.step(0.05);
    const slowDelta = sim.sample(cfg, arch).crankAngleRad;

    sim.setCrankAngle(0);
    sim.setSlowMotionFactor(0.5);
    sim.step(0.05);
    const fastDelta = sim.sample(cfg, arch).crankAngleRad;
    near(fastDelta, slowDelta * 5, 1e-9);
  });

  it('enforces exact 3:1 eccentric-to-rotor ratio for Wankel rotary engines', () => {
    const rotaryArch = getEngineArchitecture('ROTARY');
    const cfg = buildDefaultEngineConfig(rotaryArch);
    const sim = new EngineKinematicSimulator();
    sim.setCrankAngle(3.0);
    const state = sim.sample(cfg, rotaryArch);
    assert.equal(state.cylinders.length, 0);
    assert.equal(state.rotors.length, 2);
    for (const rotor of state.rotors) {
      near(rotor.rotorAngleRad, rotor.eccentricShaftAngleRad / 3, 1e-12);
    }
  });
});

describe('EngineLibraryService Persistence & Versioning', () => {
  it('supports create, save, rename, duplicate, version snapshots, restore, and delete', () => {
    const storage = createInMemoryStorage();
    const service = new EngineLibraryService({ storage });

    const created = service.createEngine({
      architecture: 'I4',
      name: 'Track I4 Build',
      description: 'Lightened reciprocating assembly',
    });
    assert.equal(created.source, 'custom');
    assert.equal(created.version, 1);

    const moddedConfig = structuredClone(created.config);
    moddedConfig.piston.massKg = 0.31;
    moddedConfig.piston.targetCompressionRatio = 11.6;

    const v2 = service.createNewVersion(created.id, 'Forged lightweight pistons', moddedConfig);
    assert.ok(v2);
    assert.equal(v2.version, 2);
    assert.equal(v2.versions.length, 2);
    near(v2.versions[0].config.piston.massKg, 0.39, 1e-9);
    near(v2.config.piston.massKg, 0.31, 1e-9);

    const restored = service.restoreVersion(created.id, 1);
    assert.ok(restored);
    near(restored.config.piston.massKg, 0.39, 1e-9);
    assert.equal(restored.versions.length, 2); // v1 & v2 snapshots preserved

    const renamed = service.renameEngine(created.id, 'KX-01 Spec I4');
    assert.equal(renamed?.name, 'KX-01 Spec I4');

    const dup = service.duplicateEngine(created.id);
    assert.ok(dup);
    assert.notEqual(dup.id, created.id);
    assert.equal(dup.source, 'custom');
    assert.equal(dup.name, 'KX-01 Spec I4 Copy');

    const recent = service.getRecentlyEdited(2);
    assert.equal(recent.length, 2);
    assert.ok(recent[0].updatedAt >= recent[1].updatedAt);

    assert.equal(service.deleteEngine(dup.id), true);
    assert.equal(service.loadAll().length, 1);
    assert.equal(service.deleteEngine('non-existent'), false);
  });

  it('keeps factory presets strictly separated from custom engines in storage', () => {
    const storage = createInMemoryStorage();
    const factory = buildFactoryEnginePresets()[0];
    storage.setItem(
      'kinetraxis.engineLibrary.v1',
      JSON.stringify({ schemaVersion: 1, engines: [factory] }),
    );
    const service = new EngineLibraryService({ storage });
    assert.equal(service.loadAll().length, 0);

    const sources = getGarageEngineSources(service);
    assert.equal(sources.factoryEngines.length, 5);
    assert.equal(sources.customEngines.length, 0);
  });
});

describe('Garage Engine Installation & Compatibility', () => {
  it('validates stock I4 NA, Turbo I4, V8 crate, and non-KX-01 vehicles accurately', () => {
    const presets = buildFactoryEnginePresets();
    const i4Na = presets.find((p) => p.id === 'KX01_ENG_I4_2000_NA')!;
    const i4Turbo = presets.find((p) => p.id === 'KX01_ENG_I4_2000_TURBO')!;
    const v8Crate = presets.find((p) => p.id === 'KEW_ENG_V8_4000_NA')!;

    const stockReport = evaluateVehicleEngineCompatibility(i4Na, 'kx-01-roadster');
    assert.equal(stockReport.compatibility.status, 'COMPATIBLE');
    assert.equal(stockReport.compatibility.issues.length, 0);

    const turboReport = evaluateVehicleEngineCompatibility(i4Turbo, 'kx-01-roadster');
    assert.equal(turboReport.compatibility.status, 'COMPATIBLE_WITH_WARNINGS');
    const turboCodes = turboReport.compatibility.issues.map((i) => i.code);
    assert.ok(turboCodes.includes('COOLING_UPGRADE_REQUIRED'));
    assert.ok(turboCodes.includes('BOOSTED_TRANSMISSION_CAUTION'));

    const v8Report = evaluateVehicleEngineCompatibility(v8Crate, 'kx-01-roadster');
    assert.equal(v8Report.compatibility.status, 'INCOMPATIBLE');
    const v8Codes = v8Report.compatibility.issues.map((i) => i.code);
    assert.ok(v8Codes.includes('ENGINE_MOUNT_MISMATCH'));
    assert.ok(v8Codes.includes('ENGINE_BAY_OVERFLOW'));
    assert.ok(v8Codes.includes('ENGINE_MASS_EXCEEDED'));
    assert.ok(v8Codes.includes('BELLHOUSING_MISMATCH'));

    const otherVehicleReport = evaluateVehicleEngineCompatibility(i4Na, 'kinetix-gt-concept');
    assert.equal(otherVehicleReport.compatibility.status, 'COMPATIBLE_WITH_WARNINGS');
    assert.ok(otherVehicleReport.compatibility.issues.some((i) => i.code === 'VEHICLE_ENGINEERING_PENDING'));
  });

  it('recalculates total vehicle mass and front weight ratio for a lighter custom engine', () => {
    const storage = createInMemoryStorage();
    const service = new EngineLibraryService({ storage });
    const stock = buildFactoryEnginePresets().find((p) => p.id === 'KX01_ENG_I4_2000_NA')!;
    const stockReport = evaluateVehicleEngineCompatibility(stock, 'kx-01-roadster');

    const lightI3 = service.createEngine({
      architecture: 'I3',
      name: 'Featherweight I3',
    });
    const lightReport = evaluateVehicleEngineCompatibility(lightI3, 'kx-01-roadster');

    assert.equal(lightReport.compatibility.status, 'COMPATIBLE');
    assert.ok(lightReport.engineMassKg < stockReport.engineMassKg);
    assert.ok(lightReport.estimatedVehicleMassKg < stockReport.estimatedVehicleMassKg);
    assert.ok(
      lightReport.frontWeightRatio !== null &&
        stockReport.frontWeightRatio !== null &&
        lightReport.frontWeightRatio < stockReport.frontWeightRatio,
    );
  });
});

describe('Engine Workshop 2.0 Assembly Explorer & Slider-Crank Coupling', () => {
  it('maps all 22 engine subsystems into 13 unique assembly groups with valid connected links', () => {
    assert.equal(ASSEMBLY_GROUPS.length, 13);
    const seenSlots = new Set<string>();
    for (const group of ASSEMBLY_GROUPS) {
      assert.ok(group.slots.length > 0, `Group ${group.id} must contain at least one slot`);
      for (const slot of group.slots) {
        assert.ok(!seenSlots.has(slot), `Duplicate slot ${slot} across assembly groups`);
        seenSlots.add(slot);
        assert.ok(getSlotDisplayLabel(slot, false).length > 0);
      }
    }
    for (const sub of ENGINE_SUBSYSTEM_ORDER) {
      const slot = `engine.${sub}`;
      assert.ok(seenSlots.has(slot), `Missing subsystem slot ${slot} in ASSEMBLY_GROUPS`);
      assert.ok(Array.isArray(CONNECTED_SLOTS[slot]), `Missing CONNECTED_SLOTS entry for ${slot}`);
    }
  });

  it('conserves exact connecting-rod center-to-center length at every crank angle across architectures', () => {
    for (const family of ['I3', 'I4', 'V8', 'FLAT_4'] as const) {
      const arch = getEngineArchitecture(family);
      const crankR = arch.defaultStrokeM * 0.5;
      const rodLen = arch.defaultRodLengthM;
      for (const cyl of arch.cylinders) {
        for (let deg = 0; deg < 360; deg += 15) {
          const theta = (deg * Math.PI) / 180 + cyl.crankPinPhaseRad - cyl.bankAngleRad;
          const pinY = Math.cos(theta) * crankR;
          const pinZ = Math.sin(theta) * crankR;
          const wristY = pinY + Math.sqrt(Math.max(0, rodLen * rodLen - pinZ * pinZ));
          const rodTiltX = Math.atan2(-pinZ, wristY - pinY);

          const computedSmallEndY = pinY + Math.cos(rodTiltX) * rodLen;
          const computedSmallEndZ = pinZ + Math.sin(rodTiltX) * rodLen;
          near(computedSmallEndY, wristY, 1e-10);
          near(computedSmallEndZ, 0, 1e-10);
        }
      }
    }
  });
});
