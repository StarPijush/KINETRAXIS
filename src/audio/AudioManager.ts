import type { EngineRuntimeProfile } from '../engineering/engine/compiler/EngineRuntimeProfile';
import type { SimulationSnapshot } from '../simulation/snapshots/SimulationSnapshot';
import type { AudioDiagnosticsSnapshot } from './AudioDiagnostics';
import { AudioEngineController, type AudioMixSettings } from './AudioEngineController';
import { AudioLifecycle, createLoopingNoiseBuffer } from './AudioLifecycle';
import { buildEngineAudioProfile, type EngineAudioProfile } from './EngineAudioProfile';

/**
 * Application singleton managing the Web Audio context, safety dynamics limiter,
 * shared noise buffer, and single driving-scene AudioEngineController instance.
 *
 * Prevents duplicate audio initialization and guarantees clean disposal on exit.
 */
export class AudioManager {
  private static instance: AudioManager | null = null;

  private readonly lifecycle = new AudioLifecycle<AudioContext>();
  private masterGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private engineGain: GainNode | null = null;
  private effectsGain: GainNode | null = null;
  private pinkNoise: AudioBuffer | null = null;

  private controller: AudioEngineController | null = null;
  private currentProfile: EngineAudioProfile | null = null;
  private mixSettings: AudioMixSettings = {
    masterVolume: 75,
    engineVolume: 80,
    effectsVolume: 75,
    muted: false,
  };
  private sceneAttached = false;
  private graphMounted = false;
  private paused = false;
  private tabHidden = false;
  private lastInitCount = 0;

  public static getInstance(): AudioManager {
    if (!AudioManager.instance) {
      AudioManager.instance = new AudioManager();
    }
    return AudioManager.instance;
  }

  /** Test/diagnostic counter verifying single-instance master graph initialization. */
  public getGraphInitCount(): number {
    return this.lastInitCount;
  }

  public isUnlocked(): boolean {
    return this.lifecycle.isUnlocked();
  }

  public getContextState(): 'uninitialized' | 'suspended' | 'running' | 'closed' | 'interrupted' {
    return this.lifecycle.getState();
  }

  private ensureMasterBus(ctx: AudioContext): boolean {
    if (this.masterGain && this.engineGain && this.effectsGain && this.pinkNoise) {
      return true;
    }
    try {
      const engineGain = ctx.createGain();
      engineGain.gain.value = this.mixSettings.engineVolume / 100;

      const effectsGain = ctx.createGain();
      effectsGain.gain.value = this.mixSettings.effectsVolume / 100;

      const masterGain = ctx.createGain();
      masterGain.gain.value = 0;

      // Safety dynamics limiter to prevent harsh clipping when all layers peak simultaneously
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -6;
      limiter.knee.value = 12;
      limiter.ratio.value = 8;
      limiter.attack.value = 0.004;
      limiter.release.value = 0.14;

      engineGain.connect(masterGain);
      effectsGain.connect(masterGain);
      masterGain.connect(limiter).connect(ctx.destination);

      this.engineGain = engineGain;
      this.effectsGain = effectsGain;
      this.masterGain = masterGain;
      this.limiter = limiter;
      this.pinkNoise = createLoopingNoiseBuffer(ctx, 2.2, 'pink');
      this.lastInitCount += 1;
      return true;
    } catch {
      return false;
    }
  }

  private tryMountControllerGraph(): void {
    if (!this.sceneAttached || this.graphMounted || !this.controller) return;
    const ctx = this.lifecycle.getContext();
    if (!ctx || ctx.state === 'closed') return;
    if (!this.ensureMasterBus(ctx)) return;
    if (!this.masterGain || !this.engineGain || !this.effectsGain || !this.pinkNoise) return;

    this.controller.mountGraph({
      ctx,
      masterGainNode: this.masterGain,
      engineGainNode: this.engineGain,
      effectsGainNode: this.effectsGain,
      pinkNoise: this.pinkNoise,
    });
    this.controller.setSettings(this.mixSettings);
    this.controller.setPaused(this.paused);
    this.controller.setTabHidden(this.tabHidden);
    this.controller.setContextState(this.lifecycle.getState(), this.lifecycle.isUnlocked());
    this.graphMounted = true;
  }

