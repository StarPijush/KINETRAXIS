# KINETRAXIS — Asset Pipeline Architecture (Phase 0)

## 1. Overview
The Phase 0 asset pipeline introduces real **GLB / glTF 2.0** loading via `@babylonjs/loaders/glTF` (`9.40.0`) while keeping existing procedural showroom and Engine Workshop 2.0 geometry safely active wherever production assets remain `pending://`.

## 2. Module Layout
- `src/assets/core/AssetTypes.ts` — Pure SI/ISO 8855 descriptor contracts, URL/format guards (`isPendingAssetRef`, `isLoadableAssetUrl`, `detectAssetFormat`), and zero-dependency binary GLB 2.0 header parser.
- `src/assets/core/AssetRegistry.ts` — Deduplicated, ID-keyed asset registry isolating stable IDs from display names and URLs.
- `src/assets/core/AssetManifest.ts` — Baseline manifest honestly cataloging existing `pending://kx01/*.glb` entries as procedural stand-ins.
- `src/assets/core/AssetValidation.ts` — Pre-flight descriptor validation and post-load scene hierarchy validation.
- `src/assets/cache/AssetCache.ts` — Reference-counted LRU cache with deterministic disposal callbacks and metrics snapshots.
- `src/assets/loaders/BabylonAssetLoader.ts` — Shared `LoadAssetContainerAsync` loader supporting `.glb`/`.gltf`, `AbortSignal` cancellation, progress callbacks, hierarchy/mesh/material/bounding-box inspection, caching, and graceful error classification.
- `src/assets/loaders/GltfAssetLoader.ts` — Lightweight facade delegating directly to `BabylonAssetLoader` (no duplicate loader logic).
- `src/assets/vehicle/VehicleAssetDefinition.ts` & `VehicleAssetLoader.ts` — Vehicle descriptor contract (root, body/wheel/glass/interior meshes, attachment/mount nodes, material slots).
- `src/assets/engine/EngineAssetDefinition.ts` & `EngineAssetLoader.ts` — Engine descriptor contract (block, cylinders, crank, rods, pistons, head, valvetrain, accessories, attachments).
- `src/rendering/adapters/VehicleRenderAdapter.ts` — Exposes both `PlaceholderShowroomAdapter` and `GlbModularVehicleAdapter` (which retains placeholder geometry on `pending://` or failed loads).

## 3. Coordinate & Unit Conventions
- Internal standard: **ISO 8855** (`+X` forward, `+Y` left, `+Z` up) in **metres**.
- Standard glTF 2.0 assets authored in `+Y` up MUST specify an explicit `importTransform`. Assets without an explicit transform fail validation with `MISSING_IMPORT_TRANSFORM` rather than being silently modified.

## 4. Handling Pending & Missing Assets
- Any URL prefixed with `pending://` is intercepted before network requests, returning `{ ok: false, status: 'pending', error: { code: 'PENDING_ASSET_REF' } }`.
- Missing HTTP assets (`404`/network error) return structured failures and keep the procedural placeholder active without crashing the showroom.

## 5. Validation Checks
- Format & URL safety (`.glb` / `.gltf` only).
- Expected root node & attachment nodes present.
- Non-finite transform & extreme scale sanity (`1e-4` to `1e4`).
- Empty mesh / missing material / missing material slot warnings.
- ISO 8855 `importTransform` enforcement.

## 6. Known Limitations
- No authored production GLB vehicle or engine models are bundled yet; `tests/fixtures/minimal_cube.glb` (840 bytes) serves as the automated GLB 2.0 test fixture.
- Live GPU rendering of imported GLB containers inside an active WebGPU/WebGL2 browser session remains `UNVERIFIED` in this headless environment.
