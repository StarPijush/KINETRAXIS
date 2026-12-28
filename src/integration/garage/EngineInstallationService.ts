import { getEngineArchitecture } from '../../engine/architecture/engineArchitectures';
import {
  computeEngineMetrics,
  type CustomEngineAsset,
  type EngineAssetSource,
} from '../../engine/library/EngineLibraryTypes';
import { buildFactoryEnginePresets } from '../../engine/presets/enginePresets';
import { EngineLibraryService } from '../../engine/persistence/EngineLibraryService';
import {
  compileWorkshopDrivetrainProfile,
  compileWorkshopEngineProfile,
} from '../../engine/performance/EnginePerformanceBridge';
import type { EngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeProfile';
import {
  calculateCentreOfMass,
  calculateTotalMass,
} from '../../engineering/vehicle/calculations/massCalculations';
import type {
  CompatibilityIssue,
  CompatibilityResult,
  CompatibilityStatus,
} from '../../engineering/vehicle/compatibility/CompatibilityEngine';
import { createKx01BaselineAssemblyGraph } from '../../engineering/vehicle/definitions/kx01Roadster';
import { createKx01ComponentRegistry } from '../../engineering/vehicle/registry/kx01Components';
import type { Vector3SI } from '../../engineering/core/units';

export interface InstalledEngineReference {
  engineId: string;
  source: EngineAssetSource;
  version: number;
}

export interface VehicleEngineCompatibilityReport {
  engineId: string;
  engineName: string;
  source: EngineAssetSource;
  vehicleId: string;
  compatibility: CompatibilityResult;
  engineMassKg: number;
  estimatedVehicleMassKg: number;
  estimatedCentreOfMass: Vector3SI | null;
  frontWeightRatio: number | null;
  compiledProfile: EngineRuntimeProfile;
  peakTorqueNm: number;
  peakTorqueRpm: number;
  peakPowerWatts: number;
  peakPowerRpm: number;
  redlineRpm: number;
  coolantHeatRejectionWatts: number;
  maxFuelFlowKgS: number;
  gearboxTorqueMarginNm: number;
}

/** Resolve all Factory Engines separately from My Custom Engines. */
export function getGarageEngineSources(libraryService?: EngineLibraryService): {
  factoryEngines: CustomEngineAsset[];
  customEngines: CustomEngineAsset[];
} {
  const service = libraryService ?? new EngineLibraryService();
  return {
    factoryEngines: buildFactoryEnginePresets(),
    customEngines: service.loadAll(),
  };
}

/**
 * Validates installing any independent engine asset (factory preset or custom workshop creation)
 * into a vehicle chassis and returns exact engineering reasons + recalculated mass/CoM.
 */
export function evaluateVehicleEngineCompatibility(
  engine: CustomEngineAsset,
  garageVehicleId: string,
): VehicleEngineCompatibilityReport {
  const arch = getEngineArchitecture(engine.architecture);
  const metrics = computeEngineMetrics(engine.config, arch);
  const { profile: compiledProfile } = compileWorkshopEngineProfile(engine.config, arch, {
    id: engine.id,
    name: engine.name,
  });
  const drivetrainProfile = compileWorkshopDrivetrainProfile(engine.config, compiledProfile);
  const registry = createKx01ComponentRegistry();
  const graph = createKx01BaselineAssemblyGraph(registry);
  const issues: CompatibilityIssue[] = [];

  // Reference chassis limits: KX-01 is the Phase 1 full engineering vehicle
  const isKx01 = garageVehicleId === 'kx-01-roadster' || garageVehicleId === 'KX-01';
  const chassisNode = graph.getNode('chassis.tub');
  const chassis = chassisNode?.componentId ? registry.get(chassisNode.componentId) : undefined;
  const transmission = registry.get('KX01_TRANS_6MT_STD');
  const cooling = registry.get('KX01_COOLING_RAD_STD');
  const fuel = registry.get('KX01_FUEL_TANK_STD');
  const electrical = registry.get('KX01_ELEC_12V_STD');

  if (!isKx01) {
    issues.push({
      code: 'VEHICLE_ENGINEERING_PENDING',
      severity: 'warning',
      field: 'vehicleId',
      message: `Full chassis fitment geometry is currently modeled only for KX-01 Roadster; mount check for "${garageVehicleId}" is advisory.`,
    });
  } else if (chassis) {
    // 1. Mount interface
    const chassisMounts = chassis.compatibility.mountInterfaces ?? [];
    if (!chassisMounts.includes(arch.mountInterface)) {
      issues.push({
        code: 'ENGINE_MOUNT_MISMATCH',
        severity: 'error',
        field: 'mountInterface',
        message: `${engine.name} uses mount "${arch.mountInterface}", incompatible with KX-01 chassis mounts (${chassisMounts.join(', ')}).`,
        actual: arch.mountInterface,
        expected: chassisMounts.join(', '),
      });
    }

    // 2. Engine bay envelope dimensions
    const maxDim = chassis.compatibility.maxDimensionsM;
    if (maxDim) {
      const { lengthM, widthM, heightM } = engine.config.block;
      if (lengthM > maxDim.length || widthM > maxDim.width || heightM > maxDim.height) {
        issues.push({
          code: 'ENGINE_BAY_OVERFLOW',
          severity: 'error',
          field: 'dimensions',
          message: `Engine dimensions (${lengthM.toFixed(2)}×${widthM.toFixed(2)}×${heightM.toFixed(2)} m) exceed KX-01 bay limits (${maxDim.length}×${maxDim.width}×${maxDim.height} m).`,
          actual: `${lengthM.toFixed(2)}×${widthM.toFixed(2)}×${heightM.toFixed(2)} m`,
          expected: `<= ${maxDim.length}×${maxDim.width}×${maxDim.height} m`,
        });
      }
    }

    // 3. Engine mass budget
    if (chassis.compatibility.maxMassKg !== undefined && metrics.estimatedTotalMassKg > chassis.compatibility.maxMassKg) {
      issues.push({
        code: 'ENGINE_MASS_EXCEEDED',
        severity: 'error',
        field: 'mass',
        message: `Estimated engine mass (${metrics.estimatedTotalMassKg.toFixed(1)} kg) exceeds KX-01 front-bay rating (${chassis.compatibility.maxMassKg} kg).`,
        actual: Math.round(metrics.estimatedTotalMassKg),
        expected: chassis.compatibility.maxMassKg,
      });
    }

    // 4. Transmission bellhousing interface
    if (transmission?.compatibility.bellhousingInterface && arch.bellhousingInterface !== transmission.compatibility.bellhousingInterface) {
      issues.push({
        code: 'BELLHOUSING_MISMATCH',
        severity: 'error',
        field: 'bellhousingInterface',
        message: `Engine bellhousing (${arch.bellhousingInterface}) does not match KX-01 stock transmission (${transmission.compatibility.bellhousingInterface}).`,
        actual: arch.bellhousingInterface,
        expected: transmission.compatibility.bellhousingInterface,
      });
    }

    // 5. Cooling capacity check (target capacity vs steady-state heat rejection at peak power)
    const coolingCap = cooling?.compatibility.coolingCapacityWatts ?? 85_000;
    const peakCoolingDemandW = compiledProfile.thermalAtPeakPower.totalRejectedToCoolingSystemWatts;
    if (engine.config.supportingSystems.coolingCapacityWatts > coolingCap || peakCoolingDemandW > coolingCap) {
      issues.push({
        code: 'COOLING_UPGRADE_REQUIRED',
        severity: 'warning',
        field: 'coolingCapacityWatts',
        message: `Estimated peak cooling rejection (${Math.round(peakCoolingDemandW / 1000)} kW) / target (${Math.round(engine.config.supportingSystems.coolingCapacityWatts / 1000)} kW) exceeds stock KX-01 radiator (${Math.round(coolingCap / 1000)} kW).`,
        actual: Math.round(Math.max(peakCoolingDemandW, engine.config.supportingSystems.coolingCapacityWatts)),
        expected: coolingCap,
      });
    }

    // 6. Fuel flow check (peak compiled demand vs stock pump capacity)
    const fuelFlow = fuel?.compatibility.fuelFlowCapacityKgS ?? 0.03;
    if (
      engine.config.fuelAndIgnition.injectorFlowKgS > fuelFlow ||
      compiledProfile.maxFuelMassFlowKgS > fuelFlow
    ) {
      issues.push({
        code: 'FUEL_FLOW_INSUFFICIENT',
        severity: 'error',
        field: 'injectorFlowKgS',
        message: `Peak engine fuel flow (${(compiledProfile.maxFuelMassFlowKgS * 3600).toFixed(1)} kg/h) or injector spec exceeds stock KX-01 fuel pump (${(fuelFlow * 3600).toFixed(1)} kg/h).`,
        actual: Math.max(engine.config.fuelAndIgnition.injectorFlowKgS, compiledProfile.maxFuelMassFlowKgS),
        expected: fuelFlow,
      });
    }

    // 7. Electrical voltage
    const sysV = electrical?.compatibility.systemVoltageV ?? 12;
    if (engine.config.supportingSystems.systemVoltageV !== sysV) {
      issues.push({
        code: 'ELECTRICAL_VOLTAGE_MISMATCH',
        severity: 'error',
        field: 'systemVoltageV',
        message: `Engine requires ${engine.config.supportingSystems.systemVoltageV} V electrical system, vehicle provides ${sysV} V.`,
        actual: engine.config.supportingSystems.systemVoltageV,
        expected: sysV,
      });
    }

    // 8. Real torque vs gearbox rating check (preserving legacy BOOSTED_TRANSMISSION_CAUTION code)
    const gearboxMaxTorqueNm = drivetrainProfile.maxSafeEngineTorqueNm;
    if (compiledProfile.peakTorqueNm > gearboxMaxTorqueNm) {
      issues.push({
        code: 'GEARBOX_TORQUE_EXCEEDED',
        severity: 'warning',
        field: 'peakTorqueNm',
        message: `Estimated peak torque (${compiledProfile.peakTorqueNm.toFixed(0)} N·m) exceeds ${drivetrainProfile.gearbox.name} rating (${gearboxMaxTorqueNm.toFixed(0)} N·m).`,
        actual: Math.round(compiledProfile.peakTorqueNm),
        expected: Math.round(gearboxMaxTorqueNm),
      });
    }
    if (engine.config.induction.type !== 'naturally-aspirated') {
      issues.push({
        code: 'BOOSTED_TRANSMISSION_CAUTION',
        severity: 'warning',
        field: 'induction',
        message: `Forced induction (${engine.config.induction.type}) delivers ~${compiledProfile.peakTorqueNm.toFixed(0)} N·m est. peak torque; verify reinforced HD gearbox margin.`,
      });
    }
  }

  let status: CompatibilityStatus = 'COMPATIBLE';
  if (issues.some((i) => i.severity === 'error')) {
    status = 'INCOMPATIBLE';
  } else if (issues.some((i) => i.severity === 'missing')) {
    status = 'MISSING_REQUIREMENTS';
  } else if (issues.some((i) => i.severity === 'warning')) {
    status = 'COMPATIBLE_WITH_WARNINGS';
  }

  // Recalculate total vehicle mass & centre of mass substituting this engine's mass
  const massEntries = graph.getMassEntries().map((entry) =>
    entry.id === 'powertrain.engine'
      ? { ...entry, massKg: metrics.estimatedTotalMassKg }
      : entry,
  );
  const estimatedVehicleMassKg = calculateTotalMass(massEntries);
  const estimatedCentreOfMass = estimatedVehicleMassKg > 0 ? calculateCentreOfMass(massEntries) : null;
  const frontWeightRatio = estimatedCentreOfMass
    ? Math.min(1, Math.max(0, (estimatedCentreOfMass.x - -1.235) / 2.47))
    : null;

  return {
    engineId: engine.id,
    engineName: engine.name,
    source: engine.source,
    vehicleId: garageVehicleId,
    compatibility: {
      status,
      componentId: engine.id,
      targetSlotId: 'powertrain.engine',
      issues,
    },
    engineMassKg: metrics.estimatedTotalMassKg,
    estimatedVehicleMassKg,
    estimatedCentreOfMass,
    frontWeightRatio,
    compiledProfile,
    peakTorqueNm: compiledProfile.peakTorqueNm,
    peakTorqueRpm: compiledProfile.peakTorqueRpm,
    peakPowerWatts: compiledProfile.peakPowerWatts,
    peakPowerRpm: compiledProfile.peakPowerRpm,
    redlineRpm: compiledProfile.redlineRpm,
    coolantHeatRejectionWatts: compiledProfile.thermalAtPeakPower.totalRejectedToCoolingSystemWatts,
    maxFuelFlowKgS: compiledProfile.maxFuelMassFlowKgS,
    gearboxTorqueMarginNm: drivetrainProfile.maxSafeEngineTorqueNm - compiledProfile.peakTorqueNm,
  };
}
