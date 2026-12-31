import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass, Minus, Plus } from 'lucide-react';
import type { DrivingControlSettings } from '../../data/settings';
import type { GearIndex, ShiftRejectionInfo } from '../../simulation/core/SimulationTypes';
import {
  MultiTouchControlTracker,
  computePedalTravel,
  computeSliderSteer,
  computeWheelSteer,
  type PedalControlId,
} from '../../rendering/driving/TouchInputState';
import {
  clampControlOffset,
  MAX_WHEEL_SIZE,
  MIN_WHEEL_SIZE,
  processTiltAngle,
  stepButtonSteering,
  stepReturnToCenter,
  type TiltProcessorState,
} from '../../rendering/driving/SteeringInputMath';

interface TouchDrivingControlsProps {
  settings: DrivingControlSettings;
  active: boolean;
  currentGear: GearIndex;
  maxForwardGear: number;
  actualSteer: number;
  actualThrottle: number;
  actualBrake: number;
  actualHandbrake: number;
  actualClutch: number;
  shiftRejection?: ShiftRejectionInfo | null;
  onSetSteering: (value: number) => void;
  onSetThrottle: (value: number) => void;
  onSetBrake: (value: number) => void;
  onSetHandbrake: (value: number) => void;
  onSetClutch: (value: number) => void;
  onSelectGear: (gear: GearIndex) => void;
  onShiftUp: () => void;
  onShiftDown: () => void;
  onSwitchSteeringMode?: (mode: DrivingControlSettings['steeringMode']) => void;
}

type TiltAvailability = 'unknown' | 'prompt' | 'active' | 'denied' | 'unsupported';

interface DeviceOrientationConstructorWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

function triggerHaptic(enabled: boolean, ms = 10): void {
  if (!enabled) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {
    // Ignore unsupported or blocked haptic calls
  }
}

function trySetPointerCapture(el: Element, pointerId: number): void {
  try {
    if (typeof el.setPointerCapture === 'function') {
      el.setPointerCapture(pointerId);
    }
  } catch {
    // Android WebView or synthetic events may throw NotFoundError / InvalidStateError
  }
}

function tryReleasePointerCapture(el: Element, pointerId: number): void {
  try {
    if (
      typeof el.hasPointerCapture === 'function' &&
      el.hasPointerCapture(pointerId) &&
      typeof el.releasePointerCapture === 'function'
    ) {
      el.releasePointerCapture(pointerId);
    }
  } catch {
    // Ignore release errors when browser already released the pointer
  }
}

function formatGearLabel(g: number): string {
  if (g < 0) return 'R';
  if (g === 0) return 'N';
  return String(g);
}

function readOrientationAngleDeg(e: DeviceOrientationEvent): number | null {
  const screenAngle =
    typeof window !== 'undefined'
      ? (window.screen?.orientation?.angle ??
          ((window as unknown as { orientation?: number }).orientation ?? 0))
      : 0;
  // In landscape (90/-90/270), steering roll corresponds to beta; in portrait, gamma.
  const normAngle = ((screenAngle % 360) + 360) % 360;
  if (normAngle === 90) {
    return typeof e.beta === 'number' && Number.isFinite(e.beta) ? e.beta : null;
  }
  if (normAngle === 270) {
    return typeof e.beta === 'number' && Number.isFinite(e.beta) ? -e.beta : null;
  }
  return typeof e.gamma === 'number' && Number.isFinite(e.gamma) ? e.gamma : null;
}

/**
 * Responsive multi-touch control dock mounted inside the parent DrivingHUD's
 * bottom flex region (never overlaps upper-left InstrumentCluster or top utility bar).
 *
 * Guarantees (Phase 4.2.1 + Phase 4.4.6):
 * - Independent pointerId tracking per control via MultiTouchControlTracker.
 * - Analogue rotary virtual wheel matched 1:1 to configured visual rotation range.
 * - Smooth exponential, non-overshooting return-to-centre on release.
 * - Smooth progressive ramp + return on Left/Right button steering (never instant lock).
 * - Optional gyroscope/tilt steering with permission flow, calibration, deadzone & low-pass filter.
 * - Persisted safe-clamped layout customization (wheel size, wheel/throttle/brake offsets).
 * - True progressive 0-100% analogue pedals: clamp((bottomY - pointerY) / height, 0, 1).
 * - touch-action: none + user-select: none scoped strictly to interactive control surfaces.
 * - Full pointer cleanup on pointerup, pointercancel, lostpointercapture, blur,
 *   visibilitychange, orientationchange, pause/disconnect, and unmount.
 */
