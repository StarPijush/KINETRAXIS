import type { GearIndex } from '../../simulation/core/SimulationTypes';
import {
  NATIVE_MAX_STEER_ANGLE_DEG,
  shapeSteeringInput,
  type SteeringCurveMode,
} from './SteeringInputMath';

export interface DrivingControlState {
  throttle: number;
  brake: number;
  steering: number; // +1 = LEFT (ISO 8855), -1 = RIGHT
  handbrake: number;
  clutch: number;
}

export interface DrivingCommandSink {
  setThrottle(value: number): void;
  setBrake(value: number): void;
  setSteering(value: number): void;
  setHandbrake(value: number): void;
  setClutch(value: number): void;
  selectGear(gear: GearIndex): void;
}

export interface DrivingActionCallbacks {
  onShiftUp?: () => void;
  onShiftDown?: () => void;
  onSelectNeutral?: () => void;
  onSelectReverse?: () => void;
  onReset?: () => void;
  onStartEngine?: () => void;
  onRestartEngine?: () => void;
  onToggleIgnition?: () => void;
  onShutdownEngine?: () => void;
  onTogglePause?: () => void;
  onTogglePauseMenu?: () => void;
  onCycleCamera?: () => void;
}

export interface KeyEventLike {
  code: string;
  key?: string;
  repeat?: boolean;
  target?: { tagName?: string; isContentEditable?: boolean } | null;
  preventDefault?: () => void;
}

export type TouchControlChannel = 'throttle' | 'brake' | 'steering' | 'handbrake' | 'clutch';

const PREVENT_DEFAULT_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

const IGNORED_TAG_NAMES = new Set(['INPUT', 'SELECT', 'TEXTAREA']);

function isEditableTarget(target: KeyEventLike['target']): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  if (typeof target.tagName === 'string' && IGNORED_TAG_NAMES.has(target.tagName.toUpperCase())) {
    return true;
  }
  return false;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function clampSigned(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v <= -1 ? -1 : v >= 1 ? 1 : v;
}

export interface DrivingInputOptions {
  /** Minimum delta required before forwarding a continuous command (default 0.002). */
  epsilon?: number;
  /** Gamepad analog deadzone (default 0.12). */
  gamepadDeadzone?: number;
  /** Steering sensitivity multiplier applied to analogue steering (default 1.0). */
  steeringSensitivity?: number;
  /** Response curve for steering shaping (default 'linear' for backwards compatibility). */
  steeringCurve?: SteeringCurveMode;
  /** Optional max steering angle preference in degrees (default native 32 deg). */
  steeringMaxAngleDeg?: number;
  /** Optional speed-sensitive input authority attenuation (default false unless configured). */
  speedSensitiveSteering?: boolean;
  /** Optional gentle high-speed center stability assist (default false unless configured). */
  steeringAssist?: boolean;
}

/**
 * Single unified input controller mediating keyboard, multi-touch mobile controls,
 * and optional Gamepad API inputs into deduplicated simulation worker commands.
 *
 * Guarantees:
 * - Zero React/Babylon imports; unit-testable in Node.
 * - Independent channel state so releasing touch never drops held keyboard inputs.
 * - Ignores typing in inputs/selects/textareas.
 * - Releases all controls cleanly to neutral on blur, hidden tab, pause, or dispose.
 */
export class DrivingInputController {
  private readonly pressedCodes = new Set<string>();
  private readonly sink: DrivingCommandSink;
  private readonly actions: DrivingActionCallbacks;
  private readonly epsilon: number;
  private readonly gamepadDeadzone: number;
  private steeringSensitivity: number;
  private steeringCurve: SteeringCurveMode;
  private steeringMaxAngleDeg: number;
  private speedSensitiveSteering: boolean;
  private steeringAssist: boolean;
  private vehicleSpeedMS = 0;

  private active = true;
  private disposed = false;

  private lastSent: DrivingControlState = {
    throttle: 0,
    brake: 0,
    steering: 0,
    handbrake: 0,
    clutch: 0,
  };
  private hasSentOnce = false;

