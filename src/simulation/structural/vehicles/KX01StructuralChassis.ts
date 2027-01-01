import { createKx01VehicleConfig } from '../../vehicle/VehicleConfig';
import type { VehicleConfig } from '../../vehicle/VehicleTypes';
import { createStructuralBeamSpec, deriveBeamLimitsFromMaterial } from '../StructuralBeam';
import { StructuralGraph } from '../StructuralGraph';
import { DEFAULT_STRUCTURAL_MATERIALS, getStructuralMaterial } from '../StructuralMaterial';
import { createStructuralNodeSpec } from '../StructuralNode';
import type {
  ParameterProvenance,
  StructuralBeamSpec,
  StructuralBendingConstraintSpec,
  StructuralMaterial,
  StructuralMountMappingSpec,
  StructuralNodeSpec,
  StructuralTorsionConstraintSpec,
} from '../StructuralTypes';

export interface KX01ChassisConfigOptions {
  /** Override vehicle config (defaults to repository canonical KX-01). */
  vehicleConfig?: VehicleConfig;
  /** Pin the 4 lower axle mount nodes for grounded static/load-bench scenarios. */
  pinAxleMounts?: boolean;
  /** Global stiffness multiplier for tuning/sensitivity tests (default 1.0). */
  stiffnessScale?: number;
  /** Global damping multiplier (default 1.0). */
  dampingScale?: number;
  /** Material ID from `DEFAULT_STRUCTURAL_MATERIALS` (default `chassis_spaceframe_proto`). */
  materialId?: string;
}

export interface KX01ChassisPrototypeMetadata {
  readonly vehicleId: string;
  readonly lengthM: number;
  readonly widthM: number;
  readonly heightM: number;
  readonly wheelbaseM: number;
  readonly frontTrackWidthM: number;
  readonly rearTrackWidthM: number;
  readonly comOffsetXM: number;
  readonly nominalComHeightM: number;
  readonly targetMassKg: number;
  readonly materialId: string;
  readonly effectiveSectionFactor: number;
  readonly provenance: ParameterProvenance;
  readonly notes: readonly string[];
}

export interface KX01StructuralChassisBuild {
  readonly graph: StructuralGraph;
  readonly metadata: KX01ChassisPrototypeMetadata;
  readonly regionNodes: Readonly<Record<string, readonly string[]>>;
  readonly bendingConstraints: readonly StructuralBendingConstraintSpec[];
  readonly torsionConstraints: readonly StructuralTorsionConstraintSpec[];
  readonly mountMappings: readonly StructuralMountMappingSpec[];
}

/**
 * Builds the Phase 5.2 simplified 3D space-frame structural chassis prototype
 * for the KX-01 Roadster using exact repository geometry from `VehicleConfig.ts`.
 *
 * PROVENANCE:
 * - Envelope dimensions (length 4.18 m, width 1.88 m, height 1.26 m, wheelbase 2.47 m,
 *   track 1.66 m, CoM offset -0.05 m, mass 1280 kg) match `createKx01VehicleConfig()`.
 * - Node bay stations, tube cross-sections, stiffnesses, and yield thresholds are
 *   ESTIMATED / PLACEHOLDER engineering prototype values — NOT certified crash data or FEA.
 */
