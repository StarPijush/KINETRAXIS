import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import '@babylonjs/core/Meshes/instancedMesh';
import type { Scene } from '@babylonjs/core/scene';
import { getEngineArchitecture } from '../../engine/architecture/engineArchitectures';
import type { EngineWorkshopConfig } from '../../engine/library/EngineLibraryTypes';
import type { EngineMaterialKey } from './EngineAssetTypes';
import type { EngineMaterialLibrary } from './EngineMaterials';

export interface CylinderRig {
  index: number;
  bankAngleRad: number;
  crankPinPhaseRad: number;
  localOffsetX: number;
  pistonGroup: TransformNode;
  rodGroup: TransformNode;
  intakeValves: { mesh: Mesh; baseY: number }[];
  exhaustValves: { mesh: Mesh; baseY: number }[];
}

export interface RotorRig {
  index: number;
  rotorNode: TransformNode;
}

export interface RegisterMeshFn {
  (
    mesh: Mesh,
    slotId: string,
    materialKey: EngineMaterialKey,
    options: {
      isExterior: boolean;
      isCutawayCover?: boolean;
      isDecorative?: boolean;
      assetId?: string;
    },
  ): void;
}

export interface EngineBuildContext {
  scene: Scene;
  materials: EngineMaterialLibrary;
  getGroup: (slotId: string, isExterior: boolean) => TransformNode;
  registerMesh: RegisterMeshFn;
  onBoltTemplate?: (bolt: Mesh) => void;
}

export interface BuiltEngineHandles {
  crankshaftNode: TransformNode | null;
  camshaftNodes: TransformNode[];
  cylinderRigs: CylinderRig[];
  rotorRigs: RotorRig[];
}

/** Smooth cubic Bezier path helper for manifold runners, header primaries, and coolant hoses. */
function sampleCubicBezier(p0: Vector3, p1: Vector3, p2: Vector3, p3: Vector3, steps = 14): Vector3[] {
  const pts: Vector3[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    pts.push(
      new Vector3(
        mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
        mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
        mt * mt * mt * p0.z + 3 * mt * mt * t * p1.z + 3 * mt * t * t * p2.z + t * t * t * p3.z,
      ),
    );
  }
  return pts;
}

/** Helical curve helper for real 3D coiled valve springs. */
function sampleHelix(radius: number, height: number, turns: number, steps = 40): Vector3[] {
  const pts: Vector3[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = t * turns * Math.PI * 2;
    pts.push(new Vector3(Math.cos(angle) * radius, t * height, Math.sin(angle) * radius));
  }
  return pts;
}

/** Closed smooth belt/chain path wrapping around crank, tensioner, and dual cam sprockets. */
function sampleClosedLoop(waypoints: Vector3[], stepsPerEdge = 8): Vector3[] {
  const pts: Vector3[] = [];
  const n = waypoints.length;
  for (let i = 0; i < n; i++) {
    const a = waypoints[i];
    const b = waypoints[(i + 1) % n];
    for (let s = 0; s < stepsPerEdge; s++) {
      const t = s / stepsPerEdge;
      pts.push(Vector3.Lerp(a, b, t));
    }
  }
  if (pts.length > 0) pts.push(pts[0].clone());
  return pts;
}

/** Instanced decorative hex bolt placement using a single shared source mesh. */
function placeBoltInstances(
  template: Mesh,
  parent: TransformNode,
  positions: { x: number; y: number; z: number; rotX?: number; rotZ?: number }[],
  prefix: string,
): void {
  positions.forEach((p, idx) => {
    const inst = template.createInstance(`${prefix}-b-${idx}`);
    inst.position.set(p.x, p.y, p.z);
    if (p.rotX) inst.rotation.x = p.rotX;
    if (p.rotZ) inst.rotation.z = p.rotZ;
    inst.parent = parent;
    inst.isPickable = false;
  });
}

/** Detailed procedural lathed piston profile (flat/dished crown, ring lands, cutaway skirt). */
function buildLathedPiston(scene: Scene, name: string, bore: number, height: number): Mesh {
  const r = bore * 0.48;
  const profile: Vector3[] = [
    new Vector3(0.0, height * 0.44, 0),
    new Vector3(r * 0.62, height * 0.44, 0),
    new Vector3(r * 0.72, height * 0.50, 0), // dish rim
    new Vector3(r * 0.96, height * 0.50, 0),
    new Vector3(r, height * 0.46, 0), // chamfered top edge
    new Vector3(r, height * 0.34, 0),
    new Vector3(r * 0.92, height * 0.34, 0), // ring groove 1
    new Vector3(r * 0.92, height * 0.28, 0),
    new Vector3(r, height * 0.28, 0),
    new Vector3(r, height * 0.20, 0),
    new Vector3(r * 0.92, height * 0.20, 0), // ring groove 2
    new Vector3(r * 0.92, height * 0.14, 0),
    new Vector3(r, height * 0.14, 0),
    new Vector3(r, height * 0.06, 0),
    new Vector3(r * 0.91, height * 0.06, 0), // oil scraper groove
    new Vector3(r * 0.91, height * -0.02, 0),
    new Vector3(r * 0.99, height * -0.02, 0),
    new Vector3(r * 0.97, height * -0.48, 0), // skirt taper
    new Vector3(r * 0.85, height * -0.50, 0),
    new Vector3(r * 0.82, height * 0.16, 0), // inner cavity
    new Vector3(0.0, height * 0.16, 0),
  ];
  return MeshBuilder.CreateLathe(name, { shape: profile, tessellation: 28, sideOrientation: Mesh.DOUBLESIDE }, scene);
}

/** Detailed hollow cylinder liner sleeve with upper sealing lip. */
function buildCylinderLiner(scene: Scene, name: string, bore: number, height: number): Mesh {
  const rIn = bore * 0.502;
  const rOut = bore * 0.56;
  const rLip = bore * 0.61;
  const hh = height * 0.5;
  const shape: Vector3[] = [
    new Vector3(rIn, -hh, 0),
    new Vector3(rOut, -hh, 0),
    new Vector3(rOut, hh - 0.012, 0),
    new Vector3(rLip, hh - 0.012, 0),
    new Vector3(rLip, hh, 0),
    new Vector3(rIn, hh, 0),
    new Vector3(rIn, -hh, 0),
  ];
  return MeshBuilder.CreateLathe(name, { shape, tessellation: 28, sideOrientation: Mesh.DOUBLESIDE }, scene);
}

/** Flared tulip poppet valve created via lathe geometry. */
function buildPoppetValve(scene: Scene, name: string, headDiameter: number, stemLength: number): Mesh {
  const rHead = headDiameter * 0.5;
  const rStem = headDiameter * 0.13;
  const shape: Vector3[] = [
    new Vector3(0, 0, 0),
    new Vector3(rHead, 0, 0),
    new Vector3(rHead, 0.0025, 0),
    new Vector3(rStem * 1.4, 0.011, 0), // tulip flare
    new Vector3(rStem, 0.017, 0),
    new Vector3(rStem, stemLength, 0),
    new Vector3(0, stemLength, 0),
  ];
  return MeshBuilder.CreateLathe(name, { shape, tessellation: 16, sideOrientation: Mesh.DOUBLESIDE }, scene);
}

