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
import {
  EnvironmentPipeline,
  type EnvironmentPipelineStats,
} from '../environment/EnvironmentPipeline';
import type { EnvironmentMood } from '../environment/AtmosphereSystem';
import type { WeatherPrecipitation } from '../environment/ParticleEffectsSystem';
import type {
  VisualValidationPreset,
  VisualValidationPresetId,
} from '../environment/VisualValidationScenes';
import { mapThermalVfxForQuality } from './ThermalVfxAdapter';
import type { QualityTier } from '../../data/settings';

/**
 * Owns the Babylon.js scene for the KXPG-01 proving ground driving environment.
 * Strictly consumes immutable SimulationSnapshot payloads through SnapshotInterpolator.
 */
export class DrivingScene {
  public readonly scene: Scene;
  private readonly ground: ProvingGroundBuildResult;
  private readonly environment: EnvironmentPipeline;
  private readonly vehicleAdapter: DrivingVehicleAdapter;
  private readonly cameraController: DrivingCameraController;
  private readonly interpolator = new SnapshotInterpolator();
  private readonly shadowGenerator: ShadowGenerator | null = null;
  private readonly sunLight: DirectionalLight;
  private readonly hemiLight: HemisphericLight;
  private readonly scratchForward = new Vector3(0, 0, 1);

  private currentQuality: QualityTier;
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
    this.currentQuality = graphics.overallQuality;
    // Restrained overcast daylight proving ground sky (overridden by AtmosphereSystem)
    this.scene.clearColor = new Color4(0.67, 0.72, 0.78, 1.0);
    this.scene.ambientColor = new Color3(0.28, 0.3, 0.33);
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogColor = new Color3(0.67, 0.72, 0.78);
    this.scene.fogDensity = 0.0022;

    // Sky/ground fill light
    this.hemiLight = new HemisphericLight('kxpg_hemi_light', new Vector3(0, 1, 0), this.scene);
    this.hemiLight.intensity = 0.82;
    this.hemiLight.diffuse = new Color3(0.95, 0.96, 0.98);
    this.hemiLight.groundColor = new Color3(0.32, 0.33, 0.35);

    // Key sun light (slightly angled for crisp vehicle silhouette shadows)
    this.sunLight = new DirectionalLight(
      'kxpg_sun_light',
      new Vector3(-0.48, -0.78, -0.4),
      this.scene,
    );
    this.sunLight.position.set(40, 65, 35);
    this.sunLight.intensity = 1.45;
    this.sunLight.diffuse = new Color3(1.0, 0.97, 0.92);

    // Phase 6.3 Unified Environment Pipeline (PBR library, eroded mountains, forest, water, sky, particles)
    this.environment = new EnvironmentPipeline(
      this.scene,
      this.sunLight,
      this.hemiLight,
      graphics.overallQuality,
      'daylight',
    );
    this.ground = buildProvingGround(
      this.scene,
      graphics.overallQuality,
      this.environment.materials,
    );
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

    this.applyGraphicsSettings(graphics);

