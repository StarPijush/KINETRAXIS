import { Engine } from '@babylonjs/core/Engines/engine';
import { WebGPUEngine } from '@babylonjs/core/Engines/webgpuEngine';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import type { GraphicsBackendPreference } from '../data/settings';
import type { ActiveGraphicsBackend } from '../services/GraphicsService';

export interface BackendFeatureSupport {
  antialias: boolean;
  stencil: boolean | null;
  instancing: boolean | null;
  floatTextures: boolean | null;
  depthTexture: boolean | null;
  maxTextureSize: number | null;
  webGLVersion: number | null;
  crossOriginIsolated: boolean;
}

export interface BackendCapabilityReport {
  requestedPreference: GraphicsBackendPreference;
  selectedBackend: ActiveGraphicsBackend;
  availableBackends: {
    webgpu: boolean;
    webgl2: boolean;
    webgl1: boolean;
  };
  initializationSucceeded: boolean;
  fallbackUsed: boolean;
  failureReason: string | null;
  initDurationMs: number;
  features: BackendFeatureSupport;
}

export interface InitializedEngineResult {
  engine: AbstractEngine;
  backend: ActiveGraphicsBackend;
  fallbackUsed: boolean;
  errorMessage?: string;
  report: BackendCapabilityReport;
}

/**
 * Pure, testable backend selection helper.
 * Preserves WebGPU-first policy for 'auto'/'webgpu' and never claims an
 * unsupported backend is available.
 */
export function resolveBackendPlan(
  preference: GraphicsBackendPreference,
  availability: { webgpu: boolean; webgl2: boolean; webgl1: boolean },
): {
  attemptOrder: ActiveGraphicsBackend[];
  expectedBackend: ActiveGraphicsBackend;
  willFallback: boolean;
  reason: string | null;
} {
  const tryWebGPU = preference === 'auto' || preference === 'webgpu';
  const attemptOrder: ActiveGraphicsBackend[] = [];

  if (tryWebGPU && availability.webgpu) {
    attemptOrder.push('WebGPU');
  }
  if (availability.webgl2) {
    attemptOrder.push('WebGL2');
  }
  if (availability.webgl1) {
    attemptOrder.push('WebGL1');
  }

  if (attemptOrder.length === 0) {
    return {
      attemptOrder: [],
      expectedBackend: 'Unavailable',
      willFallback: false,
      reason: 'No supported WebGPU, WebGL2, or WebGL1 rendering context is available.',
    };
  }

  const expectedBackend = attemptOrder[0];
  const willFallback = preference === 'webgpu' && expectedBackend !== 'WebGPU';
  const reason = willFallback
    ? `WebGPU is unavailable in this browser context; falling back to ${expectedBackend}.`
    : preference === 'webgl2' && expectedBackend === 'WebGL1'
      ? 'WebGL2 is unavailable in this browser context; falling back to WebGL1.'
      : null;

  return { attemptOrder, expectedBackend, willFallback, reason };
}

/**
 * Accurately classifies an initialized WebGL engine context version.
 * Fixes the prior defect where WebGL1 was misreported as 'WebGL2'.
 */
export function classifyWebGLBackend(webGLVersion: number): 'WebGL2' | 'WebGL1' | 'Unavailable' {
  if (!Number.isFinite(webGLVersion)) return 'Unavailable';
  if (webGLVersion >= 2) return 'WebGL2';
  if (webGLVersion >= 1) return 'WebGL1';
  return 'Unavailable';
}

function getCrossOriginIsolatedFlag(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    'crossOriginIsolated' in globalThis &&
    Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated)
  );
}

function extractEngineFeatures(
  engine: AbstractEngine,
  antialias: boolean,
  isWebGPU: boolean,
): BackendFeatureSupport {
  const caps = engine.getCaps?.();
  return {
    antialias,
    stencil: typeof engine.isStencilEnable === 'boolean' ? engine.isStencilEnable : null,
    instancing: typeof caps?.instancedArrays === 'boolean' ? caps.instancedArrays : isWebGPU ? true : null,
    floatTextures:
      typeof caps?.textureFloat === 'boolean' ? caps.textureFloat : isWebGPU ? true : null,
    depthTexture:
      typeof caps?.depthTextureExtension === 'boolean'
        ? caps.depthTextureExtension
        : isWebGPU
          ? true
          : null,
    maxTextureSize:
      typeof caps?.maxTextureSize === 'number' && Number.isFinite(caps.maxTextureSize)
        ? caps.maxTextureSize
        : null,
    webGLVersion: isWebGPU
      ? null
      : typeof (engine as Engine).webGLVersion === 'number'
        ? (engine as Engine).webGLVersion
        : null,
    crossOriginIsolated: getCrossOriginIsolatedFlag(),
  };
}

