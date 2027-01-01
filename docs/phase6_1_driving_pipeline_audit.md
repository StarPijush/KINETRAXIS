# KINETRAXIS — Phase 6.1.1 Complete Driving Pipeline Audit

## 1. Actual Runtime Pipeline (Traced in Repository)

```text
Driver Input (Keyboard / Touch / Gamepad)
  → DrivingInputController (src/rendering/driving/DrivingInputController.ts)
      - merges keyboard > touch > gamepad, shapes steering curve, deduplicates within epsilon=0.002
  → DrivingWorkerSession (src/rendering/driving/DrivingWorkerSession.ts)
      - enforces single worker lifecycle, staleness tracking, snapshot health validation
  → SimulationWorkerClient → Web Worker (src/simulation/workers/simulation.worker.ts)
      - validates sequenced MainToWorkerMessage payloads
  → SimulationRuntime.executeSingleTick() (src/simulation/runtime/SimulationRuntime.ts, fixed 120 Hz)
      - CommandQueue.drainForTick(tick) → applyCommand(cmd)
      - SimulationWorld.step(config, dtS, tick) (src/simulation/runtime/SimulationWorld.ts)
          1. Compute per-side driven wheel ω_L, ω_R & read-only brake torque preview (peekPerWheelBrakeTorqueNm)
          2. PowertrainSystem.stepPowertrainForVehicle():
               a. GearboxRuntime.applyGearRequest() (manual_interlock or mechanical_realistic)
               b. EngineRuntime.stepStarter() if cranking, OR EngineRuntime.evaluateTorque()
               c. ClutchRuntime.evaluateCoupled() (24-iter monotone bisection calling 4-substep wheel predictor)
               d. EngineRuntime.integrate() using exact same precomputed EngineStepOutput
               e. GearboxRuntime.update() → DifferentialRuntime.updateSplit() (open / LSD / locked)
          3. VehicleDynamicsSystem.step() → VehicleForcePipeline.execute():
               a. SteeringSystem.update() (speed-sensitive scale + rate limit + Ackermann FL/FR)
               b. BrakeSystem.computePerWheelBrakeTorqueNm() (hydraulic pressure, fade, fluid boil, ABS)
               c. Clear ForceAccumulator, apply gravity (-m·g·Z)
               d. Corner pass 1: Strut world geometry, GroundPlane/ContactSolver raycast, suspension spring/damper/bump-stop
               e. Symmetric axle ARB transfer using current-tick compression delta (strict vertical conservation)
               f. Corner pass 2: Normal load Fz, hub pos, contact-patch velocity, 4-substep wheel/tyre integration, force accumulation
               g. RigidBodyIntegrator.integrate() (semi-implicit Euler + normalized quaternion)
               h. Post-step hub re-sync (eliminates 1-tick visual hub lag)
               i. SteeringSystem.updateAligningTorque() & VehicleDiagnosticsUpdater.update()
          4. VehicleThermalSystem.step() (lumped energy-coupled temperatures, wear, pressure, seizure check)
          5. Optional CollisionWorld impulse response + optional opt-in hybrid structural/damage pipeline
          6. Mirror authoritative wheel/tractive/speed telemetry into legacy powertrain state
  → SimulationRuntime.createSnapshot() → DrivingTelemetrySnapshot
  → Worker Transferable / SharedArrayBuffer → SnapshotInterpolator → Babylon.js DrivingScene + InstrumentCluster / DrivingHUD
```

## 2. Specific Defects Identified During Audit (Fixed in Phase 6.1)

| # | Location | Defect | Fix Applied |
|---|----------|--------|-------------|
| 1 | `VehicleForcePipeline.ts` | ARB transfer used `prevCompressionsM` (1-tick lag) and clamped each side independently via `Math.max(0, F + arb)` — injecting phantom net vertical force when one corner unloaded. | Two-pass corner evaluation using **current-tick** compression deltas with symmetric clamping `-F_L ≤ effArb ≤ F_R` so `F_L' + F_R' === F_L + F_R`. |
| 2 | `PowertrainSystem.ts` | Under `damageModifiers.clutchCapacityFactor < 1`, full `clutchTorqueNm` reacted on the engine while only scaled torque reached the gearbox (violated Newton's 3rd law). | Applied damage capacity factor via `clutch.damageCapacityFactor` inside `ClutchRuntime` *before* solving so engine and gearbox receive identical torque. |
| 3 | `GroundPlane.ts` / `ContactSolver.ts` | Strictly flat horizontal plane (`z = heightM`, normal `+Z`), preventing physically genuine hill-start and uneven-road validation. | Added optional deterministic `RoadTerrainProfile` (`incline` / `uneven` / `custom` height + finite-difference normal). Default flat mode preserves exact `(0,0,1)` zero-overhead fast path. |
| 4 | `SimulationWorld.ts` / `VehicleForcePipeline.ts` | Inner bisection loop (24×/tick × 2 wheels) allocated fresh `tyreMods` and `brakeTorques` objects every call (~5,760 allocs/sec), feeding GC pauses/outliers. | Replaced with reusable pre-allocated scratch tuples and per-corner modifier objects (zero per-tick heap allocations in hot loop). |
| 5 | `DrivingHUD.tsx` / `InstrumentCluster.tsx` | Still displayed `"Fuel Tank / Temp: Not modeled (N/A)"` and `unsupportedTelemetry` nulls for coolant temp, oil temp, and battery voltage despite Phase 6.0 populating real authoritative `snapshot.telemetry`. | Surfaced real Phase 6.0 `snapshot.telemetry` values (engine state, coolant/oil/clutch/brake/tyre temps, oil pressure, battery voltage, ABS, road surface, differential, ARB transfers, steering torque, wear, puncture). Kept `fuelLevelPct: null` honestly as unmodeled. |
| 6 | `DrivingWorkerSession.ts` / `DrivingInputController.ts` | Session port omitted `setIgnition`, `shutdownEngine`, `gearUp`, `gearDown`, `setRoadSurface`, `setAbsEnabled`, `setDifferentialType`; keyboard lacked ignition/shutdown/direct-gear bindings; snapshot validity (tick rollback / non-finite telemetry) wasn't tracked in session state. | Extended session port & controller bindings (`KeyK` ignition toggle, `KeyO` shutdown, `Digit0`–`Digit6` direct gears), added `SnapshotHealth` diagnostics (`invalidSnapshotCount`, `tickRollbackCount`, `staleSnapshot`). |
| 7 | `VehicleConfig.ts` | No centralized calibration profile boundary or preset support for comparing handling variants (e.g., front-heavy vs rear-heavy vs baseline KX-01). | Created `src/simulation/vehicle/VehicleCalibrationProfile.ts` with strict physical validation, provenance tags, and `KX-01` baseline / front-heavy / rear-heavy calibration profiles. |

## 3. Verified Non-Defects (Clean Existing Architecture)

- Single 120 Hz fixed-timestep Web Worker architecture preserved.
- Zero React or Babylon.js imports in `src/simulation`, `src/engineering`, or `src/audio` (`BOUNDARY_CLEAN`).
- Post-integration wheel hub re-sync (`5b`) already prevents 1-tick visual hub lag.
- Contact normal forces are exclusively owned by `ContactSolver` in `rigid_body` mode (zero double-counting with `CollisionWorld`).
- `PowertrainSystem` uses the exact same `EngineStepOutput` for implicit clutch solving and crankshaft integration (zero duplicate torque evaluation).
- `ClutchRuntime.evaluateCoupled` converges monotonically via bisection with exact 4-substep tyre-damped wheel prediction.
