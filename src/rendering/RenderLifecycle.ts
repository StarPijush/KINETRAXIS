import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import type { Scene } from '@babylonjs/core/scene';

export interface RenderLifecycleOptions {
  engine: AbstractEngine;
  scene: Scene;
  canvas: HTMLCanvasElement;
  onBeforeRender?: (deltaSeconds: number) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

export class RenderLifecycle {
  private readonly engine: AbstractEngine;
  private scene: Scene;
  private readonly canvas: HTMLCanvasElement;
  private readonly onBeforeRender?: (deltaSeconds: number) => void;
  private readonly onContextLost?: () => void;
  private readonly onContextRestored?: () => void;

  private resizeObserver: ResizeObserver | null = null;
  private disposed = false;
  private started = false;
  private paused = false;
  private pauseWhenHidden = true;
  private frameLimit = 0;
  private lastRenderTime = 0;
  private previousFrameTimestamp = 0;
  private readonly onAfterRender?: (frameTimeMs: number, scene: Scene) => void;

  private readonly handleWindowResize = () => {
    if (!this.disposed) {
      this.engine.resize();
    }
  };

  private readonly handleVisibilityChange = () => {
    if (document.hidden && this.pauseWhenHidden) {
      this.paused = true;
    } else if (!document.hidden) {
      this.paused = false;
      this.previousFrameTimestamp = performance.now();
    }
  };

  private readonly handleWebGLContextLost = (event: Event) => {
    event.preventDefault();
    this.paused = true;
    this.onContextLost?.();
  };

  private readonly handleWebGLContextRestored = () => {
    this.paused = false;
    this.engine.resize();
    this.onContextRestored?.();
  };

  constructor(options: RenderLifecycleOptions & { onAfterRender?: (frameTimeMs: number, scene: Scene) => void }) {
    this.engine = options.engine;
    this.scene = options.scene;
    this.canvas = options.canvas;
    this.onBeforeRender = options.onBeforeRender;
    this.onAfterRender = options.onAfterRender;
    this.onContextLost = options.onContextLost;
    this.onContextRestored = options.onContextRestored;
  }

  public isStarted(): boolean {
    return this.started && !this.disposed;
  }

  public setScene(scene: Scene): void {
    this.scene = scene;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.previousFrameTimestamp = performance.now();
    }
  }

  public setPauseWhenHidden(enabled: boolean): void {
    this.pauseWhenHidden = enabled;
  }

  public setFrameRateLimit(fps: number): void {
    this.frameLimit = fps > 0 ? fps : 0;
  }

  public start(): void {
    if (this.disposed || this.started) return;
    this.started = true;

    this.previousFrameTimestamp = performance.now();
    this.lastRenderTime = 0;

    window.addEventListener('resize', this.handleWindowResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.canvas.addEventListener('webglcontextlost', this.handleWebGLContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.handleWebGLContextRestored);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.disposed) {
          this.engine.resize();
        }
      });
      this.resizeObserver.observe(this.canvas);
    }

    this.engine.runRenderLoop(() => {
      if (this.disposed || this.paused) return;

      const now = performance.now();
      if (this.frameLimit > 0) {
        const minInterval = 1000 / this.frameLimit;
        if (now - this.lastRenderTime < minInterval - 1) return;
      }

      const deltaSeconds = Math.min(0.05, Math.max(0.001, (now - this.previousFrameTimestamp) / 1000));
      this.previousFrameTimestamp = now;
      this.lastRenderTime = now;

      const frameStart = performance.now();
      this.onBeforeRender?.(deltaSeconds);
      this.scene.render();
      const frameEnd = performance.now();
      this.onAfterRender?.(frameEnd - frameStart, this.scene);
    });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.started = false;

    this.engine.stopRenderLoop();
    window.removeEventListener('resize', this.handleWindowResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.canvas.removeEventListener('webglcontextlost', this.handleWebGLContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleWebGLContextRestored);

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.scene.dispose();
    this.engine.dispose();
  }
}
