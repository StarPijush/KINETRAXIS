import { ZERO_EULER, specNumber, specText, type SpecValue } from '../../core/units';
import { KX01_REFERENCE_ENGINE } from '../../engine/core/kx01Engine';
import {
  VehicleAssemblyGraph,
  type AssemblyNodeSpec,
} from '../assembly/VehicleAssemblyGraph';
import type { ComponentRegistry } from '../registry/ComponentRegistry';

/**
 * Complete baseline engineering specification for KX-01 Roadster (fictional reference vehicle).
 * Coordinate convention: ISO 8855 (+X forward, +Y left, +Z up) in metres.
 */
export interface VehicleEngineeringDefinition {
  vehicleId: string;
  legacyGarageId: string;
  name: string;
  category: string;
  provenanceSummary: string;
  envelope: {
    lengthM: SpecValue<number>;
    widthM: SpecValue<number>;
    heightM: SpecValue<number>;
    wheelbaseM: SpecValue<number>;
    frontAxleXM: SpecValue<number>;
    rearAxleXM: SpecValue<number>;
    trackWidthM: SpecValue<number>;
  };
  baselineEngineId: string;
  placeholderGeometryNotice: string;
}

export const KX01_ENGINEERING_DEFINITION: VehicleEngineeringDefinition = {
  vehicleId: 'KX-01',
  legacyGarageId: 'kx-01-roadster',
  name: 'KX-01 Roadster',
  category: 'Sports Roadster',
  provenanceSummary:
    'Fictional baseline design specification in strict SI units. Derived values use textbook formulas; no proprietary manufacturer claims are fabricated.',
  envelope: {
    lengthM: specNumber(4.18, 'm', 'FICTIONAL_DESIGN_SPEC', 'KX-01 baseline length'),
    widthM: specNumber(1.88, 'm', 'FICTIONAL_DESIGN_SPEC', 'KX-01 baseline width'),
    heightM: specNumber(1.26, 'm', 'FICTIONAL_DESIGN_SPEC', 'KX-01 baseline roof-line height'),
    wheelbaseM: specNumber(2.47, 'm', 'FICTIONAL_DESIGN_SPEC', 'KX-01 baseline wheelbase'),
    frontAxleXM: specNumber(1.235, 'm', 'CALCULATED', 'Wheelbase / 2 forward of origin'),
    rearAxleXM: specNumber(-1.235, 'm', 'CALCULATED', 'Wheelbase / 2 rearward of origin'),
    trackWidthM: specNumber(1.66, 'm', 'FICTIONAL_DESIGN_SPEC', 'KX-01 nominal track width'),
  },
  baselineEngineId: KX01_REFERENCE_ENGINE.id,
  placeholderGeometryNotice:
    'Showroom currently renders temporary procedural placeholder meshes. Production modular GLB/glTF component replacement is not yet bundled.',
};

const pos = (x: number, y: number, z: number) => ({ position: { x, y, z }, rotation: ZERO_EULER });

