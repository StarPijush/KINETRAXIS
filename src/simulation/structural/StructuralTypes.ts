import type { Vec3 } from '../dynamics/CoordinateTransforms';

/**
 * Phase 5.2 + 5.3 Structural Node-and-Beam Simulation Types
 * Coordinate System: ISO 8855 (+X forward, +Y left, +Z up)
 * Units: Strict SI (m, kg, s, N, Pa, N/m, N·m/rad, N·s/m, N·m, J)
 */

export type ParameterProvenance =
  | 'REFERENCE_VALUE'
  | 'ESTIMATED'
  | 'PLACEHOLDER'
  | 'USER_CONFIGURED';

export type StructuralBeamMode =
  | 'normal'
  | 'tension_only'
  | 'compression_only'
  | 'link';

export type StructuralBeamState =
  | 'intact'
  | 'yield_tension'
  | 'yield_compression'
  | 'broken';

export type StructuralSimulationMode =
  | 'rigid_body'
  | 'structural_prototype'
  | 'hybrid_test';

export type StructuralStabilityStatus =
  | 'stable'
  | 'warning'
  | 'unstable';

export type FractureCause =
  | 'tension'
  | 'compression'
  | 'strain'
  | 'damage'
  | 'bending';

export interface StructuralMaterial {
  readonly id: string;
  readonly name: string;
  /** Young's modulus E (Pa = N/m²). */
  readonly youngsModulusPa: number;
  /** Mass density ρ (kg/m³). */
  readonly densityKgM3: number;
  /** Ultimate tensile strength limit σ_u,t (Pa). */
  readonly tensileStrengthPa: number;
  /** Ultimate compressive strength limit σ_u,c (Pa, positive magnitude). */
  readonly compressiveStrengthPa: number;
  /** Optional tensile yield strength σ_y,t (Pa); defaults to tensileStrengthPa when omitted. */
  readonly yieldTensilePa?: number;
  /** Optional compressive yield strength σ_y,c (Pa, positive magnitude); defaults to compressiveStrengthPa when omitted. */
  readonly yieldCompressivePa?: number;
  /** Optional dimensionless thin-wall/joint knockdown & local buckling factor in (0, 1] (default 1.0). */
  readonly sectionBucklingFactor?: number;
  /** Relative structural damping coefficient ratio estimate [0..2]. */
  readonly dampingRatio: number;
  /** Engineering strain at material failure (dimensionless > 0). */
  readonly failureStrain: number;
  /** Optional isotropic hardening ratio H in [0, 1) after yield (default 0.15). */
  readonly hardeningRatio?: number;
  /** Provenance label distinguishing reference values from prototype estimates. */
  readonly provenance: ParameterProvenance;
  readonly provenanceNote: string;
}

export interface StructuralNodeCollisionMeta {
  readonly radiusM?: number;
  readonly layer?: number;
  readonly tag?: string;
}

export interface StructuralNodeSpec {
  readonly id: string;
  readonly position: Vec3;
  readonly restPosition?: Vec3;
  readonly velocity?: Vec3;
  readonly massKg: number;
  readonly isFixed?: boolean;
  readonly groupId: string;
  readonly collision?: StructuralNodeCollisionMeta;
}

export interface StructuralBeamSpec {
  readonly id: string;
  readonly nodeAId: string;
  readonly nodeBId: string;
  /** Optional explicit rest length (m); defaults to Euclidean distance between rest positions. */
  readonly restLengthM?: number;
  /** Axial stiffness k (N/m). If omitted and material + crossSectionAreaM2 are set, k = E * A / L0. */
  readonly stiffnessNM?: number;
  /** Axial damping c (N·s/m). */
  readonly dampingNSM: number;
  /** Cross-sectional area A (m²) used for axial stiffness & 1D engineering stress estimate. */
  readonly crossSectionAreaM2?: number;
  /** Maximum supported tension force (N, positive). */
  readonly maxTensionN: number;
  /** Maximum supported compression force (N, positive magnitude). */
  readonly maxCompressionN: number;
  /** Optional strain break threshold (> 0). If undefined, beam yields/warns without breaking. */
  readonly breakStrain?: number;
  /** Optional post-yield tangent hardening ratio H in [0, 1) (defaults to 0.15). */
  readonly hardeningRatio?: number;
  /** Optional tensile/compressive stress failure multiplier relative to yield limit (default 1.8). */
  readonly fractureStressMultiplier?: number;
  /** Beam constraint behavior mode. */
  readonly mode?: StructuralBeamMode;
  /** Structural group identifier (e.g., 'front_rail_left'). */
  readonly groupId?: string;
  /** Optional material reference ID. */
  readonly materialId?: string;
}