  private currentState: DrivingControlState = {
    throttle: 0,
    brake: 0,
    steering: 0,
    handbrake: 0,
    clutch: 0,
  };

  private touchState: DrivingControlState = {
    throttle: 0,
    brake: 0,
    steering: 0,
    handbrake: 0,
    clutch: 0,
  };

  private gamepadState: DrivingControlState = {
    throttle: 0,
    brake: 0,
    steering: 0,
    handbrake: 0,
    clutch: 0,
  };

  constructor(
    sink: DrivingCommandSink,
    actions: DrivingActionCallbacks = {},
    options: DrivingInputOptions = {},
  ) {
    this.sink = sink;
    this.actions = actions;
    this.epsilon = options.epsilon ?? 0.002;
    this.gamepadDeadzone = options.gamepadDeadzone ?? 0.12;
    this.steeringSensitivity = this.clampSensitivity(options.steeringSensitivity ?? 1.0);
    this.steeringCurve = options.steeringCurve ?? 'linear';
    this.steeringMaxAngleDeg = options.steeringMaxAngleDeg ?? NATIVE_MAX_STEER_ANGLE_DEG;
    this.speedSensitiveSteering = options.speedSensitiveSteering ?? false;
    this.steeringAssist = options.steeringAssist ?? false;
  }

  public isActive(): boolean {
    return this.active && !this.disposed;
  }

  public getSteeringSensitivity(): number {
    return this.steeringSensitivity;
  }

  public setSteeringSensitivity(sensitivity: number): void {
    const next = this.clampSensitivity(sensitivity);
    if (next === this.steeringSensitivity) return;
    this.steeringSensitivity = next;
    this.recomputeAndDispatch();
  }

  public setSteeringProfile(profile: {
    steeringCurve?: SteeringCurveMode;
    steeringSensitivity?: number;
    steeringMaxAngleDeg?: number;
    speedSensitiveSteering?: boolean;
    steeringAssist?: boolean;
  }): void {
    let changed = false;
    if (profile.steeringCurve !== undefined && profile.steeringCurve !== this.steeringCurve) {
      this.steeringCurve = profile.steeringCurve;
      changed = true;
    }
    if (profile.steeringSensitivity !== undefined) {
      const next = this.clampSensitivity(profile.steeringSensitivity);
      if (next !== this.steeringSensitivity) {
        this.steeringSensitivity = next;
        changed = true;
      }
    }
    if (
      profile.steeringMaxAngleDeg !== undefined &&
      Number.isFinite(profile.steeringMaxAngleDeg) &&
      profile.steeringMaxAngleDeg !== this.steeringMaxAngleDeg
    ) {
      this.steeringMaxAngleDeg = Math.min(36, Math.max(20, profile.steeringMaxAngleDeg));
      changed = true;
    }
    if (
      profile.speedSensitiveSteering !== undefined &&
      profile.speedSensitiveSteering !== this.speedSensitiveSteering
    ) {
      this.speedSensitiveSteering = profile.speedSensitiveSteering;
      changed = true;
    }
    if (profile.steeringAssist !== undefined && profile.steeringAssist !== this.steeringAssist) {
      this.steeringAssist = profile.steeringAssist;
      changed = true;
    }
    if (changed && this.active && !this.disposed) {
      this.recomputeAndDispatch();
    }
  }

  public updateVehicleSpeed(speedMS: number): void {
    if (!Number.isFinite(speedMS)) return;
    this.vehicleSpeedMS = speedMS;
  }

  public setActive(active: boolean): void {
    if (this.disposed) return;
    if (this.active === active) return;
    this.active = active;
    if (!active) {
      this.releaseAll();
    }
  }

  public getState(): Readonly<DrivingControlState> {
    return this.currentState;
  }

  public getTouchState(): Readonly<DrivingControlState> {
    return this.touchState;
  }

