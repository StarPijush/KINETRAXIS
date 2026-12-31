# Phase 5.4 — Complete Vehicle Damage, Component Failure & Mechanical Consequence System

## 1. Phase 5.3 Damage Calibration Audit

Before adding Phase 5.4 damage systems, the Phase 5.3 structural scenarios were audited quantitatively against `KX01StructuralChassis.ts` and `StructuralMaterial.ts`:

| Scenario | Peak Force | Approx. Impulse | 1280 kg $\Delta v$ eq. | Max Disp. | Plastic Strain | Broken | `nonFiniteGuards` |
|---|---|---|---|---|---|---|---|
| `D_side_impact` (Phase 5.3) | `270 kN` | `90.0 kN·s` | `70.31 m/s` (253 km/h) | `463.4 mm` | `0.00%` | `1` | `0` |
| `F_yield` (Phase 5.3) | `640 kN` | `240.0 kN·s` | `187.5 m/s` (675 km/h) | `901.55 mm` / `3.48 m`* | `12.57%–16.02%` | `18–20` | `0` |
| `G_fracture` (Phase 5.3) | `1,520 kN` | `760.0 kN·s` | `593.8 m/s` | `530.6 mm` | `13.18%` | `2` | `0` |
| Low-speed ref. (`5 m/s`) | `64 kN` | `6.4 kN·s` | `5.00 m/s` (18 km/h) | `12.0 mm` | `0.00%` | `0` | `0` |

*Audit note: `F_yield` measured at end of 45 continuous loading ticks produces extreme post-fracture run-out because of the `240 kN·s` impulse (`nonFiniteGuards = 0`, no solver blow-up).*

### Confirmed Audit Findings
1. **Large displacements in Phase 5.3 were caused by deliberately extreme test loads** (`90–760 kN·s`), NOT numerical solver instability (`nonFiniteGuards = 0`).
2. **Confirmed parameter discrepancy:** `KX01StructuralChassis.ts` hardcodes `rail` yield limits at `maxT = 190 kN` / `A = 14 cm²` (`136 MPa`), while `StructuralMaterial.ts` lists `chassis_spaceframe_proto` tensile strength as `500 MPa` (3.7× difference). `rail` stiffness `3.6 MN/m` is also intentionally softer than solid steel FEA (`~370 MN/m`) as a stable 120 Hz XPBD surrogate.
3. **Energy balance drift (`Eerr`):** Negative drift (`-34 kJ` to `-905 kJ`) reflects bending/torsional damping and fracture energy release not yet summed into axial `dampingEnergyLossJ`.

## 2. Implemented Damage Architecture (`src/simulation/damage/`)
- **`DamageTypes.ts`:** Condition state machine (`healthy | worn | damaged | critical | failed | detached`), attachment state machine (`attached | compromised | releasing | detached`), category-specific physical parameters, event schema, dependency edges, modifiers, diagnostics, and snapshot types.
- **`DamageManager.ts` (Phase 5.4.1):** UI-independent authoritative manager with validated component registration, monotonic forward-only transitions, per-`(componentId, sourceEventKey)` deduplication, sequential `dmg_XXXXXX` IDs, listener hooks, and `repairComponent()` / `resetAll()` foundation.
- **`DamagePropagation.ts` (Phase 5.4.5):** Explicit mechanical load-path BFS propagation engine (max depth 4, visited-edge cycle guard) and idempotent detachment state machine with real world release velocity (`v_com + ω × r + recoil`) and optional `CollisionWorld` sphere proxy registration/removal.
- **`VehicleDamageSystem.ts` (Phases 5.4.2–5.4.6):** Registers **52 KX-01 mechanical components**:
  - Chassis regions (4): `chassis_front`, `chassis_rear`, `chassis_cabin`, `chassis_side`
  - Per-corner × 4 (36): `susp_spring_*`, `susp_damper_*`, `susp_arm_*`, `susp_mount_*`, `tyre_*`, `wheel_rim_*`, `wheel_bearing_*`, `wheel_assembly_*` (detachable), `axle_*`
  - Steering (4): `steer_rack`, `steer_column`, `steer_linkage_fl`, `steer_linkage_fr`
  - Engine (4): `engine_block`, `engine_cooling`, `engine_lubrication`, `engine_mount`
  - Drivetrain (4): `clutch`, `gearbox`, `driveshaft`, `differential`

## 3. Mechanical Consequences (Strictly Mode-Gated)
Default production mode (`rigid_body`) receives `undefined` modifiers, preserving **bit-exact identical physics**.
- **Suspension (`SuspensionUnit.ts`, `SuspensionSystem.ts`):** `springFactor`, `dampingFactor`, and `collapsed` bottomed strut state.
- **Wheels & Tyres (`WheelAssembly.ts`, `VehicleForcePipeline.ts`):** Punctured tyre pressure loss & grip reduction, effective radius drop, rim bend ratio, bearing drag torque & viscous drag increase, and zeroed road contact/forces on detached wheels.
- **Steering (`SteeringSystem.ts`, `VehicleForcePipeline.ts`):** Reduced authority, alignment pull offset (`steerOffsetRad`), reduced rate, and locked failure state.
- **Chassis (`VehicleDamageSystem.ts`):** Authoritative sync from Phase 5.3 `StructuralSolver` fracture events and live mount displacements (no duplicate chassis model).
- **Engine & Drivetrain (`PowertrainSystem.ts`):** Torque scaling, added internal friction, lubrication-failure shutdown, clutch torque capacity scaling, gearbox efficiency & max-gear restriction, differential torque factor, and complete driveline/axle disconnect.

## 4. Visualization & Repair Foundation (`5.4.6`)
- `src/rendering/driving/DamageVisualizer.ts`: Read-only, dev-only Babylon.js overlay coloring components by condition state and rendering detached bodies at their authoritative world transforms.
- Repair/reset foundation: `DamageManager.repairComponent(id)` and `VehicleDamageSystem.resetAll(structuralSolver?, collisionWorld?)` cleanly restore components, attachments, detached bodies, and modifiers. No repair economy or shop UI is implemented.

## 5. Known Limitations & Provenance
- Impulse scales (`4.5–12 kN·s`), degradation curves, and propagation attenuation weights are `ESTIMATED` / `PLACEHOLDER` prototype values — **not** crash-certified data or real-world component failure curves.
- Cooling and lubrication damage use explicit component-condition states (`coolingEffectiveness`, `lubricationEffectiveness`); full transient thermal/fluid simulation (coolant °C, oil pressure bar) is **not** implemented and **no fake telemetry is invented**.
- Only `wheel_assembly_*` components carry physical detachment rigid-body proxies in Phase 5.4.
