export interface AudioContextLike {
  readonly state: AudioContextState;
  readonly sampleRate: number;
  readonly currentTime: number;
  resume(): Promise<void>;
  suspend(): Promise<void>;
  close(): Promise<void>;
}

export interface AudioLifecycleOptions<TContext extends AudioContextLike = AudioContext> {
  createContext?: () => TContext | null;
}

function defaultCreateContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor({ latencyHint: 'interactive' });
  } catch {
    return null;
  }
}

/**
 * Manages browser AudioContext autoplay restrictions, single lazy initialization,
 * resume on user gesture, suspend on tab hide/exit, and deterministic disposal.
 */
export class AudioLifecycle<TContext extends AudioContextLike = AudioContext> {
  private readonly createContextFn: () => TContext | null;
  private context: TContext | null = null;
  private unlocked = false;
  private disposed = false;

  constructor(options?: AudioLifecycleOptions<TContext>) {
    this.createContextFn =
      options?.createContext ?? (defaultCreateContext as () => TContext | null);
  }

  public getContext(): TContext | null {
    return this.context;
  }

  public getState(): 'uninitialized' | 'suspended' | 'running' | 'closed' | 'interrupted' {
    if (!this.context) return 'uninitialized';
    return this.context.state;
  }

  public isInitialized(): boolean {
    return this.context !== null;
  }

  public isUnlocked(): boolean {
    return this.unlocked && this.context !== null && this.context.state === 'running';
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Ensures a single AudioContext exists. Safe to call repeatedly — never creates duplicates.
   */
  public ensureInitialized(): TContext | null {
    if (this.disposed) return null;
    if (this.context && this.context.state !== 'closed') {
      return this.context;
    }
    const next = this.createContextFn();
    if (!next) return null;
    this.context = next;
    return this.context;
  }

  /**
   * Call inside or directly following a user gesture (pointerdown/keydown/click).
   * Initializes once if needed and resumes a suspended AudioContext.
   */
  public async unlock(): Promise<boolean> {
    if (this.disposed) return false;
    const ctx = this.ensureInitialized();
    if (!ctx) return false;
    if (ctx.state === 'running') {
      this.unlocked = true;
      return true;
    }
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    const resumedState = this.context?.state;
    this.unlocked = resumedState === 'running';
    return this.unlocked;
  }

  public async suspend(): Promise<void> {
    if (!this.context || this.context.state !== 'running') return;
    try {
      await this.context.suspend();
    } catch {
      // Ignore suspend rejection in restricted sandboxes
    }
  }

  public async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.unlocked = false;
    const ctx = this.context;
    this.context = null;
    if (ctx && ctx.state !== 'closed') {
      try {
        await ctx.close();
      } catch {
        // Ignore close rejection
      }
    }
  }
}

/**
 * Generates a reusable looping noise buffer (pink-ish warmth or white) once per AudioContext.
 */
export function createLoopingNoiseBuffer(
  ctx: AudioContext,
  durationS = 2.0,
  kind: 'white' | 'pink' = 'pink',
): AudioBuffer {
  const sampleCount = Math.max(256, Math.floor(ctx.sampleRate * durationS));
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  if (kind === 'white') {
    for (let i = 0; i < sampleCount; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  // Paul Kellet refined pink noise filter for warm tyre/wind/exhaust air texture
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.09;
    b6 = white * 0.115926;
  }
  return buffer;
}

/**
 * Generates a gentle analog-style soft clipping waveshaper curve to avoid harsh digital grit.
 */
export function createSoftSaturationCurve(drive = 1.6, samples = 256): Float32Array<ArrayBuffer> {
  const buf = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buf);
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i += 1) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}