export function TouchDrivingControls({
  settings,
  active,
  currentGear,
  maxForwardGear,
  actualSteer,
  actualThrottle,
  actualBrake,
  actualHandbrake,
  actualClutch,
  shiftRejection = null,
  onSetSteering,
  onSetThrottle,
  onSetBrake,
  onSetHandbrake,
  onSetClutch,
  onSelectGear,
  onShiftUp,
  onShiftDown,
  onSwitchSteeringMode,
}: TouchDrivingControlsProps) {
  const [wheelVisualSteer, setWheelVisualSteer] = useState(0);
  const [wheelPressed, setWheelPressed] = useState(false);
  const [leftBtnHeld, setLeftBtnHeld] = useState(false);
  const [rightBtnHeld, setRightBtnHeld] = useState(false);
  const [buttonVisualSteer, setButtonVisualSteer] = useState(0);
  const [sliderHeld, setSliderHeld] = useState(false);
  const [sliderValue, setSliderValue] = useState(0);
  const [tiltState, setTiltState] = useState<TiltAvailability>('unknown');
  const [tiltVisualSteer, setTiltVisualSteer] = useState(0);
  const [tiltCalibrated, setTiltCalibrated] = useState(false);
  const [throttleHeld, setThrottleHeld] = useState(false);
  const [brakeHeld, setBrakeHeld] = useState(false);
  const [clutchHeld, setClutchHeld] = useState(false);
  const [localThrottle, setLocalThrottle] = useState(0);
  const [localBrake, setLocalBrake] = useState(0);
  const [localClutch, setLocalClutch] = useState(0);
  const [hbLatched, setHbLatched] = useState(false);
  const [hbHeld, setHbHeld] = useState(false);

  const trackerRef = useRef<MultiTouchControlTracker>(new MultiTouchControlTracker());
  const steerValueRef = useRef(0);
  const wheelStartAngleRef = useRef(0);
  const wheelBaseSteerRef = useRef(0);
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const sliderRef = useRef<HTMLDivElement | null>(null);
  const throttleTrackRef = useRef<HTMLDivElement | null>(null);
  const brakeTrackRef = useRef<HTMLDivElement | null>(null);
  const clutchTrackRef = useRef<HTMLDivElement | null>(null);
  const returnRafRef = useRef<number | null>(null);
  const returnLastTsRef = useRef(0);
  const btnRafRef = useRef<number | null>(null);
  const btnLastTsRef = useRef(0);
  const tiltFilterRef = useRef<TiltProcessorState>({ filteredDeg: 0, initialized: false });
  const tiltNeutralDegRef = useRef(0);
  const tiltLastRawDegRef = useRef(0);
  const prevSteeringModeRef = useRef(settings.steeringMode);

  const callbacksRef = useRef({
    onSetSteering,
    onSetThrottle,
    onSetBrake,
    onSetHandbrake,
    onSetClutch,
    onSelectGear,
    onShiftUp,
    onShiftDown,
  });
  callbacksRef.current = {
    onSetSteering,
    onSetThrottle,
    onSetBrake,
    onSetHandbrake,
    onSetClutch,
    onSelectGear,
    onShiftUp,
    onShiftDown,
  };

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const activeRef = useRef(active);
  activeRef.current = active;

  const cancelReturnLoop = useCallback(() => {
    if (returnRafRef.current !== null) {
      cancelAnimationFrame(returnRafRef.current);
      returnRafRef.current = null;
    }
  }, []);

  const cancelButtonLoop = useCallback(() => {
    if (btnRafRef.current !== null) {
      cancelAnimationFrame(btnRafRef.current);
      btnRafRef.current = null;
    }
  }, []);

  const clearAllControls = useCallback(
    (notifyNeutral: boolean, resetLatch: boolean) => {
      const tracker = trackerRef.current;
      const hadActive =
        tracker.getActiveCount() > 0 ||
        returnRafRef.current !== null ||
        btnRafRef.current !== null;
      const hadThrottle = tracker.getValue('throttle') !== 0;
      const hadBrake = tracker.getValue('brake') !== 0;
      const hadClutch = tracker.getValue('clutch') !== 0;
      const hadHandbrake = tracker.getValue('handbrake') !== 0;
      const hadSteer = steerValueRef.current !== 0 || tracker.getSteering() !== 0;

      cancelReturnLoop();
      cancelButtonLoop();
      tracker.releaseAll();
      steerValueRef.current = 0;

      setWheelVisualSteer(0);
      setWheelPressed(false);
      setLeftBtnHeld(false);
      setRightBtnHeld(false);
      setButtonVisualSteer(0);
      setSliderHeld(false);
      setSliderValue(0);
      setTiltVisualSteer(0);
      setThrottleHeld(false);
      setBrakeHeld(false);
      setClutchHeld(false);
      setLocalThrottle(0);
      setLocalBrake(0);
      setLocalClutch(0);
      setHbHeld(false);
      if (resetLatch) {
        setHbLatched(false);
      }

      if (notifyNeutral && (hadActive || hadSteer)) {
        if (hadThrottle) callbacksRef.current.onSetThrottle(0);
        if (hadBrake) callbacksRef.current.onSetBrake(0);
        if (hadClutch) callbacksRef.current.onSetClutch(0);
        if (hadHandbrake || resetLatch) callbacksRef.current.onSetHandbrake(0);
        if (hadSteer) callbacksRef.current.onSetSteering(0);
      }
    },
    [cancelReturnLoop, cancelButtonLoop],
  );

  // Critically-damped exponential return-to-centre (zero overshoot, zero oscillation)
  const startReturnToCenter = useCallback(() => {
    cancelReturnLoop();
    const tracker = trackerRef.current;
    if (tracker.hasActiveSteeringPointer()) return;

    returnLastTsRef.current = performance.now();
    const step = (now: number) => {
      if (tracker.hasActiveSteeringPointer() || !activeRef.current) {
        returnRafRef.current = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - returnLastTsRef.current) / 1000));
      returnLastTsRef.current = now;
      const next = stepReturnToCenter(
        steerValueRef.current,
        settingsRef.current.steeringReturnSpeed,
        dt,
      );
      steerValueRef.current = next;
      tracker.setSteeringDecayValue(next);
      setWheelVisualSteer(next);
      setSliderValue(next);
      setButtonVisualSteer(next);
      callbacksRef.current.onSetSteering(next);

      if (next === 0) {
        returnRafRef.current = null;
        return;
      }
      returnRafRef.current = requestAnimationFrame(step);
    };
    returnRafRef.current = requestAnimationFrame(step);
  }, [cancelReturnLoop]);

  // Smooth progressive ramp loop for Left/Right button steering
  const ensureButtonSteeringLoop = useCallback(() => {
    if (btnRafRef.current !== null) return;
    btnLastTsRef.current = performance.now();
    const step = (now: number) => {
      if (!activeRef.current) {
        btnRafRef.current = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - btnLastTsRef.current) / 1000));
      btnLastTsRef.current = now;
      const snap = trackerRef.current.getSnapshot();
      const targetDir = (snap.steerLeftHeld ? 1 : 0) - (snap.steerRightHeld ? 1 : 0);
      const next = stepButtonSteering(
        steerValueRef.current,
        targetDir,
        3.4,
        settingsRef.current.steeringReturnSpeed,
        dt,
      );
      steerValueRef.current = next;
      trackerRef.current.setSteeringDecayValue(next);
      setButtonVisualSteer(next);
      callbacksRef.current.onSetSteering(next);

      if (targetDir === 0 && next === 0) {
        btnRafRef.current = null;
        return;
      }
      btnRafRef.current = requestAnimationFrame(step);
    };
    btnRafRef.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => {
    if (!active) {
      clearAllControls(false, true);
    }
  }, [active, clearAllControls]);

  // Clear steering when switching modes so stale angle never carries across modes
  useEffect(() => {
    if (prevSteeringModeRef.current === settings.steeringMode) return;
    prevSteeringModeRef.current = settings.steeringMode;
    cancelReturnLoop();
    cancelButtonLoop();
    steerValueRef.current = 0;
    trackerRef.current.setSteeringDecayValue(0);
    tiltFilterRef.current = { filteredDeg: 0, initialized: false };
    setWheelVisualSteer(0);
    setSliderValue(0);
    setButtonVisualSteer(0);
    setTiltVisualSteer(0);
    callbacksRef.current.onSetSteering(0);
  }, [settings.steeringMode, cancelReturnLoop, cancelButtonLoop]);

  useEffect(() => {
    const clearOnExit = () => clearAllControls(true, false);
    const clearOnVisibility = () => {
      if (document.hidden) clearAllControls(true, false);
    };
    window.addEventListener('blur', clearOnExit);
    window.addEventListener('orientationchange', clearOnExit);
    document.addEventListener('visibilitychange', clearOnVisibility);
    return () => {
      window.removeEventListener('blur', clearOnExit);
      window.removeEventListener('orientationchange', clearOnExit);
      document.removeEventListener('visibilitychange', clearOnVisibility);
      clearAllControls(true, true);
    };
  }, [clearAllControls]);

  // ---- Optional Tilt / Gyroscope Steering ----

  useEffect(() => {
    if (settings.steeringMode !== 'tilt') return;
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      setTiltState('unsupported');
      return;
    }
    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationConstructorWithPermission;
    if (typeof ctor.requestPermission === 'function') {
      setTiltState((prev) => (prev === 'active' || prev === 'denied' ? prev : 'prompt'));
    } else {
      setTiltState('active');
    }
  }, [settings.steeringMode]);

  useEffect(() => {
    if (settings.steeringMode !== 'tilt' || tiltState !== 'active' || !active) return;

    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (!activeRef.current) return;
      const rawDeg = readOrientationAngleDeg(e);
      if (rawDeg === null) return;
      tiltLastRawDegRef.current = rawDeg;
      if (!tiltFilterRef.current.initialized) {
        // Auto-seed neutral resting angle on first reading so holding phone comfortably doesn't yank wheel
        tiltNeutralDegRef.current = rawDeg;
        setTiltCalibrated(true);
      }
      const processed = processTiltAngle(rawDeg, tiltFilterRef.current, {
        neutralDeg: tiltNeutralDegRef.current,
        deadzoneDeg: settingsRef.current.tiltDeadzoneDeg,
        sensitivity: settingsRef.current.tiltSensitivity,
      });
      tiltFilterRef.current = processed.state;
      steerValueRef.current = processed.steer;
      setTiltVisualSteer(processed.steer);
      callbacksRef.current.onSetSteering(processed.steer);
    };

    window.addEventListener('deviceorientation', handleOrientation, true);
    return () => {
      window.removeEventListener('deviceorientation', handleOrientation, true);
    };
  }, [settings.steeringMode, tiltState, active]);

  const handleRequestTiltPermission = async () => {
    try {
      const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationConstructorWithPermission;
      if (typeof ctor.requestPermission === 'function') {
        const res = await ctor.requestPermission();
        setTiltState(res === 'granted' ? 'active' : 'denied');
      } else {
        setTiltState('active');
      }
    } catch {
      setTiltState('denied');
    }
  };

  const handleCalibrateTilt = () => {
    tiltNeutralDegRef.current = tiltLastRawDegRef.current;
    tiltFilterRef.current = { filteredDeg: tiltLastRawDegRef.current, initialized: true };
    steerValueRef.current = 0;
    setTiltVisualSteer(0);
    setTiltCalibrated(true);
    callbacksRef.current.onSetSteering(0);
    triggerHaptic(settingsRef.current.vibrationEnabled, 12);
  };

  // ---- Rotary Steering Wheel ----

  const readWheelAngle = (clientX: number, clientY: number): number | null => {
    const el = wheelRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    // Avoid wild angle jumps when dragging directly across the exact center hub
    if (Math.hypot(dx, dy) < 10) return null;
    return Math.atan2(dy, dx);
  };

  const handleWheelDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activeRef.current) return;
    const tracker = trackerRef.current;
    if (!tracker.begin('wheel', e.pointerId, steerValueRef.current)) return;
    e.preventDefault();
    trySetPointerCapture(e.currentTarget, e.pointerId);
    cancelReturnLoop();
    const angle = readWheelAngle(e.clientX, e.clientY);
    wheelStartAngleRef.current = angle ?? 0;
    wheelBaseSteerRef.current = steerValueRef.current;
    setWheelVisualSteer(steerValueRef.current);
    setWheelPressed(true);
    triggerHaptic(settingsRef.current.vibrationEnabled, 8);
  };

  const handleWheelMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const tracker = trackerRef.current;
    if (!tracker.owns('wheel', e.pointerId)) return;
    e.preventDefault();
    const angle = readWheelAngle(e.clientX, e.clientY);
    if (angle === null) return;
    const maxLockRad = Math.min(
      Math.PI * 1.15,
      Math.max(Math.PI * 0.5, (settingsRef.current.wheelRotationDeg * Math.PI) / 180),
    );
    // Incremental delta update so drags past ±180° never wrap backwards
    const next = computeWheelSteer(
      wheelStartAngleRef.current,
      angle,
      wheelBaseSteerRef.current,
      maxLockRad,
    );
    wheelStartAngleRef.current = angle;
    wheelBaseSteerRef.current = next;
    if (!tracker.update('wheel', e.pointerId, next)) return;
    steerValueRef.current = next;
    setWheelVisualSteer(next);
    callbacksRef.current.onSetSteering(next);
  };

  const handleWheelEnd = (e: React.PointerEvent<HTMLDivElement>, releaseCapture: boolean) => {
    const tracker = trackerRef.current;
    if (!tracker.end('wheel', e.pointerId)) return;
    if (releaseCapture) {
      e.preventDefault();
      tryReleasePointerCapture(e.currentTarget, e.pointerId);
    }
    setWheelPressed(false);
    startReturnToCenter();
  };

  // ---- Independent Left / Right Steering Buttons (smooth ramp, never instant lock) ----

  const syncButtonHoldVisuals = () => {
    const snap = trackerRef.current.getSnapshot();
    setLeftBtnHeld(snap.steerLeftHeld);
    setRightBtnHeld(snap.steerRightHeld);
    ensureButtonSteeringLoop();
  };

  const makeSteerButtonHandlers = (control: 'steerLeft' | 'steerRight') => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!activeRef.current) return;
      if (!trackerRef.current.begin(control, e.pointerId, 1)) return;
      e.preventDefault();
      trySetPointerCapture(e.currentTarget, e.pointerId);
      cancelReturnLoop();
      syncButtonHoldVisuals();
      triggerHaptic(settingsRef.current.vibrationEnabled, 8);
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!trackerRef.current.end(control, e.pointerId)) return;
      e.preventDefault();
      tryReleasePointerCapture(e.currentTarget, e.pointerId);
      syncButtonHoldVisuals();
    },
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!trackerRef.current.cancel(control, e.pointerId)) return;
      tryReleasePointerCapture(e.currentTarget, e.pointerId);
      syncButtonHoldVisuals();
    },
    onLostPointerCapture: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!trackerRef.current.lostCapture(control, e.pointerId)) return;
      syncButtonHoldVisuals();
    },
  });

  const steerLeftHandlers = makeSteerButtonHandlers('steerLeft');
  const steerRightHandlers = makeSteerButtonHandlers('steerRight');

  // ---- Horizontal Steering Slider ----

  const updateSliderFromPointer = (pointerId: number, clientX: number) => {
    const el = sliderRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const val = computeSliderSteer(clientX, rect.left, rect.width);
    if (!trackerRef.current.update('slider', pointerId, val)) return;
    steerValueRef.current = val;
    setSliderValue(val);
    callbacksRef.current.onSetSteering(val);
  };

  const handleSliderDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activeRef.current) return;
    const el = sliderRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const val = computeSliderSteer(e.clientX, rect.left, rect.width);
    if (!trackerRef.current.begin('slider', e.pointerId, val)) return;
    e.preventDefault();
    trySetPointerCapture(e.currentTarget, e.pointerId);
    cancelReturnLoop();
    steerValueRef.current = val;
    setSliderHeld(true);
    setSliderValue(val);
    callbacksRef.current.onSetSteering(val);
    triggerHaptic(settingsRef.current.vibrationEnabled, 8);
  };

  const handleSliderMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!trackerRef.current.owns('slider', e.pointerId)) return;
    e.preventDefault();
    updateSliderFromPointer(e.pointerId, e.clientX);
  };

  const handleSliderEnd = (e: React.PointerEvent<HTMLDivElement>, releaseCapture: boolean) => {
    if (!trackerRef.current.end('slider', e.pointerId)) return;
    if (releaseCapture) {
      e.preventDefault();
      tryReleasePointerCapture(e.currentTarget, e.pointerId);
    }
    setSliderHeld(false);
    startReturnToCenter();
  };

  // ---- Progressive Analogue Pedals (Throttle, Brake, Clutch) ----

  const makePedalHandlers = (
    control: PedalControlId,
    trackRef: React.MutableRefObject<HTMLDivElement | null>,
    setHeld: (held: boolean) => void,
    setLocalValue: (value: number) => void,
    dispatch: (value: number) => void,
  ) => {
    const readTravel = (clientY: number, fallbackEl: HTMLElement): number => {
      const targetEl = trackRef.current ?? fallbackEl;
      const rect = targetEl.getBoundingClientRect();
      return computePedalTravel(clientY, rect.top, rect.height);
    };

    const releasePedal = (
      e: React.PointerEvent<HTMLDivElement>,
      kind: 'end' | 'cancel' | 'lostCapture',
    ) => {
      const tracker = trackerRef.current;
      const released =
        kind === 'end'
          ? tracker.end(control, e.pointerId)
          : kind === 'cancel'
            ? tracker.cancel(control, e.pointerId)
            : tracker.lostCapture(control, e.pointerId);
      if (!released) return;
      if (kind !== 'lostCapture') {
        if (kind === 'end') e.preventDefault();
        tryReleasePointerCapture(e.currentTarget, e.pointerId);
      }
      setHeld(false);
      setLocalValue(0);
      dispatch(0);
    };

    return {
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
        if (!activeRef.current) return;
        const initialValue = readTravel(e.clientY, e.currentTarget);
        if (!trackerRef.current.begin(control, e.pointerId, initialValue)) return;
        e.preventDefault();
        trySetPointerCapture(e.currentTarget, e.pointerId);
        setHeld(true);
        setLocalValue(initialValue);
        dispatch(initialValue);
        triggerHaptic(settingsRef.current.vibrationEnabled, 8);
      },
      onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
        if (!trackerRef.current.owns(control, e.pointerId)) return;
        e.preventDefault();
        const value = readTravel(e.clientY, e.currentTarget);
        if (!trackerRef.current.update(control, e.pointerId, value)) return;
        setLocalValue(value);
        dispatch(value);
      },
      onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => releasePedal(e, 'end'),
      onPointerCancel: (e: React.PointerEvent<HTMLDivElement>) => releasePedal(e, 'cancel'),
      onLostPointerCapture: (e: React.PointerEvent<HTMLDivElement>) => releasePedal(e, 'lostCapture'),
    };
  };

  const throttleHandlers = makePedalHandlers(
    'throttle',
    throttleTrackRef,
    setThrottleHeld,
    setLocalThrottle,
    (v) => callbacksRef.current.onSetThrottle(v),
  );
  const brakeHandlers = makePedalHandlers(
    'brake',
    brakeTrackRef,
    setBrakeHeld,
    setLocalBrake,
    (v) => callbacksRef.current.onSetBrake(v),
  );
  const clutchHandlers = makePedalHandlers(
    'clutch',
    clutchTrackRef,
    setClutchHeld,
    setLocalClutch,
    (v) => callbacksRef.current.onSetClutch(v),
  );

  // ---- Handbrake (Hold or Toggle, pointer-isolated) ----

  const handleHandbrakeDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!activeRef.current) return;
    e.preventDefault();
    if (settingsRef.current.handbrakeMode === 'toggle') {
      const next = !hbLatched;
      setHbLatched(next);
      callbacksRef.current.onSetHandbrake(next ? 1 : 0);
      triggerHaptic(settingsRef.current.vibrationEnabled, 14);
      return;
    }
    if (!trackerRef.current.begin('handbrake', e.pointerId, 1)) return;
    trySetPointerCapture(e.currentTarget, e.pointerId);
    setHbHeld(true);
    callbacksRef.current.onSetHandbrake(1);
    triggerHaptic(settingsRef.current.vibrationEnabled, 14);
  };

  const handleHandbrakeRelease = (
    e: React.PointerEvent<HTMLButtonElement>,
    kind: 'end' | 'cancel' | 'lostCapture',
  ) => {
    if (settingsRef.current.handbrakeMode === 'toggle') return;
    const tracker = trackerRef.current;
    const released =
      kind === 'end'
        ? tracker.end('handbrake', e.pointerId)
        : kind === 'cancel'
          ? tracker.cancel('handbrake', e.pointerId)
          : tracker.lostCapture('handbrake', e.pointerId);
    if (!released) return;
    if (kind !== 'lostCapture') {
      tryReleasePointerCapture(e.currentTarget, e.pointerId);
    }
    setHbHeld(false);
    callbacksRef.current.onSetHandbrake(0);
  };

  // ---- Non-Interfering Gear Selector (instant pointerdown during multitouch holds) ----

  const triggerGearAction = (action: () => void, hapticMs: number) => {
    if (!activeRef.current) return;
    action();
    triggerHaptic(settingsRef.current.vibrationEnabled, hapticMs);
  };

  const makeInstantButtonHandlers = (action: () => void, hapticMs: number) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!activeRef.current) return;
      e.preventDefault();
      triggerGearAction(action, hapticMs);
    },
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
      if (e.detail !== 0) return;
      triggerGearAction(action, hapticMs);
    },
  });

  // ---- Derived Display Values & Safe Layout Offsets ----

  const scale = Math.min(1.15, Math.max(0.8, settings.pedalScale));
  const opacity = settings.pedalOpacity;
  const compact = settings.controlLayout === 'compact';
  const handbrakeActive = settings.handbrakeMode === 'toggle' ? hbLatched : hbHeld;
  const wheelSize = Math.min(MAX_WHEEL_SIZE, Math.max(MIN_WHEEL_SIZE, settings.wheelSize ?? 1.0));
  const wheelOffset = clampControlOffset(settings.wheelOffsetX ?? 0, settings.wheelOffsetY ?? 0);
  const throttleOffset = clampControlOffset(settings.throttleOffsetX ?? 0, settings.throttleOffsetY ?? 0);
  const brakeOffset = clampControlOffset(settings.brakeOffsetX ?? 0, settings.brakeOffsetY ?? 0);

  const displayWheelSteer =
    wheelPressed || returnRafRef.current !== null ? wheelVisualSteer : actualSteer;
  const displaySliderSteer =
    sliderHeld || returnRafRef.current !== null ? sliderValue : actualSteer;
  const displayButtonSteer =
    leftBtnHeld || rightBtnHeld || btnRafRef.current !== null ? buttonVisualSteer : actualSteer;
  const displayThrottle = throttleHeld ? localThrottle : actualThrottle;
  const displayBrake = brakeHeld ? localBrake : actualBrake;
  const displayClutch = clutchHeld ? localClutch : actualClutch;
  const forwardGears = Array.from({ length: Math.max(1, maxForwardGear) }, (_, i) => i + 1);

  const wheelRotationDeg = displayWheelSteer * -(settings.wheelRotationDeg ?? 180);
  const wheelArcRadius = 74;
  const wheelArcCircumference = 2 * Math.PI * wheelArcRadius;
  const wheelArcFrac = Math.min(0.45, Math.abs(displayWheelSteer) * 0.45);
  const wheelArcOffset = wheelArcCircumference * (1 - wheelArcFrac);

  const secondaryControls = (
    <div className="flex items-stretch gap-1.5">
      <div
        role="slider"
        aria-label="Clutch pedal"
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={Number(displayClutch.toFixed(2))}
        {...clutchHandlers}
        className={`relative overflow-hidden border backdrop-blur-sm touch-none select-none cursor-pointer flex flex-col justify-between p-1 ${
          compact
            ? 'h-12 w-12 landscape:h-14 landscape:w-12'
            : 'h-14 w-[3.25rem] sm:h-16 sm:w-14 landscape:h-14 landscape:w-[3.25rem]'
        } ${
          shiftRejection?.reason === 'CLUTCH_NOT_DISENGAGED'
            ? 'border-amber-400 bg-amber-500/20 ring-1 ring-amber-400/70'
            : clutchHeld || displayClutch > 0.02
              ? 'border-sky-300/80 bg-[#0d1218]/92'
              : 'border-white/15 bg-[#0b0e12]/80'
        }`}
      >
        <div
          ref={clutchTrackRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
        >
          <div
            className="absolute inset-x-0 bottom-0 bg-sky-400/32"
            style={{ height: `${(displayClutch * 100).toFixed(1)}%` }}
          />
          <div className="absolute inset-x-0 bottom-1/2 h-px bg-white/10" />
        </div>
        <span className="relative text-[8.5px] font-semibold uppercase tracking-[0.12em] text-zinc-200 text-center">
          CLT
        </span>
        <span className="relative text-[9px] tabular-nums text-zinc-300 text-center">
          {Math.round(displayClutch * 100)}%
        </span>
      </div>

      <button
        type="button"
        aria-label="Handbrake"
        aria-pressed={handbrakeActive}
        onPointerDown={handleHandbrakeDown}
        onPointerUp={(e) => handleHandbrakeRelease(e, 'end')}
        onPointerCancel={(e) => handleHandbrakeRelease(e, 'cancel')}
        onLostPointerCapture={(e) => handleHandbrakeRelease(e, 'lostCapture')}
        className={`border backdrop-blur-sm touch-none select-none cursor-pointer flex flex-col items-center justify-center px-1.5 transition-colors ${
          compact
            ? 'h-12 w-[3.25rem] landscape:h-14 landscape:w-[3.25rem]'
            : 'h-14 w-14 sm:h-16 sm:w-16 landscape:h-14 landscape:w-14'
        } ${
          handbrakeActive || actualHandbrake > 0.05
            ? 'border-amber-400 bg-amber-500/28 text-amber-200'
            : 'border-white/15 bg-[#0b0e12]/80 text-zinc-200'
        }`}
      >
        <span className="text-xs font-bold tracking-wider">P</span>
        <span className="mt-0.5 text-[7.5px] uppercase tracking-[0.1em]">
          {settings.handbrakeMode === 'toggle' && hbLatched ? 'LOCK' : 'HBRK'}
        </span>
      </button>
    </div>
  );

  const steeringControl = (
    <div
      style={{
        transform: `translate3d(${wheelOffset.x}px, ${wheelOffset.y}px, 0)`,
      }}
    >
      {settings.steeringMode === 'wheel' && (
        <div
          ref={wheelRef}
          role="slider"
          aria-label="Steering wheel"
          aria-valuemin={-1}
          aria-valuemax={1}
          aria-valuenow={Number(displayWheelSteer.toFixed(2))}
          onPointerDown={handleWheelDown}
          onPointerMove={handleWheelMove}
          onPointerUp={(e) => handleWheelEnd(e, true)}
          onPointerCancel={(e) => handleWheelEnd(e, true)}
          onLostPointerCapture={(e) => handleWheelEnd(e, false)}
          className={`relative flex shrink-0 items-center justify-center touch-none select-none cursor-grab active:cursor-grabbing ${
            compact
              ? 'h-[6.75rem] w-[6.75rem] sm:h-[7.75rem] sm:w-[7.75rem]'
              : 'h-[7.75rem] w-[7.75rem] sm:h-[9.25rem] sm:w-[9.25rem] landscape:h-[7.25rem] landscape:w-[7.25rem]'
          }`}
          style={{
            transform: `scale(${wheelSize})`,
            transformOrigin: settings.leftHandedLayout ? 'bottom right' : 'bottom left',
          }}
        >
          {/* Subtle Stationary Outer Lock Telemetry Ring */}
          <svg
            viewBox="0 0 160 160"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            <circle
              cx="80"
              cy="80"
              r={wheelArcRadius}
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="1.5"
            />
            <line x1="80" y1="2" x2="80" y2="9" stroke="rgba(245,158,11,0.75)" strokeWidth="2" />
            {Math.abs(displayWheelSteer) > 0.01 && (
              <circle
                cx="80"
                cy="80"
                r={wheelArcRadius}
                fill="none"
                stroke={wheelPressed ? '#f59e0b' : 'rgba(245,158,11,0.65)'}
                strokeWidth="2.2"
                strokeDasharray={wheelArcCircumference}
                strokeDashoffset={wheelArcOffset}
                strokeLinecap="round"
                transform={`rotate(-90 80 80) ${displayWheelSteer > 0 ? 'scale(-1, 1) translate(-160, 0)' : ''}`}
              />
            )}
          </svg>

          {/* Rotating Sculpted Motorsport Steering Wheel */}
          <svg
            viewBox="0 0 160 160"
            aria-hidden="true"
            className="pointer-events-none h-full w-full drop-shadow-[0_10px_22px_rgba(0,0,0,0.72)]"
            style={{
              transform: `rotate(${wheelRotationDeg.toFixed(2)}deg)`,
              willChange: 'transform',
            }}
          >
            <defs>
              <linearGradient id="kxRimGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#353b44" />
                <stop offset="35%" stopColor="#1c2026" />
                <stop offset="70%" stopColor="#121519" />
                <stop offset="100%" stopColor="#2c323b" />
              </linearGradient>
              <linearGradient id="kxRimSpec" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="rgba(255,255,255,0.38)" />
                <stop offset="50%" stopColor="rgba(255,255,255,0.06)" />
                <stop offset="100%" stopColor="rgba(0,0,0,0.45)" />
              </linearGradient>
              <linearGradient id="kxAlloyGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#7a8492" />
                <stop offset="48%" stopColor="#464e59" />
                <stop offset="100%" stopColor="#272c34" />
              </linearGradient>
              <radialGradient id="kxHubGrad" cx="42%" cy="34%" r="68%">
                <stop offset="0%" stopColor="#2d333c" />
                <stop offset="60%" stopColor="#14171c" />
                <stop offset="100%" stopColor="#090b0d" />
              </radialGradient>
              <radialGradient id="kxCenterPlate" cx="40%" cy="30%" r="72%">
                <stop offset="0%" stopColor="#3a414c" />
                <stop offset="100%" stopColor="#111418" />
              </radialGradient>
            </defs>

            {/* Inner Soft Backdrop Shadow */}
            <circle cx="80" cy="80" r="62" fill="rgba(8,10,12,0.22)" />

            {/* Sculpted Outer Leather Rim */}
            <circle
              cx="80"
              cy="80"
              r="61"
              fill="none"
              stroke="url(#kxRimGrad)"
              strokeWidth="15"
            />
            {/* Rim Specular Bevel Highlight */}
            <circle
              cx="80"
              cy="80"
              r="61"
              fill="none"
              stroke="url(#kxRimSpec)"
              strokeWidth="12.5"
            />
            {/* Inner Rim Seam Groove */}
            <circle
              cx="80"
              cy="80"
              r="54.2"
              fill="none"
              stroke="rgba(0,0,0,0.65)"
              strokeWidth="1.2"
            />
            {/* Subtle Outer Grip Edge */}
            <circle
              cx="80"
              cy="80"
              r="68"
              fill="none"
              stroke={wheelPressed ? 'rgba(245,158,11,0.72)' : 'rgba(255,255,255,0.16)'}
              strokeWidth={wheelPressed ? '1.8' : '1.1'}
            />

            {/* Contoured 9-and-3 Thumb Grip Wraps (subtle matte texture bands) */}
            <path
              d="M 19.8 68 A 61 61 0 0 0 19.8 92"
              fill="none"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="13.5"
              strokeDasharray="2 3"
            />
            <path
              d="M 140.2 68 A 61 61 0 0 1 140.2 92"
              fill="none"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="13.5"
              strokeDasharray="2 3"
            />

            {/* Sculpted Brushed Alloy 3-Spoke Frame */}
            {/* Left Spoke */}
            <path
              d="M 21 71 L 60 73 L 59 88 L 23 89 C 20 84 20 76 21 71 Z"
              fill="url(#kxAlloyGrad)"
              stroke="rgba(255,255,255,0.16)"
              strokeWidth="0.9"
            />
            <path d="M 27 77 L 52 77.8 L 52 82.8 L 28 83 Z" fill="rgba(10,12,15,0.62)" />
            {/* Right Spoke */}
            <path
              d="M 139 71 L 100 73 L 101 88 L 137 89 C 140 84 140 76 139 71 Z"
              fill="url(#kxAlloyGrad)"
              stroke="rgba(255,255,255,0.16)"
              strokeWidth="0.9"
            />
            <path d="M 133 77 L 108 77.8 L 108 82.8 L 132 83 Z" fill="rgba(10,12,15,0.62)" />
            {/* Lower Twin-Split Motorsport Spoke */}
            <path
              d="M 68 96 L 92 96 L 97 139 C 86 142 74 142 63 139 Z"
              fill="url(#kxAlloyGrad)"
              stroke="rgba(255,255,255,0.16)"
              strokeWidth="0.9"
            />
            <path d="M 75 103 L 85 103 L 87 132 L 73 132 Z" fill="rgba(10,12,15,0.72)" />

            {/* Top Center Motorsport Alignment Marker (12 o'clock) */}
            <rect
              x="76"
              y="10.5"
              width="8"
              height="16.5"
              rx="1.2"
              fill="#f59e0b"
              stroke="rgba(15,18,22,0.85)"
              strokeWidth="1"
            />
            <line x1="80" y1="12" x2="80" y2="25.5" stroke="rgba(255,244,214,0.65)" strokeWidth="1" />

            {/* Machined Center Airbag Hub */}
            <circle
              cx="80"
              cy="80"
              r="24.5"
              fill="url(#kxHubGrad)"
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1.4"
            />
            <circle
              cx="80"
              cy="80"
              r="18"
              fill="url(#kxCenterPlate)"
              stroke={wheelPressed ? 'rgba(245,158,11,0.8)' : 'rgba(255,255,255,0.16)'}
              strokeWidth="1.2"
            />

            {/* Subtle Hex Bolts */}
            <circle cx="80" cy="65.5" r="1.2" fill="#6b7280" />
            <circle cx="67" cy="87.5" r="1.2" fill="#6b7280" />
            <circle cx="93" cy="87.5" r="1.2" fill="#6b7280" />

            {/* KX Center Emblem */}
            <text
              x="80"
              y="84"
              textAnchor="middle"
              fill="#f3f4f6"
              fontSize="11.5"
              fontWeight="700"
              letterSpacing="2.2"
              fontFamily="'Space Grotesk', system-ui, sans-serif"
            >
              KX
            </text>
          </svg>
        </div>
      )}

      {settings.steeringMode === 'buttons' && (
        <div className="flex shrink-0 flex-col gap-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Steer left"
              {...steerLeftHandlers}
              className={`relative overflow-hidden flex items-center justify-center border backdrop-blur-sm touch-none select-none cursor-pointer transition-colors ${
                compact
                  ? 'h-14 w-14 sm:h-[4.25rem] sm:w-[4.25rem]'
                  : 'h-16 w-16 sm:h-[4.75rem] sm:w-[4.75rem] landscape:h-16 landscape:w-16'
              } ${
                leftBtnHeld
                  ? 'border-amber-400/90 bg-amber-500/22 text-white'
                  : 'border-white/16 bg-[#0b0e12]/84 text-zinc-200'
              }`}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 bg-amber-400/24"
                style={{
                  width: `${displayButtonSteer > 0 ? (displayButtonSteer * 100).toFixed(0) : 0}%`,
                }}
              />
              <ChevronLeft className="relative h-8 w-8 pointer-events-none" />
            </button>
            <button
              type="button"
              aria-label="Steer right"
              {...steerRightHandlers}
              className={`relative overflow-hidden flex items-center justify-center border backdrop-blur-sm touch-none select-none cursor-pointer transition-colors ${
                compact
                  ? 'h-14 w-14 sm:h-[4.25rem] sm:w-[4.25rem]'
                  : 'h-16 w-16 sm:h-[4.75rem] sm:w-[4.75rem] landscape:h-16 landscape:w-16'
              } ${
                rightBtnHeld
                  ? 'border-amber-400/90 bg-amber-500/22 text-white'
                  : 'border-white/16 bg-[#0b0e12]/84 text-zinc-200'
              }`}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 bg-amber-400/24"
                style={{
                  width: `${displayButtonSteer < 0 ? (Math.abs(displayButtonSteer) * 100).toFixed(0) : 0}%`,
                }}
              />
              <ChevronRight className="relative h-8 w-8 pointer-events-none" />
            </button>
          </div>
          {/* Live centre-referenced ramp indicator */}
          <div className="relative h-1 w-full bg-[#15181d] overflow-hidden" aria-hidden="true">
            <div className="absolute left-1/2 top-0 h-full w-px bg-white/30" />
            <div
              className="absolute top-0 h-full bg-amber-400"
              style={{
                left: displayButtonSteer >= 0 ? `${(50 - displayButtonSteer * 50).toFixed(1)}%` : '50%',
                width: `${(Math.abs(displayButtonSteer) * 50).toFixed(1)}%`,
              }}
            />
          </div>
        </div>
      )}

      {settings.steeringMode === 'slider' && (
        <div
          ref={sliderRef}
          role="slider"
          aria-label="Steering slider"
          aria-valuemin={-1}
          aria-valuemax={1}
          aria-valuenow={Number(displaySliderSteer.toFixed(2))}
          onPointerDown={handleSliderDown}
          onPointerMove={handleSliderMove}
          onPointerUp={(e) => handleSliderEnd(e, true)}
          onPointerCancel={(e) => handleSliderEnd(e, true)}
          onLostPointerCapture={(e) => handleSliderEnd(e, false)}
          className="relative h-12 w-36 sm:w-48 landscape:w-44 border border-white/18 bg-[#0b0e12]/84 backdrop-blur-sm touch-none select-none cursor-ew-resize overflow-hidden"
        >
          <div className="pointer-events-none absolute inset-y-2 left-1/2 w-px bg-white/25" />
          <div
            className="pointer-events-none absolute inset-y-0 bg-amber-400/20"
            style={{
              left: displaySliderSteer >= 0 ? `${((1 - displaySliderSteer) * 50).toFixed(1)}%` : '50%',
              width: `${(Math.abs(displaySliderSteer) * 50).toFixed(1)}%`,
            }}
          />
          <div className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[9px] font-semibold tracking-[0.14em] text-zinc-400">
            L
          </div>
          <div className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[9px] font-semibold tracking-[0.14em] text-zinc-400">
            R
          </div>
          <div
            className={`pointer-events-none absolute top-1 bottom-1 w-8 -translate-x-1/2 border ${
              sliderHeld
                ? 'border-amber-400/90 bg-amber-500/28'
                : 'border-zinc-200/70 bg-zinc-200/22'
            }`}
            style={{ left: `${((1 - displaySliderSteer) * 50).toFixed(1)}%` }}
          />
        </div>
      )}

      {settings.steeringMode === 'tilt' && (
        <div className="flex w-[10.5rem] sm:w-[12rem] flex-col gap-1.5 border border-white/16 bg-[#0b0e12]/86 p-2 backdrop-blur-sm">
          <div className="flex items-center justify-between text-[9px] font-semibold uppercase tracking-[0.12em]">
            <span className="inline-flex items-center gap-1 text-zinc-200">
              <Compass className="h-3 w-3 text-amber-400" />
              Tilt Steer
            </span>
            <span className="tabular-nums text-zinc-400">
              {tiltState === 'active'
                ? `${Math.round(tiltVisualSteer * 100)}%`
                : tiltState === 'unsupported'
                  ? 'N/A'
                  : tiltState === 'denied'
                    ? 'Denied'
                    : 'Ready'}
            </span>
          </div>

          {tiltState === 'active' ? (
            <>
              <div className="relative h-2 w-full bg-[#15191f] overflow-hidden" aria-hidden="true">
                <div className="absolute inset-y-0 left-1/2 w-px bg-white/30" />
                <div
                  className="absolute inset-y-0 bg-amber-400"
                  style={{
                    left: tiltVisualSteer >= 0 ? `${(50 - tiltVisualSteer * 50).toFixed(1)}%` : '50%',
                    width: `${(Math.abs(tiltVisualSteer) * 50).toFixed(1)}%`,
                  }}
                />
              </div>
              <button
                type="button"
                onClick={handleCalibrateTilt}
                className="min-h-[44px] border border-white/16 bg-white/6 px-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-zinc-100 hover:border-amber-400/70 cursor-pointer"
              >
                {tiltCalibrated ? 'Recenter Zero' : 'Calibrate Zero'}
              </button>
            </>
          ) : tiltState === 'prompt' ? (
            <button
              type="button"
              onClick={() => {
                void handleRequestTiltPermission();
              }}
              className="min-h-[44px] border border-amber-400/75 bg-amber-500/20 px-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-amber-100 cursor-pointer"
            >
              Enable Motion
            </button>
          ) : (
            <div className="space-y-1.5">
              <div className="text-[9.5px] leading-snug text-zinc-400">
                {tiltState === 'denied'
                  ? 'Motion permission denied.'
                  : 'Device tilt sensor unavailable.'}
              </div>
              {onSwitchSteeringMode && (
                <button
                  type="button"
                  onClick={() => onSwitchSteeringMode('wheel')}
                  className="min-h-[44px] w-full border border-white/18 bg-white/8 text-[10px] font-semibold uppercase tracking-[0.1em] text-zinc-100 cursor-pointer"
                >
                  Use Wheel
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const leftCluster = (
    <div
      className={`pointer-events-auto flex flex-col gap-1.5 landscape:flex-row-reverse landscape:items-end select-none ${
        settings.leftHandedLayout ? 'items-end' : 'items-start'
      }`}
      style={{
        opacity,
        transform: `scale(${scale})`,
        transformOrigin: settings.leftHandedLayout ? 'bottom right' : 'bottom left',
      }}
    >
      {secondaryControls}
      {steeringControl}
    </div>
  );

  const gearSelector = (
    <div
      aria-label="Gear selector"
      className="flex flex-col items-stretch gap-1 border border-white/14 bg-[#0b0e12]/86 p-1 backdrop-blur-md landscape:flex-row landscape:items-center landscape:gap-1 landscape:p-0.5"
    >
      <div className="flex items-center justify-between gap-1 shrink-0 landscape:border-r landscape:border-white/10 landscape:pr-1">
        <button
          type="button"
          aria-label="Shift down"
          {...makeInstantButtonHandlers(() => callbacksRef.current.onShiftDown(), 10)}
          className="flex h-8 w-8 sm:h-9 sm:w-9 landscape:h-7 landscape:w-7 items-center justify-center border border-white/14 bg-white/6 text-zinc-100 active:bg-white/22 touch-none select-none cursor-pointer"
        >
          <Minus className="h-3.5 w-3.5 pointer-events-none" />
        </button>
        <div className="min-w-[2rem] landscape:min-w-[1.35rem] text-center text-xs font-bold text-amber-400 tabular-nums select-none">
          {formatGearLabel(currentGear)}
        </div>
        <button
          type="button"
          aria-label="Shift up"
          {...makeInstantButtonHandlers(() => callbacksRef.current.onShiftUp(), 10)}
          className="flex h-8 w-8 sm:h-9 sm:w-9 landscape:h-7 landscape:w-7 items-center justify-center border border-white/14 bg-white/6 text-zinc-100 active:bg-white/22 touch-none select-none cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5 pointer-events-none" />
        </button>
      </div>

      <div className="grid grid-cols-4 gap-1 landscape:flex landscape:flex-wrap landscape:justify-end landscape:gap-0.5">
        {[-1, 0, ...forwardGears].map((g) => {
          const selected = currentGear === g;
          return (
            <button
              key={g}
              type="button"
              aria-label={`Gear ${formatGearLabel(g)}`}
              aria-pressed={selected}
              {...makeInstantButtonHandlers(() => callbacksRef.current.onSelectGear(g), 8)}
              className={`h-8 min-w-[1.8rem] sm:h-9 landscape:h-7 landscape:min-w-[1.5rem] landscape:px-1 border text-[10px] font-semibold tabular-nums touch-none select-none cursor-pointer transition-colors ${
                selected
                  ? g < 0
                    ? 'border-red-400/85 bg-red-500/28 text-red-100'
                    : g === 0
                      ? 'border-zinc-200/85 bg-zinc-200/22 text-white'
                      : 'border-amber-400/85 bg-amber-500/28 text-amber-100'
                  : 'border-white/12 bg-white/5 text-zinc-400 active:bg-white/18'
              }`}
            >
              {formatGearLabel(g)}
            </button>
          );
        })}
      </div>
    </div>
  );

  const rightCluster = (
    <div
      className={`pointer-events-auto flex flex-col gap-1.5 select-none ${
        settings.leftHandedLayout ? 'items-start' : 'items-end'
      }`}
      style={{
        opacity,
        transform: `scale(${scale})`,
        transformOrigin: settings.leftHandedLayout ? 'bottom left' : 'bottom right',
      }}
    >
      {shiftRejection && (
        <div
          role="status"
          aria-live="polite"
          className="border border-amber-400/80 bg-[#1c160a]/94 px-2 py-0.5 text-[8.5px] font-semibold uppercase tracking-[0.09em] text-amber-200"
        >
          {shiftRejection.reason === 'CLUTCH_NOT_DISENGAGED'
            ? 'HOLD CLUTCH'
            : shiftRejection.reason === 'REVERSE_SPEED_TOO_HIGH'
              ? 'STOP FOR REV'
              : shiftRejection.reason === 'DIRECTION_CHANGE_SPEED_TOO_HIGH'
                ? 'STOP FOR FWD'
                : 'INVALID GEAR'}
        </div>
      )}
      {gearSelector}

      <div className="flex items-end gap-1.5">
        {/* Service Brake (immediately left of Accelerator) */}
        <div
          role="slider"
          aria-label="Brake pedal"
          aria-valuemin={0}
          aria-valuemax={1}
          aria-valuenow={Number(displayBrake.toFixed(2))}
          {...brakeHandlers}
          className={`relative overflow-hidden border backdrop-blur-sm touch-none select-none cursor-pointer flex flex-col justify-between p-1.5 transition-colors ${
            compact
              ? 'h-[5.5rem] w-[3.4rem] landscape:h-[4.5rem] landscape:w-[3.4rem]'
              : 'h-[6.5rem] w-[3.85rem] sm:h-[7.75rem] sm:w-[4.35rem] landscape:h-[5rem] landscape:w-[3.75rem]'
          } ${
            brakeHeld || displayBrake > 0.02
              ? 'border-red-400/85 bg-[#1b1214]/92'
              : 'border-white/18 bg-[#0b0e12]/82'
          }`}
          style={{
            transform: `translate3d(${brakeOffset.x}px, ${brakeOffset.y}px, 0)`,
          }}
        >
          <div
            ref={brakeTrackRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
          >
            <div
              className="absolute inset-x-0 bottom-0 bg-red-500/38"
              style={{ height: `${(displayBrake * 100).toFixed(1)}%` }}
            />
            <div className="absolute inset-x-0 bottom-1/4 h-px bg-white/12" />
            <div className="absolute inset-x-0 bottom-1/2 h-px bg-white/16" />
            <div className="absolute inset-x-0 bottom-3/4 h-px bg-white/12" />
            <div
              className="absolute inset-x-0 h-[2px] bg-red-300/90"
              style={{
                bottom: `calc(${(displayBrake * 100).toFixed(1)}% - 1px)`,
                opacity: displayBrake > 0.01 ? 1 : 0,
              }}
            />
          </div>
          <span className="pointer-events-none relative text-[8.5px] font-semibold uppercase tracking-[0.12em] text-zinc-400 text-center">
            BRK
          </span>
          <div
            className="pointer-events-none relative space-y-1 px-1 opacity-55"
            style={{
              transform: `translateY(${(displayBrake * 8).toFixed(1)}px) scaleY(${(1 - displayBrake * 0.06).toFixed(3)})`,
            }}
          >
            <div className="h-0.5 bg-zinc-300" />
            <div className="h-0.5 bg-zinc-300" />
            <div className="h-0.5 bg-zinc-300" />
          </div>
          <span className="pointer-events-none relative text-[9.5px] font-semibold tabular-nums text-zinc-100 text-center">
            {Math.round(displayBrake * 100)}%
          </span>
        </div>

        {/* Progressive Analogue Accelerator */}
        <div
          role="slider"
          aria-label="Accelerator pedal"
          aria-valuemin={0}
          aria-valuemax={1}
          aria-valuenow={Number(displayThrottle.toFixed(2))}
          {...throttleHandlers}
          className={`relative overflow-hidden border backdrop-blur-sm touch-none select-none cursor-pointer flex flex-col justify-between p-1.5 transition-colors ${
            compact
              ? 'h-[6.75rem] w-[3.75rem] landscape:h-[5.4rem] landscape:w-[3.75rem]'
              : 'h-[7.5rem] w-[4.25rem] sm:h-[9rem] sm:w-[4.75rem] landscape:h-[5.75rem] landscape:w-[4.15rem]'
          } ${
            throttleHeld || displayThrottle > 0.02
              ? 'border-emerald-400/85 bg-[#101914]/92'
              : 'border-white/18 bg-[#0b0e12]/82'
          }`}
          style={{
            transform: `translate3d(${throttleOffset.x}px, ${throttleOffset.y}px, 0)`,
          }}
        >
          <div
            ref={throttleTrackRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
          >
            <div
              className="absolute inset-x-0 bottom-0 bg-emerald-400/34"
              style={{ height: `${(displayThrottle * 100).toFixed(1)}%` }}
            />
            <div className="absolute inset-x-0 bottom-1/4 h-px bg-white/12" />
            <div className="absolute inset-x-0 bottom-1/2 h-px bg-white/16" />
            <div className="absolute inset-x-0 bottom-3/4 h-px bg-white/12" />
            <div
              className="absolute inset-x-0 h-[2px] bg-emerald-300/90"
              style={{
                bottom: `calc(${(displayThrottle * 100).toFixed(1)}% - 1px)`,
                opacity: displayThrottle > 0.01 ? 1 : 0,
              }}
            />
          </div>
          <span className="pointer-events-none relative text-[8.5px] font-semibold uppercase tracking-[0.12em] text-zinc-400 text-center">
            THR
          </span>
          <div
            className="pointer-events-none relative space-y-1.5 px-1 opacity-55"
            style={{
              transform: `translateY(${(displayThrottle * 10).toFixed(1)}px) scaleY(${(1 - displayThrottle * 0.06).toFixed(3)})`,
            }}
          >
            <div className="h-0.5 bg-zinc-300" />
            <div className="h-0.5 bg-zinc-300" />
            <div className="h-0.5 bg-zinc-300" />
            <div className="h-0.5 bg-zinc-300" />
          </div>
          <span className="pointer-events-none relative text-[9.5px] font-semibold tabular-nums text-zinc-100 text-center">
            {Math.round(displayThrottle * 100)}%
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <div
      className={`flex w-full items-end justify-between gap-2 ${
        settings.leftHandedLayout ? 'flex-row-reverse' : 'flex-row'
      }`}
    >
      {leftCluster}
      {rightCluster}
    </div>
  );
}
