import type { EngineOperatingStatus } from '../simulation/core/SimulationTypes';
import type { SimulationSnapshot } from '../simulation/snapshots/SimulationSnapshot';
import {
  createInitialAudioDiagnostics,
  type AudioDiagnosticsSnapshot,
} from './AudioDiagnostics';
import { BrakeAudio } from './BrakeAudio';
import {
  computeEngineSynthesisParams,
  type EngineAudioProfile,
} from './EngineAudioProfile';
import { EngineSoundSynthesizer } from './EngineSoundSynthesizer';
import { EnvironmentAudio } from './EnvironmentAudio';
import { TransmissionAudio } from './TransmissionAudio';
import { TyreAudio } from './TyreAudio';

export interface AudioMixSettings {
  masterVolume: number; // 0..100
  engineVolume: number; // 0..100
  effectsVolume: number; // 0..100
  muted: boolean;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

function isSnapshotValidForAudio(snapshot: SimulationSnapshot | null): snapshot is SimulationSnapshot {
  if (!snapshot) return false;
  if (!Number.isFinite(snapshot.engineRpm)) return false;
  if (!Number.isFinite(snapshot.throttle)) return false;
  if (!Number.isFinite(snapshot.selectedGear)) return false;
  return true;
}

/**
 * Simulation-coupled audio coordinator. Synchronizes Engine, Transmission, Tyre,
 * Brake, and Environment modules directly from immutable SimulationSnapshots.
 *
 * Works seamlessly both with a mounted Web Audio graph and headless in Node tests.
 */
export class AudioEngineController {
  public readonly engine = new EngineSoundSynthesizer();
  public readonly transmission = new TransmissionAudio();
  public readonly tyres = new TyreAudio();
  public readonly brakes = new BrakeAudio();
  public readonly environment = new EnvironmentAudio();

  private profile: EngineAudioProfile;
  private diagnostics: AudioDiagnosticsSnapshot = createInitialAudioDiagnostics();
  private prevEngineStatus: EngineOperatingStatus | null = null;
  private paused = false;
  private tabHidden = false;
  private active = false;
  private starterHoldUntilMs = 0;

  private masterGainNode: GainNode | null = null;
  private engineGainNode: GainNode | null = null;
  private effectsGainNode: GainNode | null = null;
  private ctx: AudioContext | null = null;

  constructor(profile: EngineAudioProfile) {
    this.profile = profile;
  }

  public setProfile(profile: EngineAudioProfile): void {
    this.profile = profile;
    this.engine.setProfile(profile);
  }

  public mountGraph(params: {
    ctx: AudioContext;
    masterGainNode: GainNode;
    engineGainNode: GainNode;
    effectsGainNode: GainNode;
    pinkNoise: AudioBuffer;
  }): void {
    this.ctx = params.ctx;
    this.masterGainNode = params.masterGainNode;
    this.engineGainNode = params.engineGainNode;
    this.effectsGainNode = params.effectsGainNode;

    this.engine.mount(params.ctx, params.engineGainNode, params.pinkNoise, this.profile);
    this.transmission.mount(params.ctx, params.effectsGainNode, params.pinkNoise);
    this.tyres.mount(params.ctx, params.effectsGainNode, params.pinkNoise);
    this.brakes.mount(params.ctx, params.effectsGainNode, params.pinkNoise);
    this.environment.mount(params.ctx, params.effectsGainNode, params.pinkNoise);

    this.active = true;
    this.diagnostics.initialized = true;
    this.diagnostics.disposed = false;
    this.applyGainBuses();
  }

  public setSettings(settings: AudioMixSettings): void {
    this.diagnostics.masterVolume = clamp01(settings.masterVolume / 100);
    this.diagnostics.engineVolume = clamp01(settings.engineVolume / 100);
    this.diagnostics.effectsVolume = clamp01(settings.effectsVolume / 100);
    this.diagnostics.muted = Boolean(settings.muted);
    this.applyGainBuses();
  }

  public setContextState(state: AudioDiagnosticsSnapshot['contextState'], unlocked: boolean): void {
    this.diagnostics.contextState = state;
    this.diagnostics.unlocked = unlocked;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.diagnostics.paused = paused;
    this.applyGainBuses();
    if (paused) {
      this.silenceContinuousVoices();
    }
  }

  public setTabHidden(hidden: boolean): void {
    this.tabHidden = hidden;
    this.diagnostics.tabHidden = hidden;
    this.applyGainBuses();
    if (hidden) {
      this.silenceContinuousVoices();
    }
  }

  public isAudible(): boolean {
    return (
      !this.diagnostics.muted &&
      !this.paused &&
      !this.tabHidden &&
      this.diagnostics.masterVolume > 0.001
    );
  }

  private applyGainBuses(): void {
    const masterTarget = this.isAudible() ? this.diagnostics.masterVolume : 0;
    const engineTarget = this.diagnostics.engineVolume;
    const effectsTarget = this.diagnostics.effectsVolume;

    if (this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGainNode?.gain.setTargetAtTime(masterTarget, now, 0.03);
      this.engineGainNode?.gain.setTargetAtTime(engineTarget, now, 0.03);
      this.effectsGainNode?.gain.setTargetAtTime(effectsTarget, now, 0.03);
    }
  }