/** Zero-dependency star-convex closed prism extruder along the local X axis (width = thickness). */
function buildExtrudedPrism(
  scene: Scene,
  name: string,
  profileYZ: { y: number; z: number }[],
  thickness: number,
): Mesh {
  const n = profileYZ.length;
  const hx = thickness * 0.5;
  const positions: number[] = [];
  const indices: number[] = [];

  // Centroid for clean cap fan triangulation
  let cy = 0;
  let cz = 0;
  for (const p of profileYZ) {
    cy += p.y;
    cz += p.z;
  }
  cy /= n;
  cz /= n;

  // Front cap (+hx) & Back cap (-hx)
  const frontCenter = positions.length / 3;
  positions.push(hx, cy, cz);
  const frontStart = positions.length / 3;
  for (const p of profileYZ) positions.push(hx, p.y, p.z);

  const backCenter = positions.length / 3;
  positions.push(-hx, cy, cz);
  const backStart = positions.length / 3;
  for (const p of profileYZ) positions.push(-hx, p.y, p.z);

  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    indices.push(frontCenter, frontStart + i, frontStart + next);
    indices.push(backCenter, backStart + next, backStart + i);
  }

  // Smooth side wall vertices
  const sideBase = positions.length / 3;
  for (let i = 0; i < n; i++) {
    const p = profileYZ[i];
    positions.push(hx, p.y, p.z);
    positions.push(-hx, p.y, p.z);
  }
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const a = sideBase + i * 2;
    const b = sideBase + i * 2 + 1;
    const c = sideBase + next * 2;
    const d = sideBase + next * 2 + 1;
    indices.push(a, b, c, c, b, d);
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;

  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  return mesh;
}

/** Teardrop forged crankshaft counterweight & web profile (YZ plane, crankpin toward +Y). */
function buildCounterweightShape(radius: number): { y: number; z: number }[] {
  const pts: { y: number; z: number }[] = [];
  const arcSteps = 12;
  // Counterweight fan opposite crankpin (negative Y)
  for (let i = 0; i <= arcSteps; i++) {
    const a = Math.PI + (i / arcSteps) * Math.PI;
    const r = radius * 1.15;
    pts.push({ y: Math.sin(a) * r, z: Math.cos(a) * r });
  }
  // Tapered crank web cheek supporting crankpin (+Y)
  pts.push({ y: radius * 0.45, z: radius * 0.56 });
  pts.push({ y: radius * 0.92, z: radius * 0.34 });
  pts.push({ y: radius * 0.92, z: -radius * 0.34 });
  pts.push({ y: radius * 0.45, z: -radius * 0.56 });
  return pts;
}

/** Eccentric teardrop camshaft lobe (YZ plane). */
function buildCamLobeShape(baseR: number, lift: number): { y: number; z: number }[] {
  const pts: { y: number; z: number }[] = [];
  const steps = 20;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const lobe = Math.pow(Math.max(0, Math.cos(a)), 2.6);
    const r = baseR + lift * lobe;
    pts.push({ y: Math.cos(a) * r, z: Math.sin(a) * r });
  }
  return pts;
}

/** Curved epitrochoid rotor housing outer perimeter for Wankel rotary engines (YZ plane). */
function buildEpitrochoidPoints(R: number, e: number, scale: number, steps = 64): { y: number; z: number }[] {
  const pts: { y: number; z: number }[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    pts.push({
      y: (e * Math.cos(3 * t) + R * Math.cos(t)) * scale,
      z: (e * Math.sin(3 * t) + R * Math.sin(t)) * scale,
    });
  }
  return pts;
}

/** Curved triangular Wankel rotor profile (YZ plane). */
function buildWankelRotorPoints(outerR: number, steps = 48): { y: number; z: number }[] {
  const pts: { y: number; z: number }[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const r = outerR * (0.86 + 0.14 * Math.cos(3 * t));
    pts.push({ y: Math.cos(t) * r, z: Math.sin(t) * r });
  }
  return pts;
}

