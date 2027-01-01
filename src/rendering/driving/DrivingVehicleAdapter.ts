import { Scene } from '@babylonjs/core/scene';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { SpotLight } from '@babylonjs/core/Lights/spotLight';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { VehicleConfig } from '../../simulation/vehicle/VehicleTypes';
import {
  computeWheelSpinRadBabylon,
  computeWheelSteerRadBabylon,
  isoToBabylonPositionInto,
  isoToBabylonQuatInto,
  type QuatLike,
  type Vec3Like,
} from './CoordinateMapping';
import type { InterpolatedVehiclePose } from './SnapshotInterpolator';

export interface VehicleLightingState {
  headlightsOn: boolean;
  highBeamsOn: boolean;
  leftIndicatorOn: boolean;
  rightIndicatorOn: boolean;
  hazardsOn: boolean;
  qualityAllowSpotLight: boolean;
}

interface WheelNodeRig {
  root: TransformNode;
  steerPivot: TransformNode;
  spinNode: TransformNode;
  rotorMat: PBRMaterial;
  meshes: AbstractMesh[];
}

/**
 * Snapshot-driven modular Babylon.js adapter for the KX-01 coupe/roadster.
 *
 * Upgraded Phase 4.1 visual silhouette:
 * - Sculpted lower tub, tapered hood, front fascia intake & splitter, side skirts & sills
 * - Fastback cabin greenhouse with sloped windshield, rear glass, roof, and A/C pillars
 * - Flared front & rear wheel arches, wing mirrors, door handle accent
 * - Full-width LED taillight blade, twin projector headlights + DRLs, rear ducktail spoiler
 * - Sculpted rear diffuser with vertical strakes & dual brushed exhaust tips
 * - Multi-spoke alloy wheels with machined outer lip, center cap, rotor & painted caliper
 *
 * Strictly zero physics calculations occur here. Remains modular for eventual GLB swap.
 */
export class DrivingVehicleAdapter {
  public readonly chassisRoot: TransformNode;
  private readonly visualBodyOffset: TransformNode;
  private readonly wheelRigs: WheelNodeRig[] = [];
  private readonly shadowMeshes: AbstractMesh[] = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private readonly scratchPos: Vec3Like = { x: 0, y: 0, z: 0 };
  private readonly scratchQuat: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
  private readonly babylonQuat = new Quaternion();
  private readonly babylonPos = new Vector3();

  private headlightMat!: StandardMaterial;
  private drlMat!: StandardMaterial;
  private brakeLightMat: StandardMaterial;
  private reverseLightMat!: StandardMaterial;
  private indicatorLeftMat!: StandardMaterial;
  private indicatorRightMat!: StandardMaterial;
  private headlightSpot: SpotLight;
  private beamCones: AbstractMesh[] = [];
  private beamConeMat: StandardMaterial;
  private lightingState: VehicleLightingState = {
    headlightsOn: false,
    highBeamsOn: false,
    leftIndicatorOn: false,
    rightIndicatorOn: false,
    hazardsOn: false,
    qualityAllowSpotLight: true,
  };
  private blinkTimeS = 0;