export function buildKX01StructuralChassis(
  options: KX01ChassisConfigOptions = {},
): KX01StructuralChassisBuild {
  const vCfg = options.vehicleConfig ?? createKx01VehicleConfig();
  const c = vCfg.chassis;
  const pinAxle = Boolean(options.pinAxleMounts);
  const kScale = options.stiffnessScale ?? 1.0;
  const cScale = options.dampingScale ?? 1.0;
  const matId = options.materialId ?? 'chassis_spaceframe_proto';
  const material = getStructuralMaterial(matId) ?? DEFAULT_STRUCTURAL_MATERIALS.chassis_spaceframe_proto;
  const effectiveSectionFactor = material.sectionBucklingFactor ?? 1.0;

  // Exact repository geometry (ISO 8855 chassis-local frame: +X forward, +Y left, +Z up)
  const halfLen = c.lengthM * 0.5; // +2.09 m nose / -2.09 m tail
  const halfWidth = c.widthM * 0.5; // +0.94 m outer rocker edge
  const frontTrackHalf = c.frontTrackWidthM * 0.5; // 0.83 m
  const rearTrackHalf = c.rearTrackWidthM * 0.5; // 0.83 m
  const frontAxleX = vCfg.wheels[0].mountPositionBodyM.x; // +1.285 m
  const rearAxleX = vCfg.wheels[2].mountPositionBodyM.x; // -1.185 m

  // Estimated structural stations inside exact KX-01 envelope
  const xFrontBumper = halfLen; // +2.09 m
  const xCabinFront = 0.62; // firewall / A-pillar base
  const xCabinMid = -0.22; // central floor cross-member
  const xCabinRear = -0.82; // rear cabin bulkhead / roll-hoop base
  const xRearBumper = -halfLen; // -2.09 m

  const yRail = 0.72; // main inner longitudinal rail half-width (estimated)
  const yCabin = 0.78; // cabin frame half-width (estimated)
  const yRoof = 0.60; // roof/roll-hoop top half-width (estimated)

  // Local heights relative to nominal CoM height (0.51 m):
  // zFloor = -0.17 m -> 0.34 m above ground (consistent with Phase 5.1 chassis bottom clearance)
  // zRoof  = +0.75 m -> 1.26 m above ground (exact KX-01 heightM)
  const zFloor = -0.17;
  const zBelt = 0.28;
  const zRoof = c.heightM - c.nominalComHeightM; // +0.75 m

  const rawNodes: Array<Omit<StructuralNodeSpec, 'massKg'> & { massShare: number }> = [
    // Front crash / bumper bulkhead
    { id: 'f_bmp_ll', position: { x: xFrontBumper, y: yRail * 0.85, z: zFloor + 0.04 }, groupId: 'front_section', massShare: 18 },
    { id: 'f_bmp_lr', position: { x: xFrontBumper, y: -yRail * 0.85, z: zFloor + 0.04 }, groupId: 'front_section', massShare: 18 },
    { id: 'f_bmp_ul', position: { x: xFrontBumper, y: yRail * 0.82, z: zBelt - 0.06 }, groupId: 'front_section', massShare: 16 },
    { id: 'f_bmp_ur', position: { x: xFrontBumper, y: -yRail * 0.82, z: zBelt - 0.06 }, groupId: 'front_section', massShare: 16 },

    // Front cross-member & suspension towers (exact front axle X & track)
    { id: 'f_axl_ll', position: { x: frontAxleX, y: frontTrackHalf, z: zFloor }, groupId: 'front_cross_member', isFixed: pinAxle, massShare: 48 },
    { id: 'f_axl_lr', position: { x: frontAxleX, y: -frontTrackHalf, z: zFloor }, groupId: 'front_cross_member', isFixed: pinAxle, massShare: 48 },
    { id: 'f_twr_ul', position: { x: frontAxleX, y: yRail * 0.96, z: zBelt + 0.02 }, groupId: 'front_cross_member', massShare: 36 },
    { id: 'f_twr_ur', position: { x: frontAxleX, y: -yRail * 0.96, z: zBelt + 0.02 }, groupId: 'front_cross_member', massShare: 36 },

    // Firewall / cabin front bulkhead
    { id: 'c_frt_ll', position: { x: xCabinFront, y: yCabin, z: zFloor }, groupId: 'cabin_section', massShare: 52 },
    { id: 'c_frt_lr', position: { x: xCabinFront, y: -yCabin, z: zFloor }, groupId: 'cabin_section', massShare: 52 },
    { id: 'c_frt_ul', position: { x: xCabinFront, y: yCabin * 0.98, z: zBelt }, groupId: 'cabin_section', massShare: 38 },
    { id: 'c_frt_ur', position: { x: xCabinFront, y: -yCabin * 0.98, z: zBelt }, groupId: 'cabin_section', massShare: 38 },

    // Outer side-impact sill links (exact outer vehicle half-width +/-0.94 m)
    { id: 's_l_mid', position: { x: xCabinMid, y: halfWidth, z: zFloor + 0.04 }, groupId: 'side_links', massShare: 32 },
    { id: 's_r_mid', position: { x: xCabinMid, y: -halfWidth, z: zFloor + 0.04 }, groupId: 'side_links', massShare: 32 },

    // Central cabin floor & beltline
    { id: 'c_mid_ll', position: { x: xCabinMid, y: yCabin, z: zFloor }, groupId: 'cabin_section', massShare: 64 },
    { id: 'c_mid_lr', position: { x: xCabinMid, y: -yCabin, z: zFloor }, groupId: 'cabin_section', massShare: 64 },
    { id: 'c_mid_ul', position: { x: xCabinMid, y: yCabin * 0.95, z: zBelt }, groupId: 'cabin_section', massShare: 34 },
    { id: 'c_mid_ur', position: { x: xCabinMid, y: -yCabin * 0.95, z: zBelt }, groupId: 'cabin_section', massShare: 34 },

    // Cabin rear bulkhead & roof/roll-hoop structure
    { id: 'c_rr_ll', position: { x: xCabinRear, y: yCabin, z: zFloor }, groupId: 'cabin_section', massShare: 58 },
    { id: 'c_rr_lr', position: { x: xCabinRear, y: -yCabin, z: zFloor }, groupId: 'cabin_section', massShare: 58 },
    { id: 'c_rr_ul', position: { x: xCabinRear, y: yCabin * 0.95, z: zBelt }, groupId: 'cabin_section', massShare: 38 },
    { id: 'c_rr_ur', position: { x: xCabinRear, y: -yCabin * 0.95, z: zBelt }, groupId: 'cabin_section', massShare: 38 },

    // Roof / windshield header & roll-bar crown (reaches exact height 1.26 m above ground)
    { id: 'rf_f_l', position: { x: 0.12, y: yRoof, z: zRoof - 0.04 }, groupId: 'cabin_section', massShare: 22 },
    { id: 'rf_f_r', position: { x: 0.12, y: -yRoof, z: zRoof - 0.04 }, groupId: 'cabin_section', massShare: 22 },
    { id: 'rf_r_l', position: { x: xCabinRear + 0.08, y: yRoof * 0.98, z: zRoof }, groupId: 'cabin_section', massShare: 24 },
    { id: 'rf_r_r', position: { x: xCabinRear + 0.08, y: -yRoof * 0.98, z: zRoof }, groupId: 'cabin_section', massShare: 24 },

    // Rear cross-member & suspension towers (exact rear axle X & track)
    { id: 'r_axl_ll', position: { x: rearAxleX, y: rearTrackHalf, z: zFloor }, groupId: 'rear_cross_member', isFixed: pinAxle, massShare: 54 },
    { id: 'r_axl_lr', position: { x: rearAxleX, y: -rearTrackHalf, z: zFloor }, groupId: 'rear_cross_member', isFixed: pinAxle, massShare: 54 },
    { id: 'r_twr_ul', position: { x: rearAxleX, y: yRail * 0.96, z: zBelt + 0.02 }, groupId: 'rear_cross_member', massShare: 38 },
    { id: 'r_twr_ur', position: { x: rearAxleX, y: -yRail * 0.96, z: zBelt + 0.02 }, groupId: 'rear_cross_member', massShare: 38 },

    // Rear longitudinal section & rear bumper bulkhead
    { id: 'r_bmp_ll', position: { x: xRearBumper, y: yRail * 0.85, z: zFloor + 0.04 }, groupId: 'rear_section', massShare: 18 },
    { id: 'r_bmp_lr', position: { x: xRearBumper, y: -yRail * 0.85, z: zFloor + 0.04 }, groupId: 'rear_section', massShare: 18 },
    { id: 'r_bmp_ul', position: { x: xRearBumper, y: yRail * 0.82, z: zBelt - 0.06 }, groupId: 'rear_section', massShare: 16 },
    { id: 'r_bmp_ur', position: { x: xRearBumper, y: -yRail * 0.82, z: zBelt - 0.06 }, groupId: 'rear_section', massShare: 16 },
  ];

  // Normalize node masses strictly to exact KX-01 chassis mass (1280 kg)
  const shareSum = rawNodes.reduce((acc, n) => acc + n.massShare, 0);
  const massFactor = c.massKg / shareSum;
  const nodes: StructuralNodeSpec[] = rawNodes.map((n) =>
    createStructuralNodeSpec({
      id: n.id,
      position: n.position,
      massKg: n.massShare * massFactor,
      isFixed: n.isFixed,
      groupId: n.groupId,
      collision: { radiusM: 0.08, tag: n.groupId },
    }),
  );

  // Beam builder helpers deriving limits exclusively from the authoritative StructuralMaterial
  const beams: StructuralBeamSpec[] = [];
  let beamSeq = 0;
  const addBeam = (
    prefix: string,
    a: string,
    b: string,
    groupId: string,
    stiffnessNM: number,
    dampingNSM: number,
    areaM2: number,
  ) => {
    const derived = deriveBeamLimitsFromMaterial(material, areaM2);
    beamSeq += 1;
    beams.push(
      createStructuralBeamSpec({
        id: `${prefix}_${String(beamSeq).padStart(3, '0')}`,
        nodeAId: a,
        nodeBId: b,
        groupId,
        materialId: material.id,
        stiffnessNM: stiffnessNM * kScale,
        dampingNSM: dampingNSM * cScale,
        crossSectionAreaM2: areaM2,
        maxTensionN: derived.maxTensionN,
        maxCompressionN: derived.maxCompressionN,
        breakStrain: derived.breakStrain,
        hardeningRatio: derived.hardeningRatio,
        fractureStressMultiplier: derived.fractureStressMultiplier,
        mode: 'normal',
      }),
    );
  };

  const addRail = (a: string, b: string, groupId: string) =>
    addBeam('rail', a, b, groupId, 3.6e6, 2.2e3, 1.4e-3);
  const addCross = (a: string, b: string, groupId: string) =>
    addBeam('xmem', a, b, groupId, 2.9e6, 1.8e3, 1.1e-3);
  const addCage = (a: string, b: string, groupId: string) =>
    addBeam('cage', a, b, groupId, 2.5e6, 1.6e3, 9.5e-4);
  const addBrace = (a: string, b: string, groupId: string) =>
    addBeam('brc', a, b, groupId, 1.9e6, 1.3e3, 7.5e-4);

  // Helper adding 3D box frame + shear diagonals between two 4-node bulkheads (ll, lr, ul, ur)
  const connectBay = (
    f: [string, string, string, string], // front bulkhead [ll, lr, ul, ur]
    r: [string, string, string, string], // rear bulkhead  [ll, lr, ul, ur]
    leftGroup: string,
    rightGroup: string,
    braceGroup: string,
  ) => {
    // Lower longitudinal rails
    addRail(f[0], r[0], leftGroup);
    addRail(f[1], r[1], rightGroup);
    // Upper longitudinal rails
    addRail(f[2], r[2], leftGroup);
    addRail(f[3], r[3], rightGroup);
    // Side shear diagonals
    addBrace(f[0], r[2], leftGroup);
    addBrace(f[2], r[0], leftGroup);
    addBrace(f[1], r[3], rightGroup);
    addBrace(f[3], r[1], rightGroup);
    // Floor X-bracing
    addBrace(f[0], r[1], braceGroup);
    addBrace(f[1], r[0], braceGroup);
    // Upper bay X-bracing
    addBrace(f[2], r[3], braceGroup);
    addBrace(f[3], r[2], braceGroup);
    // Internal 3D diagonal stabilizer linking left-lower to right-upper
    addBrace(f[0], r[3], braceGroup);
    addBrace(f[1], r[2], braceGroup);
  };

  const addBulkhead = (
    bh: [string, string, string, string], // [ll, lr, ul, ur]
    groupId: string,
  ) => {
    addCross(bh[0], bh[1], groupId);
    addCross(bh[2], bh[3], groupId);
    addCross(bh[0], bh[2], groupId);
    addCross(bh[1], bh[3], groupId);
    addBrace(bh[0], bh[3], groupId);
    addBrace(bh[1], bh[2], groupId);
  };

  const bhFrontBumper: [string, string, string, string] = ['f_bmp_ll', 'f_bmp_lr', 'f_bmp_ul', 'f_bmp_ur'];
  const bhFrontAxle: [string, string, string, string] = ['f_axl_ll', 'f_axl_lr', 'f_twr_ul', 'f_twr_ur'];
  const bhCabinFront: [string, string, string, string] = ['c_frt_ll', 'c_frt_lr', 'c_frt_ul', 'c_frt_ur'];
  const bhCabinMid: [string, string, string, string] = ['c_mid_ll', 'c_mid_lr', 'c_mid_ul', 'c_mid_ur'];
  const bhCabinRear: [string, string, string, string] = ['c_rr_ll', 'c_rr_lr', 'c_rr_ul', 'c_rr_ur'];
  const bhRearAxle: [string, string, string, string] = ['r_axl_ll', 'r_axl_lr', 'r_twr_ul', 'r_twr_ur'];
  const bhRearBumper: [string, string, string, string] = ['r_bmp_ll', 'r_bmp_lr', 'r_bmp_ul', 'r_bmp_ur'];

  // Bulkheads
  addBulkhead(bhFrontBumper, 'front_section');
  addBulkhead(bhFrontAxle, 'front_cross_member');
  addBulkhead(bhCabinFront, 'cabin_section');
  addBulkhead(bhCabinMid, 'cabin_section');
  addBulkhead(bhCabinRear, 'cabin_section');
  addBulkhead(bhRearAxle, 'rear_cross_member');
  addBulkhead(bhRearBumper, 'rear_section');

  // Bay longitudinal rails & 3D bracing
  connectBay(bhFrontBumper, bhFrontAxle, 'left_rail', 'right_rail', 'front_section');
  connectBay(bhFrontAxle, bhCabinFront, 'left_rail', 'right_rail', 'front_section');
  connectBay(bhCabinFront, bhCabinMid, 'left_rail', 'right_rail', 'cabin_section');
  connectBay(bhCabinMid, bhCabinRear, 'left_rail', 'right_rail', 'cabin_section');
  connectBay(bhCabinRear, bhRearAxle, 'left_rail', 'right_rail', 'rear_section');
  connectBay(bhRearAxle, bhRearBumper, 'left_rail', 'right_rail', 'rear_section');

  // Outer side-impact sill links (left & right doors / rockers)
  addRail('c_frt_ll', 's_l_mid', 'side_links');
  addRail('s_l_mid', 'c_rr_ll', 'side_links');
  addBrace('s_l_mid', 'c_mid_ll', 'side_links');
  addBrace('s_l_mid', 'c_mid_ul', 'side_links');
  addBrace('s_l_mid', 'c_frt_ul', 'side_links');
  addBrace('s_l_mid', 'c_rr_ul', 'side_links');

  addRail('c_frt_lr', 's_r_mid', 'side_links');
  addRail('s_r_mid', 'c_rr_lr', 'side_links');
  addBrace('s_r_mid', 'c_mid_lr', 'side_links');
  addBrace('s_r_mid', 'c_mid_ur', 'side_links');
  addBrace('s_r_mid', 'c_frt_ur', 'side_links');
  addBrace('s_r_mid', 'c_rr_ur', 'side_links');

  // Upper cabin cage / A-pillars / roll-hoop / roof structure
  addCage('c_frt_ul', 'rf_f_l', 'cabin_section');
  addCage('c_frt_ur', 'rf_f_r', 'cabin_section');
  addCage('rf_f_l', 'rf_f_r', 'cabin_section');
  addCage('rf_f_l', 'rf_r_l', 'cabin_section');
  addCage('rf_f_r', 'rf_r_r', 'cabin_section');
  addCage('rf_r_l', 'rf_r_r', 'cabin_section');
  addCage('rf_r_l', 'c_rr_ul', 'cabin_section');
  addCage('rf_r_r', 'c_rr_ur', 'cabin_section');
  addBrace('rf_f_l', 'rf_r_r', 'cabin_section');
  addBrace('rf_f_r', 'rf_r_l', 'cabin_section');
  addBrace('rf_f_l', 'c_mid_ul', 'cabin_section');
  addBrace('rf_f_r', 'c_mid_ur', 'cabin_section');
  addBrace('rf_r_l', 'c_rr_ur', 'cabin_section');
  addBrace('rf_r_r', 'c_rr_ul', 'cabin_section');
  addBrace('rf_r_l', 'r_twr_ul', 'rear_section');
  addBrace('rf_r_r', 'r_twr_ur', 'rear_section');

  const materials: Record<string, StructuralMaterial> = { ...DEFAULT_STRUCTURAL_MATERIALS };
  const graph = new StructuralGraph(nodes, beams, materials);

  // Phase 5.3.1: Bending constraints along longitudinal left/right rails (lower & upper) + roof + cross-members
  const bendingConstraints: StructuralBendingConstraintSpec[] = [
    // Left lower longitudinal rail chain
    { id: 'bnd_ll_0', nodeAId: 'f_bmp_ll', pivotNodeId: 'f_axl_ll', nodeBId: 'c_frt_ll', stiffnessNM: 4.5e5 * kScale, dampingNSM: 600 * cScale, groupId: 'left_rail' },
    { id: 'bnd_ll_1', nodeAId: 'f_axl_ll', pivotNodeId: 'c_frt_ll', nodeBId: 'c_mid_ll', stiffnessNM: 5.5e5 * kScale, dampingNSM: 700 * cScale, groupId: 'left_rail' },
    { id: 'bnd_ll_2', nodeAId: 'c_frt_ll', pivotNodeId: 'c_mid_ll', nodeBId: 'c_rr_ll', stiffnessNM: 6.0e5 * kScale, dampingNSM: 750 * cScale, groupId: 'left_rail' },
    { id: 'bnd_ll_3', nodeAId: 'c_mid_ll', pivotNodeId: 'c_rr_ll', nodeBId: 'r_axl_ll', stiffnessNM: 5.5e5 * kScale, dampingNSM: 700 * cScale, groupId: 'left_rail' },
    { id: 'bnd_ll_4', nodeAId: 'c_rr_ll', pivotNodeId: 'r_axl_ll', nodeBId: 'r_bmp_ll', stiffnessNM: 4.5e5 * kScale, dampingNSM: 600 * cScale, groupId: 'left_rail' },
    // Right lower longitudinal rail chain
    { id: 'bnd_lr_0', nodeAId: 'f_bmp_lr', pivotNodeId: 'f_axl_lr', nodeBId: 'c_frt_lr', stiffnessNM: 4.5e5 * kScale, dampingNSM: 600 * cScale, groupId: 'right_rail' },
    { id: 'bnd_lr_1', nodeAId: 'f_axl_lr', pivotNodeId: 'c_frt_lr', nodeBId: 'c_mid_lr', stiffnessNM: 5.5e5 * kScale, dampingNSM: 700 * cScale, groupId: 'right_rail' },
    { id: 'bnd_lr_2', nodeAId: 'c_frt_lr', pivotNodeId: 'c_mid_lr', nodeBId: 'c_rr_lr', stiffnessNM: 6.0e5 * kScale, dampingNSM: 750 * cScale, groupId: 'right_rail' },
    { id: 'bnd_lr_3', nodeAId: 'c_mid_lr', pivotNodeId: 'c_rr_lr', nodeBId: 'r_axl_lr', stiffnessNM: 5.5e5 * kScale, dampingNSM: 700 * cScale, groupId: 'right_rail' },
    { id: 'bnd_lr_4', nodeAId: 'c_rr_lr', pivotNodeId: 'r_axl_lr', nodeBId: 'r_bmp_lr', stiffnessNM: 4.5e5 * kScale, dampingNSM: 600 * cScale, groupId: 'right_rail' },
    // Upper left/right beltline rails
    { id: 'bnd_ul_0', nodeAId: 'f_bmp_ul', pivotNodeId: 'f_twr_ul', nodeBId: 'c_frt_ul', stiffnessNM: 3.5e5 * kScale, dampingNSM: 450 * cScale, groupId: 'left_rail' },
    { id: 'bnd_ul_1', nodeAId: 'f_twr_ul', pivotNodeId: 'c_frt_ul', nodeBId: 'c_mid_ul', stiffnessNM: 4.0e5 * kScale, dampingNSM: 500 * cScale, groupId: 'left_rail' },
    { id: 'bnd_ul_2', nodeAId: 'c_frt_ul', pivotNodeId: 'c_mid_ul', nodeBId: 'c_rr_ul', stiffnessNM: 4.2e5 * kScale, dampingNSM: 520 * cScale, groupId: 'left_rail' },
    { id: 'bnd_ul_3', nodeAId: 'c_mid_ul', pivotNodeId: 'c_rr_ul', nodeBId: 'r_twr_ul', stiffnessNM: 4.0e5 * kScale, dampingNSM: 500 * cScale, groupId: 'left_rail' },
    { id: 'bnd_ur_0', nodeAId: 'f_bmp_ur', pivotNodeId: 'f_twr_ur', nodeBId: 'c_frt_ur', stiffnessNM: 3.5e5 * kScale, dampingNSM: 450 * cScale, groupId: 'right_rail' },
    { id: 'bnd_ur_1', nodeAId: 'f_twr_ur', pivotNodeId: 'c_frt_ur', nodeBId: 'c_mid_ur', stiffnessNM: 4.0e5 * kScale, dampingNSM: 500 * cScale, groupId: 'right_rail' },
    { id: 'bnd_ur_2', nodeAId: 'c_frt_ur', pivotNodeId: 'c_mid_ur', nodeBId: 'c_rr_ur', stiffnessNM: 4.2e5 * kScale, dampingNSM: 520 * cScale, groupId: 'right_rail' },
    { id: 'bnd_ur_3', nodeAId: 'c_mid_ur', pivotNodeId: 'c_rr_ur', nodeBId: 'r_twr_ur', stiffnessNM: 4.0e5 * kScale, dampingNSM: 500 * cScale, groupId: 'right_rail' },
    // Roof / A-pillar / roll-hoop joints (angled)
    { id: 'bnd_rf_l', nodeAId: 'c_frt_ul', pivotNodeId: 'rf_f_l', nodeBId: 'rf_r_l', stiffnessNM: 2.8e5 * kScale, dampingNSM: 350 * cScale, groupId: 'cabin_section' },
    { id: 'bnd_rf_r', nodeAId: 'c_frt_ur', pivotNodeId: 'rf_f_r', nodeBId: 'rf_r_r', stiffnessNM: 2.8e5 * kScale, dampingNSM: 350 * cScale, groupId: 'cabin_section' },
  ];

  // Phase 5.3.2: Torsional rigidity constraints resisting twist between KX-01 transverse cross-sections
  // Values are ESTIMATED prototype stiffnesses (N·m/rad), NOT certified physical chassis rig measurements.
  const torsionConstraints: StructuralTorsionConstraintSpec[] = [
    { id: 'tor_front_bay', frontLeftNodeId: 'f_bmp_ll', frontRightNodeId: 'f_bmp_lr', rearLeftNodeId: 'f_axl_ll', rearRightNodeId: 'f_axl_lr', stiffnessNmPerRad: 180_000 * kScale, dampingNmSPerRad: 900 * cScale, groupId: 'front_section' },
    { id: 'tor_front_cabin', frontLeftNodeId: 'f_axl_ll', frontRightNodeId: 'f_axl_lr', rearLeftNodeId: 'c_frt_ll', rearRightNodeId: 'c_frt_lr', stiffnessNmPerRad: 260_000 * kScale, dampingNmSPerRad: 1_200 * cScale, groupId: 'front_cross_member' },
    { id: 'tor_cabin_core', frontLeftNodeId: 'c_frt_ll', frontRightNodeId: 'c_frt_lr', rearLeftNodeId: 'c_rr_ll', rearRightNodeId: 'c_rr_lr', stiffnessNmPerRad: 340_000 * kScale, dampingNmSPerRad: 1_500 * cScale, groupId: 'cabin_section' },
    { id: 'tor_global_axles', frontLeftNodeId: 'f_twr_ul', frontRightNodeId: 'f_twr_ur', rearLeftNodeId: 'r_twr_ul', rearRightNodeId: 'r_twr_ur', stiffnessNmPerRad: 280_000 * kScale, dampingNmSPerRad: 1_400 * cScale, groupId: 'cabin_section' },
    { id: 'tor_rear_bay', frontLeftNodeId: 'r_axl_ll', frontRightNodeId: 'r_axl_lr', rearLeftNodeId: 'r_bmp_ll', rearRightNodeId: 'r_bmp_lr', stiffnessNmPerRad: 180_000 * kScale, dampingNmSPerRad: 900 * cScale, groupId: 'rear_section' },
  ];

  // Phase 5.3.5: Exact suspension mounting-point node mappings aligned with VehicleConfig.wheels
  const mountMappings: StructuralMountMappingSpec[] = [
    { corner: 'FL', nodeIds: ['f_axl_ll', 'f_twr_ul'], weights: [0.6, 0.4], maxOffsetM: 0.25 },
    { corner: 'FR', nodeIds: ['f_axl_lr', 'f_twr_ur'], weights: [0.6, 0.4], maxOffsetM: 0.25 },
    { corner: 'RL', nodeIds: ['r_axl_ll', 'r_twr_ul'], weights: [0.6, 0.4], maxOffsetM: 0.25 },
    { corner: 'RR', nodeIds: ['r_axl_lr', 'r_twr_ur'], weights: [0.6, 0.4], maxOffsetM: 0.25 },
  ];

  const regionNodes: Record<string, readonly string[]> = {
    frontBumper: bhFrontBumper,
    frontAxle: bhFrontAxle,
    rearAxle: bhRearAxle,
    rearBumper: bhRearBumper,
    leftSide: ['s_l_mid', 'c_mid_ll', 'c_mid_ul'],
    rightSide: ['s_r_mid', 'c_mid_lr', 'c_mid_ur'],
    roof: ['rf_f_l', 'rf_f_r', 'rf_r_l', 'rf_r_r'],
  };

  return {
    graph,
    regionNodes,
    bendingConstraints,
    torsionConstraints,
    mountMappings,
    metadata: {
      vehicleId: vCfg.id,
      lengthM: c.lengthM,
      widthM: c.widthM,
      heightM: c.heightM,
      wheelbaseM: c.wheelbaseM,
      frontTrackWidthM: c.frontTrackWidthM,
      rearTrackWidthM: c.rearTrackWidthM,
      comOffsetXM: c.centerOfMassOffsetM.x,
      nominalComHeightM: c.nominalComHeightM,
      targetMassKg: c.massKg,
      materialId: material.id,
      effectiveSectionFactor,
      provenance: 'ESTIMATED',
      notes: [
        'Envelope, wheelbase, track widths, CoM offset, and total mass match createKx01VehicleConfig().',
        `All beam yield, fracture, and hardening limits derive strictly from material '${material.id}' via deriveBeamLimitsFromMaterial().`,
        'Internal bay coordinates, bending stiffnesses, torsional stiffnesses, damping, and cross-sections are prototype estimates.',
        'Not certified crash data or full 3D finite-element analysis.',
      ],
    },
  };
}
