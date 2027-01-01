# KINETRAXIS — Phase 6.0 Audit & Implementation Plan

Date: 2026-12-31
Target Scope: Phase 6.0 — Realistic Driving Physics & Complete Driver-Controlled Vehicle Operation
Stop Gate: Strictly Phase 6.0 only (no Phase 6.1 or unrelated work)
Architecture: React 19 + TypeScript + Vite + Babylon.js, dedicated 120 Hz Web Worker, strict SI units, ISO 8855 (`+X forward, +Y left, +Z up`)

---

## 1. Baseline Audit (Pre-Phase 6.0 State)

Every existing simulation subsystem was audited directly from source code prior to Phase 6.0 modifications:

| Subsystem | Source Files | Pre-Phase 6.0 Classification | Key Findings & Gaps |
| --- | --- | --- | --- |
| **Engine Torque & Lookup** | `src/simulation/powertrain/EngineRuntime.ts` | `APPROXIMATED` | Uses Phase 1 compiled WOT lookup tables with throttle curve, idle governor, closed-throttle drag, and soft fuel-cut rev limiter. Missing `CRANKING`, `STALLING`, `SHUTTING_DOWN`, `FAILED` states, ignition switch, battery SOC/voltage sag, starter health, oil viscosity friction coupling, and thermal/over-rev damage accrual. |
| **Starter Motor** | `EngineRuntime.ts` (`requestStart`, `stepStarter`) | `APPROXIMATED` | Physical torque vs cranking drag cranking loop with clutch/speed safety interlocks, abort, and timeout. Missing battery charge drain/voltage sag, starter health degradation, and explicit `CRANKING` → `STARTING` phase separation. |
| **Clutch** | `src/simulation/powertrain/ClutchRuntime.ts` | `APPROXIMATED` | Strong backward-Euler coupled solver (`evaluateCoupled`, `evaluateImplicit`) eliminates high-speed bang-bang cycles. Lacks continuous bite-point friction zone curve, slip energy dissipation (`P_slip = |τ·ω_slip|`), clutch temperature, wear, thermal fade, and failure altering capacity. |
| **Gearbox** | `src/simulation/powertrain/GearboxRuntime.ts` | `APPROXIMATED` | Signed ratios for `R`, `N`, `1..N`, torque multiplication, efficiency, clutch interlock, symmetric F/R speed interlock. Lacks clutchless shifting, synchro phase/progress/wear, grinding, missed shifts, torque interruption, rev matching, mechanical reverse-abuse physics (blocker ring / unguarded forced engagement shock loads). |
| **Differential & Driveline** | `src/simulation/powertrain/DifferentialRuntime.ts`, `DrivetrainRuntime.ts` | `PLACEHOLDER` (torque split) / `APPROXIMATED` (reduction) | Equal torque split (`output / drivenWheelCount`) only; does not differentiate `open`, `lsd`, or `locked` torque transfer from left/right wheel speed differences, nor driveline backlash/wind-up. |
| **Steering** | `src/simulation/steering/SteeringGeometry.ts`, `SteeringSystem.ts` | `APPROXIMATED` | Accurate low-speed Ackermann inside/outside angles, speed-sensitive lock taper, rate limit, self-centering, Phase 5.4 damage hooks. Missing steering rack displacement telemetry, column compliance, and pneumatic/caster self-aligning torque feedback. |
| **Suspension** | `src/simulation/suspension/SuspensionUnit.ts`, `SuspensionSystem.ts` | `APPROXIMATED` | Linear spring + preload + asymmetric bump/rebound viscous damper + C1-smooth progressive bump stop + Phase 5.4 damage hooks. Missing anti-roll bars (ARBs), layout differentiation (`macpherson`, `double_wishbone`, `multi_link`, `solid_axle`, `torsion_beam`), kinematic camber/toe gain curves, and unsprung mass metadata. |
| **Weight Transfer** | `RigidBody.ts` + `SuspensionSystem.ts` + `ContactSolver.ts` | `PHYSICALLY MODELED` | Longitudinal and lateral weight transfer emerge naturally from 3D chassis pitch/roll moments applied at contact patches and strut mounts. **No separate analytical weight-transfer term may be added** (would double-count). ARBs redistribute vertical corner forces between left/right wheels without double-counting. |
| **Tyre Model** | `src/simulation/tyres/TyreForces.ts`, `TyreModel.ts`, `TyreParameters.ts` | `ESTIMATED` | Bounded Pacejka-inspired sin(C·atan(B·s)) pure curves with friction-circle combined slip saturation, load sensitivity, rolling resistance, analytical longitudinal damping slope for implicit stability. Missing relaxation length, camber thrust, tyre carcass specs (width/aspect/rim/pressure/compound), temperature grip window, wear, puncture/pressure loss, aquaplaning, and slip power output. |
| **Road Surfaces** | `src/simulation/contact/GroundPlane.ts` | `PLACEHOLDER` | Flat horizontal plane with a single scalar `frictionCoefficient`. Missing the 9 Phase 6.0 road surfaces (`dry_asphalt`, `wet_asphalt`, `gravel`, `dirt`, `mud`, `sand`, `grass`, `snow`, `ice`). |
| **Braking & ABS** | `src/simulation/braking/BrakeSystem.ts` | `APPROXIMATED` | Pedal × total torque × front bias + rear handbrake. Missing hydraulic line pressure, disc heating, pad wear, thermal fade, fluid vapor lock, and slip-based ABS cycling. |
| **Thermal System** | (none) | `NOT IMPLEMENTED` | Zero runtime thermal tracking for coolant, oil temp/pressure, intake, exhaust, clutch, brakes, tyres, or transmission. |
| **Controls & Worker Protocol** | `SimulationCommands.ts`, `CommandValidation.ts`, `SimulationWorkerProtocol.ts` | `APPROXIMATED` | Supports throttle, brake, clutch, handbrake, steer, direct gear, start/restart, sim speed. Missing ignition toggle, shutdown, sequential gear up/down, surface selection, ABS toggle, differential mode selection. |
| **Telemetry & Snapshots** | `SimulationSnapshot.ts`, `SnapshotBuilder.ts` | `APPROXIMATED` | Covers core RPM/torque/speed/gear/clutch/wheel/vehicle/structural/damage telemetry. Missing full Phase 6.0 engine operation state, thermal temps, oil pressure, clutch wear/temp/slip power, gearbox synchro/grind/outcome, diff split, road surface, ABS state, brake temp/fade/wear, tyre temp/wear/pressure/aquaplaning, ARBs, and aligning torque. |