  constructor(scene: Scene, vehicleConfig: VehicleConfig, paintHex = '#c9432a') {
    this.chassisRoot = new TransformNode('kx01_chassis_root', scene);
    this.chassisRoot.rotationQuaternion = new Quaternion();

    this.visualBodyOffset = new TransformNode('kx01_body_offset', scene);
    this.visualBodyOffset.parent = this.chassisRoot;
    this.visualBodyOffset.position.set(
      -vehicleConfig.chassis.centerOfMassOffsetM.y,
      -0.02,
      -vehicleConfig.chassis.centerOfMassOffsetM.x,
    );

    // ---- PBR Automotive Materials ----
    const paintColor = Color3.FromHexString(paintHex.startsWith('#') ? paintHex : '#c9432a');
    const paintMat = new PBRMaterial('kx01_paint_mat', scene);
    paintMat.albedoColor = paintColor;
    paintMat.metallic = 0.65;
    paintMat.roughness = 0.24;
    paintMat.clearCoat.isEnabled = true;
    paintMat.clearCoat.intensity = 1.0;
    paintMat.clearCoat.roughness = 0.06;
    this.disposables.push(paintMat);

    const trimMat = new PBRMaterial('kx01_trim_mat', scene);
    trimMat.albedoColor = new Color3(0.06, 0.065, 0.075);
    trimMat.metallic = 0.25;
    trimMat.roughness = 0.56;
    this.disposables.push(trimMat);

    const grilleMat = new PBRMaterial('kx01_grille_mat', scene);
    grilleMat.albedoColor = new Color3(0.035, 0.038, 0.044);
    grilleMat.metallic = 0.35;
    grilleMat.roughness = 0.48;
    this.disposables.push(grilleMat);

    const glassMat = new PBRMaterial('kx01_glass_mat', scene);
    glassMat.albedoColor = new Color3(0.04, 0.055, 0.075);
    glassMat.metallic = 0.15;
    glassMat.roughness = 0.05;
    glassMat.alpha = 0.9;
    glassMat.clearCoat.isEnabled = true;
    glassMat.clearCoat.intensity = 0.9;
    this.disposables.push(glassMat);

    const tyreMat = new PBRMaterial('kx01_tyre_mat', scene);
    tyreMat.albedoColor = new Color3(0.075, 0.078, 0.082);
    tyreMat.metallic = 0.02;
    tyreMat.roughness = 0.86;
    this.disposables.push(tyreMat);

    const rimMat = new PBRMaterial('kx01_rim_mat', scene);
    rimMat.albedoColor = new Color3(0.8, 0.82, 0.85);
    rimMat.metallic = 0.92;
    rimMat.roughness = 0.2;
    this.disposables.push(rimMat);

    const darkAlloyMat = new PBRMaterial('kx01_dark_alloy_mat', scene);
    darkAlloyMat.albedoColor = new Color3(0.24, 0.26, 0.29);
    darkAlloyMat.metallic = 0.85;
    darkAlloyMat.roughness = 0.32;
    this.disposables.push(darkAlloyMat);

    const chromeMat = new PBRMaterial('kx01_chrome_mat', scene);
    chromeMat.albedoColor = new Color3(0.88, 0.9, 0.92);
    chromeMat.metallic = 0.96;
    chromeMat.roughness = 0.14;
    this.disposables.push(chromeMat);

    const rotorMat = new PBRMaterial('kx01_rotor_mat', scene);
    rotorMat.albedoColor = new Color3(0.48, 0.5, 0.52);
    rotorMat.metallic = 0.82;
    rotorMat.roughness = 0.38;
    this.disposables.push(rotorMat);

    const caliperMat = new PBRMaterial('kx01_caliper_mat', scene);
    caliperMat.albedoColor = new Color3(0.86, 0.3, 0.1);
    caliperMat.metallic = 0.45;
    caliperMat.roughness = 0.3;
    this.disposables.push(caliperMat);

    this.headlightMat = new StandardMaterial('kx01_headlight_mat', scene);
    this.headlightMat.diffuseColor = new Color3(0.96, 0.97, 1.0);
    this.headlightMat.emissiveColor = new Color3(0.45, 0.48, 0.54);
    this.disposables.push(this.headlightMat);

    this.drlMat = new StandardMaterial('kx01_drl_mat', scene);
    this.drlMat.diffuseColor = new Color3(1.0, 0.98, 0.95);
    this.drlMat.emissiveColor = new Color3(0.85, 0.87, 0.92);
    this.disposables.push(this.drlMat);

    this.brakeLightMat = new StandardMaterial('kx01_taillight_mat', scene);
    this.brakeLightMat.diffuseColor = new Color3(0.68, 0.08, 0.06);
    this.brakeLightMat.emissiveColor = new Color3(0.45, 0.03, 0.02);
    this.disposables.push(this.brakeLightMat);

    this.reverseLightMat = new StandardMaterial('kx01_reverse_light_mat', scene);
    this.reverseLightMat.diffuseColor = new Color3(0.85, 0.87, 0.9);
    this.reverseLightMat.emissiveColor = new Color3(0.05, 0.05, 0.06);
    this.disposables.push(this.reverseLightMat);

    this.indicatorLeftMat = new StandardMaterial('kx01_indicator_l_mat', scene);
    this.indicatorLeftMat.diffuseColor = new Color3(0.95, 0.62, 0.1);
    this.indicatorLeftMat.emissiveColor = new Color3(0.08, 0.04, 0.0);
    this.disposables.push(this.indicatorLeftMat);

    this.indicatorRightMat = new StandardMaterial('kx01_indicator_r_mat', scene);
    this.indicatorRightMat.diffuseColor = new Color3(0.95, 0.62, 0.1);
    this.indicatorRightMat.emissiveColor = new Color3(0.08, 0.04, 0.0);
    this.disposables.push(this.indicatorRightMat);

    this.beamConeMat = new StandardMaterial('kx01_headlight_beam_mat', scene);
    this.beamConeMat.diffuseColor = Color3.Black();
    this.beamConeMat.emissiveColor = new Color3(0.95, 0.96, 1.0);
    this.beamConeMat.alpha = 0.0;
    this.beamConeMat.disableLighting = true;
    this.beamConeMat.backFaceCulling = false;
    this.disposables.push(this.beamConeMat);

    // Dynamic headlight SpotLight mounted to vehicle nose (+Z forward in Babylon)
    this.headlightSpot = new SpotLight(
      'kx01_headlight_spot',
      new Vector3(0, 0.35, 2.05),
      new Vector3(0, -0.14, 1.0),
      Math.PI / 3.4,
      2.2,
      scene,
    );
    this.headlightSpot.diffuse = new Color3(0.98, 0.96, 0.92);
    this.headlightSpot.intensity = 0;
    this.headlightSpot.range = 65;
    this.headlightSpot.parent = this.visualBodyOffset;
    this.disposables.push(this.headlightSpot);

    const length = vehicleConfig.chassis.lengthM; // 4.18 m
    const width = vehicleConfig.chassis.widthM; // 1.88 m

    const addBox = (
      name: string,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: PBRMaterial | StandardMaterial,
      rx = 0,
      ry = 0,
      rz = 0,
      castsShadow = false,
    ) => {
      const m = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.material = mat;
      m.parent = this.visualBodyOffset;
      if (castsShadow) this.shadowMeshes.push(m);
      return m;
    };

    // ---- Main Lower Body & Sculpted Sill Line ----
    addBox('kx01_tub', width * 0.92, 0.4, length * 0.88, 0, 0.08, 0, paintMat, 0, 0, 0, true);
    addBox('kx01_floor', width * 0.88, 0.09, length * 0.84, 0, -0.11, 0, trimMat, 0, 0, 0, false);

    // Side skirts & sculpted beltline shoulders
    for (const side of [-1, 1]) {
      const sTag = side < 0 ? 'l' : 'r';
      addBox(`kx01_skirt_${sTag}`, 0.14, 0.08, length * 0.56, side * (width * 0.455), -0.11, 0.02, trimMat);
      addBox(`kx01_shoulder_${sTag}`, 0.18, 0.18, length * 0.72, side * (width * 0.425), 0.25, -0.02, paintMat, 0, 0, -side * 0.06, true);
      // Subtle flush door handle trim
      addBox(`kx01_handle_${sTag}`, 0.025, 0.028, 0.18, side * (width * 0.49), 0.25, -0.18, trimMat);
    }

    // Flared wheel arches around front (+1.285) and rear (-1.185) axles
    for (const side of [-1, 1]) {
      const sTag = side < 0 ? 'l' : 'r';
      for (const axle of [
        { name: 'f', z: 1.24, w: 0.22 },
        { name: 'r', z: -1.24, w: 0.25 },
      ]) {
        addBox(
          `kx01_arch_${axle.name}_${sTag}`,
          axle.w,
          0.13,
          0.84,
          side * (width * 0.435),
          0.25,
          axle.z,
          paintMat,
          0,
          0,
          0,
          true,
        );
      }
    }

    // ---- Tapered Front Hood, Nose & Fascia ----
    addBox('kx01_hood_main', width * 0.84, 0.16, length * 0.34, 0, 0.27, length * 0.24, paintMat, 0.09, 0, 0, true);
    addBox('kx01_hood_dome', width * 0.42, 0.055, length * 0.24, 0, 0.345, length * 0.2, paintMat, 0.09, 0, 0, true);
    addBox('kx01_bumper_f', width * 0.92, 0.28, 0.32, 0, 0.05, length * 0.44, paintMat, 0.05, 0, 0, true);
    addBox('kx01_grille_main', width * 0.56, 0.17, 0.08, 0, -0.01, length * 0.478, grilleMat);
    addBox('kx01_splitter_f', width * 0.96, 0.042, 0.42, 0, -0.135, length * 0.445, trimMat);

    // Side front intake vents & headlights + DRL blades
    for (const side of [-1, 1]) {
      const sTag = side < 0 ? 'l' : 'r';
      addBox(`kx01_intake_${sTag}`, 0.22, 0.13, 0.08, side * (width * 0.34), -0.02, length * 0.468, grilleMat);
      addBox(`kx01_hl_house_${sTag}`, 0.36, 0.09, 0.16, side * (width * 0.31), 0.2, length * 0.445, trimMat, 0.18, side * 0.16, 0);
      addBox(`kx01_hl_lens_${sTag}`, 0.28, 0.048, 0.06, side * (width * 0.31), 0.21, length * 0.472, this.headlightMat, 0.18, side * 0.16, 0);
      addBox(`kx01_drl_${sTag}`, 0.31, 0.018, 0.05, side * (width * 0.31), 0.175, length * 0.478, this.drlMat, 0.18, side * 0.16, 0);
      // Soft translucent volumetric headlight beam cone (visible at night / fog on medium+)
      const beam = MeshBuilder.CreateCylinder(
        `kx01_beam_cone_${sTag}`,
        { diameterTop: 0.22, diameterBottom: 2.8, height: 14, tessellation: 10 },
        scene,
      );
      beam.rotation.x = Math.PI / 2 + 0.08;
      beam.position.set(side * (width * 0.31), 0.1, length * 0.48 + 6.9);
      beam.material = this.beamConeMat;
      beam.isPickable = false;
      beam.setEnabled(false);
      beam.parent = this.visualBodyOffset;
      this.beamCones.push(beam);
    }

    // ---- Fastback Cabin Greenhouse, Windshield & Pillars ----
    addBox('kx01_windshield', width * 0.72, 0.04, 0.88, 0, 0.56, 0.38, glassMat, 0.62, 0, 0, false);
    addBox('kx01_cabin_core', width * 0.68, 0.36, 1.18, 0, 0.52, -0.22, glassMat, 0, 0, 0, true);
    addBox('kx01_roof', width * 0.68, 0.055, 1.06, 0, 0.72, -0.18, paintMat, -0.02, 0, 0, true);
    addBox('kx01_rear_glass', width * 0.66, 0.04, 0.94, 0, 0.55, -0.96, glassMat, -0.44, 0, 0, false);

    // Body-colored A/C pillars & wing mirrors
    for (const side of [-1, 1]) {
      const sTag = side < 0 ? 'l' : 'r';
      addBox(`kx01_pillar_a_${sTag}`, 0.055, 0.06, 0.88, side * (width * 0.355), 0.56, 0.38, paintMat, 0.62, 0, 0);
      addBox(`kx01_pillar_c_${sTag}`, 0.085, 0.065, 0.96, side * (width * 0.345), 0.54, -0.94, paintMat, -0.44, 0, 0);
      addBox(`kx01_mirror_stalk_${sTag}`, 0.13, 0.032, 0.05, side * (width * 0.45), 0.37, 0.34, trimMat);
      addBox(`kx01_mirror_cap_${sTag}`, 0.19, 0.085, 0.14, side * (width * 0.52), 0.4, 0.33, paintMat, 0, -side * 0.12, 0);
    }

    // ---- Rear Deck, Ducktail Wing, Taillight Blade, Diffuser & Dual Exhaust ----
    addBox('kx01_deck', width * 0.88, 0.24, length * 0.26, 0, 0.3, -length * 0.35, paintMat, -0.06, 0, 0, true);
    addBox('kx01_ducktail', width * 0.82, 0.07, 0.22, 0, 0.45, -length * 0.455, paintMat, -0.28, 0, 0, true);
    addBox('kx01_wing_lip', width * 0.84, 0.028, 0.14, 0, 0.495, -length * 0.475, trimMat, -0.24, 0, 0);
    addBox('kx01_bumper_r', width * 0.92, 0.3, 0.26, 0, 0.06, -length * 0.445, paintMat, 0, 0, 0, true);

    // Full-width recessed taillight blade + reverse & left/right indicator lamps
    addBox('kx01_tl_recess', width * 0.84, 0.095, 0.07, 0, 0.29, -length * 0.47, grilleMat);
    addBox('kx01_taillight_bar', width * 0.8, 0.048, 0.055, 0, 0.29, -length * 0.478, this.brakeLightMat);
    addBox('kx01_rev_lamp_l', 0.18, 0.028, 0.055, -0.34, 0.255, -length * 0.478, this.reverseLightMat);
    addBox('kx01_rev_lamp_r', 0.18, 0.028, 0.055, 0.34, 0.255, -length * 0.478, this.reverseLightMat);
    addBox('kx01_ind_l', 0.14, 0.028, 0.055, -0.7, 0.255, -length * 0.478, this.indicatorLeftMat);
    addBox('kx01_ind_r', 0.14, 0.028, 0.055, 0.7, 0.255, -length * 0.478, this.indicatorRightMat);

    // Diffuser + vertical aero strakes
    addBox('kx01_diffuser', width * 0.88, 0.16, 0.26, 0, -0.08, -length * 0.448, trimMat);
    for (const dx of [-0.42, -0.21, 0, 0.21, 0.42]) {
      addBox(`kx01_strake_${dx}`, 0.022, 0.13, 0.22, dx, -0.095, -length * 0.468, grilleMat);
    }

    // Dual brushed exhaust tips
    for (const side of [-1, 1]) {
      const tip = MeshBuilder.CreateCylinder(
        `kx01_exhaust_${side < 0 ? 'l' : 'r'}`,
        { diameter: 0.085, height: 0.16, tessellation: 16 },
        scene,
      );
      tip.rotation.x = Math.PI / 2;
      tip.position.set(side * 0.48, -0.085, -length * 0.485);
      tip.material = chromeMat;
      tip.parent = this.visualBodyOffset;
    }

    // ---- 4 Independent World-Space Wheel & Brake Assemblies ----
    for (let i = 0; i < 4; i += 1) {
      const wc = vehicleConfig.wheels[i];
      const wheelRoot = new TransformNode(`kx01_wheel_root_${wc.corner}`, scene);
      wheelRoot.rotationQuaternion = new Quaternion();

      const steerPivot = new TransformNode(`kx01_wheel_steer_${wc.corner}`, scene);
      steerPivot.parent = wheelRoot;

      const spinNode = new TransformNode(`kx01_wheel_spin_${wc.corner}`, scene);
      spinNode.parent = steerPivot;

      const meshes: AbstractMesh[] = [];
      const diameter = wc.radiusM * 2;
      const spokeSideSign = wc.isLeft ? -1 : 1; // Left = -X in Babylon, Right = +X

      // Low-profile tyre
      const tyre = MeshBuilder.CreateCylinder(
        `kx01_tyre_${wc.corner}`,
        { diameter, height: wc.widthM, tessellation: 32 },
        scene,
      );
      tyre.rotation.z = Math.PI / 2;
      tyre.material = tyreMat;
      tyre.parent = spinNode;
      meshes.push(tyre);
      this.shadowMeshes.push(tyre);

      // Machined outer barrel lip
      const rimBarrel = MeshBuilder.CreateCylinder(
        `kx01_rim_${wc.corner}`,
        { diameter: diameter * 0.72, height: wc.widthM + 0.008, tessellation: 24 },
        scene,
      );
      rimBarrel.rotation.z = Math.PI / 2;
      rimBarrel.material = rimMat;
      rimBarrel.parent = spinNode;
      meshes.push(rimBarrel);

      // Dark inner barrel face for depth contrast
      const innerFace = MeshBuilder.CreateCylinder(
        `kx01_rim_inner_${wc.corner}`,
        { diameter: diameter * 0.65, height: wc.widthM + 0.014, tessellation: 24 },
        scene,
      );
      innerFace.rotation.z = Math.PI / 2;
      innerFace.material = darkAlloyMat;
      innerFace.parent = spinNode;
      meshes.push(innerFace);

      // 5 twin-split forged alloy spokes for high-contrast spin legibility
      for (let s = 0; s < 5; s += 1) {
        const angle = (s / 5) * Math.PI * 2;
        for (const offset of [-0.11, 0.11]) {
          const a = angle + offset;
          const spoke = MeshBuilder.CreateBox(
            `kx01_spoke_${wc.corner}_${s}_${offset}`,
            { width: 0.022, height: diameter * 0.31, depth: 0.024 },
            scene,
          );
          spoke.position.set(
            spokeSideSign * (wc.widthM * 0.5 + 0.016),
            Math.cos(a) * (diameter * 0.165),
            Math.sin(a) * (diameter * 0.165),
          );
          spoke.rotation.x = a;
          spoke.material = rimMat;
          spoke.parent = spinNode;
          meshes.push(spoke);
        }
      }

      // Machined center hub cap
      const hubCap = MeshBuilder.CreateCylinder(
        `kx01_hubcap_${wc.corner}`,
        { diameter: diameter * 0.18, height: 0.032, tessellation: 16 },
        scene,
      );
      hubCap.rotation.z = Math.PI / 2;
      hubCap.position.x = spokeSideSign * (wc.widthM * 0.5 + 0.018);
      hubCap.material = chromeMat;
      hubCap.parent = spinNode;
      meshes.push(hubCap);

      // Inner brake rotor (cloned per corner for independent thermal incandescence glow)
      const cornerRotorMat = rotorMat.clone(`kx01_rotor_mat_${wc.corner}`);
      this.disposables.push(cornerRotorMat);
      const rotor = MeshBuilder.CreateCylinder(
        `kx01_rotor_${wc.corner}`,
        { diameter: diameter * 0.54, height: 0.034, tessellation: 20 },
        scene,
      );
      rotor.rotation.z = Math.PI / 2;
      rotor.position.x = -spokeSideSign * (wc.widthM * 0.08);
      rotor.material = cornerRotorMat;
      rotor.parent = spinNode;
      meshes.push(rotor);

      const caliper = MeshBuilder.CreateBox(
        `kx01_caliper_${wc.corner}`,
        { width: 0.068, height: 0.155, depth: 0.092 },
        scene,
      );
      caliper.position.set(
        spokeSideSign * (wc.widthM * 0.16),
        0.045,
        wc.isFront ? -diameter * 0.21 : diameter * 0.21,
      );
      caliper.material = caliperMat;
      caliper.parent = steerPivot;
      meshes.push(caliper);

      this.wheelRigs.push({ root: wheelRoot, steerPivot, spinNode, rotorMat: cornerRotorMat, meshes });
    }
  }