let inFlightCanvasWeakMap = new WeakMap<HTMLCanvasElement, Promise<InitializedEngineResult>>();

/**
 * Initializes a single Babylon.js rendering engine (WebGPU-first with WebGL2/WebGL1 fallback).
 * Guards against duplicate concurrent initialization on the same canvas and disposes any
 * partially initialized resources on failure.
 */
export async function initializeBabylonEngine(
  canvas: HTMLCanvasElement,
  preference: GraphicsBackendPreference,
  antialias: boolean,
): Promise<InitializedEngineResult> {
  const existing = inFlightCanvasWeakMap.get(canvas);
  if (existing) {
    return existing;
  }

  const initPromise = performInitialization(canvas, preference, antialias);
  inFlightCanvasWeakMap.set(canvas, initPromise);
  try {
    return await initPromise;
  } finally {
    inFlightCanvasWeakMap.delete(canvas);
  }
}

async function performInitialization(
  canvas: HTMLCanvasElement,
  preference: GraphicsBackendPreference,
  antialias: boolean,
): Promise<InitializedEngineResult> {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const tryWebGPU = preference === 'auto' || preference === 'webgpu';
  let webgpuSupported = false;
  let webgpuFailureReason: string | null = null;

  if (tryWebGPU) {
    let gpuEngine: WebGPUEngine | null = null;
    try {
      const supported = await WebGPUEngine.IsSupportedAsync;
      webgpuSupported = Boolean(supported);
      if (webgpuSupported) {
        gpuEngine = new WebGPUEngine(canvas, {
          antialias,
          powerPreference: 'high-performance',
          adaptToDeviceRatio: true,
        });
        await gpuEngine.initAsync();
        const initDurationMs =
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
        const report: BackendCapabilityReport = {
          requestedPreference: preference,
          selectedBackend: 'WebGPU',
          availableBackends: { webgpu: true, webgl2: false, webgl1: false },
          initializationSucceeded: true,
          fallbackUsed: false,
          failureReason: null,
          initDurationMs,
          features: extractEngineFeatures(gpuEngine, antialias, true),
        };
        return {
          engine: gpuEngine,
          backend: 'WebGPU',
          fallbackUsed: false,
          report,
        };
      }
    } catch (err) {
      webgpuFailureReason =
        err instanceof Error ? err.message : 'WebGPU adapter initialization failed.';
      if (gpuEngine) {
        try {
          gpuEngine.dispose();
        } catch {
          // Ignore disposal errors on failed partial init
        }
        gpuEngine = null;
      }
    }
  }

  // Fallback or direct WebGL initialization
  let glEngine: Engine | null = null;
  try {
    glEngine = new Engine(
      canvas,
      antialias,
      {
        preserveDrawingBuffer: false,
        stencil: true,
        powerPreference: 'high-performance',
        failIfMajorPerformanceCaveat: false,
      },
      true,
    );

    const actualBackend = classifyWebGLBackend(glEngine.webGLVersion);
    if (actualBackend === 'Unavailable') {
      glEngine.dispose();
      throw new Error('Initialized WebGL context reported an unsupported version.');
    }

    const fallbackUsed =
      preference === 'webgpu' ||
      (preference === 'webgl2' && actualBackend === 'WebGL1');

    const errorMessage = fallbackUsed
      ? preference === 'webgpu'
        ? webgpuFailureReason
          ? `WebGPU failed (${webgpuFailureReason}); fell back to ${actualBackend}.`
          : `WebGPU is unavailable in this browser context; fell back to ${actualBackend}.`
        : `WebGL2 is unavailable in this browser context; fell back to ${actualBackend}.`
      : undefined;

    const initDurationMs =
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;

    const report: BackendCapabilityReport = {
      requestedPreference: preference,
      selectedBackend: actualBackend,
      availableBackends: {
        webgpu: webgpuSupported,
        webgl2: actualBackend === 'WebGL2',
        webgl1: actualBackend === 'WebGL1',
      },
      initializationSucceeded: true,
      fallbackUsed,
      failureReason: errorMessage ?? null,
      initDurationMs,
      features: extractEngineFeatures(glEngine, antialias, false),
    };

    return {
      engine: glEngine,
      backend: actualBackend,
      fallbackUsed,
      errorMessage,
      report,
    };
  } catch (err) {
    if (glEngine) {
      try {
        glEngine.dispose();
      } catch {
        // Ignore disposal errors on failed init
      }
    }
    const message = err instanceof Error ? err.message : 'Unable to initialize graphics context.';
    throw new Error(message);
  }
}
