import { Scene } from '@babylonjs/core/scene';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { CubeTexture } from '@babylonjs/core/Materials/Textures/cubeTexture';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import type { CameraDefault, GraphicsSettings } from '../data/settings';
import type { VehicleDefinition, VehiclePaintFinish } from '../data/vehicles';
import {
  getCaliperFinish,
  getRimFinish,
  getStudioPaintFinish,
  type VehicleConfiguration,
} from '../data/customization';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';

export type ShowroomCameraMode = 'menu' | 'garage' | 'studio';

interface CameraGoal {
  alpha: number;
  beta: number;
  radius: number;
  target: Vector3;
}

function createStudioCubeReflection(scene: Scene): CubeTexture {
  const size = 256;

  const makeFace = (draw: (ctx: CanvasRenderingContext2D) => void): string => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0e1114';
    ctx.fillRect(0, 0, size, size);
    draw(ctx);
    return canvas.toDataURL('image/png');
  };

  // Top face: crisp parallel linear studio LED light strips
  const py = makeFace((ctx) => {
    ctx.fillStyle = '#121519';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#e7edf3';
    for (const y of [40, 108, 176]) {
      ctx.fillRect(24, y, size - 48, 16);
      const g = ctx.createLinearGradient(0, y - 14, 0, y + 30);
      g.addColorStop(0, 'rgba(220,232,244,0)');
      g.addColorStop(0.5, 'rgba(220,232,244,0.22)');
      g.addColorStop(1, 'rgba(220,232,244,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, y - 14, size, 44);
      ctx.fillStyle = '#edf1f5';
    }
  });

  // Bottom face: muted warm-dark concrete bounce
  const ny = makeFace((ctx) => {
    const g = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size * 0.7);
    g.addColorStop(0, '#22262b');
    g.addColorStop(1, '#0b0d0f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  });

  // Side walls with soft horizontal studio rim panels
  const sideWarm = makeFace((ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, '#191d22');
    g.addColorStop(0.32, '#2d3135');
    g.addColorStop(0.5, '#111418');
    g.addColorStop(1, '#090b0d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    // Warm metallic fill strip
    ctx.fillStyle = 'rgba(235, 206, 164, 0.72)';
    ctx.fillRect(24, 68, size - 48, 10);
  });

  const sideCool = makeFace((ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, '#15191f');
    g.addColorStop(0.3, '#252c34');
    g.addColorStop(0.55, '#101316');
    g.addColorStop(1, '#090b0d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = 'rgba(205, 222, 240, 0.58)';
    ctx.fillRect(28, 72, size - 56, 8);
  });

  const cube = CubeTexture.CreateFromImages([sideWarm, sideCool, py, ny, sideCool, sideWarm], scene);
  cube.level = 1.05;
  return cube;
}

function createConcreteFloorTexture(scene: Scene): DynamicTexture {
  const size = 1024;
  const tex = new DynamicTexture('kx-floor-tex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;

  // Base dark poured concrete
  ctx.fillStyle = '#181b1f';
  ctx.fillRect(0, 0, size, size);

  // Subtle surface tonal blotches
  for (let i = 0; i < 650; i++) {
    const x = (i * 197.3) % size;
    const y = (i * 311.7) % size;
    const r = 14 + (i % 48);
    const bright = i % 2 === 0 ? 32 : 18;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${bright}, ${bright + 2}, ${bright + 5}, 0.08)`);
    g.addColorStop(1, 'rgba(24,27,31,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Expansion joint seams
  ctx.strokeStyle = 'rgba(10, 12, 14, 0.55)';
  ctx.lineWidth = 2;
  for (let pos = 0; pos <= size; pos += 256) {
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.stroke();
  }

  tex.uScale = 7;
  tex.vScale = 7;
  tex.update();
  return tex;
}

function createTurntableTexture(scene: Scene): DynamicTexture {
  const size = 1024;
  const tex = new DynamicTexture('kx-turntable-tex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const c = size / 2;

  ctx.fillStyle = '#16191c';
  ctx.fillRect(0, 0, size, size);

  // Radial brushed studio sheen
  const grad = ctx.createRadialGradient(c, c, 20, c, c, c);
  grad.addColorStop(0, '#22262b');
  grad.addColorStop(0.55, '#191d21');
  grad.addColorStop(0.95, '#131619');
  grad.addColorStop(1, '#0f1214');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, Math.PI * 2);
  ctx.fill();

  // Concentric technical calibration rings
  ctx.strokeStyle = 'rgba(241, 242, 240, 0.06)';
  ctx.lineWidth = 1.5;
  for (const r of [160, 290, 410, 468]) {
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Degree tick marks along outer rim
  for (let deg = 0; deg < 360; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    const isMajor = deg % 30 === 0;
    const r0 = isMajor ? 452 : 460;
    const r1 = 468;
    ctx.strokeStyle = isMajor ? 'rgba(199, 163, 106, 0.42)' : 'rgba(241, 242, 240, 0.1)';
    ctx.lineWidth = isMajor ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(rad) * r0, c + Math.sin(rad) * r0);
    ctx.lineTo(c + Math.cos(rad) * r1, c + Math.sin(rad) * r1);
    ctx.stroke();
  }

  // Subtle cross-axis centerlines
  ctx.strokeStyle = 'rgba(241, 242, 240, 0.05)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(c - 440, c);
  ctx.lineTo(c + 440, c);
  ctx.moveTo(c, c - 440);
  ctx.lineTo(c, c + 440);
  ctx.stroke();

  tex.update();
  return tex;
}

function createContactShadowTexture(scene: Scene): DynamicTexture {
  const w = 256;
  const h = 512;
  const tex = new DynamicTexture('kx-ao-shadow', { width: w, height: h }, scene, false);
  tex.hasAlpha = true;
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, w, h);

  const grad = ctx.createRadialGradient(w / 2, h / 2, 16, w / 2, h / 2, w * 0.48);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.85)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.56)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(1, 1.9);
  ctx.translate(-w / 2, -h / 2);
  ctx.fillStyle = grad;
  ctx.fillRect(-100, -100, w + 200, h + 200);
  ctx.restore();

  tex.update();
  return tex;
}

interface BodyStation {
  z: number; // longitudinal (-rear .. +front)
  bottomY: number;
  shoulderY: number;
  topY: number;
  bottomHalfW: number;
  shoulderHalfW: number;
  topHalfW: number;
}

function createSculptedLoftMesh(
  name: string,
  stations: BodyStation[],
  scene: Scene,
): Mesh {
  // Construct a smooth closed cross-section ring per station using cosine rounding
  const pathArray: Vector3[][] = [];
  const profilePoints = 20;

  for (const s of stations) {
    const ring: Vector3[] = [];
    for (let i = 0; i < profilePoints; i++) {
      const t = i / profilePoints; // 0 .. <1 around perimeter
      const angle = t * Math.PI * 2;
      // 0 = top center, pi/2 = right side, pi = bottom center, 3pi/2 = left side
      const sinA = Math.sin(angle);
      const cosA = Math.cos(angle);
      const signX = sinA >= 0 ? 1 : -1;
      const absSin = Math.abs(sinA);

      let x = 0;
      let y = 0;

      if (cosA >= 0) {
        // Upper half: crown -> shoulder
        const blend = Math.pow(absSin, 0.72);
        x = signX * (s.topHalfW * (1 - blend) + s.shoulderHalfW * blend);
        const drop = Math.pow(absSin, 1.65);
        y = s.topY * (1 - drop) + s.shoulderY * drop;
      } else {
        // Lower half: shoulder -> bottom rocker
        const u = Math.pow(-cosA, 0.85);
        x = signX * (s.shoulderHalfW * (1 - u * 0.14) + s.bottomHalfW * (u * 0.14));
        const yBlend = Math.pow(-cosA, 0.75);
        y = s.shoulderY * (1 - yBlend) + s.bottomY * yBlend;
      }

      ring.push(new Vector3(x, y, s.z));
    }
    ring.push(ring[0].clone()); // close ring cleanly
    pathArray.push(ring);
  }

  // Cap front and back by shrinking end rings smoothly toward center
  const first = stations[0];
  const last = stations[stations.length - 1];
  const capBack = pathArray[0].map((p) => new Vector3(p.x * 0.12, (first.bottomY + first.shoulderY) * 0.5 + (p.y - (first.bottomY + first.shoulderY) * 0.5) * 0.15, first.z - 0.03));
  const capFront = pathArray[pathArray.length - 1].map((p) => new Vector3(p.x * 0.12, (last.bottomY + last.shoulderY) * 0.5 + (p.y - (last.bottomY + last.shoulderY) * 0.5) * 0.15, last.z + 0.03));

  const finalPaths = [capBack, ...pathArray, capFront];

  const mesh = MeshBuilder.CreateRibbon(
    name,
    {
      pathArray: finalPaths,
      closePath: false,
      sideOrientation: Mesh.DOUBLESIDE,
      updatable: false,
    },
    scene,
  );
  mesh.createNormals(false);
  return mesh;
}

export class ShowroomScene {
  public readonly scene: Scene;
  public readonly camera: ArcRotateCamera;

  private readonly shadowGenerator: ShadowGenerator;
  private readonly keyLight: DirectionalLight;
  private readonly fillLight: HemisphericLight;
  private readonly rimLight: DirectionalLight;
  private readonly vehicleRoot: TransformNode;
  private readonly studioLightBars: Mesh[] = [];
  private readonly envColumns: Mesh[] = [];
  private floorTexture: DynamicTexture | null = null;
  private turntableTexture: DynamicTexture | null = null;
  private currentBodyMaterial: PBRMaterial | null = null;
  private currentRimMaterial: PBRMaterial | null = null;
  private currentCaliperMaterial: PBRMaterial | null = null;
  private activeVehicleMeshRoot: TransformNode | null = null;

  private mode: ShowroomCameraMode = 'menu';
  private userIsDragging = false;
  private targetGoal: CameraGoal;
  private isTransitioning = false;
  private turntableAngle = 0;

  private readonly menuGoal: CameraGoal = {
    alpha: -2.38,
    beta: 1.38,
    radius: 7.5,
    target: new Vector3(-1.35, 0.72, 0.1),
  };

  private readonly garageGoals: Record<CameraDefault, CameraGoal> = {
    'orbit-hero': {
      alpha: -2.26,
      beta: 1.34,
      radius: 6.1,
      target: new Vector3(0.45, 0.68, 0.0),
    },
    'studio-front': {
      alpha: -Math.PI * 0.5 + 0.34,
      beta: 1.4,
      radius: 6.0,
      target: new Vector3(0.35, 0.66, 0.0),
    },
    'low-profile': {
      alpha: -2.55,
      beta: 1.46,
      radius: 5.9,
      target: new Vector3(0.35, 0.6, 0.0),
    },
  };

  private readonly studioGoal: CameraGoal = {
    alpha: -2.22,
    beta: 1.32,
    radius: 5.95,
    target: new Vector3(0.65, 0.66, 0.0),
  };

  private defaultGaragePreset: CameraDefault = 'orbit-hero';

  constructor(engine: AbstractEngine, canvas: HTMLCanvasElement, initialGraphics: GraphicsSettings) {
    this.scene = new Scene(engine);
    this.scene.clearColor = new Color4(0.062, 0.07, 0.078, 1);
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogDensity = 0.038;
    this.scene.fogColor = new Color3(0.062, 0.07, 0.078);

    // Procedural studio reflections for realistic metallic paint & glass highlights
    const envCube = createStudioCubeReflection(this.scene);
    this.scene.environmentTexture = envCube;
    this.scene.environmentIntensity = 0.95;

    // Camera
    this.targetGoal = {
      ...this.menuGoal,
      target: this.menuGoal.target.clone(),
    };
    this.camera = new ArcRotateCamera(
      'kx-showroom-camera',
      this.menuGoal.alpha,
      this.menuGoal.beta,
      this.menuGoal.radius,
      this.menuGoal.target.clone(),
      this.scene,
    );
    this.camera.lowerBetaLimit = 0.55;
    this.camera.upperBetaLimit = 1.52;
    this.camera.lowerRadiusLimit = 3.9;
    this.camera.upperRadiusLimit = 11.5;
    this.camera.wheelDeltaPercentage = 0.015;
    this.camera.panningSensibility = 0;
    this.camera.inertia = 0.88;
    this.camera.angularSensibilityX = 850;
    this.camera.angularSensibilityY = 950;
    this.camera.minZ = 0.1;
    this.camera.maxZ = 80;
    this.camera.fov = 0.68;

    this.camera.attachControl(canvas, true);

    const handlePointerDown = () => {
      this.userIsDragging = true;
      this.isTransitioning = false;
    };
    const handlePointerUp = () => {
      this.userIsDragging = false;
    };
    canvas.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointerup', handlePointerUp);
    this.scene.onDisposeObservable.add(() => {
      canvas.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', handlePointerUp);
    });

    // Three-point studio lighting
    this.fillLight = new HemisphericLight('kx-fill-light', new Vector3(0, 1, 0), this.scene);
    this.fillLight.intensity = 0.48;
    this.fillLight.diffuse = new Color3(0.84, 0.88, 0.94);
    this.fillLight.groundColor = new Color3(0.11, 0.12, 0.13);

    this.keyLight = new DirectionalLight('kx-key-light', new Vector3(0.45, -0.82, 0.38), this.scene);
    this.keyLight.position = new Vector3(-6, 10, -5);
    this.keyLight.intensity = 2.05;
    this.keyLight.diffuse = new Color3(0.98, 0.95, 0.9);
    this.keyLight.specular = new Color3(1, 0.98, 0.94);

    this.rimLight = new DirectionalLight('kx-rim-light', new Vector3(-0.62, -0.45, -0.64), this.scene);
    this.rimLight.position = new Vector3(7, 5.5, 6);
    this.rimLight.intensity = 1.25;
    this.rimLight.diffuse = new Color3(0.76, 0.84, 0.96);

    // Shadow generator
    this.shadowGenerator = new ShadowGenerator(2048, this.keyLight);
    this.shadowGenerator.useBlurExponentialShadowMap = true;
    this.shadowGenerator.blurKernel = 18;
    this.shadowGenerator.darkness = 0.32;

    this.vehicleRoot = new TransformNode('kx-vehicle-root', this.scene);

    this.buildShowroomEnvironment();
    this.applyGraphicsSettings(initialGraphics);
  }

  private buildShowroomEnvironment(): void {
    // 1. Poured concrete floor
    const floor = MeshBuilder.CreateGround('kx-floor', { width: 48, height: 48 }, this.scene);
    const floorMat = new PBRMaterial('kx-floor-mat', this.scene);
    this.floorTexture = createConcreteFloorTexture(this.scene);
    floorMat.albedoTexture = this.floorTexture;
    floorMat.roughness = 0.62;
    floorMat.metallic = 0.08;
    floorMat.environmentIntensity = 0.65;
    floor.material = floorMat;
    floor.receiveShadows = true;

    // 2. Circular precision turntable flush on floor
    const turntable = MeshBuilder.CreateCylinder(
      'kx-turntable',
      { diameter: 6.9, height: 0.036, tessellation: 96 },
      this.scene,
    );
    turntable.position.y = 0.018;
    const turntableMat = new PBRMaterial('kx-turntable-mat', this.scene);
    this.turntableTexture = createTurntableTexture(this.scene);
    turntableMat.albedoTexture = this.turntableTexture;
    turntableMat.roughness = 0.42;
    turntableMat.metallic = 0.25;
    turntableMat.environmentIntensity = 0.85;
    turntable.material = turntableMat;
    turntable.receiveShadows = true;

    // Subtle anodized metallic accent bevel around turntable
    const rimRing = MeshBuilder.CreateTorus(
      'kx-turntable-rim',
      { diameter: 6.92, thickness: 0.032, tessellation: 96 },
      this.scene,
    );
    rimRing.position.y = 0.028;
    const rimMat = new PBRMaterial('kx-rim-mat', this.scene);
    rimMat.albedoColor = Color3.FromHexString('#C7A36A');
    rimMat.metallic = 0.88;
    rimMat.roughness = 0.34;
    rimRing.material = rimMat;

    // 3. Overhead linear LED softbox studio bars
    const lightBarMat = new StandardMaterial('kx-light-bar-mat', this.scene);
    lightBarMat.emissiveColor = new Color3(0.92, 0.94, 0.96);
    lightBarMat.disableLighting = true;

    const housingMat = new PBRMaterial('kx-light-housing-mat', this.scene);
    housingMat.albedoColor = Color3.FromHexString('#181b1f');
    housingMat.metallic = 0.6;
    housingMat.roughness = 0.45;

    for (const zPos of [-4.2, -1.4, 1.4, 4.2]) {
      const housing = MeshBuilder.CreateBox(
        `kx-strip-housing-${zPos}`,
        { width: 7.4, height: 0.14, depth: 0.22 },
        this.scene,
      );
      housing.position.set(0, 4.58, zPos);
      housing.material = housingMat;

      const emitter = MeshBuilder.CreateBox(
        `kx-strip-emitter-${zPos}`,
        { width: 7.2, height: 0.05, depth: 0.12 },
        this.scene,
      );
      emitter.position.set(0, 4.5, zPos);
      emitter.material = lightBarMat;
      this.studioLightBars.push(emitter);
    }

    // 4. Industrial brutalist structural bays flanking the showroom
    const steelMat = new PBRMaterial('kx-steel-mat', this.scene);
    steelMat.albedoColor = Color3.FromHexString('#191d21');
    steelMat.metallic = 0.55;
    steelMat.roughness = 0.58;

    const colPositions = [
      [-10, -10],
      [-10, -2],
      [-10, 6],
      [10, -10],
      [10, -2],
      [10, 6],
      [-4, 11],
      [4, 11],
    ];

    for (let i = 0; i < colPositions.length; i++) {
      const [cx, cz] = colPositions[i];
      const col = MeshBuilder.CreateBox(`kx-col-${i}`, { width: 0.52, height: 9.0, depth: 0.52 }, this.scene);
      col.position.set(cx, 4.5, cz);
      col.material = steelMat;
      this.envColumns.push(col);
    }

    // Rear bay wall backdrop
    const backWall = MeshBuilder.CreateBox('kx-back-wall', { width: 32, height: 9.0, depth: 0.4 }, this.scene);
    backWall.position.set(0, 4.5, 11.4);
    backWall.material = steelMat;
    this.envColumns.push(backWall);

    // Contact shadow plane glued right beneath chassis on turntable
    const aoPlane = MeshBuilder.CreateGround('kx-ao-plane', { width: 3.1, height: 5.4 }, this.scene);
    aoPlane.parent = this.vehicleRoot;
    aoPlane.position.y = 0.042;
    const aoMat = new StandardMaterial('kx-ao-mat', this.scene);
    aoMat.diffuseTexture = createContactShadowTexture(this.scene);
    aoMat.opacityTexture = aoMat.diffuseTexture;
    aoMat.diffuseColor = Color3.Black();
    aoMat.specularColor = Color3.Black();
    aoMat.disableLighting = true;
    aoPlane.material = aoMat;
  }

  public setVehicle(vehicle: VehicleDefinition, finish: VehiclePaintFinish): void {
    if (this.activeVehicleMeshRoot) {
      // Remove previous shadow casters safely
      const oldMeshes = this.activeVehicleMeshRoot.getChildMeshes();
      for (const m of oldMeshes) {
        this.shadowGenerator.removeShadowCaster(m);
      }
      this.activeVehicleMeshRoot.dispose(false, true);
      this.activeVehicleMeshRoot = null;
      this.currentBodyMaterial = null;
      this.currentRimMaterial = null;
      this.currentCaliperMaterial = null;
    }

    const root = new TransformNode(`kx-chassis-${vehicle.id}`, this.scene);
    root.parent = this.vehicleRoot;
    root.position.y = 0.036; // rest flush on turntable
    this.activeVehicleMeshRoot = root;

    const d = vehicle.dimensions;
    const halfL = d.length / 2;
    const halfW = d.width / 2;
    const yBase = d.groundClearance;
    const yBelt = yBase + d.bodyHeight;
    const yRoof = yBelt + d.cabinHeight;

    // Materials
    const bodyMat = new PBRMaterial(`kx-paint-${vehicle.id}`, this.scene);
    bodyMat.albedoColor = Color3.FromHexString(finish.hex);
    bodyMat.metallic = finish.metallic;
    bodyMat.roughness = finish.roughness;
    bodyMat.clearCoat.isEnabled = true;
    bodyMat.clearCoat.intensity = 0.85;
    bodyMat.clearCoat.roughness = 0.14;
    this.currentBodyMaterial = bodyMat;

    const glassMat = new PBRMaterial(`kx-glass-${vehicle.id}`, this.scene);
    glassMat.albedoColor = Color3.FromHexString('#0d1216');
    glassMat.metallic = 0.12;
    glassMat.roughness = 0.08;
    glassMat.alpha = 0.92;
    glassMat.clearCoat.isEnabled = true;
    glassMat.clearCoat.intensity = 1.0;

    const trimMat = new PBRMaterial(`kx-trim-${vehicle.id}`, this.scene);
    trimMat.albedoColor = Color3.FromHexString('#14171a');
    trimMat.metallic = 0.35;
    trimMat.roughness = 0.62;

    const rubberMat = new PBRMaterial(`kx-tire-${vehicle.id}`, this.scene);
    rubberMat.albedoColor = Color3.FromHexString('#151719');
    rubberMat.metallic = 0.0;
    rubberMat.roughness = 0.86;

    const alloyMat = new PBRMaterial(`kx-alloy-${vehicle.id}`, this.scene);
    alloyMat.albedoColor = Color3.FromHexString('#8b9299');
    alloyMat.metallic = 0.92;
    alloyMat.roughness = 0.26;
    this.currentRimMaterial = alloyMat;

    const caliperMat = new PBRMaterial(`kx-caliper-${vehicle.id}`, this.scene);
    caliperMat.albedoColor = Color3.FromHexString('#C7A36A');
    caliperMat.metallic = 0.78;
    caliperMat.roughness = 0.32;
    this.currentCaliperMaterial = caliperMat;

    const headLightMat = new StandardMaterial(`kx-head-${vehicle.id}`, this.scene);
    headLightMat.emissiveColor = new Color3(0.95, 0.97, 1.0);
    headLightMat.disableLighting = true;

    const tailLightMat = new StandardMaterial(`kx-tail-${vehicle.id}`, this.scene);
    tailLightMat.emissiveColor = new Color3(0.84, 0.16, 0.14);
    tailLightMat.disableLighting = true;

    // 1. Sculpted Lower Body Shell tailored to each vehicle style
    const bodyStations: BodyStation[] =
      d.style === 'utility'
        ? [
            { z: -halfL, bottomY: yBase + 0.08, shoulderY: yBelt * 0.92, topY: yBelt, bottomHalfW: halfW * 0.88, shoulderHalfW: halfW * 0.96, topHalfW: halfW * 0.86 },
            { z: -halfL * 0.72, bottomY: yBase, shoulderY: yBelt * 0.94, topY: yBelt + 0.03, bottomHalfW: halfW * 0.96, shoulderHalfW: halfW, topHalfW: halfW * 0.92 },
            { z: halfL * 0.35, bottomY: yBase, shoulderY: yBelt * 0.94, topY: yBelt + 0.03, bottomHalfW: halfW * 0.96, shoulderHalfW: halfW, topHalfW: halfW * 0.92 },
            { z: halfL * 0.82, bottomY: yBase + 0.04, shoulderY: yBelt * 0.88, topY: yBelt - 0.02, bottomHalfW: halfW * 0.92, shoulderHalfW: halfW * 0.96, topHalfW: halfW * 0.86 },
            { z: halfL, bottomY: yBase + 0.12, shoulderY: yBelt * 0.78, topY: yBelt * 0.82, bottomHalfW: halfW * 0.82, shoulderHalfW: halfW * 0.88, topHalfW: halfW * 0.78 },
          ]
        : [
            { z: -halfL, bottomY: yBase + 0.08, shoulderY: yBelt * 0.88, topY: yBelt - 0.04, bottomHalfW: halfW * 0.8, shoulderHalfW: halfW * 0.88, topHalfW: halfW * 0.74 },
            { z: -halfL * 0.74, bottomY: yBase + 0.02, shoulderY: yBelt * 0.96, topY: yBelt + 0.02, bottomHalfW: halfW * 0.92, shoulderHalfW: halfW * 1.0, topHalfW: halfW * 0.82 },
            { z: -halfL * 0.25, bottomY: yBase, shoulderY: yBelt * 0.95, topY: yBelt + 0.02, bottomHalfW: halfW * 0.9, shoulderHalfW: halfW * 0.95, topHalfW: halfW * 0.8 },
            { z: halfL * 0.42, bottomY: yBase, shoulderY: yBelt * 0.94, topY: yBelt, bottomHalfW: halfW * 0.91, shoulderHalfW: halfW * 0.98, topHalfW: halfW * 0.82 },
            { z: halfL * 0.78, bottomY: yBase + 0.02, shoulderY: yBelt * 0.84, topY: yBelt - 0.08, bottomHalfW: halfW * 0.88, shoulderHalfW: halfW * 0.94, topHalfW: halfW * 0.76 },
            { z: halfL, bottomY: yBase + 0.06, shoulderY: yBelt * 0.65, topY: yBelt * 0.72, bottomHalfW: halfW * 0.72, shoulderHalfW: halfW * 0.78, topHalfW: halfW * 0.64 },
          ];

    const bodyShell = createSculptedLoftMesh(`kx-body-${vehicle.id}`, bodyStations, this.scene);
    bodyShell.parent = root;
    bodyShell.material = bodyMat;
    this.shadowGenerator.addShadowCaster(bodyShell);

    // 2. Cabin / Greenhouse Glass Canopy
    const cabinStations: BodyStation[] =
      d.style === 'roadster'
        ? [
            { z: -halfL * 0.28, bottomY: yBelt - 0.04, shoulderY: yBelt + 0.08, topY: yBelt + 0.14, bottomHalfW: halfW * 0.68, shoulderHalfW: halfW * 0.64, topHalfW: halfW * 0.56 },
            { z: -halfL * 0.02, bottomY: yBelt - 0.04, shoulderY: yBelt + 0.12, topY: yBelt + 0.16, bottomHalfW: halfW * 0.7, shoulderHalfW: halfW * 0.65, topHalfW: halfW * 0.58 },
            { z: halfL * 0.24, bottomY: yBelt - 0.02, shoulderY: yBelt + d.cabinHeight * 0.72, topY: yRoof, bottomHalfW: halfW * 0.74, shoulderHalfW: halfW * 0.68, topHalfW: halfW * 0.6 },
            { z: halfL * 0.36, bottomY: yBelt - 0.04, shoulderY: yBelt + 0.04, topY: yBelt + 0.08, bottomHalfW: halfW * 0.74, shoulderHalfW: halfW * 0.68, topHalfW: halfW * 0.6 },
          ]
        : d.style === 'utility'
          ? [
              { z: -halfL * 0.88, bottomY: yBelt - 0.02, shoulderY: yRoof - 0.08, topY: yRoof, bottomHalfW: halfW * 0.86, shoulderHalfW: halfW * 0.8, topHalfW: halfW * 0.72 },
              { z: -halfL * 0.15, bottomY: yBelt - 0.02, shoulderY: yRoof - 0.06, topY: yRoof + 0.01, bottomHalfW: halfW * 0.88, shoulderHalfW: halfW * 0.81, topHalfW: halfW * 0.74 },
              { z: halfL * 0.26, bottomY: yBelt - 0.02, shoulderY: yRoof - 0.08, topY: yRoof, bottomHalfW: halfW * 0.86, shoulderHalfW: halfW * 0.79, topHalfW: halfW * 0.72 },
              { z: halfL * 0.44, bottomY: yBelt - 0.04, shoulderY: yBelt + 0.04, topY: yBelt + 0.08, bottomHalfW: halfW * 0.84, shoulderHalfW: halfW * 0.78, topHalfW: halfW * 0.72 },
            ]
          : d.style === 'coupe'
            ? [
                { z: -halfL * 0.68, bottomY: yBelt - 0.03, shoulderY: yBelt + 0.08, topY: yBelt + 0.14, bottomHalfW: halfW * 0.74, shoulderHalfW: halfW * 0.68, topHalfW: halfW * 0.56 },
                { z: -halfL * 0.22, bottomY: yBelt - 0.03, shoulderY: yRoof - 0.08, topY: yRoof, bottomHalfW: halfW * 0.78, shoulderHalfW: halfW * 0.68, topHalfW: halfW * 0.56 },
                { z: halfL * 0.12, bottomY: yBelt - 0.03, shoulderY: yRoof - 0.09, topY: yRoof - 0.01, bottomHalfW: halfW * 0.78, shoulderHalfW: halfW * 0.68, topHalfW: halfW * 0.57 },
                { z: halfL * 0.42, bottomY: yBelt - 0.04, shoulderY: yBelt + 0.02, topY: yBelt + 0.05, bottomHalfW: halfW * 0.75, shoulderHalfW: halfW * 0.66, topHalfW: halfW * 0.58 },
              ]
            : [
                { z: -halfL * 0.64, bottomY: yBelt - 0.02, shoulderY: yBelt + 0.06, topY: yBelt + 0.12, bottomHalfW: halfW * 0.78, shoulderHalfW: halfW * 0.72, topHalfW: halfW * 0.62 },
                { z: -halfL * 0.3, bottomY: yBelt - 0.02, shoulderY: yRoof - 0.08, topY: yRoof, bottomHalfW: halfW * 0.8, shoulderHalfW: halfW * 0.72, topHalfW: halfW * 0.62 },
                { z: halfL * 0.16, bottomY: yBelt - 0.02, shoulderY: yRoof - 0.08, topY: yRoof, bottomHalfW: halfW * 0.8, shoulderHalfW: halfW * 0.72, topHalfW: halfW * 0.62 },
                { z: halfL * 0.46, bottomY: yBelt - 0.04, shoulderY: yBelt + 0.02, topY: yBelt + 0.06, bottomHalfW: halfW * 0.78, shoulderHalfW: halfW * 0.7, topHalfW: halfW * 0.6 },
              ];

    const greenhouse = createSculptedLoftMesh(`kx-greenhouse-${vehicle.id}`, cabinStations, this.scene);
    greenhouse.parent = root;
    greenhouse.material = glassMat;
    this.shadowGenerator.addShadowCaster(greenhouse);

    // 3. Lower aerodynamic splitter / underbody rocker cladding
    const splitter = MeshBuilder.CreateBox(
      `kx-splitter-${vehicle.id}`,
      { width: d.width * 0.89, height: 0.06, depth: d.length * 0.96 },
      this.scene,
    );
    splitter.position.set(0, yBase + 0.01, 0.03);
    splitter.parent = root;
    splitter.material = trimMat;

    // 4. Vehicle-specific exterior structures
    if (d.style === 'roadster') {
      // Twin sculpted roll hoops behind seats
      for (const side of [-0.36, 0.36]) {
        const hoop = MeshBuilder.CreateTorus(
          `kx-hoop-${side}`,
          { diameter: 0.34, thickness: 0.045, tessellation: 24 },
          this.scene,
        );
        hoop.rotation.x = 0.0;
        hoop.position.set(side, yBelt + 0.14, -0.52);
        hoop.parent = root;
        hoop.material = alloyMat;
      }
    }

    if (d.hasRearWing) {
      const wingBlade = MeshBuilder.CreateBox(
        `kx-wing-${vehicle.id}`,
        { width: d.width * 0.86, height: 0.035, depth: 0.24 },
        this.scene,
      );
      wingBlade.position.set(0, yBelt + 0.28, -halfL + 0.24);
      wingBlade.rotation.x = 0.08;
      wingBlade.parent = root;
      wingBlade.material = trimMat;
      this.shadowGenerator.addShadowCaster(wingBlade);

      for (const x of [-0.46, 0.46]) {
        const strut = MeshBuilder.CreateBox(
          `kx-strut-${x}`,
          { width: 0.03, height: 0.28, depth: 0.11 },
          this.scene,
        );
        strut.position.set(x, yBelt + 0.14, -halfL + 0.24);
        strut.parent = root;
        strut.material = trimMat;
      }
    }

    if (d.hasRoofRack) {
      const rack = MeshBuilder.CreateBox(
        `kx-rack-${vehicle.id}`,
        { width: d.width * 0.68, height: 0.055, depth: d.length * 0.48 },
        this.scene,
      );
      rack.position.set(0, yRoof + 0.06, -0.42);
      rack.parent = root;
      rack.material = trimMat;
      this.shadowGenerator.addShadowCaster(rack);
    }

    if (d.hasSpareWheel) {
      const spare = MeshBuilder.CreateCylinder(
        `kx-spare-${vehicle.id}`,
        { diameter: d.wheelRadius * 1.9, height: d.wheelWidth * 0.9, tessellation: 32 },
        this.scene,
      );
      spare.rotation.x = Math.PI / 2;
      spare.position.set(0, yBelt + 0.12, -halfL - 0.12);
      spare.parent = root;
      spare.material = rubberMat;
      this.shadowGenerator.addShadowCaster(spare);
    }

    // 5. Recessed LED Headlamps & Taillamps
    for (const side of [-1, 1]) {
      const head = MeshBuilder.CreateBox(
        `kx-head-${side}`,
        { width: d.width * 0.22, height: 0.045, depth: 0.06 },
        this.scene,
      );
      head.position.set(side * (halfW * 0.56), yBase + d.bodyHeight * 0.58, halfL - 0.04);
      head.parent = root;
      head.material = headLightMat;

      const mirror = MeshBuilder.CreateBox(
        `kx-mirror-${side}`,
        { width: 0.16, height: 0.06, depth: 0.11 },
        this.scene,
      );
      mirror.position.set(side * (halfW * 0.96), yBelt + 0.04, halfL * 0.28);
      mirror.parent = root;
      mirror.material = bodyMat;
    }

    const tailBar = MeshBuilder.CreateBox(
      `kx-tailbar-${vehicle.id}`,
      { width: d.width * 0.72, height: 0.036, depth: 0.04 },
      this.scene,
    );
    tailBar.position.set(0, yBase + d.bodyHeight * 0.7, -halfL + 0.02);
    tailBar.parent = root;
    tailBar.material = tailLightMat;

    // 6. Four Wheel Assemblies (Tire + Machined Rim + Brake Disc + Anodized Caliper)
    const wheelOffsets: [number, number][] = [
      [-d.trackWidth / 2, d.wheelbase / 2],
      [d.trackWidth / 2, d.wheelbase / 2],
      [-d.trackWidth / 2, -d.wheelbase / 2],
      [d.trackWidth / 2, -d.wheelbase / 2],
    ];

    wheelOffsets.forEach(([wx, wz], idx) => {
      const wheelGroup = new TransformNode(`kx-wheel-${idx}`, this.scene);
      wheelGroup.parent = root;
      wheelGroup.position.set(wx, d.wheelRadius, wz);

      // Tire barrel
      const tire = MeshBuilder.CreateCylinder(
        `kx-tire-${idx}`,
        { diameter: d.wheelRadius * 2, height: d.wheelWidth, tessellation: 36 },
        this.scene,
      );
      tire.rotation.z = Math.PI / 2;
      tire.parent = wheelGroup;
      tire.material = rubberMat;
      this.shadowGenerator.addShadowCaster(tire);

      // Rim outer dish
      const rim = MeshBuilder.CreateCylinder(
        `kx-rim-${idx}`,
        { diameter: d.wheelRadius * 1.44, height: d.wheelWidth + 0.014, tessellation: 28 },
        this.scene,
      );
      rim.rotation.z = Math.PI / 2;
      rim.parent = wheelGroup;
      rim.material = trimMat;

      // 5 machined twin-spoke blades
      const sideSign = wx < 0 ? -1 : 1;
      for (let s = 0; s < 5; s++) {
        const angle = (s * Math.PI * 2) / 5;
        const spoke = MeshBuilder.CreateBox(
          `kx-spoke-${idx}-${s}`,
          { width: 0.026, height: d.wheelRadius * 1.24, depth: 0.036 },
          this.scene,
        );
        spoke.rotation.x = angle;
        spoke.position.x = sideSign * (d.wheelWidth * 0.49);
        spoke.parent = wheelGroup;
        spoke.material = alloyMat;
      }

      // Center cap
      const cap = MeshBuilder.CreateCylinder(
        `kx-cap-${idx}`,
        { diameter: d.wheelRadius * 0.34, height: 0.03, tessellation: 20 },
        this.scene,
      );
      cap.rotation.z = Math.PI / 2;
      cap.position.x = sideSign * (d.wheelWidth * 0.51);
      cap.parent = wheelGroup;
      cap.material = caliperMat;

      // Brake caliper accent peeking inside rim
      const caliper = MeshBuilder.CreateBox(
        `kx-caliper-${idx}`,
        { width: 0.07, height: d.wheelRadius * 0.42, depth: 0.1 },
        this.scene,
      );
      caliper.position.set(sideSign * (d.wheelWidth * 0.28), d.wheelRadius * 0.22, wz > 0 ? -d.wheelRadius * 0.32 : d.wheelRadius * 0.32);
      caliper.parent = root;
      caliper.material = caliperMat;
    });
  }

  public setPaintFinish(finish: VehiclePaintFinish): void {
    if (!this.currentBodyMaterial) return;
    this.currentBodyMaterial.albedoColor = Color3.FromHexString(finish.hex);
    this.currentBodyMaterial.metallic = finish.metallic;
    this.currentBodyMaterial.roughness = finish.roughness;
    this.currentBodyMaterial.clearCoat.isEnabled = true;
    this.currentBodyMaterial.clearCoat.intensity = finish.clearCoatIntensity ?? 0.85;
    this.currentBodyMaterial.clearCoat.roughness =
      finish.surfaceType === 'matte' ? 0.55 : finish.surfaceType === 'gloss' ? 0.08 : 0.14;
  }

  public applyVehicleConfiguration(config: VehicleConfiguration): void {
    const finishPreset = getStudioPaintFinish(config.paintFinish);

    if (this.currentBodyMaterial) {
      this.currentBodyMaterial.albedoColor = Color3.FromHexString(config.paintColor);
      this.currentBodyMaterial.metallic = finishPreset.metallic;
      this.currentBodyMaterial.roughness = finishPreset.roughness;
      this.currentBodyMaterial.clearCoat.isEnabled = true;
      this.currentBodyMaterial.clearCoat.intensity = Math.max(0, Math.min(1, config.clearcoat));
      this.currentBodyMaterial.clearCoat.roughness = finishPreset.clearcoatRoughness;
    }

    if (this.currentRimMaterial) {
      const rim = getRimFinish(config.wheelConfiguration.rimFinish);
      this.currentRimMaterial.albedoColor = Color3.FromHexString(rim.hex);
      this.currentRimMaterial.metallic = rim.metallic;
      this.currentRimMaterial.roughness = rim.roughness;
    }

    if (this.currentCaliperMaterial) {
      const caliper = getCaliperFinish(config.mechanicalConfiguration.caliperFinish);
      this.currentCaliperMaterial.albedoColor = Color3.FromHexString(caliper.hex);
      this.currentCaliperMaterial.metallic = caliper.metallic;
      this.currentCaliperMaterial.roughness = caliper.roughness;
    }
  }

  private getGoalForMode(mode: ShowroomCameraMode): CameraGoal {
    if (mode === 'menu') return this.menuGoal;
    if (mode === 'studio') return this.studioGoal;
    return this.garageGoals[this.defaultGaragePreset];
  }

  public setMode(mode: ShowroomCameraMode, preset?: CameraDefault): void {
    this.mode = mode;
    if (preset) {
      this.defaultGaragePreset = preset;
    }
    // Enable panning in the Modification Studio while keeping Menu/Garage locked to clean turntable framing
    this.camera.panningSensibility = mode === 'studio' ? 1200 : 0;
    this.camera.lowerRadiusLimit = mode === 'studio' ? 2.8 : 3.9;
    this.camera.upperRadiusLimit = mode === 'studio' ? 12.5 : 11.5;

    const goal = this.getGoalForMode(mode);
    this.targetGoal = {
      alpha: goal.alpha,
      beta: goal.beta,
      radius: goal.radius,
      target: goal.target.clone(),
    };
    this.isTransitioning = true;
  }

  public resetCamera(): void {
    const goal = this.getGoalForMode(this.mode);
    this.targetGoal = {
      alpha: goal.alpha,
      beta: goal.beta,
      radius: goal.radius,
      target: goal.target.clone(),
    };
    this.isTransitioning = true;
  }

  public applyGraphicsSettings(settings: GraphicsSettings): void {
    const engine = this.scene.getEngine();
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    // Lower hardware scaling level = higher resolution
    const scale = Math.max(0.5, Math.min(1.5, settings.resolutionScale));
    engine.setHardwareScalingLevel(1 / (scale * Math.min(dpr, 1.5)));

    // Shadow quality
    const shadowEnabled = settings.overallQuality !== 'low';
    this.keyLight.shadowEnabled = shadowEnabled;
    const darknessMap = { low: 0.0, medium: 0.25, high: 0.34, ultra: 0.42 };
    this.shadowGenerator.darkness = darknessMap[settings.shadowQuality];

    // Reflection intensity
    const envMap = { low: 0.35, medium: 0.65, high: 0.95, ultra: 1.15 };
    this.scene.environmentIntensity = envMap[settings.reflectionQuality];

    // Fog / ambient column visibility
    const showColumns = settings.overallQuality !== 'low';
    for (const col of this.envColumns) {
      col.isVisible = showColumns;
    }

    // Anisotropic filtering applied to showroom floor and turntable textures
    const anisoLevel = settings.anisotropicFiltering ?? 8;
    if (this.floorTexture) {
      this.floorTexture.anisotropicFilteringLevel = anisoLevel;
    }
    if (this.turntableTexture) {
      this.turntableTexture.anisotropicFilteringLevel = anisoLevel;
    }

    // Subtle ambient occlusion cue via hemisphere light balance
    this.fillLight.intensity = settings.ambientOcclusion ? 0.44 : 0.62;
  }

  public setOrbitSpeed(multiplier: number): void {
    const safe = Math.max(0.4, Math.min(2.0, multiplier));
    this.camera.angularSensibilityX = 850 / safe;
    this.camera.angularSensibilityY = 950 / safe;
  }

  public update(deltaSeconds: number): void {
    // Gentle turntable rotation on Main Menu only when user is not dragging
    if (this.mode === 'menu' && !this.userIsDragging) {
      this.turntableAngle += deltaSeconds * 0.055;
      this.vehicleRoot.rotation.y = this.turntableAngle;
    }

    // Smooth camera choreography transitions
    if (this.isTransitioning && !this.userIsDragging) {
      const k = Math.min(1, deltaSeconds * 5.2);
      this.camera.alpha += (this.targetGoal.alpha - this.camera.alpha) * k;
      this.camera.beta += (this.targetGoal.beta - this.camera.beta) * k;
      this.camera.radius += (this.targetGoal.radius - this.camera.radius) * k;
      this.camera.target = Vector3.Lerp(this.camera.target, this.targetGoal.target, k);

      const close =
        Math.abs(this.targetGoal.alpha - this.camera.alpha) < 0.002 &&
        Math.abs(this.targetGoal.beta - this.camera.beta) < 0.002 &&
        Math.abs(this.targetGoal.radius - this.camera.radius) < 0.005 &&
        Vector3.Distance(this.camera.target, this.targetGoal.target) < 0.005;
      if (close) {
        this.isTransitioning = false;
      }
    }
  }
}
