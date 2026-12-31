import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import type { GraphicsSettings } from '../../data/settings';
import type { SimulationSnapshot } from '../../simulation/snapshots/SimulationSnapshot';
import type { VehicleConfig } from '../../simulation/vehicle/VehicleTypes';
import { buildProvingGround, type ProvingGroundBuildResult } from './ProvingGroundBuilder';
import { DrivingVehicleAdapter } from './DrivingVehicleAdapter';
import {
  DrivingCameraController,
  type DrivingCameraMode,
} from './DrivingCameraController';
import {
  SnapshotInterpolator,
  type InterpolatedVehiclePose,
} from './SnapshotInterpolator';

/**
 * Owns the Babylon.js scene for the KXPG-01 proving ground driving environment.
 * Strictly consumes immutable SimulationSnapshot payloads through SnapshotInterpolator.
 */
export class DrivingScene {
  public readonly scene: Scene;
  private readonly ground: ProvingGroundBuildResult;
  private readonly vehicleAdapter: DrivingVehicleAdapter;
  private readonly cameraController: DrivingCameraController;
  private readonly interpolator = new SnapshotInterpolator();
  private readonly shadowGenerator: ShadowGenerator | null = null;
  private readonly sunLight: DirectionalLight;

  private paused = false;
  private lastPose: Readonly<InterpolatedVehiclePose> | null = null;

  constructor(
    engine: AbstractEngine,
    canvas: HTMLCanvasElement,
    vehicleConfig: VehicleConfig,
    graphics: GraphicsSettings,
    paintHex = '#c9432a',
  ) {
    this.scene = new Scene(engine);
    // Restrained overcast daylight proving ground sky
    this.scene.clearColor = new Color4(0.67, 0.72, 0.78, 1.0);
    this.scene.ambientColor = new Color3(0.28, 0.3, 0.33);
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogColor = new Color3(0.67, 0.72, 0.78);
    this.scene.fogDensity = 0.0022;

    // Sky/ground fill light
    const hemi = new HemisphericLight('kxpg_hemi_light', new Vector3(0, 1, 0), this.scene);
    hemi.intensity = 0.82;
    hemi.diffuse = new Color3(0.95, 0.96, 0.98);
    hemi.groundColor = new Color3(0.32, 0.33, 0.35);

    // Key sun light (slightly angled for crisp vehicle silhouette shadows)
    this.sunLight = new DirectionalLight(
      'kxpg_sun_light',
      new Vector3(-0.48, -0.78, -0.4),
      this.scene,
    );
    this.sunLight.position.set(40, 65, 35);
    this.sunLight.intensity = 1.45;
    this.sunLight.diffuse = new Color3(1.0, 0.97, 0.92);

    this.ground = buildProvingGround(this.scene);
    this.vehicleAdapter = new DrivingVehicleAdapter(this.scene, vehicleConfig, paintHex);
    this.cameraController = new DrivingCameraController(this.scene, canvas);
    this.scene.activeCamera = this.cameraController.camera;

    if (graphics.shadowQuality !== 'low') {
      const mapSize =
        graphics.shadowQuality === 'ultra'
          ? 2048
          : graphics.shadowQuality === 'high'
            ? 1024
            : 512;
      this.shadowGenerator = new ShadowGenerator(mapSize, this.sunLight);
      this.shadowGenerator.useBlurExponentialShadowMap = true;
      this.shadowGenerator.blurKernel = 12;
      for (const mesh of this.vehicleAdapter.getShadowCasters()) {
        this.shadowGenerator.addShadowCaster(mesh, false);
      }
    }

    // Place camera cleanly at start bay before first snapshot arrives
    this.cameraController.camera.position.set(0, 2.15, -6.4);
    this.cameraController.camera.setTarget(new Vector3(0, 0.58, 4.5));
  }

  public onSnapshot(snapshot: SimulationSnapshot, receivedAtMs: number): void {
    this.interpolator.push(snapshot, receivedAtMs);
  }

  public resetInterpolation(): void {
    this.interpolator.reset();
    this.cameraController.reset();
    this.ground.updateRoad(0);
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
  }

  public setCameraMode(mode: DrivingCameraMode): void {
    this.cameraController.setMode(mode);
  }

  public cycleCameraMode(): DrivingCameraMode {
    return this.cameraController.cycleMode();
  }

  public getCameraMode(): DrivingCameraMode {
    return this.cameraController.getMode();
  }

  public getLatestPose(): Readonly<InterpolatedVehiclePose> | null {
    return this.lastPose;
  }

  public getLatestSnapshot(): SimulationSnapshot | null {
    return this.interpolator.getLatestSnapshot();
  }

  public getRejectedSnapshotCount(): number {
    return this.interpolator.getRejectedCount();
  }

  public getMotionDiagnostics(): {
    cameraPositionErrorM: number;
    cameraTargetErrorM: number;
    cameraMode: DrivingCameraMode;
    cameraPosition: { readonly x: number; readonly y: number; readonly z: number };
    cameraTarget: { readonly x: number; readonly y: number; readonly z: number };
    interpolationAlpha: number;
    bufferedSnapshots: number;
    rejectedSnapshots: number;
    renderForwardSpeedMS: number;
    renderPosX: number;
    renderPosition: { readonly x: number; readonly y: number; readonly z: number };
    renderOrientation: { readonly x: number; readonly y: number; readonly z: number; readonly w: number };
    renderTick: number;
    renderSimTimeS: number;
  } {
    const camState = this.cameraController.getWorldState();
    const interpDiag = this.interpolator.getDiagnostics();
    const rp = this.lastPose?.positionWorldM;
    const rq = this.lastPose?.orientation;
    return {
      cameraPositionErrorM: camState.positionErrorM,
      cameraTargetErrorM: camState.targetErrorM,
      cameraMode: this.cameraController.getMode(),
      cameraPosition: camState.position,
      cameraTarget: camState.target,
      interpolationAlpha: this.lastPose?.alpha ?? 1,
      bufferedSnapshots: interpDiag.bufferedCount,
      rejectedSnapshots: interpDiag.rejectedCount,
      renderForwardSpeedMS: this.lastPose?.forwardSpeedMS ?? 0,
      renderPosX: rp?.x ?? 0,
      renderPosition: { x: rp?.x ?? 0, y: rp?.y ?? 0, z: rp?.z ?? 0 },
      renderOrientation: { x: rq?.x ?? 0, y: rq?.y ?? 0, z: rq?.z ?? 0, w: rq?.w ?? 1 },
      renderTick: this.lastPose?.tick ?? 0,
      renderSimTimeS: this.lastPose?.simTimeS ?? 0,
    };
  }

  public update(dtSeconds: number, nowMs = performance.now()): void {
    const pose = this.interpolator.sample(nowMs, this.paused);
    if (pose) {
      this.lastPose = pose;
      this.vehicleAdapter.applyPose(pose);
      this.cameraController.update(pose, dtSeconds, this.paused);

      // Keep sun shadow frustum centered around vehicle so shadows stay sharp anywhere on KXPG-01
      const cx = this.vehicleAdapter.chassisRoot.position.x;
      const cz = this.vehicleAdapter.chassisRoot.position.z;
      this.sunLight.position.set(cx + 28, 48, cz + 24);
      this.ground.updateRoad(cz);
    }
  }

  public dispose(): void {
    this.shadowGenerator?.dispose();
    this.cameraController.dispose();
    this.vehicleAdapter.dispose();
    this.ground.dispose();
    this.scene.dispose();
  }
}