---

## 2. Backward-Compatibility Contract

Verified existing tests enforce strict contracts on default configuration:
- `tests/phase4_4/clutch_interlock.test.ts`: `clutch=0 -> engagement=1`, `clutch=1 -> engagement=0`, `clutch=0.5 -> partial torque > 0`, `manual` shift rejection without clutch (`CLUTCH_NOT_DISENGAGED`), consumed (never queued).
- `tests/phase4_4/manual_transmission.test.ts`: Neutral selectable without clutch; Reverse rejected above `reverseMaxEngagementSpeedMS` in default interlock mode; `DrivingWorkerSession` defaults to Neutral and never optimistically overrides worker state.
- `tests/phase4_4_4/high_speed_starter_and_transitions.test.ts`: Zero sawtooth reversals across 40–150 km/h (`maxAbsClutchDelta < 0.25`, `clutchAltFlips <= 2`, `fxAltFlips <= 2`, reaction torque conserved `< 1.0 N·m`), WOT >= 180 km/h, `engineStatus === 'STARTING'` during starter cranking, deterministic bit-exact replay, `< 1.0 ms` average step.

Strategy:
- Preserve `engineStatus` backward compatibility (`CRANKING` maps to `'STARTING'` in legacy `engineStatus` while exposing the complete 8-state `engineOperationState` in telemetry).
- Default `shiftMode` to `'manual_interlock'` so Phase 4.4 tests remain intact; support full `'mechanical_realistic'` shift physics (clutchless shifting, rev matching, grinding, missed shifts, unguarded high-speed reverse experiments) via config option.
- Preserve `ClutchRuntime.evaluateCoupled()` & `evaluateImplicit()` solver structure so high-speed numerical stability remains sawtooth-free.
- Keep default `simulationMode: 'rigid_body'` isolated from experimental soft-body deformation unless enabled.

---

## 3. Dependency-Ordered Implementation Plan

1. **Road Surfaces (`src/simulation/surfaces/RoadSurfaceTypes.ts`) & `GroundPlane.ts`** — 9 road surfaces with documented provenance.
2. **Thermal Subsystem (`src/simulation/thermal/VehicleThermalTypes.ts`, `VehicleThermalSystem.ts`)** — coupled energy-based lumped thermal & wear system (coolant, oil temp/pressure, intake, exhaust, clutch, brakes, tyres, transmission).
3. **Powertrain Upgrades (`EngineRuntime.ts`, `ClutchRuntime.ts`, `GearboxRuntime.ts`, `DifferentialRuntime.ts`, `PowertrainSystem.ts`)** — 8-state engine operation, battery/starter, continuous bite-point clutch, synchro/grinding/missed-shift/reverse-abuse gearbox, `open`/`lsd`/`locked` differential with per-wheel torque split.
4. **Vehicle Dynamics (`TyreParameters.ts`, `TyreForces.ts`, `TyreModel.ts`, `WheelAssembly.ts`, `SteeringSystem.ts`, `SuspensionUnit.ts`, `BrakeSystem.ts`, `VehicleForcePipeline.ts`)** — tyre carcass/temp/wear/pressure/aquaplaning/relaxation/camber, layout-differentiated suspension & ARBs, aligning torque & rack compliance, hydraulic braking & deterministic slip-based ABS.
5. **Runtime, Controls, Worker Protocol & Telemetry (`SimulationConfig.ts`, `SimulationCommands.ts`, `CommandValidation.ts`, `SimulationWorkerProtocol.ts`, `SimulationWorkerClient.ts`, `simulation.worker.ts`, `SimulationRuntime.ts`, `SimulationWorld.ts`, `SimulationSnapshot.ts`, `SnapshotBuilder.ts`)**.
6. **Validation Suite A–AJ (`tests/phase6_0/`)** — 36 physical scenarios + determinism & 120 Hz performance benchmarks.
7. **Documentation & Full Verification** — `/docs/phase6_0_realistic_driving_physics.md`, `compile_applet`, `lint_applet`, `tsc -p tsconfig.test.json`, full test suite, boundary check, worker bundle check, and final 24-section report.