export function buildKx01AssemblySpecs(): AssemblyNodeSpec[] {
  const engineSubsystemNodes: AssemblyNodeSpec[] = KX01_REFERENCE_ENGINE.subsystems.map((sub) => ({
    slotId: sub.slotId,
    parentSlotId: 'powertrain.engine',
    required: sub.required,
    mountingPointId: sub.slotId,
    dependencies: sub.subsystem === 'block' ? ['powertrain.engine'] : ['engine.block'],
    localTransform: pos(0, 0, 0),
    initialComponentId: sub.defaultComponentId,
  }));

  return [
    // Root chassis
    {
      slotId: 'chassis.tub',
      parentSlotId: null,
      required: true,
      mountingPointId: 'world.origin',
      localTransform: pos(0, 0, 0.42),
      initialComponentId: 'KX01_CHASSIS_MONOCOQUE_AL',
    },

    // Exterior Body
    { slotId: 'body.front_bumper', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'kx01_body_front_bumper', localTransform: pos(1.92, 0, -0.02), initialComponentId: 'KX01_BODY_FRONT_BUMPER_STD' },
    { slotId: 'body.rear_bumper', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'kx01_body_rear_bumper', localTransform: pos(-1.90, 0, 0.04), initialComponentId: 'KX01_BODY_REAR_BUMPER_STD' },
    { slotId: 'body.hood', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'kx01_body_hood', localTransform: pos(1.12, 0, 0.36), initialComponentId: 'KX01_BODY_HOOD_AL' },
    { slotId: 'body.fender_front_left', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'kx01_body_fender_front_left', localTransform: pos(1.18, 0.84, 0.14), initialComponentId: 'KX01_BODY_FENDER_L_STD' },
    { slotId: 'body.fender_front_right', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'kx01_body_fender_front_right', localTransform: pos(1.18, -0.84, 0.14), initialComponentId: 'KX01_BODY_FENDER_R_STD' },
    { slotId: 'body.side_skirts', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'kx01_body_side_skirts', localTransform: pos(0, 0, -0.22), initialComponentId: 'KX01_BODY_SIDE_SKIRTS_STD' },
    { slotId: 'body.door_left', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'kx01_body_door_left', localTransform: pos(-0.08, 0.86, 0.16), initialComponentId: 'KX01_BODY_DOOR_L_STD' },
    { slotId: 'body.door_right', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'kx01_body_door_right', localTransform: pos(-0.08, -0.86, 0.16), initialComponentId: 'KX01_BODY_DOOR_R_STD' },
    { slotId: 'body.mirrors', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'kx01_body_mirrors', localTransform: pos(0.32, 0, 0.42), initialComponentId: 'KX01_BODY_MIRRORS_STD' },
    { slotId: 'body.roof_panel', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'kx01_body_roof_panel', localTransform: pos(-0.32, 0, 0.72), initialComponentId: null },
    { slotId: 'body.spoiler', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'kx01_body_spoiler', localTransform: pos(-1.82, 0, 0.46), initialComponentId: null },

    // Powertrain & Drivetrain
    {
      slotId: 'powertrain.engine',
      parentSlotId: 'chassis.tub',
      required: true,
      mountingPointId: 'chassis.engine_mount',
      connectedSlotIds: ['powertrain.transmission', 'systems.cooling', 'systems.fuel', 'systems.electrical'],
      dependencies: ['chassis.tub'],
      localTransform: pos(0.72, 0, 0.08),
      initialComponentId: KX01_REFERENCE_ENGINE.id,
    },
    ...engineSubsystemNodes,
    {
      slotId: 'powertrain.transmission',
      parentSlotId: 'chassis.tub',
      required: true,
      mountingPointId: 'chassis.trans_mount',
      connectedSlotIds: ['powertrain.engine', 'powertrain.differential'],
      dependencies: ['chassis.tub'],
      localTransform: pos(0.08, 0, -0.02),
      initialComponentId: 'KX01_TRANS_6MT_STD',
    },
    {
      slotId: 'powertrain.differential',
      parentSlotId: 'chassis.tub',
      required: true,
      mountingPointId: 'chassis.diff_mount',
      connectedSlotIds: ['powertrain.transmission'],
      dependencies: ['chassis.tub'],
      localTransform: pos(-1.235, 0, -0.06),
      initialComponentId: 'KX01_DIFF_OPEN_390',
    },

    // Suspension, Steering, Brakes, Wheels, Tyres
    { slotId: 'chassis.suspension', parentSlotId: 'chassis.tub', required: true, mountingPointId: 'chassis.susp_fl', dependencies: ['chassis.tub'], localTransform: pos(0, 0, -0.08), initialComponentId: 'KX01_SUSP_COILOVER_STD' },
    { slotId: 'chassis.steering', parentSlotId: 'chassis.tub', required: true, mountingPointId: 'steering_rack_kx', dependencies: ['chassis.tub'], localTransform: pos(1.18, 0, -0.04), initialComponentId: 'KX01_STEER_RACK_EPAS' },
    { slotId: 'chassis.brakes', parentSlotId: 'chassis.tub', required: true, mountingPointId: 'wheel_hub_5x114_3', connectedSlotIds: ['wheels.rims'], dependencies: ['chassis.suspension'], localTransform: pos(0, 0, -0.09), initialComponentId: 'KX01_BRAKE_STD_300MM' },
    { slotId: 'wheels.rims', parentSlotId: 'chassis.tub', required: true, mountingPointId: 'wheel_hub_5x114_3', connectedSlotIds: ['chassis.brakes', 'wheels.tyres'], dependencies: ['chassis.brakes'], localTransform: pos(0, 0, -0.09), initialComponentId: 'KX01_WHEEL_17X8_ALLOY' },
    { slotId: 'wheels.tyres', parentSlotId: 'wheels.rims', required: true, mountingPointId: 'tyre_bead_17', dependencies: ['wheels.rims'], localTransform: pos(0, 0, 0), initialComponentId: 'KX01_TYRE_225_45_R17_SUMMER' },

    // Support Systems
    { slotId: 'systems.fuel', parentSlotId: 'chassis.tub', required: true, mountingPointId: 'fuel_tank_kx', dependencies: ['chassis.tub'], localTransform: pos(-0.98, 0, 0.04), initialComponentId: 'KX01_FUEL_TANK_STD' },
    { slotId: 'systems.cooling', parentSlotId: 'chassis.tub', required: true, mountingPointId: 'radiator_kx', dependencies: ['chassis.tub'], localTransform: pos(1.68, 0, 0.06), initialComponentId: 'KX01_COOLING_RAD_STD' },
    { slotId: 'systems.electrical', parentSlotId: 'chassis.tub', required: true, mountingPointId: 'electrical_12v_kx', dependencies: ['chassis.tub'], localTransform: pos(-1.42, 0.34, 0.08), initialComponentId: 'KX01_ELEC_12V_STD' },

    // Interior
    { slotId: 'interior.seats', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'interior_seats_kx', dependencies: ['chassis.tub'], localTransform: pos(-0.48, 0, 0.14), initialComponentId: 'KX01_INT_SEATS_SPORT' },
    { slotId: 'interior.dashboard', parentSlotId: 'chassis.tub', required: false, mountingPointId: 'interior_dash_kx', dependencies: ['chassis.tub'], localTransform: pos(0.28, 0, 0.32), initialComponentId: 'KX01_INT_DASH_STD' },
    { slotId: 'interior.steering_wheel', parentSlotId: 'interior.dashboard', required: false, mountingPointId: 'interior_steer_kx', dependencies: ['interior.dashboard'], localTransform: pos(-0.24, 0.35, 0.04), initialComponentId: 'KX01_INT_STEER_WHEEL' },
  ];
}

export function createKx01BaselineAssemblyGraph(registry: ComponentRegistry): VehicleAssemblyGraph {
  return new VehicleAssemblyGraph(
    KX01_ENGINEERING_DEFINITION.vehicleId,
    registry,
    buildKx01AssemblySpecs(),
  );
}

export const KX01_VEHICLE_IDENTITY_SPEC = specText(
  'KX-01 Roadster',
  'FICTIONAL_DESIGN_SPEC',
  'Primary Phase 1 engineering reference vehicle',
);