/**
 * Phase 5.3.1 Bending constraint connecting two adjacent beams sharing `pivotNodeId`:
 *   (nodeAId — pivotNodeId — nodeBId)
 */
export interface StructuralBendingConstraintSpec {
  readonly id: string;
  readonly nodeAId: string;
  readonly pivotNodeId: string;
  readonly nodeBId: string;
  /** Bending stiffness k_b (N/m for 3-point perpendicular straight-beam mode, N/m chord for angled). */
  readonly stiffnessNM: number;
  /** Rotational/transverse bending damping c_b (N·s/m). */
  readonly dampingNSM: number;
  /** Optional explicit rest angle (rad in (0, PI]); auto-computed from rest geometry if omitted. */
  readonly restAngleRad?: number;
  /** Optional bending angle deviation break threshold (rad > 0). */
  readonly maxBendAngleRad?: number;
  readonly groupId?: string;
}

/**
 * Phase 5.3.2 Torsional rigidity constraint resisting differential twist between
 * two transverse chassis cross-sections (front pair vs rear pair).
 */
export interface StructuralTorsionConstraintSpec {
  readonly id: string;
  readonly frontLeftNodeId: string;
  readonly frontRightNodeId: string;
  readonly rearLeftNodeId: string;
  readonly rearRightNodeId: string;
  /** Effective torsional stiffness k_t (N·m/rad). */
  readonly stiffnessNmPerRad: number;
  /** Effective torsional damping c_t (N·m·s/rad). */
  readonly dampingNmSPerRad: number;
  /** Optional explicit rest twist angle (rad); auto-computed from rest geometry if omitted. */
  readonly restTwistAngleRad?: number;
  readonly groupId?: string;
}

export interface StructuralFractureEvent {
  readonly tick: number;
  readonly beamId: string;
  readonly cause: FractureCause;
  readonly strain: number;
  readonly plasticStrain: number;
  readonly axialForceN: number;
  readonly stressEstimatePa: number;
  readonly connectedComponentsAfter: number;
}

export interface StructuralMountMappingSpec {
  readonly corner: 'FL' | 'FR' | 'RL' | 'RR';
  /** Chassis structural node IDs whose weighted displacement drives this suspension mount. */
  readonly nodeIds: readonly string[];
  /** Relative weights matching nodeIds (normalized automatically). */
  readonly weights: readonly number[];
  /** Maximum permitted mounting-point offset magnitude (m) for safety. */
  readonly maxOffsetM: number;
}

export interface StructuralSolverConfig {
  /** Number of XPBD substeps per fixed simulation tick (default 2 -> 240 Hz internal). */
  substeps: number;
  /** Number of Gauss-Seidel XPBD constraint iterations per substep (default 8). */
  constraintIterations: number;
  /** Gravity acceleration along ISO 8855 -Z downward (m/s²). Default 0 (caller enables explicitly). */
  gravityZMS2: number;
  /** Hard safety cap on position correction magnitude applied per node per constraint solve (m). */
  maxCorrectionPerSolveM: number;
  /** Minimum beam length below which division is skipped safely (m). */
  minBeamLengthM: number;
  /** Enable Phase 5.3.3 elastoplastic return mapping (permanent deformation after yield). */
  enablePlasticity: boolean;
  /** Enable Phase 5.3.4 controlled fracture (beams transitioning into `broken` state). */
  enableBeamBreaking: boolean;
  /** Threshold strain above which diagnostics report warning status. */
  warningStrainThreshold: number;
  /** Threshold strain above which diagnostics report instability if unexpected. */
  unstableStrainThreshold: number;
  /** Maximum velocity magnitude before flagging numerical instability (m/s). */
  maxStableSpeedMS: number;
}

