# Phase 5.2.5 — KX-01 Structural Chassis Prototype

## 1. Repository-Matched Envelope Geometry (ISO 8855, Chassis-Local Frame)
Directly matched to `createKx01VehicleConfig()` in `src/simulation/vehicle/VehicleConfig.ts`:
- **Total length:** `4.18 m` (`+2.09 m` front bumper to `-2.09 m` rear bumper)
- **Outer width:** `1.88 m` (`±0.94 m` outer rocker/side-impact links)
- **Height above ground:** `1.26 m` (`zRoof = +0.75 m` above nominal CoM height `0.51 m`)
- **Wheelbase:** `2.47 m` (`frontAxleX = +1.285 m`, `rearAxleX = -1.185 m`, CoM offset `-0.05 m`)
- **Front / rear track widths:** `1.66 m` (`±0.83 m` axle nodes)
- **Floor clearance:** `zFloor = -0.17 m` (`0.34 m` above ground at static ride height, matching Phase 5.1 chassis collider clearance)
- **Total structural mass:** `1,280 kg` (normalized across all chassis nodes)

## 2. Structural Regions
Built as a single connected, 3D triangulated space-frame with floor X-bracing, side shear diagonals, internal 3D diagonals, and bulkhead cross-bracing:
1. `front_section` (front bumper/crash bulkhead & front bays)
2. `front_cross_member` (front axle lower mounts & strut towers)
3. `left_rail` & `right_rail` (main lower & upper longitudinal rails)
4. `cabin_section` (firewall, central floor, rear bulkhead, A-pillars, roof rails, roll-hoop crown)
5. `side_links` (outer door/rocker side-impact links at `±0.94 m`)
6. `rear_cross_member` (rear axle mounts & strut towers)
7. `rear_section` (rear longitudinal bay & rear bumper bulkhead)

## 3. Provenance & Limitations
- Outer envelope, wheelbase, track width, CoM offset, and mass are **matched to existing repository config (`KX-01`)**.
- Internal station coordinates, beam cross-sections, stiffnesses (`1.9–3.6 MN/m`), damping (`1.3–2.2 kN·s/m`), and yield limits (`85–190 kN`) are **`ESTIMATED` / `PLACEHOLDER` prototype values** — NOT certified crash data, production CAD, or 3D FEA.

## 4. Controlled Test Scenarios (`KX01StructuralScenarios.ts`)
- `A_static_equilibrium` — 1g gravity resting sag
- `B_front_impact` — `-X` bumper impact load
- `C_rear_impact` — `+X` rear bumper impact load
- `D_side_impact` — `-Y` left sill lateral impact load
- `E_vertical_load` — `-Z` roof/cabin downward load
- `F_asymmetric_corner_load` — diagonal front-left corner impact
- `G_release_recovery` — load, release, and damped recovery
- `H_repeated_load_release` — 3 repeated cyclic load/release pulses