  /**
   * Binds a driving session's real Phase 1 EngineRuntimeProfile without creating duplicate graphs.
   */
  public attachDrivingSession(engineProfile: EngineRuntimeProfile): EngineAudioProfile {
    const audioProfile = buildEngineAudioProfile(engineProfile);
    this.currentProfile = audioProfile;

    if (!this.controller) {
      this.controller = new AudioEngineController(audioProfile);
    } else {
      this.controller.setProfile(audioProfile);
      this.controller.notifyReset();
    }

    this.sceneAttached = true;
    this.controller.setSettings(this.mixSettings);
    this.controller.setPaused(this.paused);
    this.controller.setTabHidden(this.tabHidden);
    this.controller.setContextState(this.lifecycle.getState(), this.lifecycle.isUnlocked());
    this.tryMountControllerGraph();
    return audioProfile;
  }

  /**
   * Must be triggered on a browser user gesture (click / pointerdown / keydown).
   */
  public async unlock(): Promise<boolean> {
    if (this.lifecycle.isDisposed()) return false;
    const unlocked = await this.lifecycle.unlock();
    if (unlocked) {
      this.tryMountControllerGraph();
    }
    this.controller?.setContextState(this.lifecycle.getState(), this.lifecycle.isUnlocked());
    return unlocked;
  }

  public setSettings(settings: AudioMixSettings): void {
    this.mixSettings = { ...settings };
    this.controller?.setSettings(this.mixSettings);
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.controller?.setPaused(paused);
  }

  public setTabHidden(hidden: boolean): void {
    this.tabHidden = hidden;
    this.controller?.setTabHidden(hidden);
    if (hidden) {
      void this.lifecycle.suspend();
    } else if (this.sceneAttached && !this.mixSettings.muted && this.lifecycle.getState() === 'suspended') {
      void this.unlock();
    }
    this.controller?.setContextState(this.lifecycle.getState(), this.lifecycle.isUnlocked());
  }

  public triggerEngineRestart(): void {
    this.controller?.triggerEngineRestart();
  }

  public notifyReset(): void {
    this.controller?.notifyReset();
  }

  public updateFromSnapshot(snapshot: SimulationSnapshot | null): void {
    if (!this.sceneAttached || !this.controller) return;
    if (this.lifecycle.isUnlocked() && !this.graphMounted) {
      this.tryMountControllerGraph();
    }
    this.controller.setContextState(this.lifecycle.getState(), this.lifecycle.isUnlocked());
    this.controller.updateFromSnapshot(snapshot);
  }

  public getDiagnostics(): AudioDiagnosticsSnapshot | null {
    return this.controller?.getDiagnostics() ?? null;
  }

  public getCurrentProfile(): EngineAudioProfile | null {
    return this.currentProfile;
  }

  /**
   * Immediately silences and disposes all driving-scene audio voices on exit.
   * Keeps the singleton AudioContext cleanly suspended for instant re-entry without leaks.
   */
  public detachDrivingSession(): void {
    this.sceneAttached = false;
    this.graphMounted = false;
    this.paused = false;
    if (this.controller) {
      this.controller.unmountGraph();
      this.controller = null;
    }
    if (this.masterGain && this.lifecycle.getContext()) {
      this.masterGain.gain.setTargetAtTime(0, this.lifecycle.getContext()!.currentTime, 0.02);
    }
    void this.lifecycle.suspend();
  }

  public async disposeAll(): Promise<void> {
    this.detachDrivingSession();
    this.engineGain?.disconnect();
    this.effectsGain?.disconnect();
    this.masterGain?.disconnect();
    this.limiter?.disconnect();
    this.engineGain = null;
    this.effectsGain = null;
    this.masterGain = null;
    this.limiter = null;
    this.pinkNoise = null;
    await this.lifecycle.dispose();
    AudioManager.instance = null;
  }
}

export const audioManager = AudioManager.getInstance();