  public setLightingState(next: Partial<VehicleLightingState>): void {
    this.lightingState = { ...this.lightingState, ...next };
    const ls = this.lightingState;
    const beamOn = ls.headlightsOn || ls.highBeamsOn;

    this.headlightMat.emissiveColor.set(
      ls.highBeamsOn ? 1.4 : beamOn ? 1.0 : 0.35,
      ls.highBeamsOn ? 1.42 : beamOn ? 1.0 : 0.38,
      ls.highBeamsOn ? 1.5 : beamOn ? 1.05 : 0.44,
    );
    this.headlightSpot.intensity =
      ls.qualityAllowSpotLight && beamOn ? (ls.highBeamsOn ? 4.8 : 2.6) : 0;
    this.headlightSpot.range = ls.highBeamsOn ? 110 : 65;
    this.headlightSpot.angle = ls.highBeamsOn ? Math.PI / 2.8 : Math.PI / 3.4;

    const showCone = ls.qualityAllowSpotLight && beamOn;
    this.beamConeMat.alpha = showCone ? (ls.highBeamsOn ? 0.11 : 0.065) : 0;
    for (const c of this.beamCones) c.setEnabled(showCone);
  }

  /** One-way thermal incandescence glow mapped from ThermalVfxAdapter (zero physics feedback). */
  public setThermalGlow(discGlow: readonly [number, number, number, number]): void {
    for (let i = 0; i < 4; i += 1) {
      const g = Math.max(0, Math.min(1, discGlow[i] ?? 0));
      this.wheelRigs[i].rotorMat.emissiveColor.set(g * 1.4, g * g * 0.42, g * g * 0.05);
    }
  }