export function buildDetailedReciprocatingEngine(
  config: EngineWorkshopConfig,
  ctx: EngineBuildContext,
): BuiltEngineHandles {
  const { scene, getGroup, registerMesh, onBoltTemplate } = ctx;
  const arch = getEngineArchitecture(config.architecture);
  const bore = config.block.boreM;
  const stroke = config.crankshaft.strokeM;
  const crankR = stroke * 0.5;
  const rodLen = Math.max(crankR * 1.15, config.connectingRod.lengthM);
  const isFlat = arch.family === 'FLAT_4' || arch.family === 'FLAT_6';
  const blockMatKey: EngineMaterialKey = config.block.materialId === 'CAST_IRON_GREY' ? 'castIron' : 'castAluminum';
  const pistonMatKey: EngineMaterialKey =
    config.piston.materialId === 'ALUMINUM_4032_FORGED' ? 'machinedAluminum' : 'castAluminum';
  const rodMatKey: EngineMaterialKey =
    config.connectingRod.materialId === 'STEEL_4340_FORGED' ? 'forgedSteel' : 'hardenedSteel';

  const cylCount = arch.cylinderOrRotorCount;
  const blockLen = Math.max(0.32, Math.max(config.block.lengthM * 0.88, cylCount * 0.092 + 0.08));
  const halfLen = blockLen * 0.5;
  const deckY = crankR + rodLen + 0.026;
  const headBaseY = deckY + 0.008;
  const headTopY = headBaseY + 0.105;

  // Shared decorative bolt template (instanced across block, head, valve cover, sump, flywheel)
  const boltTemplate = MeshBuilder.CreateCylinder(
    'kx-bolt-template',
    { diameter: 0.011, height: 0.012, tessellation: 6 },
    scene,
  );
  boltTemplate.isVisible = false;
  boltTemplate.isPickable = false;
  boltTemplate.material = ctx.materials.getDecorativeMaterial('hardenedSteel');
  onBoltTemplate?.(boltTemplate);

  const blockGrp = getGroup('engine.block', true);
  const linerGrp = getGroup('engine.cylinders', false);
  const crankGrp = getGroup('engine.crankshaft', false);
  const mainBearingsGrp = getGroup('engine.main_bearings', false);
  const pistonGrp = getGroup('engine.pistons', false);
  const ringsGrp = getGroup('engine.piston_rings', false);
  const pinGrp = getGroup('engine.wrist_pins', false);
  const rodGrp = getGroup('engine.connecting_rods', false);
  const headGrp = getGroup('engine.cylinder_head', true);
  const camGrp = getGroup('engine.camshafts', false);
  const inValvesGrp = getGroup('engine.intake_valves', false);
  const exValvesGrp = getGroup('engine.exhaust_valves', false);
  const springsGrp = getGroup('engine.valve_springs', false);
  const timingGrp = getGroup('engine.timing_system', true);
  const intakeGrp = getGroup('engine.intake_manifold', true);
  const throttleGrp = getGroup('engine.throttle_body', true);
  const fuelGrp = getGroup('engine.fuel_injection', true);
  const ignitionGrp = getGroup('engine.ignition', true);
  const coolingGrp = getGroup('engine.cooling', true);
  const lubeGrp = getGroup('engine.lubrication', true);
  const exhaustGrp = getGroup('engine.exhaust', true);

  // ================= A. ENGINE BLOCK & MAIN BEARING BULKHEADS =================
  const crankcaseW = isFlat ? 0.34 : 0.21;
  // Left & right crankcase skirt walls (front +Z wall acts as cutaway cover!)
  const rearSkirt = MeshBuilder.CreateBox(
    'kx-block-skirt-rear',
    { width: blockLen, height: isFlat ? 0.14 : 0.22, depth: 0.032 },
    scene,
  );
  rearSkirt.position.set(0, isFlat ? 0 : 0.085, isFlat ? -0.155 : -crankcaseW * 0.48);
  rearSkirt.parent = blockGrp;
  registerMesh(rearSkirt, 'engine.block', blockMatKey, { isExterior: true });

  const frontSkirt = MeshBuilder.CreateBox(
    'kx-block-skirt-front',
    { width: blockLen, height: isFlat ? 0.14 : 0.22, depth: 0.032 },
    scene,
  );
  frontSkirt.position.set(0, isFlat ? 0 : 0.085, isFlat ? 0.155 : crankcaseW * 0.48);
  frontSkirt.parent = blockGrp;
  registerMesh(frontSkirt, 'engine.block', blockMatKey, { isExterior: true, isCutawayCover: true });

  // Structural horizontal stiffening ribs on both crankcase sides
  for (const side of [-1, 1]) {
    for (const ry of [0.02, 0.075, 0.13]) {
      const rib = MeshBuilder.CreateBox(
        `kx-block-rib-${side}-${ry}`,
        { width: blockLen * 0.94, height: 0.011, depth: 0.014 },
        scene,
      );
      rib.position.set(0, isFlat ? ry - 0.05 : ry, side * (isFlat ? 0.175 : crankcaseW * 0.56));
      rib.parent = blockGrp;
      registerMesh(rib, 'engine.block', blockMatKey, {
        isExterior: true,
        isCutawayCover: side > 0,
      });
    }
  }

  // Front & rear block end-plates with mounting bosses
  for (const end of [-1, 1]) {
    const endPlate = MeshBuilder.CreateBox(
      `kx-block-end-${end}`,
      { width: 0.032, height: isFlat ? 0.16 : 0.26, depth: isFlat ? 0.34 : crankcaseW * 1.06 },
      scene,
    );
    endPlate.position.set(end * (halfLen - 0.012), isFlat ? 0 : 0.11, 0);
    endPlate.parent = blockGrp;
    registerMesh(endPlate, 'engine.block', blockMatKey, { isExterior: true });
  }

  // Lower oil-pan mounting flange rail
  const panRail = MeshBuilder.CreateBox(
    'kx-block-pan-rail',
    { width: blockLen + 0.022, height: 0.016, depth: isFlat ? 0.38 : crankcaseW + 0.044 },
    scene,
  );
  panRail.position.set(0, isFlat ? -0.072 : -0.025, 0);
  panRail.parent = blockGrp;
  registerMesh(panRail, 'engine.block', 'machinedAluminum', { isExterior: true });

  // Engine mounting bosses on left/right sides
  for (const side of [-1, 1]) {
    const boss = MeshBuilder.CreateCylinder(
      `kx-mount-boss-${side}`,
      { diameter: 0.048, height: 0.042, tessellation: 16 },
      scene,
    );
    boss.rotation.x = Math.PI / 2;
    boss.position.set(0.04, 0.03, side * (isFlat ? 0.20 : crankcaseW * 0.66));
    boss.parent = blockGrp;
    registerMesh(boss, 'engine.block', blockMatKey, { isExterior: true });
  }

  // Main bearing bulkheads & split-shell bronze inserts (engine.main_bearings)
  const mainJournalXs = arch.cylinders.map((c) => c.localOffset.x);
  const minX = Math.min(...mainJournalXs) - 0.052;
  const maxX = Math.max(...mainJournalXs) + 0.052;
  const bulkheadXs: number[] = [minX];
  const uniqueRows = Array.from(new Set(mainJournalXs.map((x) => Math.round(x * 1000) / 1000))).sort((a, b) => a - b);
  for (let i = 0; i < uniqueRows.length - 1; i++) {
    bulkheadXs.push((uniqueRows[i] + uniqueRows[i + 1]) * 0.5);
  }
  bulkheadXs.push(maxX);

  bulkheadXs.forEach((bx, idx) => {
    const cap = MeshBuilder.CreateBox(
      `kx-main-cap-${idx}`,
      { width: 0.024, height: 0.058, depth: 0.115 },
      scene,
    );
    cap.position.set(bx, -0.015, 0);
    cap.parent = mainBearingsGrp;
    registerMesh(cap, 'engine.main_bearings', 'castIron', { isExterior: false });

    const shell = MeshBuilder.CreateCylinder(
      `kx-bearing-shell-${idx}`,
      { diameter: config.crankshaft.mainJournalDiameterM + 0.01, height: 0.026, tessellation: 20 },
      scene,
    );
    shell.rotation.z = Math.PI / 2;
    shell.position.set(bx, 0, 0);
    shell.parent = mainBearingsGrp;
    registerMesh(shell, 'engine.main_bearings', 'bearingBronze', { isExterior: false });
  });

  // ================= B. CRANKSHAFT ASSEMBLY =================
  const crankSpin = new TransformNode('kx-crank-spin', scene);
  crankSpin.parent = crankGrp;

  // Main shaft backbone + stepped journals
  const mainShaft = MeshBuilder.CreateCylinder(
    'kx-crank-main',
    { diameter: config.crankshaft.mainJournalDiameterM * 0.88, height: blockLen + 0.16, tessellation: 24 },
    scene,
  );
  mainShaft.rotation.z = Math.PI / 2;
  mainShaft.position.x = 0.01;
  mainShaft.parent = crankSpin;
  registerMesh(mainShaft, 'engine.crankshaft', 'forgedSteel', { isExterior: false });

  bulkheadXs.forEach((bx, idx) => {
    const journal = MeshBuilder.CreateCylinder(
      `kx-main-journal-${idx}`,
      { diameter: config.crankshaft.mainJournalDiameterM, height: 0.028, tessellation: 24 },
      scene,
    );
    journal.rotation.z = Math.PI / 2;
    journal.position.x = bx;
    journal.parent = crankSpin;
    registerMesh(journal, 'engine.crankshaft', 'hardenedSteel', { isExterior: false });
  });

  // Front harmonic balancer pulley / snout
  const frontPulley = MeshBuilder.CreateCylinder(
    'kx-crank-pulley',
    { diameter: 0.128, height: 0.032, tessellation: 28 },
    scene,
  );
  frontPulley.rotation.z = Math.PI / 2;
  frontPulley.position.x = halfLen + 0.068;
  frontPulley.parent = crankSpin;
  registerMesh(frontPulley, 'engine.crankshaft', 'castIron', { isExterior: true });

  // Crank sprocket for timing drive
  const crankSprocket = MeshBuilder.CreateCylinder(
    'kx-crank-sprocket',
    { diameter: 0.072, height: 0.024, tessellation: 24 },
    scene,
  );
  crankSprocket.rotation.z = Math.PI / 2;
  crankSprocket.position.x = halfLen + 0.034;
  crankSprocket.parent = crankSpin;
  registerMesh(crankSprocket, 'engine.timing_system', 'hardenedSteel', { isExterior: false });

  // Rear stepped flywheel + starter ring gear teeth
  const fwX = -halfLen - 0.056;
  const fwRadius = config.crankshaft.flywheelRadiusM;
  const flywheel = MeshBuilder.CreateCylinder(
    'kx-flywheel',
    { diameter: fwRadius * 2, height: 0.026, tessellation: 40 },
    scene,
  );
  flywheel.rotation.z = Math.PI / 2;
  flywheel.position.x = fwX;
  flywheel.parent = crankSpin;
  registerMesh(flywheel, 'engine.crankshaft', 'castIron', { isExterior: true });

  const fwFace = MeshBuilder.CreateCylinder(
    'kx-flywheel-face',
    { diameter: fwRadius * 1.72, height: 0.030, tessellation: 36 },
    scene,
  );
  fwFace.rotation.z = Math.PI / 2;
  fwFace.position.x = fwX;
  fwFace.parent = crankSpin;
  registerMesh(fwFace, 'engine.crankshaft', 'hardenedSteel', { isExterior: true });

  const fwRing = MeshBuilder.CreateTorus(
    'kx-flywheel-ring',
    { diameter: fwRadius * 2.02, thickness: 0.013, tessellation: 40 },
    scene,
  );
  fwRing.rotation.z = Math.PI / 2;
  fwRing.position.x = fwX;
  fwRing.parent = crankSpin;
  registerMesh(fwRing, 'engine.crankshaft', 'bearingBronze', { isExterior: true });

  const fwBolts = Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * Math.PI * 2;
    return { x: fwX - 0.017, y: Math.sin(a) * 0.044, z: Math.cos(a) * 0.044, rotZ: Math.PI / 2 };
  });
  placeBoltInstances(boltTemplate, crankSpin, fwBolts, 'kx-fw');

  // Crank webs, counterweights & offset crankpins for every cylinder
  const cwProfile = buildCounterweightShape(Math.max(0.058, crankR * 1.38));
  for (const c of arch.cylinders) {
    const pinWrap = new TransformNode(`kx-pin-wrap-${c.index}`, scene);
    pinWrap.position.x = c.localOffset.x;
    pinWrap.rotation.x = c.crankPinPhaseRad;
    pinWrap.parent = crankSpin;

    // Crankpin offset at y = crankR (matches θ=0 TDC!)
    const pin = MeshBuilder.CreateCylinder(
      `kx-crankpin-${c.index}`,
      { diameter: config.connectingRod.bigEndDiameterM * 0.85, height: 0.036, tessellation: 20 },
      scene,
    );
    pin.rotation.z = Math.PI / 2;
    pin.position.set(0, crankR, 0);
    pin.parent = pinWrap;
    registerMesh(pin, 'engine.crankshaft', 'hardenedSteel', { isExterior: false });

    // Twin sculpted teardrop counterweights flanking each crankpin
    for (const side of [-1, 1]) {
      const cw = buildExtrudedPrism(scene, `kx-cw-${c.index}-${side}`, cwProfile, 0.014);
      cw.position.set(side * 0.024, 0, 0);
      cw.parent = pinWrap;
      registerMesh(cw, 'engine.crankshaft', 'forgedSteel', { isExterior: false });
    }
  }

  // ================= PER-BANK HEAD, CAMSHAFTS, INTAKE, FUEL, EXHAUST =================
  const uniqueBanks = new Map<number, number>();
  for (const c of arch.cylinders) {
    uniqueBanks.set(c.bankIndex, c.bankAngleRad);
  }

  const camshaftNodes: TransformNode[] = [];
  uniqueBanks.forEach((bankAngle, bankIdx) => {
    const headBank = new TransformNode(`kx-head-bank-${bankIdx}`, scene);
    headBank.rotation.x = bankAngle;
    headBank.parent = headGrp;

    // Block water-jacket casing per bank (cutaway exposes liners & pistons!)
    const bankCase = new TransformNode(`kx-bank-case-${bankIdx}`, scene);
    bankCase.rotation.x = bankAngle;
    bankCase.parent = blockGrp;
    const jacketWallRear = MeshBuilder.CreateBox(
      `kx-jacket-rear-${bankIdx}`,
      { width: blockLen * 0.96, height: stroke + 0.095, depth: 0.026 },
      scene,
    );
    jacketWallRear.position.set(0, deckY - (stroke + 0.095) * 0.5, -bore * 0.72);
    jacketWallRear.parent = bankCase;
    registerMesh(jacketWallRear, 'engine.block', blockMatKey, { isExterior: true });

    const jacketWallFront = MeshBuilder.CreateBox(
      `kx-jacket-front-${bankIdx}`,
      { width: blockLen * 0.96, height: stroke + 0.095, depth: 0.026 },
      scene,
    );
    jacketWallFront.position.set(0, deckY - (stroke + 0.095) * 0.5, bore * 0.72);
    jacketWallFront.parent = bankCase;
    registerMesh(jacketWallFront, 'engine.block', blockMatKey, { isExterior: true, isCutawayCover: true });

    const deckPlate = MeshBuilder.CreateBox(
      `kx-deck-plate-${bankIdx}`,
      { width: blockLen * 0.98, height: 0.016, depth: bore * 1.65 },
      scene,
    );
    deckPlate.position.set(0, deckY - 0.008, 0);
    deckPlate.parent = bankCase;
    registerMesh(deckPlate, 'engine.block', 'machinedAluminum', { isExterior: true });

    // Multi-layer copper head gasket
    const gasket = MeshBuilder.CreateBox(
      `kx-head-gasket-${bankIdx}`,
      { width: blockLen * 0.96, height: 0.005, depth: bore * 1.68 },
      scene,
    );
    gasket.position.set(0, deckY + 0.0025, 0);
    gasket.parent = headBank;
    registerMesh(gasket, 'engine.cylinder_head', 'copperGasket', { isExterior: true });

    // Sculpted cylinder head casting
    const headCore = MeshBuilder.CreateBox(
      `kx-head-core-${bankIdx}`,
      { width: blockLen * 0.96, height: 0.072, depth: bore * 1.98 },
      scene,
    );
    headCore.position.set(0, headBaseY + 0.036, 0);
    headCore.parent = headBank;
    registerMesh(headCore, 'engine.cylinder_head', 'castAluminum', { isExterior: true });

    // Cam bearing bridge towers
    for (let i = 0; i <= cylCount / uniqueBanks.size; i++) {
      const bx = ((i / Math.max(1, cylCount / uniqueBanks.size)) - 0.5) * blockLen * 0.84;
      const bridge = MeshBuilder.CreateBox(
        `kx-cam-bridge-${bankIdx}-${i}`,
        { width: 0.018, height: 0.038, depth: bore * 1.84 },
        scene,
      );
      bridge.position.set(bx, headBaseY + 0.088, 0);
      bridge.parent = headBank;
      registerMesh(bridge, 'engine.cylinder_head', 'machinedAluminum', { isExterior: false });
    }

    // Ribbed painted aluminum valve cover (cutaway removes cover to show cams & springs!)
    const valveCover = MeshBuilder.CreateBox(
      `kx-valve-cover-${bankIdx}`,
      { width: blockLen * 0.95, height: 0.056, depth: bore * 1.92 },
      scene,
    );
    valveCover.position.set(0, headTopY + 0.022, 0);
    valveCover.parent = headBank;
    registerMesh(valveCover, 'engine.cylinder_head', 'paintedMetal', { isExterior: true, isCutawayCover: true });

    for (const rz of [-0.048, 0, 0.048]) {
      const vcRib = MeshBuilder.CreateBox(
        `kx-vc-rib-${bankIdx}-${rz}`,
        { width: blockLen * 0.88, height: 0.008, depth: 0.012 },
        scene,
      );
      vcRib.position.set(0, headTopY + 0.053, rz);
      vcRib.parent = headBank;
      registerMesh(vcRib, 'engine.cylinder_head', 'machinedAluminum', { isExterior: true, isCutawayCover: true });
    }

    // Oil filler cap on primary bank valve cover
    if (bankIdx === 0) {
      const fillerCap = MeshBuilder.CreateCylinder(
        'kx-oil-cap',
        { diameter: 0.052, height: 0.022, tessellation: 18 },
        scene,
      );
      fillerCap.position.set(halfLen * 0.56, headTopY + 0.060, 0.018);
      fillerCap.parent = headBank;
      registerMesh(fillerCap, 'engine.cylinder_head', 'rotaryGold', { isExterior: true, isCutawayCover: true });
    }

    // Perimeter valve-cover bolts
    const vcBolts: { x: number; y: number; z: number }[] = [];
    for (const sx of [-halfLen * 0.85, -halfLen * 0.3, halfLen * 0.3, halfLen * 0.85]) {
      for (const sz of [-bore * 0.82, bore * 0.82]) {
        vcBolts.push({ x: sx, y: headTopY + 0.052, z: sz });
      }
    }
    placeBoltInstances(boltTemplate, headBank, vcBolts, `kx-vc-${bankIdx}`);

    // Dual Overhead Camshafts with teardrop eccentric lobes & spoked cam gears
    const camFrame = new TransformNode(`kx-cam-frame-${bankIdx}`, scene);
    camFrame.rotation.x = bankAngle;
    camFrame.parent = camGrp;
    const camY = headBaseY + 0.102;
    const camZOffset = bore * 0.48;
    const lobeProfile = buildCamLobeShape(0.015, config.valvetrain.intakeValveLiftM * 1.15);

    const bankCyls = arch.cylinders.filter((c) => c.bankIndex === bankIdx);
    const sprocketPositions: Vector3[] = [];

    for (const side of [-1, 1]) {
      const camSpin = new TransformNode(`kx-cam-${bankIdx}-${side}`, scene);
      camSpin.position.set(0, camY, side * camZOffset);
      camSpin.parent = camFrame;

      const camBar = MeshBuilder.CreateCylinder(
        `kx-cambar-${bankIdx}-${side}`,
        { diameter: 0.022, height: blockLen + 0.04, tessellation: 18 },
        scene,
      );
      camBar.rotation.z = Math.PI / 2;
      camBar.parent = camSpin;
      registerMesh(camBar, 'engine.camshafts', 'hardenedSteel', { isExterior: false });

      // Two eccentric cam lobes per cylinder per shaft
      for (const c of bankCyls) {
        for (const pairOffset of [-0.017, 0.017]) {
          const lobe = buildExtrudedPrism(scene, `kx-lobe-${c.index}-${side}-${pairOffset}`, lobeProfile, 0.010);
          lobe.rotation.x = c.firingPhaseRad * 0.5 + (side > 0 ? Math.PI : Math.PI * 0.5);
          lobe.position.set(c.localOffset.x + pairOffset, 0, 0);
          lobe.parent = camSpin;
          registerMesh(lobe, 'engine.camshafts', 'forgedSteel', { isExterior: false });
        }
      }

      // Machined spoked cam gear sprocket on front face
      const camGear = MeshBuilder.CreateTorus(
        `kx-cam-gear-${bankIdx}-${side}`,
        { diameter: 0.088, thickness: 0.014, tessellation: 28 },
        scene,
      );
      camGear.rotation.z = Math.PI / 2;
      camGear.position.set(halfLen + 0.032, 0, 0);
      camGear.parent = camSpin;
      registerMesh(camGear, 'engine.timing_system', 'rotaryGold', { isExterior: false });

      const camHub = MeshBuilder.CreateCylinder(
        `kx-cam-hub-${bankIdx}-${side}`,
        { diameter: 0.032, height: 0.020, tessellation: 16 },
        scene,
      );
      camHub.rotation.z = Math.PI / 2;
      camHub.position.set(halfLen + 0.032, 0, 0);
      camHub.parent = camSpin;
      registerMesh(camHub, 'engine.timing_system', 'machinedAluminum', { isExterior: false });

      camshaftNodes.push(camSpin);
      sprocketPositions.push(new Vector3(halfLen + 0.034, camY, side * camZOffset));
    }

    // Timing chain/belt loop wrapping accurately around crank + dual cam sprockets + tensioner
    if (bankIdx === 0) {
      const beltPts = sampleClosedLoop([
        new Vector3(halfLen + 0.034, -0.032, 0),
        new Vector3(halfLen + 0.034, camY * 0.55, -0.052),
        new Vector3(halfLen + 0.034, camY + 0.044, -camZOffset),
        new Vector3(halfLen + 0.034, camY + 0.044, camZOffset),
        new Vector3(halfLen + 0.034, camY * 0.55, 0.052),
      ], 6);
      const belt = MeshBuilder.CreateTube(
        'kx-timing-belt',
        { path: beltPts, radius: 0.0085, tessellation: 10, sideOrientation: Mesh.DOUBLESIDE },
        scene,
      );
      belt.parent = timingGrp;
      registerMesh(belt, 'engine.timing_system', 'blackRubber', { isExterior: false });

      // Idler & tensioner pulleys
      for (const [pi, py, pz] of [
        [0, camY * 0.55, -0.058],
        [1, camY * 0.52, 0.058],
      ]) {
        const idler = MeshBuilder.CreateCylinder(
          `kx-timing-idler-${pi}`,
          { diameter: 0.046, height: 0.022, tessellation: 20 },
          scene,
        );
        idler.rotation.z = Math.PI / 2;
        idler.position.set(halfLen + 0.034, py, pz);
        idler.parent = timingGrp;
        registerMesh(idler, 'engine.timing_system', 'machinedAluminum', { isExterior: false });
      }
      void sprocketPositions;
    }

    // Intake Manifold: curved tubular runners + plenum chamber + flange
    const intakeBank = new TransformNode(`kx-intake-bank-${bankIdx}`, scene);
    intakeBank.rotation.x = bankAngle;
    intakeBank.parent = intakeGrp;
    const plenumZ = bore * 2.15;
    const plenumY = headBaseY + 0.068;

    const intakeFlange = MeshBuilder.CreateBox(
      `kx-in-flange-${bankIdx}`,
      { width: blockLen * 0.88, height: 0.052, depth: 0.014 },
      scene,
    );
    intakeFlange.position.set(0, headBaseY + 0.038, bore * 1.0);
    intakeFlange.parent = intakeBank;
    registerMesh(intakeFlange, 'engine.intake_manifold', 'machinedAluminum', { isExterior: true });

    const plenum = MeshBuilder.CreateCylinder(
      `kx-plenum-${bankIdx}`,
      { diameter: 0.088, height: blockLen * 0.88, tessellation: 24 },
      scene,
    );
    plenum.rotation.z = Math.PI / 2;
    plenum.position.set(0, plenumY, plenumZ);
    plenum.parent = intakeBank;
    registerMesh(plenum, 'engine.intake_manifold', 'darkPolymer', { isExterior: true, isCutawayCover: true });

    for (const c of bankCyls) {
      const runnerPts = sampleCubicBezier(
        new Vector3(c.localOffset.x, headBaseY + 0.038, bore * 1.0),
        new Vector3(c.localOffset.x, headBaseY + 0.072, bore * 1.38),
        new Vector3(c.localOffset.x, plenumY + 0.035, plenumZ - 0.045),
        new Vector3(c.localOffset.x, plenumY, plenumZ),
        12,
      );
      const runner = MeshBuilder.CreateTube(
        `kx-in-runner-${c.index}`,
        { path: runnerPts, radius: 0.020, tessellation: 14, cap: Mesh.CAP_ALL },
        scene,
      );
      runner.parent = intakeBank;
      registerMesh(runner, 'engine.intake_manifold', 'castAluminum', { isExterior: true, isCutawayCover: true });
    }

    // Throttle Body attached to primary plenum front end
    if (bankIdx === 0) {
      const tbFrame = new TransformNode('kx-tb-frame', scene);
      tbFrame.rotation.x = bankAngle;
      tbFrame.parent = throttleGrp;
      const tbHousing = MeshBuilder.CreateCylinder(
        'kx-tb-housing',
        { diameter: 0.072, height: 0.076, tessellation: 24 },
        scene,
      );
      tbHousing.rotation.z = Math.PI / 2;
      tbHousing.position.set(halfLen * 0.88 + 0.042, plenumY, plenumZ);
      tbHousing.parent = tbFrame;
      registerMesh(tbHousing, 'engine.throttle_body', 'machinedAluminum', { isExterior: true });

      const tbBoot = MeshBuilder.CreateTorus(
        'kx-tb-lip',
        { diameter: 0.074, thickness: 0.012, tessellation: 24 },
        scene,
      );
      tbBoot.rotation.z = Math.PI / 2;
      tbBoot.position.set(halfLen * 0.88 + 0.076, plenumY, plenumZ);
      tbBoot.parent = tbFrame;
      registerMesh(tbBoot, 'engine.throttle_body', 'blackRubber', { isExterior: true });

      const tps = MeshBuilder.CreateBox('kx-tps', { width: 0.036, height: 0.040, depth: 0.024 }, scene);
      tps.position.set(halfLen * 0.88 + 0.042, plenumY, plenumZ + 0.042);
      tps.parent = tbFrame;
      registerMesh(tps, 'engine.throttle_body', 'darkPolymer', { isExterior: true });
    }

    // Fuel Rail & Individual Injectors per cylinder
    const fuelBank = new TransformNode(`kx-fuel-bank-${bankIdx}`, scene);
    fuelBank.rotation.x = bankAngle;
    fuelBank.parent = fuelGrp;
    const fuelRail = MeshBuilder.CreateCylinder(
      `kx-fuel-rail-${bankIdx}`,
      { diameter: 0.020, height: blockLen * 0.86, tessellation: 16 },
      scene,
    );
    fuelRail.rotation.z = Math.PI / 2;
    fuelRail.position.set(0, headBaseY + 0.088, bore * 1.24);
    fuelRail.parent = fuelBank;
    registerMesh(fuelRail, 'engine.fuel_injection', 'rotaryGold', { isExterior: true });

    for (const c of bankCyls) {
      const inj = MeshBuilder.CreateCylinder(
        `kx-injector-${c.index}`,
        { diameter: 0.015, height: 0.056, tessellation: 12 },
        scene,
      );
      inj.position.set(c.localOffset.x, headBaseY + 0.066, bore * 1.15);
      inj.rotation.x = 0.55;
      inj.parent = fuelBank;
      registerMesh(inj, 'engine.fuel_injection', 'darkPolymer', { isExterior: true });
    }

    // Exhaust Header: flange plate + curved tubular primaries + collector pipe
    const exBank = new TransformNode(`kx-ex-bank-${bankIdx}`, scene);
    exBank.rotation.x = bankAngle;
    exBank.parent = exhaustGrp;

    const exFlange = MeshBuilder.CreateBox(
      `kx-ex-flange-${bankIdx}`,
      { width: blockLen * 0.88, height: 0.050, depth: 0.015 },
      scene,
    );
    exFlange.position.set(0, headBaseY + 0.036, -bore * 1.0);
    exFlange.parent = exBank;
    registerMesh(exFlange, 'engine.exhaust', 'castIron', { isExterior: true });

    const collectorPos = new Vector3(-halfLen * 0.25, 0.04, -bore * 2.55);
    for (const c of bankCyls) {
      const headerPts = sampleCubicBezier(
        new Vector3(c.localOffset.x, headBaseY + 0.036, -bore * 1.0),
        new Vector3(c.localOffset.x, headBaseY + 0.02, -bore * 2.35),
        new Vector3(c.localOffset.x * 0.45, 0.14, -bore * 2.75),
        collectorPos,
        14,
      );
      const primary = MeshBuilder.CreateTube(
        `kx-ex-primary-${c.index}`,
        { path: headerPts, radius: 0.018, tessellation: 14, cap: Mesh.CAP_ALL },
        scene,
      );
      primary.parent = exBank;
      registerMesh(primary, 'engine.exhaust', 'heatTintedExhaust', { isExterior: true });
    }

    const collector = MeshBuilder.CreateCylinder(
      `kx-ex-collector-${bankIdx}`,
      { diameterTop: 0.068, diameterBottom: 0.050, height: 0.14, tessellation: 20 },
      scene,
    );
    collector.rotation.z = Math.PI / 2;
    collector.position.set(collectorPos.x - 0.07, collectorPos.y, collectorPos.z);
    collector.parent = exBank;
    registerMesh(collector, 'engine.exhaust', 'heatTintedExhaust', { isExterior: true });
  });

  // Front Timing Cover (hidden automatically in cutaway mode!)
  const timingCover = MeshBuilder.CreateBox(
    'kx-timing-cover',
    { width: 0.028, height: isFlat ? 0.22 : headBaseY + 0.13, depth: isFlat ? 0.30 : 0.19 },
    scene,
  );
  timingCover.position.set(halfLen + 0.048, isFlat ? 0.02 : (headBaseY + 0.09) * 0.5, 0);
  timingCover.parent = timingGrp;
  registerMesh(timingCover, 'engine.timing_system', 'castAluminum', {
    isExterior: true,
    isCutawayCover: true,
  });

  // ================= C, D, F: LINERS, PISTONS, RINGS, WRIST PINS, RODS, VALVES, SPRINGS, SPARK PLUGS =================
  const cylinderRigs: CylinderRig[] = [];
  for (const c of arch.cylinders) {
    // Cylinder Liner Sleeve
    const linerBank = new TransformNode(`kx-liner-b-${c.index}`, scene);
    linerBank.rotation.x = c.bankAngleRad;
    linerBank.parent = linerGrp;
    const liner = buildCylinderLiner(scene, `kx-liner-${c.index}`, bore, stroke + 0.075);
    liner.position.set(c.localOffset.x, deckY - (stroke + 0.075) * 0.5, 0);
    liner.parent = linerBank;
    registerMesh(liner, 'engine.cylinders', 'castIron', { isExterior: false });

    // Piston Assembly (Crown + Skirt + 3 Rings + Hollow Wrist Pin)
    const pBank = new TransformNode(`kx-pbank-${c.index}`, scene);
    pBank.rotation.x = c.bankAngleRad;
    pBank.parent = pistonGrp;
    const pNode = new TransformNode(`kx-pnode-${c.index}`, scene);
    pNode.position.set(c.localOffset.x, rodLen + crankR, 0);
    pNode.parent = pBank;

    const pistonH = 0.056;
    const pistonMesh = buildLathedPiston(scene, `kx-piston-${c.index}`, bore, pistonH);
    pistonMesh.parent = pNode;
    registerMesh(pistonMesh, 'engine.pistons', pistonMatKey, { isExterior: false });

    // 3 Individual Piston Rings moved together with piston node
    const ringBank = new TransformNode(`kx-ring-b-${c.index}`, scene);
    ringBank.rotation.x = c.bankAngleRad;
    ringBank.parent = ringsGrp;
    // Parent rings cleanly inside pNode? Keep inside pNode so they move identically AND keep slotId='engine.piston_rings'
    const ringOffsets = [pistonH * 0.31, pistonH * 0.17, pistonH * 0.02];
    ringOffsets.forEach((ry, ri) => {
      const ring = MeshBuilder.CreateTorus(
        `kx-ring-${c.index}-${ri}`,
        { diameter: bore * 0.96, thickness: ri === 2 ? 0.0042 : 0.0032, tessellation: 28 },
        scene,
      );
      ring.position.set(0, ry, 0);
      ring.parent = pNode;
      registerMesh(ring, 'engine.piston_rings', ri === 2 ? 'bearingBronze' : 'hardenedSteel', {
        isExterior: false,
      });
    });

    // Hollow Wrist Pin
    const wristPin = MeshBuilder.CreateCylinder(
      `kx-wpin-${c.index}`,
      { diameter: config.piston.wristPinDiameterM, height: bore * 0.78, tessellation: 16 },
      scene,
    );
    wristPin.rotation.z = Math.PI / 2;
    wristPin.position.set(0, -pistonH * 0.14, 0);
    wristPin.parent = pNode;
    registerMesh(wristPin, 'engine.wrist_pins', 'hardenedSteel', { isExterior: false });

    // Keep unused reference clean
    ringBank.dispose();

    // Connecting Rod Rig (pivots cleanly at the BIG END centered on the crankpin!)
    const rBank = new TransformNode(`kx-rbank-${c.index}`, scene);
    rBank.rotation.x = c.bankAngleRad;
    rBank.parent = rodGrp;
    const rNode = new TransformNode(`kx-rnode-${c.index}`, scene);
    rNode.position.set(c.localOffset.x, crankR, 0);
    rNode.parent = rBank;

    // Big-end journal ring + split cap
    const bigEnd = MeshBuilder.CreateCylinder(
      `kx-rod-big-${c.index}`,
      { diameter: config.connectingRod.bigEndDiameterM * 1.18, height: 0.026, tessellation: 22 },
      scene,
    );
    bigEnd.rotation.z = Math.PI / 2;
    bigEnd.position.set(0, 0, 0);
    bigEnd.parent = rNode;
    registerMesh(bigEnd, 'engine.connecting_rods', rodMatKey, { isExterior: false });

    // Sculpted I-beam connecting rod shaft spanning from y=0 (big end) to y=rodLen (small end)
    const beamCenter = MeshBuilder.CreateBox(
      `kx-rod-beam-${c.index}`,
      { width: 0.011, height: rodLen * 0.74, depth: 0.024 },
      scene,
    );
    beamCenter.position.set(0, rodLen * 0.5, 0);
    beamCenter.parent = rNode;
    registerMesh(beamCenter, 'engine.connecting_rods', rodMatKey, { isExterior: false });

    for (const fw of [-0.0085, 0.0085]) {
      const flange = MeshBuilder.CreateBox(
        `kx-rod-flange-${c.index}-${fw}`,
        { width: 0.004, height: rodLen * 0.74, depth: 0.028 },
        scene,
      );
      flange.position.set(fw, rodLen * 0.5, 0);
      flange.parent = rNode;
      registerMesh(flange, 'engine.connecting_rods', 'machinedAluminum', { isExterior: false });
    }

    // Small-end eye + bronze bushing at y = rodLen
    const smallEnd = MeshBuilder.CreateCylinder(
      `kx-rod-small-${c.index}`,
      { diameter: config.connectingRod.smallEndDiameterM * 1.65, height: 0.022, tessellation: 18 },
      scene,
    );
    smallEnd.rotation.z = Math.PI / 2;
    smallEnd.position.set(0, rodLen, 0);
    smallEnd.parent = rNode;
    registerMesh(smallEnd, 'engine.connecting_rods', rodMatKey, { isExterior: false });

    // 2 Intake & 2 Exhaust Poppet Valves + Helical Springs per cylinder
    const vInBank = new TransformNode(`kx-vin-b-${c.index}`, scene);
    vInBank.rotation.x = c.bankAngleRad;
    vInBank.parent = inValvesGrp;
    const vExBank = new TransformNode(`kx-vex-b-${c.index}`, scene);
    vExBank.rotation.x = c.bankAngleRad;
    vExBank.parent = exValvesGrp;
    const spBank = new TransformNode(`kx-sp-b-${c.index}`, scene);
    spBank.rotation.x = c.bankAngleRad;
    spBank.parent = springsGrp;

    const intakeValves: { mesh: Mesh; baseY: number }[] = [];
    const exhaustValves: { mesh: Mesh; baseY: number }[] = [];
    const valveBaseY = headBaseY + 0.004;
    const springCurve = sampleHelix(0.0125, 0.044, 4.5, 32);

    for (const pairX of [-bore * 0.22, bore * 0.22]) {
      const iv = buildPoppetValve(scene, `kx-vin-${c.index}-${pairX}`, 0.029, 0.088);
      iv.position.set(c.localOffset.x + pairX, valveBaseY, bore * 0.30);
      iv.parent = vInBank;
      registerMesh(iv, 'engine.intake_valves', 'hardenedSteel', { isExterior: false });
      intakeValves.push({ mesh: iv, baseY: valveBaseY });

      const ev = buildPoppetValve(scene, `kx-vex-${c.index}-${pairX}`, 0.025, 0.088);
      ev.position.set(c.localOffset.x + pairX, valveBaseY, -bore * 0.30);
      ev.parent = vExBank;
      registerMesh(ev, 'engine.exhaust_valves', 'heatTintedExhaust', { isExterior: false });
      exhaustValves.push({ mesh: ev, baseY: valveBaseY });

      for (const vz of [bore * 0.30, -bore * 0.30]) {
        const sp = MeshBuilder.CreateTube(
          `kx-vspring-${c.index}-${pairX}-${vz}`,
          { path: springCurve, radius: 0.0021, tessellation: 6 },
          scene,
        );
        sp.position.set(c.localOffset.x + pairX, headBaseY + 0.036, vz);
        sp.parent = spBank;
        registerMesh(sp, 'engine.valve_springs', 'forgedSteel', { isExterior: false });
      }
    }

    // Ignition: Coil-on-Plug Pack & Ceramic Spark Plug centered over cylinder
    const igBank = new TransformNode(`kx-ig-b-${c.index}`, scene);
    igBank.rotation.x = c.bankAngleRad;
    igBank.parent = ignitionGrp;
    const plugBody = MeshBuilder.CreateCylinder(
      `kx-spark-${c.index}`,
      { diameter: 0.015, height: 0.072, tessellation: 12 },
      scene,
    );
    plugBody.position.set(c.localOffset.x, headBaseY + 0.086, 0);
    plugBody.parent = igBank;
    registerMesh(plugBody, 'engine.ignition', 'ceramicWhite', { isExterior: true });

    const copCap = MeshBuilder.CreateBox(
      `kx-cop-${c.index}`,
      { width: 0.036, height: 0.022, depth: 0.044 },
      scene,
    );
    copCap.position.set(c.localOffset.x, headTopY + 0.056, 0);
    copCap.parent = igBank;
    registerMesh(copCap, 'engine.ignition', 'darkPolymer', { isExterior: true });

    cylinderRigs.push({
      index: c.index,
      bankAngleRad: c.bankAngleRad,
      crankPinPhaseRad: c.crankPinPhaseRad,
      localOffsetX: c.localOffset.x,
      pistonGroup: pNode,
      rodGroup: rNode,
      intakeValves,
      exhaustValves,
    });
  }

  // ================= I. COOLING & LUBRICATION =================
  const wpHousing = MeshBuilder.CreateCylinder(
    'kx-water-pump',
    { diameter: 0.096, height: 0.048, tessellation: 20 },
    scene,
  );
  wpHousing.rotation.z = Math.PI / 2;
  wpHousing.position.set(halfLen + 0.044, 0.145, 0.092);
  wpHousing.parent = coolingGrp;
  registerMesh(wpHousing, 'engine.cooling', 'coolantAnodized', { isExterior: true });

  const thermoPts = sampleCubicBezier(
    new Vector3(halfLen - 0.02, headBaseY + 0.03, 0.12),
    new Vector3(halfLen + 0.06, headBaseY + 0.02, 0.14),
    new Vector3(halfLen + 0.07, 0.21, 0.13),
    new Vector3(halfLen + 0.044, 0.155, 0.092),
    10,
  );
  const coolantNeck = MeshBuilder.CreateTube(
    'kx-coolant-pipe',
    { path: thermoPts, radius: 0.017, tessellation: 12, cap: Mesh.CAP_ALL },
    scene,
  );
  coolantNeck.parent = coolingGrp;
  registerMesh(coolantNeck, 'engine.cooling', 'blackRubber', { isExterior: true });

  // Wet-sump stepped oil pan + cooling fins + spin-on filter
  const sumpTop = MeshBuilder.CreateBox(
    'kx-sump-top',
    { width: blockLen + 0.012, height: 0.062, depth: isFlat ? 0.36 : crankcaseW + 0.028 },
    scene,
  );
  sumpTop.position.set(0, isFlat ? -0.11 : -0.062, 0);
  sumpTop.parent = lubeGrp;
  registerMesh(sumpTop, 'engine.lubrication', 'paintedMetal', { isExterior: true, isCutawayCover: true });

  const sumpBowl = MeshBuilder.CreateBox(
    'kx-sump-bowl',
    { width: blockLen * 0.62, height: 0.072, depth: isFlat ? 0.32 : crankcaseW * 0.92 },
    scene,
  );
  sumpBowl.position.set(-halfLen * 0.2, isFlat ? -0.165 : -0.124, 0);
  sumpBowl.parent = lubeGrp;
  registerMesh(sumpBowl, 'engine.lubrication', 'paintedMetal', { isExterior: true, isCutawayCover: true });

  const oilFilter = MeshBuilder.CreateCylinder(
    'kx-oil-filter',
    { diameter: 0.068, height: 0.092, tessellation: 20 },
    scene,
  );
  oilFilter.rotation.x = Math.PI / 2;
  oilFilter.position.set(halfLen * 0.45, -0.01, -crankcaseW * 0.72);
  oilFilter.parent = lubeGrp;
  registerMesh(oilFilter, 'engine.lubrication', 'coolantAnodized', { isExterior: true });

  // ================= OPTIONAL FORCED INDUCTION =================
  if (config.induction.type !== 'naturally-aspirated') {
    const fiGrp = getGroup('engine.forced_induction', true);
    if (config.induction.type === 'turbocharged') {
      const compSnail = MeshBuilder.CreateTorus(
        'kx-turbo-comp',
        { diameter: 0.145, thickness: 0.056, tessellation: 28 },
        scene,
      );
      compSnail.position.set(halfLen * 0.32, 0.21, -bore * 3.15);
      compSnail.parent = fiGrp;
      registerMesh(compSnail, 'engine.forced_induction', 'machinedAluminum', { isExterior: true });

      const chra = MeshBuilder.CreateCylinder(
        'kx-turbo-chra',
        { diameter: 0.068, height: 0.096, tessellation: 18 },
        scene,
      );
      chra.rotation.z = Math.PI / 2;
      chra.position.set(halfLen * 0.22, 0.21, -bore * 3.15);
      chra.parent = fiGrp;
      registerMesh(chra, 'engine.forced_induction', 'castIron', { isExterior: true });

      const turbSnail = MeshBuilder.CreateTorus(
        'kx-turbo-hot',
        { diameter: 0.132, thickness: 0.052, tessellation: 24 },
        scene,
      );
      turbSnail.position.set(halfLen * 0.12, 0.21, -bore * 3.15);
      turbSnail.parent = fiGrp;
      registerMesh(turbSnail, 'engine.forced_induction', 'heatTintedExhaust', { isExterior: true });
    } else {
      // Twin-lobe Roots supercharger housing above intake side
      const scBody = MeshBuilder.CreateBox(
        'kx-sc-body',
        { width: blockLen * 0.72, height: 0.12, depth: 0.15 },
        scene,
      );
      scBody.position.set(0, headBaseY + 0.22, bore * 1.15);
      scBody.parent = fiGrp;
      registerMesh(scBody, 'engine.forced_induction', 'machinedAluminum', { isExterior: true });
    }
  }

  return {
    crankshaftNode: crankSpin,
    camshaftNodes,
    cylinderRigs,
    rotorRigs: [],
  };
}