  // ---- Unified Touch / Analogue Input API (used by Virtual Wheel, Buttons, Slider, Pedals) ----

  public setTouchThrottle(value: number): void {
    if (!this.active || this.disposed) return;
    this.touchState.throttle = clamp01(value);
    this.recomputeAndDispatch();
  }

  public setTouchBrake(value: number): void {
    if (!this.active || this.disposed) return;
    this.touchState.brake = clamp01(value);
    this.recomputeAndDispatch();
  }

  /** Sets touch steering in ISO 8855 convention (+1 = LEFT, -1 = RIGHT). */
  public setTouchSteering(value: number): void {
    if (!this.active || this.disposed) return;
    this.touchState.steering = clampSigned(value);
    this.recomputeAndDispatch();
  }

  public setTouchHandbrake(value: number): void {
    if (!this.active || this.disposed) return;
    this.touchState.handbrake = clamp01(value);
    this.recomputeAndDispatch();
  }

  public setTouchClutch(value: number): void {
    if (!this.active || this.disposed) return;
    this.touchState.clutch = clamp01(value);
    this.recomputeAndDispatch();
  }

  public releaseTouchControl(channel: TouchControlChannel): void {
    if (this.disposed) return;
    this.touchState[channel] = 0;
    this.recomputeAndDispatch();
  }

  public releaseAllTouch(): void {
    if (this.disposed) return;
    this.touchState = { throttle: 0, brake: 0, steering: 0, handbrake: 0, clutch: 0 };
    this.recomputeAndDispatch();
  }

  // ---- Discrete Gear Action Helpers (routed through validated worker command sink) ----

  public selectGear(gear: GearIndex): void {
    if (!this.active || this.disposed) return;
    this.sink.selectGear(gear);
  }

  public shiftUp(): void {
    if (!this.active || this.disposed) return;
    this.actions.onShiftUp?.();
  }

  public shiftDown(): void {
    if (!this.active || this.disposed) return;
    this.actions.onShiftDown?.();
  }

  public selectNeutral(): void {
    if (!this.active || this.disposed) return;
    this.actions.onSelectNeutral?.();
  }

  public selectReverse(): void {
    if (!this.active || this.disposed) return;
    this.actions.onSelectReverse?.();
  }

  public startEngine(): void {
    if (!this.active || this.disposed) return;
    if (this.actions.onStartEngine) {
      this.actions.onStartEngine();
    } else {
      this.actions.onRestartEngine?.();
    }
  }

  public restartEngine(): void {
    if (!this.active || this.disposed) return;
    this.actions.onRestartEngine?.();
  }

  public toggleIgnition(): void {
    if (!this.active || this.disposed) return;
    this.actions.onToggleIgnition?.();
  }

  public shutdownEngine(): void {
    if (!this.active || this.disposed) return;
    this.actions.onShutdownEngine?.();
  }

  // ---- Keyboard API ----

