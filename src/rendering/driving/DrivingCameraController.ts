import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { InterpolatedVehiclePose } from './SnapshotInterpolator';
import {
  CAMERA_PRESET_SPECS,
  createInitialCameraRigState,
  DRIVING_CAMERA_LABELS,
  DRIVING_CAMERA_MODES,
  stepCameraRig,
  type DrivingCameraMode,
} from './CameraRigMath';

export { DRIVING_CAMERA_LABELS, DRIVING_CAMERA_MODES, type DrivingCameraMode };

export interface CameraWorldState {
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  readonly target: { readonly x: number; readonly y: number; readonly z: number };
  readonly positionErrorM: number;
  readonly targetErrorM: number;
}

/**
 * Multi-mode vehicle-frame follow camera for KXPG-01.
 * Follows the rendered vehicle's interpolated transform directly (zero unbounded
 * v/k world-space lag) while smoothly damping yaw heading, bounded speed pull-back,
 * and smooth transitions between Chase, Close Chase, Far Chase, Hood, and Orbit presets.
 */
export class DrivingCameraController {
  public readonly camera: FreeCamera;
  private readonly canvas: HTMLCanvasElement;

  private mode: DrivingCameraMode = 'chase';
  private orbitYaw = Math.PI * 0.22;
  private orbitPitch = 0.28;
  private orbitDistance = 7.4;
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDistance: number | null = null;

  private readonly rigState = createInitialCameraRigState();
  private readonly targetVec = new Vector3(0, 0.58, 4.5);

  private computePinchDistance(): number | null {
    if (this.activePointers.size < 2) return null;
    const pts = Array.from(this.activePointers.values());
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    return Math.hypot(dx, dy);
  }

  private readonly handlePointerDown = (e: PointerEvent) => {
    if (this.mode !== 'orbit') return;
    if (e.target !== this.canvas) return;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.lastPinchDistance = this.computePinchDistance();
  };

  private readonly handlePointerMove = (e: PointerEvent) => {
    if (this.mode !== 'orbit') return;
    const prev = this.activePointers.get(e.pointerId);
    if (!prev) return;

    if (this.activePointers.size >= 2) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const nextDist = this.computePinchDistance();
      if (this.lastPinchDistance !== null && nextDist !== null) {
        const delta = this.lastPinchDistance - nextDist;
        this.orbitDistance = Math.max(3.6, Math.min(20, this.orbitDistance + delta * 0.025));
      }
      this.lastPinchDistance = nextDist;
      return;
    }

    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.orbitYaw -= dx * 0.0065;
    this.orbitPitch = Math.max(0.08, Math.min(1.15, this.orbitPitch + dy * 0.0055));
  };

  private readonly handlePointerUp = (e: PointerEvent) => {
    this.activePointers.delete(e.pointerId);
    this.lastPinchDistance = this.computePinchDistance();
  };

  private readonly handlePointerCancel = (e: PointerEvent) => {
    this.activePointers.delete(e.pointerId);
    this.lastPinchDistance = this.computePinchDistance();
  };

  private readonly handleWheel = (e: WheelEvent) => {
    if (this.mode !== 'orbit') return;
    this.orbitDistance = Math.max(3.6, Math.min(20, this.orbitDistance + e.deltaY * 0.008));
  };

  constructor(scene: Scene, canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.camera = new FreeCamera('kx01_drive_camera', new Vector3(0, 2.15, -6.4), scene);
    this.camera.minZ = 0.12;
    this.camera.maxZ = 1200;
    this.camera.fov = CAMERA_PRESET_SPECS.chase.fovRad;
    this.camera.setTarget(this.targetVec);

    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: true });
  }

  public getMode(): DrivingCameraMode {
    return this.mode;
  }

  public setMode(mode: DrivingCameraMode): void {
    this.mode = mode;
    if (mode !== 'orbit') {
      this.activePointers.clear();
      this.lastPinchDistance = null;
    }
  }

  public cycleMode(): DrivingCameraMode {
    const idx = DRIVING_CAMERA_MODES.indexOf(this.mode);
    const next = DRIVING_CAMERA_MODES[(idx + 1) % DRIVING_CAMERA_MODES.length];
    this.setMode(next);
    return next;
  }

  public reset(): void {
    this.rigState.initialized = false;
    this.activePointers.clear();
    this.lastPinchDistance = null;
    this.orbitYaw = Math.PI * 0.22;
    this.orbitPitch = 0.28;
    this.orbitDistance = 7.4;
  }

  public getFollowErrorM(): { positionErrorM: number; targetErrorM: number } {
    return {
      positionErrorM: this.rigState.positionErrorM,
      targetErrorM: this.rigState.targetErrorM,
    };
  }

  public getWorldState(): CameraWorldState {
    return {
      position: {
        x: this.rigState.worldPos.x,
        y: this.rigState.worldPos.y,
        z: this.rigState.worldPos.z,
      },
      target: {
        x: this.rigState.worldTarget.x,
        y: this.rigState.worldTarget.y,
        z: this.rigState.worldTarget.z,
      },
      positionErrorM: this.rigState.positionErrorM,
      targetErrorM: this.rigState.targetErrorM,
    };
  }

  public update(pose: Readonly<InterpolatedVehiclePose> | null, dtSeconds: number, paused = false): void {
    if (!pose) return;

    stepCameraRig(this.rigState, {
      mode: this.mode,
      positionWorldIso: pose.positionWorldM,
      orientationIso: pose.orientation,
      forwardSpeedMS: pose.forwardSpeedMS,
      orbitYaw: this.orbitYaw,
      orbitPitch: this.orbitPitch,
      orbitDistance: this.orbitDistance,
      dtSeconds,
      paused,
    });

    this.camera.fov = this.rigState.smoothedFovRad;
    this.camera.position.set(
      this.rigState.worldPos.x,
      this.rigState.worldPos.y,
      this.rigState.worldPos.z,
    );
    this.targetVec.set(
      this.rigState.worldTarget.x,
      this.rigState.worldTarget.y,
      this.rigState.worldTarget.z,
    );
    this.camera.setTarget(this.targetVec);
  }

  public dispose(): void {
    this.activePointers.clear();
    this.lastPinchDistance = null;
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.camera.dispose();
  }
}
