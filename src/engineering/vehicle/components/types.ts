import type { SpecValue, Vector3SI } from '../../core/units';

export type ComponentCategory =
  | 'chassis'
  | 'body'
  | 'powertrain'
  | 'engine'
  | 'engine_internal'
  | 'transmission'
  | 'differential'
  | 'suspension'
  | 'steering'
  | 'wheel'
  | 'tyre'
  | 'brake'
  | 'fuel'
  | 'cooling'
  | 'electrical'
  | 'interior';

export type ComponentAvailability =
  | 'IMPLEMENTED_DATA'
  | 'CONCEPT'
  | 'ASSET_PENDING'
  | 'PHYSICS_PENDING';

export interface ConnectionPoint {
  id: string;
  interfaceType: string;
  localPosition: Vector3SI;
  direction: 'male' | 'female' | 'bidirectional';
  required: boolean;
}

export type AnimationRole =
  | 'static'
  | 'crankshaft'
  | 'connecting_rod'
  | 'piston'
  | 'camshaft'
  | 'valve_intake'
  | 'valve_exhaust'
  | 'flywheel'
  | 'wheel'
  | 'steering_rack'
  | 'suspension_upright'
  | 'turbo_rotor';

/**
 * Pure rendering metadata referencing future modular GLB/glTF nodes.
 * Contains zero Babylon.js objects so engineering stays decoupled from rendering.
 */
export interface ComponentVisualMetadata {
  assetRef: string;
  mountNodeKey: string;
  rotationAxis?: Vector3SI;
  animationRole: AnimationRole;
  explodedOffset: Vector3SI;
  defaultVisible: boolean;
  inspectionDescription: string;
}

/**
 * Declarative compatibility envelope checked by CompatibilityEngine.
 * Only populate constraints that apply to this component type.
 */
export interface ComponentCompatibilityProfile {
  // General mounting & chassis fitment
  mountInterfaces?: string[];
  compatibleVehicleIds?: string[];
  maxDimensionsM?: { length: number; width: number; height: number };
  maxMassKg?: number;

  // Piston / cylinder / connecting rod geometry (metres)
  cylinderBoreM?: number;
  boreClearanceMinM?: number;
  compressionHeightM?: number;
  wristPinDiameterM?: number;
  connectingRodLengthM?: number;
  bigEndJournalDiameterM?: number;
  cylinderCount?: number;

  // Engine / transmission / differential interfaces
  bellhousingInterface?: string;
  inputShaftInterface?: string;
  driveshaftInterface?: string;
  maxTorqueNm?: number;
  peakTorqueNm?: number;
  requiredCoolingWatts?: number;
  coolingCapacityWatts?: number;
  requiredFuelOctaneRON?: number;
  fuelOctaneSupportRON?: number;
  requiredFuelFlowKgS?: number;
  fuelFlowCapacityKgS?: number;
  requiredVoltageV?: number;
  systemVoltageV?: number;

  // Forced induction & required companion subsystems
  requiresSubsystemSlots?: string[];

  // Suspension / wheels / tyres / brakes
  boltPattern?: string;
  wheelDiameterM?: number;
  minWheelDiameterM?: number;
  tyreRimDiameterM?: number;
  maxLoadN?: number;
  travelRangeM?: { min: number; max: number };
}

export interface ComponentDimensions {
  length: SpecValue<number>;
  width: SpecValue<number>;
  height: SpecValue<number>;
}

export interface ComponentDefinition {
  id: string;
  name: string;
  category: ComponentCategory;
  /** Always explicitly labelled when fictional. */
  manufacturer: string;
  componentType: string;
  mass: SpecValue<number>;
  dimensions: ComponentDimensions;
  materialId: string;
  connectionPoints: ConnectionPoint[];
  compatibility: ComponentCompatibilityProfile;
  /** Engineering performance properties in SI units. */
  properties: Record<string, SpecValue<number | string | boolean>>;
  visualMetadata: ComponentVisualMetadata;
  availability: ComponentAvailability;
  notes?: string;
}