  public handleKeyDown(event: KeyEventLike): boolean {
    if (this.disposed) return false;
    if (isEditableTarget(event.target)) return false;

    const code = event.code;

    // Escape & P pause menu/toggle should still be observable even when paused
    if (code === 'Escape' && !event.repeat) {
      event.preventDefault?.();
      this.actions.onTogglePauseMenu?.();
      return true;
    }
    if (code === 'KeyP' && !event.repeat) {
      event.preventDefault?.();
      this.actions.onTogglePause?.();
      return true;
    }

    if (!this.active) return false;

    if (PREVENT_DEFAULT_CODES.has(code)) {
      event.preventDefault?.();
    }

    if (!event.repeat) {
      if (code === 'KeyE') {
        this.actions.onShiftUp?.();
        return true;
      }
      if (code === 'KeyQ') {
        this.actions.onShiftDown?.();
        return true;
      }
      if (code === 'KeyN') {
        this.actions.onSelectNeutral?.();
        return true;
      }
      if (code === 'KeyX') {
        this.actions.onSelectReverse?.();
        return true;
      }
      if (code === 'KeyR') {
        this.actions.onReset?.();
        return true;
      }
      if (code === 'KeyI') {
        if (this.actions.onStartEngine) {
          this.actions.onStartEngine();
        } else {
          this.actions.onRestartEngine?.();
        }
        return true;
      }
      if (code === 'KeyK') {
        this.actions.onToggleIgnition?.();
        return true;
      }
      if (code === 'KeyO') {
        this.actions.onShutdownEngine?.();
        return true;
      }
      if (code === 'Digit0') {
        this.sink.selectGear(0);
        return true;
      }
      if (code === 'Digit1' || code === 'Digit2' || code === 'Digit3' || code === 'Digit4' || code === 'Digit5' || code === 'Digit6') {
        const gear = Number(code.charAt(5)) as GearIndex;
        this.sink.selectGear(gear);
        return true;
      }
      if (code === 'KeyC') {
        this.actions.onCycleCamera?.();
        return true;
      }
    }

    const tracked =
      code === 'KeyW' ||
      code === 'ArrowUp' ||
      code === 'KeyS' ||
      code === 'ArrowDown' ||
      code === 'KeyA' ||
      code === 'ArrowLeft' ||
      code === 'KeyD' ||
      code === 'ArrowRight' ||
      code === 'Space' ||
      code === 'ShiftLeft' ||
      code === 'ShiftRight';

    if (!tracked) return false;
    this.pressedCodes.add(code);
    this.recomputeAndDispatch();
    return true;
  }

  public handleKeyUp(event: KeyEventLike): boolean {
    if (this.disposed) return false;
    const code = event.code;
    if (PREVENT_DEFAULT_CODES.has(code) && this.active && !isEditableTarget(event.target)) {
      event.preventDefault?.();
    }
    const removed = this.pressedCodes.delete(code);
    if (removed) {
      this.recomputeAndDispatch();
    }
    return removed;
  }

  /**
   * Optional browser Gamepad API poller. Safe no-op in Node or when no gamepad exists.
   * Standard mapping: Axis 0 = Steering, RT(7) = Throttle, LT(6) = Brake, A(0)/B(1) = Handbrake.
   */
  public pollGamepad(gamepads?: readonly (Gamepad | null)[]): void {
    if (!this.active || this.disposed) return;
    const pads =
      gamepads ??
      (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function'
        ? navigator.getGamepads()
        : null);
    if (!pads) return;

    let pad: Gamepad | null = null;
    for (let i = 0; i < pads.length; i += 1) {
      const candidate = pads[i];
      if (candidate && candidate.connected) {
        pad = candidate;
        break;
      }
    }

    if (!pad) {
      if (
        this.gamepadState.throttle !== 0 ||
        this.gamepadState.brake !== 0 ||
        this.gamepadState.steering !== 0 ||
        this.gamepadState.handbrake !== 0
      ) {
        this.gamepadState = { throttle: 0, brake: 0, steering: 0, handbrake: 0, clutch: 0 };
        this.recomputeAndDispatch();
      }
      return;
    }

    const rawAxisX = pad.axes[0] ?? 0;
    const dz = this.gamepadDeadzone;
    let steer = 0;
    if (Math.abs(rawAxisX) > dz) {
      // Gamepad right is +1, ISO 8855 left is +1
      const scaled = (Math.abs(rawAxisX) - dz) / (1 - dz);
      steer = -Math.sign(rawAxisX) * clamp01(scaled);
    }

    const throttle = clamp01(pad.buttons[7]?.value ?? 0);
    const brake = clamp01(pad.buttons[6]?.value ?? 0);
    const handbrake = clamp01(Math.max(pad.buttons[0]?.value ?? 0, pad.buttons[1]?.value ?? 0));

    this.gamepadState = {
      throttle,
      brake,
      steering: steer,
      handbrake,
      clutch: 0,
    };
    this.recomputeAndDispatch();
  }

