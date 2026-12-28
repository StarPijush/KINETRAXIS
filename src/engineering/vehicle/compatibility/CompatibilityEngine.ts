import { metresToMm } from '../../core/units';
import type { ComponentDefinition } from '../components/types';
import type { ComponentRegistry } from '../registry/ComponentRegistry';

export type CompatibilityStatus =
  | 'COMPATIBLE'
  | 'COMPATIBLE_WITH_WARNINGS'
  | 'INCOMPATIBLE'
  | 'MISSING_REQUIREMENTS';

export type CompatibilityIssueSeverity = 'error' | 'warning' | 'missing';

export interface CompatibilityIssue {
  code: string;
  severity: CompatibilityIssueSeverity;
  field: string;
  message: string;
  actual?: string | number;
  expected?: string | number;
}

export interface CompatibilityResult {
  status: CompatibilityStatus;
  componentId: string;
  targetSlotId: string;
  issues: CompatibilityIssue[];
}

export interface AssemblyCompatibilityContext {
  vehicleId: string;
  registry: ComponentRegistry;
  /** Map of slotId -> currently installed componentId (excluding pending replacement target if applicable). */
  installedBySlot: ReadonlyMap<string, string | null>;
}

const MM_TOL = 0.00005; // 0.05 mm dimensional tolerance for nominal interface checks

function getInstalledComponent(
  ctx: AssemblyCompatibilityContext,
  slotId: string,
): ComponentDefinition | undefined {
  const id = ctx.installedBySlot.get(slotId);
  return id ? ctx.registry.get(id) : undefined;
}

function finalizeResult(
  componentId: string,
  targetSlotId: string,
  issues: CompatibilityIssue[],
): CompatibilityResult {
  const hasError = issues.some((i) => i.severity === 'error');
  const hasMissing = issues.some((i) => i.severity === 'missing');
  const hasWarning = issues.some((i) => i.severity === 'warning');

  let status: CompatibilityStatus = 'COMPATIBLE';
  if (hasError) {
    status = 'INCOMPATIBLE';
  } else if (hasMissing) {
    status = 'MISSING_REQUIREMENTS';
  } else if (hasWarning) {
    status = 'COMPATIBLE_WITH_WARNINGS';
  }

  return { status, componentId, targetSlotId, issues };
}

/**
 * Deterministic component compatibility validator.
 * Returns structured reasons for every warning, missing dependency, or hard mismatch
 * so UI controls never disable silently without an engineering explanation.
 */
