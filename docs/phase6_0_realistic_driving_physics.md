# KINETRAXIS — Phase 6.0: Realistic Driving Physics & Complete Driver-Controlled Vehicle Operation

## Scope & Architecture
- **Runtime:** Dedicated Web Worker, deterministic fixed `120 Hz` (`Δt = 1/120 s`), strict SI units, ISO 8855 (`+X` forward, `+Y` left, `+Z` up).
- **Boundaries:** Zero `react` or `@babylonjs` imports inside `src/simulation/`, `src/engineering/`, or `src/audio/`.
- **Backward Compatibility:** All 424 prior tests pass with default `'rigid_body'` mode and `'manual_interlock'` shift behavior preserved. Canonical 8-state engine operation is exposed via `telemetry.engineOperationState` while preserving legacy `engineStatus` (`'STARTING'` during cranking, `'IDLE'`, `'REV_LIMITED'`, `'OVER_REV'`).

## Model Provenance & Classification

| Subsystem | Classification | Notes |
| --- | --- | --- |
| 6-DOF Chassis & Rigid-Body Integration | `PHYSICALLY MODELED` | Semi-implicit Euler + normalized quaternion |
| Engine 8-State Machine & Starter/Battery | `APPROXIMATED` | `OFF/CRANKING/STARTING/RUNNING/STALLING/STALLED/SHUTTING_DOWN/FAILED`, voltage sag, alternator recharge, Coulomb ring drag on shutdown |
| Continuous Bite-Point Clutch & Coupled Solver | `PHYSICALLY MODELED` | Cubic Hermite `[0.06..0.94]` friction zone, implicit backward-Euler coupling, `P_slip = |τ_c · ω_slip|`, thermal fade & wear |
| Gearbox Synchros / Grinding / Reverse Abuse | `APPROXIMATED` | Dual mode (`manual_interlock` default, `mechanical_realistic` opt-in), `electronic_lockout` / `blocker_ring` / `none` (bounded `I_eff · |Δω| / Δt_mesh`, zero velocity teleport) |
| Differential (`open` / `lsd` / `locked`) | `PHYSICALLY MODELED` | Conserves `T_L + T_R = T_out`, preload + ramp bias LSD, optional backlash deadzone & wind-up |
| Steering (Ackermann, Rack, Aligning Torque) | `APPROXIMATED` | Speed-sensitive lock taper, rack position `m`, caster trail self-aligning torque from front tyre `Fy` |
| Suspension Layouts & Anti-Roll Bars | `APPROXIMATED` | 5 layouts (`double_wishbone`, `multi_link`, `macpherson`, `torsion_beam`, `solid_axle`) with camber & bump-steer toe gain; ARBs strictly redistribute `±k_arb · (x_L - x_R)` per axle (zero double-counted weight transfer) |
| Tyres & 9 Road Surfaces | `APPROXIMATED` | Simplified Pacejka friction circle + `dry_asphalt`, `wet_asphalt`, `gravel`, `dirt`, `mud`, `sand`, `grass`, `snow`, `ice` |
| Wet Aquaplaning | `APPROXIMATED` | NASA Horne dynamic hydroplaning velocity approximation (`v_hydro ≈ 1.766 · √P_kPa`) |
| Camber Thrust | `APPROXIMATED` | Per-side ISO 8855 sign (`isLeft ? +c : -c`), tapered smoothly to `0` at rest via `tanh(v / 0.25)` |
| Hydraulic Brakes & Slip-Ratio ABS | `APPROXIMATED` | Line pressure (bar), fade & DOT 4 fluid boil vapor lock, per-wheel slip-ratio ABS (`INACTIVE/HOLD/REDUCE/INCREASE`, dump `κ < -0.19`, hold `κ < -0.12`) |
| Lumped Thermal & Wear System | `APPROXIMATED` | Energy-coupled `coolant`, `oilTempC`/`oilPressureKpa`, `intake`, `exhaust`, `transmission`, `clutch`, `brakeDiscs[4]`/`brakeFluid`, `tyres[4]` with warm street grip plateau `[45..92 °C]` and ideal-gas pressure anchored at `48 °C` |
| Driver Controls & Telemetry Snapshot | `PHYSICALLY MODELED` | Authoritative worker commands (`SET_IGNITION`, `SHUTDOWN_ENGINE`, `GEAR_UP`, `GEAR_DOWN`, `SET_SURFACE`, `SET_ABS_ENABLED`, `SET_DIFFERENTIAL_TYPE`) & frozen `DrivingTelemetrySnapshot` |

## Validation Summary (Scenarios A–AJ)
- **A–N (`tests/phase6_0/powertrain_scenarios.test.ts`):** Ignition-off rejection, cranking voltage sag & start, dead battery, failed starter, shutdown/restart cycle, idle & throttle response, rev limiter, sustained over-rev failure, stall & restart, continuous bite-point clutch, rev-matched vs grinding clutchless shift, 200 km/h reverse lockout matrix (zero velocity teleport), open/LSD/locked torque split conservation, optional driveline backlash wind-up.
- **O–AD (`tests/phase6_0/vehicle_dynamics_scenarios.test.ts`):** Ackermann geometry, rack & aligning torque, speed taper, squat/dive with conserved `ΣFz`, ARB L/R redistribution, all 5 suspension layout curves, 9 road surface ordering, sand/mud/snow resistance & sinkage, aquaplaning curve, hydraulic line pressure, ABS vs ABS-off on ice, rear handbrake lock, combined-slip friction circle, countersteer yaw recovery, resting camber symmetry, low-speed static brake hold.
- **AE–AJ (`tests/phase6_0/thermal_controls_and_bench.test.ts`):** Engine/oil heating & viscosity pressure drop, clutch slip fade & wear, brake disc fade & fluid boiling, tyre slip heating/wear/puncture, transmission loss heating, worker protocol validation, frozen `DrivingTelemetrySnapshot`, bit-exact deterministic replay, and 120 Hz performance benchmark.

## Benchmark Results (120 Hz Tick Budget = 8.3333 ms)
Measured across 240 steady driving ticks (after 20 warm-up ticks) in Node.js with full thermal, ABS, road surface, ARB, camber, differential split, and telemetry active:
- **Median:** `0.2181 ms` (`2.6%` of budget)
- **p95:** `0.6587 ms` (`7.9%` of budget)
- **Max:** `52.0449 ms` (`1` GC/JIT outlier > `8.3333 ms`)

## Known Limitations
- Flat single-plane road height (`z = heightM`) with surface catalog switching; 3D deformable terrain/rutting is not implemented.
- Lumped thermal capacitance uses estimated passenger-car constants (`ESTIMATED`/`APPROXIMATED`), not CFD/FEA-calibrated bench maps.
- Pre-existing Phase 5.5 notes remain unchanged (`engine_cooling` sensitivity stacking at 5 m/s front impact and detached wheel mass not subtracted from chassis mass).
- Browser UI visual verification is `UNVERIFIED` in this headless environment.
