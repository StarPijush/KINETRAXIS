/**
 * Read-only audio telemetry diagnostics snapshot for verification and debugging.
 */
export interface AudioDiagnosticsSnapshot {
  initialized: boolean;
  disposed: boolean;
  contextState: 'uninitialized' | 'suspended' | 'running' | 'closed' | 'interrupted';
  unlocked: boolean;
  muted: boolean;
  tabHidden: boolean;
  paused: boolean;
  masterVolume: number; // 0..1
  engineVolume: number; // 0..1
  effectsVolume: number; // 0..1
  engineAudioMode: 'off' | 'starter' | 'idle' | 'running' | 'stalled' | 'rev_limited';
  engineRpm: number;
  firingHz: number;
  engineLoad: number;
  engineGain: number;
  tyreRollingGain: number;
  tyreSquealGain: number;
  tyreSlipLevel: number;
  brakeHissGain: number;
  shiftEventsCount: number;
  lastShiftTick: number | null;
  starterTriggerCount: number;
  stallTriggerCount: number;
  invalidTelemetryCount: number;
  sourceKind: 'procedural-synthesis';
}

export function createInitialAudioDiagnostics(): AudioDiagnosticsSnapshot {
  return {
    initialized: false,
    disposed: false,
    contextState: 'uninitialized',
    unlocked: false,
    muted: false,
    tabHidden: false,
    paused: false,
    masterVolume: 0.75,
    engineVolume: 0.8,
    effectsVolume: 0.75,
    engineAudioMode: 'off',
    engineRpm: 0,
    firingHz: 0,
    engineLoad: 0,
    engineGain: 0,
    tyreRollingGain: 0,
    tyreSquealGain: 0,
    tyreSlipLevel: 0,
    brakeHissGain: 0,
    shiftEventsCount: 0,
    lastShiftTick: null,
    starterTriggerCount: 0,
    stallTriggerCount: 0,
    invalidTelemetryCount: 0,
    sourceKind: 'procedural-synthesis',
  };
}
