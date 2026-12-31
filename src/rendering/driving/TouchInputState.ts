export type TouchControlId =
  | 'throttle'
  | 'brake'
  | 'clutch'
  | 'handbrake'
  | 'wheel'
  | 'slider'
  | 'steerLeft'
  | 'steerRight';

export type PedalControlId = 'throttle' | 'brake' | 'clutch';

export interface ActivePointerEntry {
  pointerId: number;
  control: TouchControlId;
}

export interface TouchControlSnapshot {
  throttle: number;
  brake: number;
  clutch: number;
  handbrake: number;
  steering: number;
  steerLeftHeld: boolean;
  steerRightHeld: boolean;
  activePointers: ActivePointerEntry[];
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function clampSigned(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= -1) return -1;
  if (value >= 1) return 1;
  return value === 0 ? 0 : value;
}

/**
 * Maps a pointer Y coordinate inside a vertical pedal's travel rect to [0, 1].
 * Bottom of the pedal maps strictly to 0 (released); top maps strictly to 1 (full).
 * Formula: clamp((pedalBottomY - pointerY) / pedalHeight, 0, 1)
 */
export function computePedalTravel(
  pointerY: number,
  pedalTopY: number,
  pedalHeight: number,
): number {
  if (!Number.isFinite(pointerY) || !Number.isFinite(pedalTopY) || !Number.isFinite(pedalHeight)) {
    return 0;
  }
  if (pedalHeight <= 0) return 0;
  const pedalBottomY = pedalTopY + pedalHeight;
  const normalized = (pedalBottomY - pointerY) / pedalHeight;
  return clamp01(normalized);
}

/**
 * Maps a pointer X coordinate inside a horizontal steering slider to ISO 8855 steering [-1, +1].
 * Left edge = +1 (LEFT), center = 0, right edge = -1 (RIGHT).
 */
export function computeSliderSteer(
  pointerX: number,
  sliderLeftX: number,
  sliderWidth: number,
): number {
  if (!Number.isFinite(pointerX) || !Number.isFinite(sliderLeftX) || !Number.isFinite(sliderWidth)) {
    return 0;
  }
  if (sliderWidth <= 0) return 0;
  const norm = clamp01((pointerX - sliderLeftX) / sliderWidth);
  const steer = 1 - norm * 2;
  return clampSigned(steer);
}

/**
 * Computes continuous ISO 8855 steering [-1, +1] from a rotary wheel drag delta.
 * Counter-clockwise drag (negative angle delta on screen) steers LEFT (+1).
 */
export function computeWheelSteer(
  startAngleRad: number,
  currentAngleRad: number,
  baseSteer: number,
  maxLockRad = (120 * Math.PI) / 180,
): number {
  if (
    !Number.isFinite(startAngleRad) ||
    !Number.isFinite(currentAngleRad) ||
    !Number.isFinite(baseSteer) ||
    !Number.isFinite(maxLockRad) ||
    maxLockRad <= 0
  ) {
    return 0;
  }
  let delta = currentAngleRad - startAngleRad;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return clampSigned(baseSteer - delta / maxLockRad);
}

/**
 * Independent multi-touch pointer tracker guaranteeing strict pointerId isolation.
 *
 * Invariants:
 * - Each interactive control tracks its own pointerId independently.
 * - One pointerId cannot simultaneously own two controls.
 * - One control cannot be stolen or released by a different pointerId.
 * - pointerup, pointercancel, and lostpointercapture only reset the matching control.
 * - releaseAll() cleanly clears every pointer and resets all channels to neutral zero.
 */
export class MultiTouchControlTracker {
  private readonly controlToPointer = new Map<TouchControlId, number>();
  private readonly pointerToControl = new Map<number, TouchControlId>();

  private throttle = 0;
  private brake = 0;
  private clutch = 0;
  private handbrake = 0;
  private wheelSteer = 0;
  private sliderSteer = 0;
  private steerLeftHeld = false;
  private steerRightHeld = false;
  private decaySteer = 0;

  public begin(control: TouchControlId, pointerId: number, initialValue?: number): boolean {
    if (!Number.isFinite(pointerId)) return false;

    const existingOwner = this.controlToPointer.get(control);
    if (existingOwner !== undefined && existingOwner !== pointerId) {
      return false;
    }
    const existingControl = this.pointerToControl.get(pointerId);
    if (existingControl !== undefined && existingControl !== control) {
      return false;
    }

    this.controlToPointer.set(control, pointerId);
    this.pointerToControl.set(pointerId, control);

    switch (control) {
      case 'throttle':
        this.throttle = clamp01(initialValue ?? 0);
        break;
      case 'brake':
        this.brake = clamp01(initialValue ?? 0);
        break;
      case 'clutch':
        this.clutch = clamp01(initialValue ?? 0);
        break;
      case 'handbrake':
        this.handbrake = clamp01(initialValue ?? 1);
        break;
      case 'wheel':
        this.decaySteer = 0;
        if (initialValue !== undefined) {
          this.wheelSteer = clampSigned(initialValue);
        }
        break;
      case 'slider':
        this.decaySteer = 0;
        this.sliderSteer = clampSigned(initialValue ?? 0);
        break;
      case 'steerLeft':
        this.decaySteer = 0;
        this.steerLeftHeld = true;
        break;
      case 'steerRight':
        this.decaySteer = 0;
        this.steerRightHeld = true;
        break;
    }
    return true;
  }