export function validateComponentCompatibility(
  component: ComponentDefinition,
  targetSlotId: string,
  ctx: AssemblyCompatibilityContext,
): CompatibilityResult {
  const issues: CompatibilityIssue[] = [];
  const compat = component.compatibility;

  // 1. Vehicle chassis identity fitment
  if (compat.compatibleVehicleIds && !compat.compatibleVehicleIds.includes(ctx.vehicleId)) {
    issues.push({
      code: 'VEHICLE_MISMATCH',
      severity: 'error',
      field: 'compatibleVehicleIds',
      message: `${component.name} is not designed for chassis ${ctx.vehicleId}.`,
      actual: ctx.vehicleId,
      expected: compat.compatibleVehicleIds.join(', '),
    });
  }

  const chassis = getInstalledComponent(ctx, 'chassis.tub');
  const engine = getInstalledComponent(ctx, 'powertrain.engine');
  const block = getInstalledComponent(ctx, 'engine.block');
  const liners = getInstalledComponent(ctx, 'engine.cylinders');
  const conrods = getInstalledComponent(ctx, 'engine.connecting_rods');
  const crank = getInstalledComponent(ctx, 'engine.crankshaft');
  const transmission = getInstalledComponent(ctx, 'powertrain.transmission');
  const differential = getInstalledComponent(ctx, 'powertrain.differential');
  const cooling = getInstalledComponent(ctx, 'systems.cooling');
  const fuel = getInstalledComponent(ctx, 'systems.fuel');
  const electrical = getInstalledComponent(ctx, 'systems.electrical');
  const wheels = getInstalledComponent(ctx, 'wheels.rims');
  const tyres = getInstalledComponent(ctx, 'wheels.tyres');
  const brakes = getInstalledComponent(ctx, 'chassis.brakes');

  // 2. Explicit required sibling subsystems (e.g. turbo kit prerequisites)
  if (compat.requiresSubsystemSlots) {
    for (const reqSlot of compat.requiresSubsystemSlots) {
      if (reqSlot === 'cooling.radiator_hd') {
        const cap = cooling?.compatibility.coolingCapacityWatts ?? 0;
        const needed = compat.requiredCoolingWatts ?? 0;
        if (!cooling) {
          issues.push({
            code: 'MISSING_COOLING',
            severity: 'missing',
            field: 'coolingCapacityWatts',
            message: `${component.name} requires an installed high-capacity radiator.`,
            expected: `>= ${Math.round(needed / 1000)} kW`,
          });
        } else if (cap < needed) {
          issues.push({
            code: 'INSUFFICIENT_COOLING',
            severity: 'missing',
            field: 'coolingCapacityWatts',
            message: `Installed radiator (${Math.round(cap / 1000)} kW) is below required capacity (${Math.round(needed / 1000)} kW) for ${component.name}.`,
            actual: cap,
            expected: needed,
          });
        }
      } else if (reqSlot === 'fuel.injectors_hd') {
        const injectors = getInstalledComponent(ctx, 'engine.fuel_injection');
        const flow = injectors?.compatibility.fuelFlowCapacityKgS ?? 0;
        if (!injectors || flow < 0.022) {
          issues.push({
            code: 'MISSING_HIGH_FLOW_FUEL',
            severity: 'missing',
            field: 'fuelFlowCapacityKgS',
            message: `${component.name} requires upgraded high-flow fuel injectors (currently ${(flow * 1000).toFixed(1)} g/s).`,
            actual: flow,
            expected: 0.022,
          });
        }
      } else if (!getInstalledComponent(ctx, reqSlot)) {
        issues.push({
          code: 'MISSING_REQUIRED_SLOT',
          severity: 'missing',
          field: reqSlot,
          message: `${component.name} requires component installed in slot "${reqSlot}".`,
          expected: reqSlot,
        });
      }
    }
  }

  // 3. Piston compatibility
  if (component.componentType === 'piston') {
    if (!block) {
      issues.push({
        code: 'MISSING_ENGINE_BLOCK',
        severity: 'missing',
        field: 'engine.block',
        message: 'Cannot validate piston fitment without an installed engine block.',
        expected: 'engine.block',
      });
    }
    const targetBore = liners?.compatibility.cylinderBoreM ?? block?.compatibility.cylinderBoreM;
    if (targetBore !== undefined && compat.cylinderBoreM !== undefined) {
      const diff = Math.abs(compat.cylinderBoreM - targetBore);
      if (diff > MM_TOL) {
        issues.push({
          code: 'PISTON_BORE_MISMATCH',
          severity: 'error',
          field: 'cylinderBoreM',
          message: `Piston bore (${metresToMm(compat.cylinderBoreM).toFixed(2)} mm) does not match cylinder bore (${metresToMm(targetBore).toFixed(2)} mm).`,
          actual: compat.cylinderBoreM,
          expected: targetBore,
        });
      }
    }
    if (
      block?.compatibility.compressionHeightM !== undefined &&
      compat.compressionHeightM !== undefined &&
      Math.abs(compat.compressionHeightM - block.compatibility.compressionHeightM) > MM_TOL
    ) {
      issues.push({
        code: 'PISTON_COMPRESSION_HEIGHT_MISMATCH',
        severity: 'error',
        field: 'compressionHeightM',
        message: `Piston compression height (${metresToMm(compat.compressionHeightM).toFixed(2)} mm) does not match block deck/rod spec (${metresToMm(block.compatibility.compressionHeightM).toFixed(2)} mm).`,
        actual: compat.compressionHeightM,
        expected: block.compatibility.compressionHeightM,
      });
    }
    if (
      conrods?.compatibility.wristPinDiameterM !== undefined &&
      compat.wristPinDiameterM !== undefined &&
      Math.abs(compat.wristPinDiameterM - conrods.compatibility.wristPinDiameterM) > MM_TOL
    ) {
      issues.push({
        code: 'WRIST_PIN_MISMATCH',
        severity: 'error',
        field: 'wristPinDiameterM',
        message: `Piston wrist-pin diameter (${metresToMm(compat.wristPinDiameterM).toFixed(1)} mm) does not match connecting rod small end (${metresToMm(conrods.compatibility.wristPinDiameterM).toFixed(1)} mm).`,
        actual: compat.wristPinDiameterM,
        expected: conrods.compatibility.wristPinDiameterM,
      });
    }
    if (
      block?.compatibility.cylinderCount !== undefined &&
      compat.cylinderCount !== undefined &&
      compat.cylinderCount !== block.compatibility.cylinderCount
    ) {
      issues.push({
        code: 'CYLINDER_COUNT_MISMATCH',
        severity: 'error',
        field: 'cylinderCount',
        message: `Piston set count (${compat.cylinderCount}) does not match engine block cylinders (${block.compatibility.cylinderCount}).`,
        actual: compat.cylinderCount,
        expected: block.compatibility.cylinderCount,
      });
    }
    if (compat.requiredFuelOctaneRON !== undefined && compat.requiredFuelOctaneRON >= 98) {
      issues.push({
        code: 'HIGH_OCTANE_REQUIRED',
        severity: 'warning',
        field: 'requiredFuelOctaneRON',
        message: `Higher compression piston requires ${compat.requiredFuelOctaneRON} RON fuel to avoid detonation.`,
        actual: compat.requiredFuelOctaneRON,
        expected: 98,
      });
    }
  }

  // 4. Connecting rod compatibility
  if (component.componentType === 'connecting_rod') {
    if (
      crank?.compatibility.bigEndJournalDiameterM !== undefined &&
      compat.bigEndJournalDiameterM !== undefined &&
      Math.abs(compat.bigEndJournalDiameterM - crank.compatibility.bigEndJournalDiameterM) > MM_TOL
    ) {
      issues.push({
        code: 'BIG_END_JOURNAL_MISMATCH',
        severity: 'error',
        field: 'bigEndJournalDiameterM',
        message: `Connecting rod big end does not match crankshaft journal diameter.`,
        actual: compat.bigEndJournalDiameterM,
        expected: crank.compatibility.bigEndJournalDiameterM,
      });
    }
    const piston = getInstalledComponent(ctx, 'engine.pistons');
    if (
      piston?.compatibility.wristPinDiameterM !== undefined &&
      compat.wristPinDiameterM !== undefined &&
      Math.abs(compat.wristPinDiameterM - piston.compatibility.wristPinDiameterM) > MM_TOL
    ) {
      issues.push({
        code: 'WRIST_PIN_MISMATCH',
        severity: 'error',
        field: 'wristPinDiameterM',
        message: `Connecting rod small end (${metresToMm(compat.wristPinDiameterM).toFixed(1)} mm) does not match installed piston wrist pin (${metresToMm(piston.compatibility.wristPinDiameterM).toFixed(1)} mm).`,
        actual: compat.wristPinDiameterM,
        expected: piston.compatibility.wristPinDiameterM,
      });
    }
    if (
      block?.compatibility.connectingRodLengthM !== undefined &&
      compat.connectingRodLengthM !== undefined &&
      Math.abs(compat.connectingRodLengthM - block.compatibility.connectingRodLengthM) > MM_TOL
    ) {
      issues.push({
        code: 'CONROD_LENGTH_MISMATCH',
        severity: 'error',
        field: 'connectingRodLengthM',
        message: `Connecting rod length does not match block deck height specification.`,
        actual: compat.connectingRodLengthM,
        expected: block.compatibility.connectingRodLengthM,
      });
    }
  }

  // 5. Complete Engine assembly compatibility
  if (component.componentType === 'engine_assembly') {
    if (!chassis) {
      issues.push({
        code: 'MISSING_CHASSIS',
        severity: 'missing',
        field: 'chassis.tub',
        message: 'Engine requires an installed chassis tub.',
      });
    } else {
      // Mounting interface check
      const chassisMounts = chassis.compatibility.mountInterfaces ?? [];
      if (compat.mountInterfaces?.some((m) => !chassisMounts.includes(m))) {
        issues.push({
          code: 'ENGINE_MOUNT_MISMATCH',
          severity: 'error',
          field: 'mountInterfaces',
          message: `${component.name} mounting points do not match ${chassis.name}.`,
          actual: compat.mountInterfaces.join(', '),
          expected: chassisMounts.join(', '),
        });
      }
      // Bay envelope check
      const maxDim = chassis.compatibility.maxDimensionsM;
      if (maxDim) {
        if (
          component.dimensions.length.value > maxDim.length ||
          component.dimensions.width.value > maxDim.width ||
          component.dimensions.height.value > maxDim.height
        ) {
          issues.push({
            code: 'ENGINE_BAY_OVERFLOW',
            severity: 'error',
            field: 'dimensions',
            message: `${component.name} exceeds chassis engine bay envelope (${maxDim.length}×${maxDim.width}×${maxDim.height} m).`,
            actual: `${component.dimensions.length.value}×${component.dimensions.width.value}×${component.dimensions.height.value} m`,
            expected: `<= ${maxDim.length}×${maxDim.width}×${maxDim.height} m`,
          });
        }
      }
      // Mass limit warning
      if (chassis.compatibility.maxMassKg !== undefined && component.mass.value > chassis.compatibility.maxMassKg) {
        issues.push({
          code: 'ENGINE_MASS_EXCEEDED',
          severity: 'error',
          field: 'mass',
          message: `${component.name} mass (${component.mass.value} kg) exceeds chassis front-bay rating (${chassis.compatibility.maxMassKg} kg).`,
          actual: component.mass.value,
          expected: chassis.compatibility.maxMassKg,
        });
      }
    }

    // Transmission bellhousing & torque check
    if (transmission) {
      if (
        compat.bellhousingInterface &&
        transmission.compatibility.bellhousingInterface &&
        compat.bellhousingInterface !== transmission.compatibility.bellhousingInterface
      ) {
        issues.push({
          code: 'BELLHOUSING_MISMATCH',
          severity: 'error',
          field: 'bellhousingInterface',
          message: `Engine bellhousing (${compat.bellhousingInterface}) does not match installed transmission (${transmission.compatibility.bellhousingInterface}).`,
          actual: compat.bellhousingInterface,
          expected: transmission.compatibility.bellhousingInterface,
        });
      }
      if (
        compat.peakTorqueNm !== undefined &&
        transmission.compatibility.maxTorqueNm !== undefined
      ) {
        if (compat.peakTorqueNm > transmission.compatibility.maxTorqueNm) {
          issues.push({
            code: 'TRANSMISSION_TORQUE_OVERLOAD',
            severity: 'error',
            field: 'peakTorqueNm',
            message: `Engine torque (${compat.peakTorqueNm} N·m) exceeds transmission rating (${transmission.compatibility.maxTorqueNm} N·m).`,
            actual: compat.peakTorqueNm,
            expected: transmission.compatibility.maxTorqueNm,
          });
        } else if (compat.peakTorqueNm >= transmission.compatibility.maxTorqueNm * 0.9) {
          issues.push({
            code: 'TRANSMISSION_TORQUE_MARGIN_LOW',
            severity: 'warning',
            field: 'peakTorqueNm',
            message: `Engine torque (${compat.peakTorqueNm} N·m) is above 90% of transmission rating (${transmission.compatibility.maxTorqueNm} N·m).`,
            actual: compat.peakTorqueNm,
            expected: transmission.compatibility.maxTorqueNm,
          });
        }
      }
    }

    // Cooling capacity check
    if (
      compat.requiredCoolingWatts !== undefined &&
      cooling?.compatibility.coolingCapacityWatts !== undefined &&
      cooling.compatibility.coolingCapacityWatts < compat.requiredCoolingWatts
    ) {
      issues.push({
        code: 'COOLING_UNDERSIZED',
        severity: 'warning',
        field: 'requiredCoolingWatts',
        message: `Installed radiator (${Math.round(cooling.compatibility.coolingCapacityWatts / 1000)} kW) is undersized for ${component.name} (${Math.round(compat.requiredCoolingWatts / 1000)} kW required).`,
        actual: cooling.compatibility.coolingCapacityWatts,
        expected: compat.requiredCoolingWatts,
      });
    }

    // Fuel flow & octane checks
    if (
      compat.requiredFuelFlowKgS !== undefined &&
      fuel?.compatibility.fuelFlowCapacityKgS !== undefined &&
      fuel.compatibility.fuelFlowCapacityKgS < compat.requiredFuelFlowKgS
    ) {
      issues.push({
        code: 'FUEL_FLOW_INSUFFICIENT',
        severity: 'error',
        field: 'requiredFuelFlowKgS',
        message: `Fuel system flow capacity is below requirement for ${component.name}.`,
        actual: fuel.compatibility.fuelFlowCapacityKgS,
        expected: compat.requiredFuelFlowKgS,
      });
    }

    // Electrical voltage check
    if (
      compat.requiredVoltageV !== undefined &&
      electrical?.compatibility.systemVoltageV !== undefined &&
      electrical.compatibility.systemVoltageV !== compat.requiredVoltageV
    ) {
      issues.push({
        code: 'ELECTRICAL_VOLTAGE_MISMATCH',
        severity: 'error',
        field: 'requiredVoltageV',
        message: `Engine requires ${compat.requiredVoltageV} V electrical system, found ${electrical.compatibility.systemVoltageV} V.`,
        actual: electrical.compatibility.systemVoltageV,
        expected: compat.requiredVoltageV,
      });
    }
  }

  // 6. Transmission compatibility
  if (component.componentType === 'transmission') {
    if (engine) {
      if (
        compat.bellhousingInterface &&
        engine.compatibility.bellhousingInterface &&
        compat.bellhousingInterface !== engine.compatibility.bellhousingInterface
      ) {
        issues.push({
          code: 'BELLHOUSING_MISMATCH',
          severity: 'error',
          field: 'bellhousingInterface',
          message: `Transmission bellhousing (${compat.bellhousingInterface}) does not match installed engine (${engine.compatibility.bellhousingInterface}).`,
          actual: compat.bellhousingInterface,
          expected: engine.compatibility.bellhousingInterface,
        });
      }
      if (
        compat.maxTorqueNm !== undefined &&
        engine.compatibility.peakTorqueNm !== undefined
      ) {
        if (engine.compatibility.peakTorqueNm > compat.maxTorqueNm) {
          issues.push({
            code: 'TRANSMISSION_TORQUE_OVERLOAD',
            severity: 'error',
            field: 'maxTorqueNm',
            message: `Transmission torque rating (${compat.maxTorqueNm} N·m) is below engine peak torque (${engine.compatibility.peakTorqueNm} N·m).`,
            actual: compat.maxTorqueNm,
            expected: engine.compatibility.peakTorqueNm,
          });
        } else if (engine.compatibility.peakTorqueNm >= compat.maxTorqueNm * 0.9) {
          issues.push({
            code: 'TRANSMISSION_TORQUE_MARGIN_LOW',
            severity: 'warning',
            field: 'maxTorqueNm',
            message: `Transmission rating (${compat.maxTorqueNm} N·m) leaves less than 10% torque margin above engine output (${engine.compatibility.peakTorqueNm} N·m).`,
            actual: compat.maxTorqueNm,
            expected: engine.compatibility.peakTorqueNm,
          });
        }
      }
    }
    if (
      differential?.compatibility.driveshaftInterface &&
      compat.driveshaftInterface &&
      compat.driveshaftInterface !== differential.compatibility.driveshaftInterface
    ) {
      issues.push({
        code: 'DRIVESHAFT_MISMATCH',
        severity: 'error',
        field: 'driveshaftInterface',
        message: `Transmission output flange does not match installed differential driveshaft interface.`,
        actual: compat.driveshaftInterface,
        expected: differential.compatibility.driveshaftInterface,
      });
    }
  }

  // 7. Wheel compatibility
  if (component.componentType === 'wheel') {
    if (
      brakes?.compatibility.boltPattern &&
      compat.boltPattern &&
      compat.boltPattern !== brakes.compatibility.boltPattern
    ) {
      issues.push({
        code: 'BOLT_PATTERN_MISMATCH',
        severity: 'error',
        field: 'boltPattern',
        message: `Wheel bolt pattern (${compat.boltPattern}) does not match hub/brake assembly (${brakes.compatibility.boltPattern}).`,
        actual: compat.boltPattern,
        expected: brakes.compatibility.boltPattern,
      });
    }
    if (
      brakes?.compatibility.minWheelDiameterM !== undefined &&
      compat.wheelDiameterM !== undefined &&
      compat.wheelDiameterM < brakes.compatibility.minWheelDiameterM - MM_TOL
    ) {
      issues.push({
        code: 'BRAKE_CLEARANCE_INSUFFICIENT',
        severity: 'error',
        field: 'wheelDiameterM',
        message: `Wheel diameter does not clear installed brake caliper/rotor assembly.`,
        actual: compat.wheelDiameterM,
        expected: brakes.compatibility.minWheelDiameterM,
      });
    }
    if (
      tyres?.compatibility.tyreRimDiameterM !== undefined &&
      compat.wheelDiameterM !== undefined &&
      Math.abs(compat.wheelDiameterM - tyres.compatibility.tyreRimDiameterM) > MM_TOL
    ) {
      issues.push({
        code: 'TYRE_DIAMETER_MISMATCH',
        severity: 'error',
        field: 'wheelDiameterM',
        message: `Wheel rim diameter does not match installed tyre bead diameter.`,
        actual: compat.wheelDiameterM,
        expected: tyres.compatibility.tyreRimDiameterM,
      });
    }
  }

  // 8. Tyre compatibility
  if (component.componentType === 'tyre') {
    if (!wheels) {
      issues.push({
        code: 'MISSING_WHEEL',
        severity: 'missing',
        field: 'wheels.rims',
        message: 'Tyre requires an installed wheel rim.',
      });
    } else if (
      wheels.compatibility.wheelDiameterM !== undefined &&
      compat.tyreRimDiameterM !== undefined &&
      Math.abs(wheels.compatibility.wheelDiameterM - compat.tyreRimDiameterM) > MM_TOL
    ) {
      issues.push({
        code: 'TYRE_DIAMETER_MISMATCH',
        severity: 'error',
        field: 'tyreRimDiameterM',
        message: `Tyre bead diameter does not match installed wheel rim diameter.`,
        actual: compat.tyreRimDiameterM,
        expected: wheels.compatibility.wheelDiameterM,
      });
    }
  }

  // 9. Brake compatibility
  if (component.componentType === 'brake_assembly') {
    if (
      wheels?.compatibility.boltPattern &&
      compat.boltPattern &&
      compat.boltPattern !== wheels.compatibility.boltPattern
    ) {
      issues.push({
        code: 'BOLT_PATTERN_MISMATCH',
        severity: 'error',
        field: 'boltPattern',
        message: `Brake hub bolt pattern (${compat.boltPattern}) does not match installed wheels (${wheels.compatibility.boltPattern}).`,
        actual: compat.boltPattern,
        expected: wheels.compatibility.boltPattern,
      });
    }
    if (
      wheels?.compatibility.wheelDiameterM !== undefined &&
      compat.minWheelDiameterM !== undefined &&
      wheels.compatibility.wheelDiameterM < compat.minWheelDiameterM - MM_TOL
    ) {
      issues.push({
        code: 'BRAKE_CLEARANCE_INSUFFICIENT',
        severity: 'error',
        field: 'minWheelDiameterM',
        message: `${component.name} requires larger wheel diameter clearance than currently installed wheels.`,
        actual: wheels.compatibility.wheelDiameterM,
        expected: compat.minWheelDiameterM,
      });
    }
  }

  // 10. Suspension compatibility
  if (component.componentType === 'suspension' && chassis) {
    if (compat.maxLoadN !== undefined) {
      const approxCornerLoadN = (chassis.mass.value * 9.80665) / 4;
      if (compat.maxLoadN < approxCornerLoadN) {
        issues.push({
          code: 'SUSPENSION_LOAD_INSUFFICIENT',
          severity: 'error',
          field: 'maxLoadN',
          message: `Suspension corner load rating (${compat.maxLoadN} N) is below chassis corner weight.`,
          actual: compat.maxLoadN,
          expected: Math.round(approxCornerLoadN),
        });
      }
    }
  }

  return finalizeResult(component.id, targetSlotId, issues);
}