export function buildDetailedRotaryEngine(
  config: EngineWorkshopConfig,
  ctx: EngineBuildContext,
): BuiltEngineHandles {
  const { scene, getGroup, registerMesh } = ctx;
  const arch = getEngineArchitecture('ROTARY');
  const spec = arch.rotarySpec!;

  const housingGrp = getGroup('engine.block', true);
  const crankGrp = getGroup('engine.crankshaft', false);
  const rotorGrpParent = getGroup('engine.pistons', false);
  const lubeGrp = getGroup('engine.lubrication', true);

  const eccSpin = new TransformNode('kx-ecc-spin', scene);
  eccSpin.parent = crankGrp;

  const eccShaft = MeshBuilder.CreateCylinder(
    'kx-ecc-shaft',
    { diameter: 0.052, height: 0.48, tessellation: 28 },
    scene,
  );
  eccShaft.rotation.z = Math.PI / 2;
  eccShaft.parent = eccSpin;
  registerMesh(eccShaft, 'engine.crankshaft', 'hardenedSteel', { isExterior: false });

  const fw = MeshBuilder.CreateCylinder(
    'kx-rotary-fw',
    { diameter: config.crankshaft.flywheelRadiusM * 2, height: 0.030, tessellation: 36 },
    scene,
  );
  fw.rotation.z = Math.PI / 2;
  fw.position.x = -0.22;
  fw.parent = eccSpin;
  registerMesh(fw, 'engine.crankshaft', 'castIron', { isExterior: true });

  const epiPts = buildEpitrochoidPoints(spec.generatingRadiusM, spec.eccentricityM, 1.48, 60);
  const rotorPts = buildWankelRotorPoints(0.118, 48);
  const rotorRigs: RotorRig[] = [];

  for (const r of arch.cylinders) {
    const housing = buildExtrudedPrism(scene, `kx-rotary-housing-${r.index}`, epiPts, 0.082);
    housing.position.set(r.localOffset.x * 1.35, 0, 0);
    housing.parent = housingGrp;
    registerMesh(housing, 'engine.block', 'castAluminum', { isExterior: true, isCutawayCover: true });

    const rNode = new TransformNode(`kx-rotor-${r.index}`, scene);
    rNode.position.set(r.localOffset.x * 1.35, 0, 0);
    rNode.parent = rotorGrpParent;

    const rotorMesh = buildExtrudedPrism(scene, `kx-rotor-body-${r.index}`, rotorPts, 0.068);
    rotorMesh.parent = rNode;
    registerMesh(rotorMesh, 'engine.pistons', 'rotaryGold', { isExterior: false });

    rotorRigs.push({ index: r.index, rotorNode: rNode });
  }

  // Front & rear iron side plates
  for (const sx of [-0.15, 0, 0.15]) {
    const plate = MeshBuilder.CreateCylinder(
      `kx-rotary-plate-${sx}`,
      { diameter: 0.34, height: 0.022, tessellation: 32 },
      scene,
    );
    plate.rotation.z = Math.PI / 2;
    plate.position.set(sx, 0, 0);
    plate.parent = housingGrp;
    registerMesh(plate, 'engine.block', 'castIron', { isExterior: true, isCutawayCover: sx === 0.15 });
  }

  const sump = MeshBuilder.CreateBox('kx-rotary-sump', { width: 0.34, height: 0.09, depth: 0.24 }, scene);
  sump.position.set(0, -0.19, 0);
  sump.parent = lubeGrp;
  registerMesh(sump, 'engine.lubrication', 'paintedMetal', { isExterior: true, isCutawayCover: true });

  if (config.induction.type !== 'naturally-aspirated') {
    const fiGrp = getGroup('engine.forced_induction', true);
    const snail = MeshBuilder.CreateTorus(
      'kx-rotary-turbo',
      { diameter: 0.14, thickness: 0.056, tessellation: 26 },
      scene,
    );
    snail.position.set(0.06, 0.10, -0.27);
    snail.parent = fiGrp;
    registerMesh(snail, 'engine.forced_induction', 'machinedAluminum', { isExterior: true });
  }

  return {
    crankshaftNode: eccSpin,
    camshaftNodes: [],
    cylinderRigs: [],
    rotorRigs,
  };
}