  public getWheelWorldPosition(index: 0 | 1 | 2 | 3): Vector3 {
    return this.wheelRigs[index].root.position;
  }

  public getShadowCasters(): readonly AbstractMesh[] {
    return this.shadowMeshes;
  }

  public applyPose(pose: Readonly<InterpolatedVehiclePose>): void {
    isoToBabylonPositionInto(pose.positionWorldM, this.scratchPos);
    isoToBabylonQuatInto(pose.orientation, this.scratchQuat);

    this.chassisRoot.position.set(this.scratchPos.x, this.scratchPos.y, this.scratchPos.z);
    this.babylonQuat.set(
      this.scratchQuat.x,
      this.scratchQuat.y,
      this.scratchQuat.z,
      this.scratchQuat.w,
    );
    this.chassisRoot.rotationQuaternion!.copyFrom(this.babylonQuat);

    const braking = pose.brake > 0.05 || pose.handbrake > 0.05;
    const tailBase = this.lightingState.headlightsOn ? 0.58 : 0.28;
    this.brakeLightMat.emissiveColor.set(
      braking ? 1.25 : tailBase,
      braking ? 0.08 : 0.02,
      braking ? 0.05 : 0.015,
    );

    const reversing = pose.selectedGear < 0;
    this.reverseLightMat.emissiveColor.set(
      reversing ? 1.15 : 0.04,
      reversing ? 1.15 : 0.04,
      reversing ? 1.2 : 0.05,
    );

    this.blinkTimeS = (this.blinkTimeS + 1 / 60) % 1.0;
    const blinkOn = this.blinkTimeS < 0.5;
    const leftOn = blinkOn && (this.lightingState.leftIndicatorOn || this.lightingState.hazardsOn);
    const rightOn = blinkOn && (this.lightingState.rightIndicatorOn || this.lightingState.hazardsOn);
    this.indicatorLeftMat.emissiveColor.set(leftOn ? 1.2 : 0.06, leftOn ? 0.65 : 0.03, leftOn ? 0.05 : 0);
    this.indicatorRightMat.emissiveColor.set(rightOn ? 1.2 : 0.06, rightOn ? 0.65 : 0.03, rightOn ? 0.05 : 0);

    for (let i = 0; i < 4; i += 1) {
      const w = pose.wheels[i];
      const rig = this.wheelRigs[i];
      isoToBabylonPositionInto(w.hubPositionWorldM, this.scratchPos);
      this.babylonPos.set(this.scratchPos.x, this.scratchPos.y, this.scratchPos.z);
      rig.root.position.copyFrom(this.babylonPos);
      rig.root.rotationQuaternion!.copyFrom(this.babylonQuat);
      rig.steerPivot.rotation.set(0, computeWheelSteerRadBabylon(w.steerAngleRad), 0);
      rig.spinNode.rotation.set(computeWheelSpinRadBabylon(w.spinAngleRad), 0, 0);
    }
  }

  public dispose(): void {
    this.chassisRoot.dispose(false, true);
    for (const rig of this.wheelRigs) {
      rig.root.dispose(false, true);
    }
    this.wheelRigs.length = 0;
    for (const item of this.disposables) {
      item.dispose();
    }
    this.disposables.length = 0;
  }
}