  /** Releases all held keys, touch controls, and gamepad values immediately to neutral zero. */
  public releaseAll(): void {
    this.pressedCodes.clear();
    this.touchState = { throttle: 0, brake: 0, steering: 0, handbrake: 0, clutch: 0 };
    this.gamepadState = { throttle: 0, brake: 0, steering: 0, handbrake: 0, clutch: 0 };
    this.recomputeAndDispatch(true);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.releaseAll();
    this.disposed = true;
    this.active = false;
  }

  private clampSensitivity(v: number): number {
    if (!Number.isFinite(v)) return 1.0;
    return Math.min(2.0, Math.max(0.25, v));
  }

  private recomputeAndDispatch(force = false): void {
    const p = this.pressedCodes;
    const kbThrottle = p.has('KeyW') || p.has('ArrowUp') ? 1 : 0;
    const kbBrake = p.has('KeyS') || p.has('ArrowDown') ? 1 : 0;
    const kbLeft = p.has('KeyA') || p.has('ArrowLeft') ? 1 : 0;
    const kbRight = p.has('KeyD') || p.has('ArrowRight') ? 1 : 0;
    const kbSteer = kbLeft - kbRight; // +1 = LEFT, -1 = RIGHT (ISO 8855)
    const kbHandbrake = p.has('Space') ? 1 : 0;
    const kbClutch = p.has('ShiftLeft') || p.has('ShiftRight') ? 1 : 0;

    // Priority: keyboard digital override > touch analogue > gamepad analogue
    const rawSteer =
      kbSteer !== 0
        ? kbSteer
        : Math.abs(this.touchState.steering) > 0.0005
          ? this.touchState.steering
          : this.gamepadState.steering;

    const scaledSteer = shapeSteeringInput({
      rawSteer,
      curve: this.steeringCurve,
      sensitivity: this.steeringSensitivity,
      maxSteeringAngleDeg: this.steeringMaxAngleDeg,
      speedSensitiveSteering: this.speedSensitiveSteering,
      steeringAssist: this.steeringAssist,
      vehicleSpeedMS: this.vehicleSpeedMS,
    });

    const next: DrivingControlState = {
      throttle: clamp01(Math.max(kbThrottle, this.touchState.throttle, this.gamepadState.throttle)),
      brake: clamp01(Math.max(kbBrake, this.touchState.brake, this.gamepadState.brake)),
      steering: scaledSteer,
      handbrake: clamp01(Math.max(kbHandbrake, this.touchState.handbrake, this.gamepadState.handbrake)),
      clutch: clamp01(Math.max(kbClutch, this.touchState.clutch, this.gamepadState.clutch)),
    };

    this.currentState = next;

    const eps = this.epsilon;
    const send = force || !this.hasSentOnce;
    const shouldSend = (nextVal: number, prevVal: number, signed = false): boolean => {
      if (send) return true;
      if (nextVal === 0 && prevVal !== 0) return true;
      if (nextVal === 1 && prevVal !== 1) return true;
      if (signed && nextVal === -1 && prevVal !== -1) return true;
      return Math.abs(nextVal - prevVal) > eps;
    };

    if (shouldSend(next.throttle, this.lastSent.throttle)) {
      this.lastSent.throttle = next.throttle;
      this.sink.setThrottle(next.throttle);
    }
    if (shouldSend(next.brake, this.lastSent.brake)) {
      this.lastSent.brake = next.brake;
      this.sink.setBrake(next.brake);
    }
    if (shouldSend(next.steering, this.lastSent.steering, true)) {
      this.lastSent.steering = next.steering;
      this.sink.setSteering(next.steering);
    }
    if (shouldSend(next.handbrake, this.lastSent.handbrake)) {
      this.lastSent.handbrake = next.handbrake;
      this.sink.setHandbrake(next.handbrake);
    }
    if (shouldSend(next.clutch, this.lastSent.clutch)) {
      this.lastSent.clutch = next.clutch;
      this.sink.setClutch(next.clutch);
    }
    this.hasSentOnce = true;
  }
}
