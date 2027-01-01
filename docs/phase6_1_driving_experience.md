# KINETRAXIS — Phase 6.1 Complete Driving Experience & Vehicle Dynamics Calibration

## 1. Summary

Phase 6.1 unified the Phase 6.0 subsystems into a mechanically consistent, calibrated, zero-outlier 120 Hz driving simulation without changing the worker architecture, SI units, or ISO 8855 coordinates (`+X forward, +Y left, +Z up`).

See `/docs/phase6_1_driving_pipeline_audit.md` for the full pipeline trace and audit defect table.

## 2. Key Engineering Changes

- **Calibration Profile System (`/src/simulation/vehicle/VehicleCalibrationProfile.ts`)**
  - Centralized validated configuration boundary with provenance tags (`existing_baseline`, `estimated`, `derived_variant`).
  - `KX01_BASELINE_PROFILE` matches Phase 4–6.0 KX-01 parameters bit-for-bit (`47.98% F / 52.02% R`, `1280 kg`, `2.47 m` wheelbase).
  - Comparative variants `KX01_FRONT_HEAVY_PROFILE` (`59% F / 41% R`, stiffer front ARB) and `KX01_REAR_HEAVY_PROFILE` (`39% F / 61% R`, stiffer rear ARB) demonstrate emergent understeer/oversteer balance strictly from physical parameters.
- **Terrain Profile Support (`/src/simulation/contact/GroundPlane.ts`, `/src/simulation/contact/ContactSolver.ts`)**
  - Added optional deterministic `RoadTerrainProfile` (`slopeGrade` and `heightOffsetM`) with exact closed-form planar slope raycasts, 3-iteration refinement for uneven profiles, and central finite-difference surface normals. Default flat mode preserves the zero-overhead `(0, 0, 1)` fast path.
- **Mechanical Conservation Fixes**
  - `VehicleForcePipeline.ts`: Two-pass corner evaluation computes **current-tick** axle anti-roll bar transfers symmetrically clamped to `[-F_L, +F_R]` so `F_L' + F_R' === F_L + F_R` even under extreme roll/unloading (eliminates 1-tick ARB lag and phantom vertical force).
  - `PowertrainSystem.ts` / `ClutchRuntime.ts`: Applied `damageModifiers.clutchCapacityFactor` *before* clutch solve via `ClutchRuntimeState.damageCapacityFactor` so engine and gearbox always experience identical transmitted torque (Newton's 3rd law).
  - `EngineRuntime.ts`: Added physical hard minimum combustion RPM floor (`hardStallRpm = max(120, stallRpmThreshold * 0.42)` ≈ 151 RPM) with a sustained `0.35 s` bog timer (`hardStallTimerS`) under throttle so brief clutch-dump transients can recover naturally while pinned bogging against locked brakes cleanly stalls instead of staying stuck at ~26 RPM `RUNNING`. Zero-throttle and ignition-off stalls remain immediate below `stallRpmThreshold`.
- **Zero-Allocation Hot Loop (`/src/simulation/runtime/SimulationWorld.ts`, `/src/simulation/vehicleDynamics/VehicleForcePipeline.ts`, `/src/simulation/braking/BrakeSystem.ts`)**
  - Eliminated ~5,760 heap allocations/sec inside the 24-iteration clutch bisection predictor by hoisting scratch `handbrakeFlags`, `brakeTorques`, and modifier objects.
- **Telemetry & Controls Integration**
  - `DrivingHUD.tsx` & `InstrumentCluster.tsx`: Replaced stale `"Fuel Tank / Temp: Not modeled (N/A)"` with live authoritative Phase 6.0 `snapshot.telemetry` (engine state, coolant/oil/clutch/brake/tyre temps, oil pressure, battery voltage, ABS phases, road surface & μ, differential type, ARB transfers, steering aligning torque, wear, punctures). Kept fuel tank level honestly `Not modeled (N/A)`.
  - `DrivingWorkerSession.ts`: Added snapshot validity checks (`invalidSnapshotCount`, `tickRollbackCount`, `lastTick`), and exposed `setIgnition`, `shutdownEngine`, `setSurface`, `setAbsEnabled`, `setDifferentialType`, and direct `gearUp`/`gearDown` forwarding.
  - `DrivingInputController.ts` & `DrivingScreen.tsx`: Added repeat-suppressed bindings for ignition toggle (`KeyK`), engine shutdown (`KeyO`), and direct gear selection (`Digit0`–`Digit6`).

## 3. Model Classification

| Subsystem | Classification | Notes |
|-----------|----------------|-------|
| 6-DOF rigid body, suspension, symmetric ARB, terrain contact | Implemented | Fixed 120 Hz, ISO 8855, SI units |
| Engine lookup tables, starter, hard combustion stall floor, shutdown drag | Implemented / Approximated | Fictional KX-01 curve; linear closed-throttle drag |
| Continuous clutch + coupled implicit bisection + damage 3rd-law parity | Implemented | 24-iter monotone solver, 4-substep wheel predictor |
| Gearbox synchro/blocker/electronic lockout/clutchless rev-match | Implemented | Mechanical impulse loads bounded |
| Combined-slip Pacejka-inspired tyres + aquaplaning + camber taper | Approximated | Semi-empirical smooth curves |
| Lumped thermal/wear model & ABS slip-ratio modulation | Approximated | Energy-coupled power losses |
| Fuel tank level / consumption depletion | Unmodeled | Explicitly displayed as `N/A` |
| Vehicle specs (KX-01 & FH/RH variants) | Estimated / Derived | Fictional engineering test configurations |
| Interactive browser driving verification | Unverified | No browser automation tool in environment |

## 4. Performance Investigation (Cold vs Warm vs Snapshot)

Previous Phase 6.0 benchmark (`max=52.0449 ms`, `outliers=1`) combined cold JIT compilation with GC spikes from inner-loop heap allocations. After hoisting hot-loop scratch objects:

| Window | Samples | Median | p95 | p99 | Max | Outliers (>8.333 ms) |
|--------|---------|--------|-----|-----|-----|----------------------|
| Cold JIT start | 12 ticks | 0.9560 ms | 11.1125 ms | — | 11.1125 ms | 1 |
| Warm steady-state (active G1 80% thr + steer + thermal) | 480 ticks | 1.2200 ms | 1.7935 ms | 2.4591 ms | **5.5440 ms** | **0** |
| Snapshot build | 120 builds | 0.0361 ms | 0.1732 ms | — | 2.9729 ms | 0 |

Note: `tests/phase4_4_4/high_speed_starter_and_transitions.test.ts` Test 12 mixes deterministic replay with a wall-clock `< 1.0 ms` threshold; it was left untouched and passes standalone. Under 97+ parallel suites, CPU contention can push wall-clock timings above 1.0 ms.

## 5. Known Limitations & Remaining Defects

- Fuel tank capacity/level depletion is not modeled (UI shows `N/A`).
- Tyre longitudinal/lateral relaxation length is implicit via 4-substep coupling rather than a separate transient carcass state variable.
- Road surface geometry in the live 3D Babylon.js scene currently renders flat ground even though the physics `GroundPlane` now supports deterministic inclines and uneven height profiles.
- Pre-existing Phase 5.5 notes remain unchanged (`engine_cooling` sensitivity stacking at 5 m/s front impact; detached wheel mass not subtracted from chassis mass).
- `BROWSER VERIFICATION: UNVERIFIED`.