  public update(control: TouchControlId, pointerId: number, value: number): boolean {
    if (!this.owns(control, pointerId)) return false;

    switch (control) {
      case 'throttle':
        this.throttle = clamp01(value);
        break;
      case 'brake':
        this.brake = clamp01(value);
        break;
      case 'clutch':
        this.clutch = clamp01(value);
        break;
      case 'handbrake':
        this.handbrake = clamp01(value);
        break;
      case 'wheel':
        this.wheelSteer = clampSigned(value);
        break;
      case 'slider':
        this.sliderSteer = clampSigned(value);
        break;
      case 'steerLeft':
        this.steerLeftHeld = value > 0;
        break;
      case 'steerRight':
        this.steerRightHeld = value > 0;
        break;
    }
    return true;
  }

  public end(control: TouchControlId, pointerId: number): boolean {
    if (!this.owns(control, pointerId)) return false;

    this.controlToPointer.delete(control);
    this.pointerToControl.delete(pointerId);

    switch (control) {
      case 'throttle':
        this.throttle = 0;
        break;
      case 'brake':
        this.brake = 0;
        break;
      case 'clutch':
        this.clutch = 0;
        break;
      case 'handbrake':
        this.handbrake = 0;
        break;
      case 'wheel':
        this.decaySteer = this.wheelSteer;
        this.wheelSteer = 0;
        break;
      case 'slider':
        this.decaySteer = this.sliderSteer;
        this.sliderSteer = 0;
        break;
      case 'steerLeft':
        this.steerLeftHeld = false;
        break;
      case 'steerRight':
        this.steerRightHeld = false;
        break;
    }
    return true;
  }

  public cancel(control: TouchControlId, pointerId: number): boolean {
    return this.end(control, pointerId);
  }

  public lostCapture(control: TouchControlId, pointerId: number): boolean {
    return this.end(control, pointerId);
  }

  public owns(control: TouchControlId, pointerId: number): boolean {
    return this.controlToPointer.get(control) === pointerId;
  }

  public getOwner(control: TouchControlId): number | null {
    return this.controlToPointer.get(control) ?? null;
  }

  public getControlForPointer(pointerId: number): TouchControlId | null {
    return this.pointerToControl.get(pointerId) ?? null;
  }

  public hasActiveSteeringPointer(): boolean {
    return (
      this.controlToPointer.has('wheel') ||
      this.controlToPointer.has('slider') ||
      this.controlToPointer.has('steerLeft') ||
      this.controlToPointer.has('steerRight')
    );
  }

  public getActiveCount(): number {
    return this.controlToPointer.size;
  }

  public setSteeringDecayValue(value: number): void {
    if (this.hasActiveSteeringPointer()) return;
    this.decaySteer = clampSigned(value);
  }

  public getSteering(): number {
    if (this.controlToPointer.has('wheel')) return this.wheelSteer;
    if (this.controlToPointer.has('slider')) return this.sliderSteer;
    if (this.steerLeftHeld || this.steerRightHeld) {
      return (this.steerLeftHeld ? 1 : 0) - (this.steerRightHeld ? 1 : 0);
    }
    return this.decaySteer;
  }

  public getValue(control: TouchControlId): number {
    switch (control) {
      case 'throttle':
        return this.throttle;
      case 'brake':
        return this.brake;
      case 'clutch':
        return this.clutch;
      case 'handbrake':
        return this.handbrake;
      case 'wheel':
        return this.controlToPointer.has('wheel') ? this.wheelSteer : this.decaySteer;
      case 'slider':
        return this.controlToPointer.has('slider') ? this.sliderSteer : this.decaySteer;
      case 'steerLeft':
        return this.steerLeftHeld ? 1 : 0;
      case 'steerRight':
        return this.steerRightHeld ? 1 : 0;
    }
  }

  public releaseAll(): void {
    this.controlToPointer.clear();
    this.pointerToControl.clear();
    this.throttle = 0;
    this.brake = 0;
    this.clutch = 0;
    this.handbrake = 0;
    this.wheelSteer = 0;
    this.sliderSteer = 0;
    this.steerLeftHeld = false;
    this.steerRightHeld = false;
    this.decaySteer = 0;
  }

  public getSnapshot(): TouchControlSnapshot {
    const activePointers: ActivePointerEntry[] = [];
    for (const [control, pointerId] of this.controlToPointer.entries()) {
      activePointers.push({ pointerId, control });
    }
    return {
      throttle: this.throttle,
      brake: this.brake,
      clutch: this.clutch,
      handbrake: this.handbrake,
      steering: this.getSteering(),
      steerLeftHeld: this.steerLeftHeld,
      steerRightHeld: this.steerRightHeld,
      activePointers,
    };
  }
}