  public triggerEngineRestart(nowMs = performance.now()): boolean {
    this.starterHoldUntilMs = nowMs + 420;
    this.diagnostics.engineAudioMode = 'starter';
    const triggered = this.engine.triggerStarterAndCatch(nowMs);
    if (triggered) {
      this.diagnostics.starterTriggerCount += 1;
    }
    return triggered;
  }

  public notifyReset(): void {
    this.transmission.resetTracking();
    this.prevEngineStatus = null;
  }

  public updateFromSnapshot(
    snapshot: SimulationSnapshot | null,
    nowMs = performance.now(),
  ): AudioDiagnosticsSnapshot {
    if (!isSnapshotValidForAudio(snapshot)) {
      this.diagnostics.invalidTelemetryCount += 1;
      this.silenceContinuousVoices();
      this.diagnostics.engineGain = 0;
      this.diagnostics.tyreRollingGain = 0;
      this.diagnostics.tyreSquealGain = 0;
      this.diagnostics.brakeHissGain = 0;
      return this.getDiagnostics();
    }

    const allowOutput = this.isAudible() && (this.active || !this.ctx);
    const nowS = nowMs / 1000;

    // 1. Transmission gear shifts strictly from real worker selectedGear changes
    this.transmission.processSnapshot(snapshot, nowS, this.isAudible() && this.active);
    const shiftDip = this.transmission.getEngineShiftDipMultiplier(nowS);

    // 2. Engine synthesis state
    const engineParams = computeEngineSynthesisParams(
      snapshot,
      this.profile,
      this.prevEngineStatus,
      shiftDip,
    );

    if (engineParams.stallTriggered) {
      this.diagnostics.stallTriggerCount += 1;
      if (this.isAudible() && this.active) {
        this.engine.triggerStallDieDown(nowMs);
      }
    }

    // Trigger starter transition if engine recovers from STALLED/OFF back to running/idle automatically
    if (
      (this.prevEngineStatus === 'STALLED' || this.prevEngineStatus === 'OFF') &&
      (snapshot.engineStatus === 'IDLE' || snapshot.engineStatus === 'RUNNING') &&
      nowMs > this.starterHoldUntilMs
    ) {
      this.triggerEngineRestart(nowMs);
    }

    this.prevEngineStatus = snapshot.engineStatus;
    this.engine.applyParams(engineParams, allowOutput);

    // 3. Tyres, brakes, and subtle aerodynamic ambience
    const tyreParams = this.tyres.update(snapshot, allowOutput);
    const brakeParams = this.brakes.update(snapshot, allowOutput);
    this.environment.update(snapshot, allowOutput);

    // 4. Update diagnostics
    this.diagnostics.engineAudioMode =
      nowMs < this.starterHoldUntilMs && engineParams.mode !== 'stalled'
        ? 'starter'
        : engineParams.mode;
    this.diagnostics.engineRpm = engineParams.rpm;
    this.diagnostics.firingHz = engineParams.active ? engineParams.firingHz : 0;
    this.diagnostics.engineLoad = engineParams.load;
    this.diagnostics.engineGain = this.isAudible()
      ? engineParams.mainGain * this.diagnostics.masterVolume * this.diagnostics.engineVolume
      : 0;
    this.diagnostics.tyreRollingGain = this.isAudible()
      ? tyreParams.rollingGain * this.diagnostics.masterVolume * this.diagnostics.effectsVolume
      : 0;
    this.diagnostics.tyreSquealGain = this.isAudible()
      ? tyreParams.squealGain * this.diagnostics.masterVolume * this.diagnostics.effectsVolume
      : 0;
    this.diagnostics.tyreSlipLevel = tyreParams.peakSlipLevel;
    this.diagnostics.brakeHissGain = this.isAudible()
      ? brakeParams.brakeHissGain * this.diagnostics.masterVolume * this.diagnostics.effectsVolume
      : 0;
    this.diagnostics.shiftEventsCount = this.transmission.getShiftEventsCount();
    this.diagnostics.lastShiftTick = this.transmission.getLastShiftTick();

    return this.getDiagnostics();
  }

  public silenceContinuousVoices(): void {
    this.engine.silence();
    this.tyres.silence();
    this.brakes.silence();
    this.environment.silence();
  }

  public getDiagnostics(): AudioDiagnosticsSnapshot {
    return { ...this.diagnostics };
  }

  public unmountGraph(): void {
    this.silenceContinuousVoices();
    this.engine.dispose();
    this.transmission.dispose();
    this.tyres.dispose();
    this.brakes.dispose();
    this.environment.dispose();
    this.masterGainNode = null;
    this.engineGainNode = null;
    this.effectsGainNode = null;
    this.ctx = null;
    this.active = false;
    this.prevEngineStatus = null;
    this.diagnostics.disposed = true;
    this.diagnostics.engineGain = 0;
    this.diagnostics.tyreRollingGain = 0;
    this.diagnostics.tyreSquealGain = 0;
    this.diagnostics.brakeHissGain = 0;
    this.diagnostics.engineAudioMode = 'off';
  }
}