export interface StructuralEnergySnapshot {
  /** Sum of 0.5 * m * |v|^2 across dynamic nodes (J). */
  kineticEnergyJ: number;
  /** Sum of 0.5 * k * (L - L0)^2 across active intact beams (J). */
  elasticPotentialEnergyJ: number;
  /** Sum of bending constraint elastic potential estimates (J). */
  bendingPotentialEnergyJ: number;
  /** Sum of torsional constraint elastic potential estimates (J). */
  torsionalPotentialEnergyJ: number;
  /** Sum of m * g * (z - z_ref) across dynamic nodes (J). */
  gravitationalPotentialEnergyJ: number;
  /** Cumulative mechanical work done by applied external forces (J). */
  externalWorkJ: number;
  /** Cumulative estimated axial damping energy dissipation (J, non-negative). */
  axialDampingEnergyLossJ: number;
  /** Cumulative estimated bending damping energy dissipation (J, non-negative). */
  bendingDampingEnergyLossJ: number;
  /** Cumulative estimated torsional damping energy dissipation (J, non-negative). */
  torsionalDampingEnergyLossJ: number;
  /** Total cumulative damping energy dissipation: axial + bending + torsional (J, non-negative). */
  dampingEnergyLossJ: number;
  /** Cumulative plastic work dissipated permanently after yield (J, non-negative). */
  plasticWorkJ: number;
  /** Cumulative elastic strain energy released permanently when beams fracture (J, non-negative). */
  fractureEnergyJ: number;
  /** Sum of tracked physical energy sinks: damping + plastic + fracture (J, non-negative). */
  totalPhysicalDissipationJ: number;
  /** Total instantaneous mechanical energy: Ek + Ep + Eb + Et + Eg (J). */
  totalMechanicalEnergyJ: number;
  /** Net numerical residual: total - (initialEnergy + externalWork - totalPhysicalDissipation) (J). */
  energyBalanceErrorJ: number;
  /** Explicit alias of energyBalanceErrorJ clarifying numerical residual vs physical dissipation (J). */
  numericalResidualJ: number;
}

export interface StructuralDiagnosticsSnapshot {
  nodeCount: number;
  dynamicNodeCount: number;
  fixedNodeCount: number;
  beamCount: number;
  bendingConstraintCount: number;
  torsionalConstraintCount: number;
  activeConstraintCount: number;
  intactBeamCount: number;
  yieldedBeamCount: number;
  brokenBeamCount: number;
  fractureEventsCount: number;
  connectedComponentCount: number;
  maxNodeDisplacementM: number;
  maxAbsStrain: number;
  maxPlasticStrain: number;
  maxBendingAngleRad: number;
  maxTorsionalTwistRad: number;
  maxTensionN: number;
  maxCompressionN: number;
  maxStressEstimatePa: number;
  nearZeroLengthGuards: number;
  nonFiniteGuards: number;
  clampedCorrections: number;
  stabilityStatus: StructuralStabilityStatus;
  stabilityReasons: string[];
  nodeUpdateTimeMs: number;
  beamConstraintTimeMs: number;
  constraintSolverTimeMs: number;
  bendingSolveTimeMs: number;
  torsionalSolveTimeMs: number;
  plasticityUpdateTimeMs: number;
  fractureUpdateTimeMs: number;
  syncTimeMs: number;
  bridgeTimeMs: number;
  totalStepTimeMs: number;
  mountDisplacementsM: [number, number, number, number];
  energy: StructuralEnergySnapshot;
}

export interface StructuralNodeSnapshot {
  readonly id: string;
  readonly groupId: string;
  readonly isFixed: boolean;
  readonly position: Vec3;
  readonly restPosition: Vec3;
  readonly displacementM: number;
}

export interface StructuralBeamSnapshot {
  readonly id: string;
  readonly nodeAIndex: number;
  readonly nodeBIndex: number;
  readonly restLengthM: number;
  readonly initialRestLengthM: number;
  readonly currentLengthM: number;
  readonly strain: number;
  readonly plasticStrain: number;
  readonly elasticStrain: number;
  readonly accumulatedDamage: number;
  readonly axialForceN: number;
  readonly stressEstimatePa: number;
  readonly state: StructuralBeamState;
  readonly mode: StructuralBeamMode;
}

export interface StructuralMountPointSnapshot {
  readonly corner: 'FL' | 'FR' | 'RL' | 'RR';
  readonly restPosition: Vec3;
  readonly currentPosition: Vec3;
  readonly offsetM: Vec3;
  readonly magnitudeM: number;
}

/** Read-only authoritative snapshot consumed by dev-only visualizers and telemetry. */
export interface StructuralSnapshot {
  readonly mode: StructuralSimulationMode;
  readonly stabilityStatus: StructuralStabilityStatus;
  readonly nodes: readonly StructuralNodeSnapshot[];
  readonly beams: readonly StructuralBeamSnapshot[];
  readonly mountPoints?: readonly StructuralMountPointSnapshot[];
  readonly maxBendingAngleRad?: number;
  readonly maxTorsionalTwistRad?: number;
}

export interface TopologyValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly connectedComponents: readonly (readonly string[])[];
  readonly isolatedNodeIds: readonly string[];
  readonly groups: readonly string[];
}