    // Place camera cleanly at start bay before first snapshot arrives
    this.cameraController.camera.position.set(0, 2.15, -6.4);
    this.cameraController.camera.setTarget(new Vector3(0, 0.58, 4.5));
  }

  public applyGraphicsSettings(graphics: GraphicsSettings): void {
    this.currentQuality = graphics.overallQuality;
    this.ground.setTerrainQuality(graphics.overallQuality);
    this.environment.setQuality(graphics.overallQuality);
    this.vehicleAdapter.setLightingState({
      qualityAllowSpotLight: graphics.overallQuality !== 'low',
    });
    const engine = this.scene.getEngine();
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const maxDpr =
      graphics.overallQuality === 'low'
        ? 1.0
        : graphics.overallQuality === 'medium'
          ? 1.5
          : graphics.overallQuality === 'high'
            ? 2.0
            : 3.0;
    const clampedDpr = Math.min(dpr, maxDpr);
    const scale = Math.max(0.5, Math.min(1.5, graphics.resolutionScale || 1.0));
    const qualityScale =
      graphics.overallQuality === 'low'
        ? Math.min(scale, 0.75)
        : graphics.overallQuality === 'medium'
          ? Math.min(scale, 0.9)
          : scale;
    const effectiveRatio = Math.max(0.5, clampedDpr * qualityScale);
    engine.setHardwareScalingLevel(1 / effectiveRatio);

    this.sunLight.shadowEnabled = graphics.shadowQuality !== 'low' && graphics.overallQuality !== 'low';
    if (this.shadowGenerator) {
      this.shadowGenerator.useBlurExponentialShadowMap =
        graphics.shadowQuality !== 'low' && graphics.overallQuality !== 'low';
      this.shadowGenerator.blurKernel = graphics.shadowQuality === 'ultra' ? 16 : graphics.shadowQuality === 'high' ? 12 : 6;
    }
  }

  public applyMood(mood: EnvironmentMood): void {
    this.environment.applyMood(mood);
    const profile = this.environment.atmosphere.getMoodProfile();
    this.vehicleAdapter.setLightingState({
      headlightsOn: profile.headlightsRecommended,
      highBeamsOn: mood === 'night',
      qualityAllowSpotLight: this.currentQuality !== 'low',
    });
  }

  public applyWeather(weather: WeatherPrecipitation): void {
    this.environment.particles.setWeather(weather);
  }

  public applyVisualPreset(presetId: VisualValidationPresetId): VisualValidationPreset {
    const preset = this.environment.applyPreset(presetId);
    this.vehicleAdapter.setLightingState({
      headlightsOn: preset.headlightsOn,
      highBeamsOn: preset.highBeamsOn,
      hazardsOn: preset.hazardLightsOn,
      qualityAllowSpotLight: this.currentQuality !== 'low',
    });
    return preset;
  }

  public getEnvironmentStats(): EnvironmentPipelineStats {
    return this.environment.getStats();
  }

  public getOpenWorldRoads() {
    return this.environment.openWorld?.world.roads ?? null;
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

      // One-way simulation-driven thermal glow, smoke & surface particle updates
      const snap = this.interpolator.getLatestSnapshot();
      const vfx = mapThermalVfxForQuality(snap?.telemetry?.thermalVfx, this.currentQuality);
      this.vehicleAdapter.setThermalGlow(vfx.brakeDiscGlow);

      this.scratchForward.set(0, 0, 1);
      this.scratchForward.rotateByQuaternionToRef(
        this.vehicleAdapter.chassisRoot.rotationQuaternion!,
        this.scratchForward,
      );
      this.environment.update(
        dtSeconds,
        {
          dtSeconds,
          chassisWorldPos: this.vehicleAdapter.chassisRoot.position,
          chassisForwardDir: this.scratchForward,
          wheelWorldPositions: [
            this.vehicleAdapter.getWheelWorldPosition(0),
            this.vehicleAdapter.getWheelWorldPosition(1),
            this.vehicleAdapter.getWheelWorldPosition(2),
            this.vehicleAdapter.getWheelWorldPosition(3),
          ],
          wheelSlips: [
            Math.max(Math.abs(pose.wheels[0].slipRatio), Math.abs(pose.wheels[0].slipAngleRad)),
            Math.max(Math.abs(pose.wheels[1].slipRatio), Math.abs(pose.wheels[1].slipAngleRad)),
            Math.max(Math.abs(pose.wheels[2].slipRatio), Math.abs(pose.wheels[2].slipAngleRad)),
            Math.max(Math.abs(pose.wheels[3].slipRatio), Math.abs(pose.wheels[3].slipAngleRad)),
          ],
          wheelInContact: [
            pose.wheels[0].inContact,
            pose.wheels[1].inContact,
            pose.wheels[2].inContact,
            pose.wheels[3].inContact,
          ],
          vehicleSpeedMS: pose.totalSpeedMS,
          engineRunning: snap?.engineStatus === 'RUNNING' || snap?.engineStatus === 'IDLE' || snap?.engineStatus === 'REV_LIMITED' || snap?.engineStatus === 'OVER_REV',
          throttle: pose.throttle,
          roadSurfaceId: snap?.telemetry?.roadSurfaceId ?? 'dry_asphalt',
          thermalVfx: vfx,
        },
        -pose.linearVelocityWorldMS.y,
        pose.linearVelocityWorldMS.x,
      );
    } else {
      this.environment.update(dtSeconds);
    }
  }

  public dispose(): void {
    this.shadowGenerator?.dispose();
    this.cameraController.dispose();
    this.vehicleAdapter.dispose();
    this.ground.dispose();
    this.environment.dispose();
    this.scene.dispose();
  }
}
