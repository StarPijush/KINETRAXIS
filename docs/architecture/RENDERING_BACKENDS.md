# KINETRAXIS — Rendering Backends & Cross-Origin Isolation (Phase 0)

## 1. Backend Defect Fixed
Prior to Phase 0, `src/rendering/BackendManager.ts` contained:
```ts
backend: isWebGL2 ? 'WebGL2' : 'WebGL2'
```
This misreported WebGL1 fallback contexts as `WebGL2`.

Phase 0 fixes this via `classifyWebGLBackend()` and extends `ActiveGraphicsBackend` to `'WebGPU' | 'WebGL2' | 'WebGL1' | 'Unavailable'`. `GraphicsService.ts` now probes WebGPU, WebGL2, and WebGL1 independently without fabricating support.

## 2. Selection Policy & Lifecycle Hardening
- **WebGPU-first:** `'auto'` and `'webgpu'` preferences attempt `WebGPUEngine` first, then fall back cleanly to `WebGL2` and `WebGL1` if unavailable or initialization throws.
- **Explicit WebGL2:** `'webgl2'` skips WebGPU even when available.
- **Duplicate-init guard:** `initializeBabylonEngine()` deduplicates concurrent initialization attempts on the same canvas via a `WeakMap` and disposes any partially initialized engine on failure.
- **Duplicate-loop guard:** `RenderLifecycle.start()` ignores repeated invocations once running and cleanly resets on `dispose()`.
- **Typed Capability Report (`BackendCapabilityReport`):** Records requested preference, selected backend, actual detectable availability, initialization outcome, fallback flag & reason, init duration (ms), and real feature flags (`antialias`, `stencil`, `instancing`, `floatTextures`, `depthTexture`, `maxTextureSize`, `webGLVersion`, `crossOriginIsolated`).

## 3. Performance Metrics Foundation
`src/performance/PerformanceMetrics.ts` records baseline metrics **outside React state** (zero per-frame re-renders):
- App startup duration (`ms`).
- Renderer initialization duration (`ms`).
- Scene initialization durations (`showroom`, `engine-workshop`).
- Asset load durations (`ms`).
- Rolling 120-frame average frame time, p95 frame time, and estimated FPS.
- Periodic Babylon scene stats (draw calls, active/total meshes, geometries, texture count, estimated RGBA8 mipmapped texture bytes).
- `AssetCache` hit/miss/eviction/byte metrics.

## 4. Cross-Origin Isolation & `SharedArrayBuffer` Readiness
- `crossOriginIsolated` is probed at runtime and surfaced in `BackendCapabilityReport` and **Settings → System → Graphics Information**.
- **Current status:** `COOP`/`COEP` headers are **intentionally NOT enabled** in `vite.config.ts` so the AI Studio preview iframe and external resources continue functioning without breakage.
- **Baseline transport policy (for future Phase 2 Web Workers):** Zero-copy transferable `ArrayBuffer` ping-pong messaging is the mandatory baseline. `SharedArrayBuffer` + `Atomics` will activate strictly as an opt-in fast path when `window.crossOriginIsolated === true`.
- **Deployment prerequisite for enabling SAB later:**
  ```
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  ```
  All external images, fonts, and embedded resources must serve compatible CORS/CORP headers before enabling these headers in production.

## 5. Known Limitations
- Live browser GPU verification (real WebGPU adapter init, WebGL2 fallback rendering, context-loss recovery, and actual FPS/draw-call baselines) could not be executed in this headless container and is tracked as `UNVERIFIED`.
