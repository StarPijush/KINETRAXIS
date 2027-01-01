# Phase 5.5 — Vehicle Damage Calibration, Physical Validation & Runtime Integration

**Target Vehicle:** KX-01 Roadster (`1,280 kg`, wheelbase `2.47 m`, track `1.66 m`)  
**Coordinate System:** ISO 8855 (`+X` forward, `+Y` left, `+Z` up)  
**Units:** Strict SI (`m`, `kg`, `s`, `N`, `N·m`, `N·s`, `Pa`, `rad`, `J`)  
**Production Mode Default:** `rigid_body` (bit-exact unchanged; hybrid structural + damage pipeline is strictly opt-in)  
**Validation Scope:** Prototype physics verification and calibration audit — **NOT** certified crash testing or 3D finite-element analysis (FEA).

---

## 1. Structural Material Audit & Single-Source Calibration (5.5.1)

### Discrepancy Identified (Pre-Phase 5.5)
- `src/simulation/structural/StructuralMaterial.ts` declared `chassis_spaceframe_proto` with `tensileStrengthPa = 500 MPa`, `compressiveStrengthPa = 340 MPa`, `failureStrain = 0.15`.
- `src/simulation/structural/vehicles/KX01StructuralChassis.ts` attached `materialId: 'chassis_spaceframe_proto'` as metadata **only**, while hardcoding per-member force limits equating to `135.7–147.4 MPa` tensile / `107.1–118.2 MPa` compressive and `breakStrain = 0.24–0.28` — a **3.4–3.7× strength discrepancy** and **1.6–1.9× failure-strain discrepancy**.

### Resolution Implemented
1. Extended `StructuralMaterial` with validated optional engineering fields: `yieldTensilePa`, `yieldCompressivePa`, and `sectionBucklingFactor` (`(0, 1]`).
2. Added `deriveBeamLimitsFromMaterial(material, crossSectionAreaM2, options?)` in `src/simulation/structural/StructuralBeam.ts` as the **single authoritative derivation path**:
   - `maxTensionN = yieldTensilePa × A × tensionSectionFactor`
   - `maxCompressionN = yieldCompressivePa × A × compressionSectionFactor`
   - `breakStrain = material.failureStrain`
   - `hardeningRatio = material.hardeningRatio ?? 0.15`
   - `fractureStressMultiplier = max(1.15, max(σ_u,t/σ_y,t, σ_u,c/σ_y,c))`
3. Refactored `KX01StructuralChassis.ts` to eliminate all hardcoded Newton/strain literals and derive 100% of beam limits from `DEFAULT_STRUCTURAL_MATERIALS[materialId]`.

| Material ID | `E` (GPa) | `ρ` (kg/m³) | `σ_y,t` (MPa) | `σ_u,t` (MPa) | `σ_y,c` (MPa) | `σ_u,c` (MPa) | `sectionBucklingFactor` | `failureStrain` | `hardeningRatio` | Provenance |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `mild_steel` | 200.0 | 7850 | 250 | 400 | 210 | 250 | 0.70 | 0.20 | 0.12 | `REFERENCE_VALUE` |
| `hsla_steel` | 205.0 | 7850 | 380 | 550 | 310 | 380 | 0.65 | 0.14 | 0.15 | `ESTIMATED` |
| `aluminum_6061` | 68.9 | 2700 | 276 | 310 | 245 | 276 | 0.60 | 0.12 | 0.10 | `REFERENCE_VALUE` |
| `chassis_spaceframe_proto` | 185.0 | 7800 | 280 | 460 | 220 | 340 | 0.50 | 0.20 | 0.15 | `PLACEHOLDER` |

| KX-01 Member Class | Area `A` (m²) | `k` (N/m) | `c` (N·s/m) | Derived `maxTensionN` (N) | Derived Eff. `σ_y,t` (MPa) | Derived `maxCompressionN` (N) | Derived Eff. `σ_y,c` (MPa) | `breakStrain` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Main Rail (`rail_`) | `1.4e-3` | `3.6e6` | `2,200` | `196,000` | `140.0` | `154,000` | `110.0` | `0.20` |
| Cross-Member (`xmem_`) | `1.1e-3` | `2.9e6` | `1,800` | `154,000` | `140.0` | `121,000` | `110.0` | `0.20` |
| Cabin Cage (`cage_`) | `9.5e-4` | `2.5e6` | `1,600` | `133,000` | `140.0` | `104,500` | `110.0` | `0.20` |
| Diagonal Brace (`brc_`) | `7.5e-4` | `1.9e6` | `1,300` | `105,000` | `140.0` | `82,500` | `110.0` | `0.20` |

*Note:* The `0.50` knockdown factor accounts heuristically for welded hollow-tube HAZ, joints, and local buckling inside a lumped 1D truss (`PLACEHOLDER` / `ESTIMATED`, not certified crash data).

---

## 2. Structural Energy Accounting Audit (5.5.2)

### Gaps Fixed
- Previously, `StructuralSolver.ts` accumulated `dampingEnergyLossJ` for **axial beams only**, omitting bending damping, torsional damping, and elastic energy released at beam fracture.
- `rebaselineEnergy()` did not refresh `diagnostics.energy`, causing stale zero energy snapshots immediately after manual deformation rebaselining.

### Complete Tracked Energy Terms (`StructuralEnergySnapshot`)
| Field | Formula / Source | Physical Meaning |
|---|---|---|
| `kineticEnergyJ` | `0.5 * Σ m_i |v_i|²` | Dynamic node kinetic energy |
| `elasticPotentialEnergyJ` | `0.5 * Σ k_b (L_b - L0_b)²` | Active intact beam elastic energy |
| `bendingPotentialEnergyJ` | `0.5 * Σ k_bend C_b²` | Bending constraint elastic energy |
| `torsionalPotentialEnergyJ` | `0.5 * Σ k_tor Δφ²` | Torsional constraint elastic energy |
| `gravitationalPotentialEnergyJ` | `Σ m_i g (z_i - z_ref)` | Gravitational potential (when `g > 0`) |
| `externalWorkJ` | `Σ F_i · Δx_i + ΔKE_impulse` | Applied forces & impulses |
| `axialDampingEnergyLossJ` | `Σ c_ax v_axial² dt_sub` | Axial beam damping loss |
| `bendingDampingEnergyLossJ` | `Σ c_b v_perp² dt_sub` / `v_chord² dt_sub` | Bending damping loss |
| `torsionalDampingEnergyLossJ` | `Σ c_t ω_twist² dt_sub` | Torsional damping loss |
| `dampingEnergyLossJ` | `axial + bending + torsional` | Total damping dissipation (backward-compatible) |
| `plasticWorkJ` | `Σ F_yield |ΔL_p|` | Permanent elastoplastic dissipation |
| `fractureEnergyJ` | `0.5 * k_b ext_elastic²` at failure tick | Released elastic strain energy (recorded exactly once) |
| `totalPhysicalDissipationJ` | `damping + plastic + fracture` | Total physical energy sinks |
| `energyBalanceErrorJ` / `numericalResidualJ` | `E_total - (E_init + W_ext - W_diss)` | Unmasked numerical residual (XPBD implicit damping) |

### Measured Sample (Single Bar Plastic + Fracture Test)
- `Wp = 318.51 J`, `Wf = 49.34 J`, `Wd_ax = 386.84 J`, `Wext = 2,288.02 J`, `numericalResidualJ = -1,114.84 J` (honestly reported; never clamped to zero).
- Post-fracture ticks confirm `fractureEnergyJ` remains constant (zero double counting).
- Damped axial bar (`64.0 J` initial → `0.0216 J` after 60 ticks): `Wd_ax = 47.59 J`, `numericalResidualJ = -16.39 J` (reflects XPBD backward-Euler implicit numerical damping).

---

## 3. Collision & Damage Calibration Matrix — Scenarios A–L (5.5.3)

All values measured on KX-01 (`1,280 kg`, `chassis_spaceframe_proto`, pinned axle mounts, `enablePlasticity = true`, `enableBeamBreaking = true`, `dt = 1/120 s`):

| ID | Scenario | Impulse `J` (kN·s) | Eq. `Δv = J/m` (m/s) | Peak Disp (mm) | Max Strain (%) | Plastic Strain (%) | Broken Beams | Damage Events | Failed | Detached | `Wf` (J) | Status |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| A | `A_undamaged` | 0.0 | 0.0 | 0.0 | 0.00 | 0.00 | 0 | 0 | 0 | 0 | 0 | `stable` |
| B | `B_ref_5ms_front` | 6.4 | 5.0 | 7.2 | 0.24 | 0.00 | 0 | 6 | 1 | 0 | 0 | `stable` |
| C | `C_front_moderate` | 40.0 | 31.3 | 43.9 | 1.37 | 0.00 | 0 | 12 | 4 | 0 | 0 | `stable` |
| D | `D_side_impact` | 90.0 | 70.3 | 463.4 | 4.79 | 0.00 | 1 | 3 | 1 | 0 | 1,886 | `warning` |
| E | `E_rear_impact` | 80.0 | 62.5 | 78.7 | 3.40 | 0.00 | 0 | 5 | 2 | 0 | 0 | `stable` |
| F | `F_yield_front` | 240.0 | 187.5 | 1,601.4 | 13.60 | 14.50 | 36 | 0 | 0 | 0 | 136,626 | `warning` |
| G | `G_fracture_front` | 760.0 | 593.8 | 418.2 | 8.20 | 11.75 | 6 | 9 | 1 | 0 | 18,545 | `warning` |
| H | `H_torsion_couple` | 24.0 | 18.8 | 33.2 | 1.21 | 0.00 | 0 | 0 | 0 | 0 | 0 | `stable` |
| I | `I_steer_rack_fail` | 7.5 | 5.9 | 0.0 | 0.00 | 0.00 | 0 | 3 | 1 | 0 | 0 | `stable` |
| J | `J_wheel_detach` | 8.5 | 6.6 | 0.0 | 0.00 | 0.00 | 0 | 4 | 2 | 1 | 0 | `stable` |
| K | `K_multi_impact` | 16.5 | 12.9 | 0.0 | 0.00 | 0.00 | 0 | 18 | 0 | 0 | 0 | `stable` |
| L | `L_reset_recovery` | 0.0 | 0.0 | 0.0 | 0.00 | 0.00 | 0 | 0 | 0 | 0 | 0 | `stable` |

### Key Calibration Finding
In `B_ref_5ms_front` (`6.4 kN·s` / `5.0 m/s`), the structural chassis remains **fully elastic** (`7.2 mm`, `0.24%` strain, `0.00%` plastic strain, `0` broken beams). However, `engine_cooling` reaches `failed` because direct collision scaling (`6,400 × 0.65 / 5,000 = 0.832`) stacks with the propagated `chassis_front → engine_cooling` edge (`0.70 × 0.711 = 0.498`, total `1.33 >= 1.0`). Tuning coupled direct+propagated severity attenuation is documented as a Phase 5.6 refinement item.

---

## 4. Damage Curve & Component Failure Validation (5.5.4)

Verified across **23 representative component IDs** spanning all 7 categories (`chassis`, `suspension`, `tyre`, `wheel`, `steering`, `engine`, `drivetrain`) in `tests/phase5_5/calibration_and_damage_curves.test.ts`:
- Monotonic condition transitions: `healthy → worn → damaged → critical → failed (→ detached)` with zero backward transitions.
- Non-increasing `health` and `functionalCapability` strictly bounded in `[0, 1]`.
- All modifier outputs (`springFactor`, `dampingFactor`, `tyreGripFactor`, `tyrePressureRatio`, `bearingDragAddNm`, `steerAuthorityFactor`, `engineTorqueFactor`, `gearboxEfficiencyFactor`, `clutchCapacityFactor`, `diffTorqueFactor`) verified finite and bounded across all 24 incremental severity steps (`0.05` each).
- Isolation verified: failing `tyre_fl`, `wheel_rim_fl`, and `susp_arm_fl` leaves `RR` completely `healthy`.
- Deduplication verified: repeating identical `sourceEventKey` yields `0` duplicate events/propagations.

---

## 5. Detached Wheel Physics Audit & Upgrade (5.5.5)

### Decision: Upgraded Sphere Proxy with Exact Wheel Inertia & Spin Angular Velocity (`sphere_with_wheel_inertia`)
`CollisionWorld` supports `sphere | aabb | obb | plane` (no native cylinder primitive). An `obb` proxy snags unphysically on box edges while rolling. Therefore, detached wheels use an explicitly labelled **`sphere_with_wheel_inertia`** proxy upgraded with:
- Exact wheel `radiusM` (`0.317 m` from `VehicleConfig.ts`) and `widthM` metadata (`0.225 m` front / `0.245 m` rear).
- Exact wheel principal inverse inertia tensor: `I_spin = rotationalInertiaKgM2` (`1.25 kg·m²` F / `1.38 kg·m²` R) around local `+Y` axle, `I_lat = 0.6 × I_spin` around `X, Z`.
- Exact world-space spin angular velocity transferred at release: `ω_wheel_world = ω_body + R(q_body) · [-sin(steer)·ω_spin, cos(steer)·ω_spin, 0]` (ISO 8855 right-hand rule).
- Live quaternion orientation and ballistic gravity integration inside `SimulationWorld` via `stepDetachedBodies(dtS, g, collisionWorld, true)` (no double-integration when `CollisionWorld.step()` is used standalone).
- Clean removal from `CollisionWorld` on `resetAll()`.

*Known Limitation:* `VehicleConfig.chassis.massKg` (`1,280 kg`) does not dynamically subtract `21.5 kg` upon wheel loss in the current rigid-body integrator; `VehicleForcePipeline` zeroes wheel forces/contact/drag when `wheelDetached === true`. Dynamic CoM/mass shift upon detachment is deferred to Phase 5.6.

---

## 6. Full SimulationRuntime Integration & Mode Safety (5.5.6)

- Added optional `simulationMode?: 'rigid_body' | 'structural_prototype' | 'hybrid_test'` (default `'rigid_body'`) and `enableExperimentalDamage?: boolean` (default `false`) to `SimulationConfig`.
- In default **`rigid_body`** mode:
  - `structuralChassis`, `structuralSolver`, `structuralBridge`, and `damageSystem` remain **`null`**.
  - `SimulationSnapshot.structural` and `SimulationSnapshot.damage` are **`undefined`**.
  - Zero runtime allocation or computation overhead; bit-exact identical vehicle trajectories verified.
- In opt-in **`hybrid_test`** mode through `SimulationRuntime`:
  - `CollisionWorld` obstacle events → `StructuralRigidBodyBridge` → `StructuralSolver` → `VehicleDamageSystem` → `VehicleDamageModifiers` & `mountOffsetsBodyM` → `PowertrainSystem` & `VehicleForcePipeline` → frozen `SimulationSnapshot`.
  - Pause/resume (`advanceFrame` returns `0` steps when paused), slow-motion (`simulationSpeed = 0.25`), reset recovery, and bit-exact replay determinism all verified.
- Also fixed per-tick timing hygiene: `SimulationWorld.step()` now calls `damageSystem.resetTimingCounters()` before each tick so diagnostics report true single-tick durations.

---

## 7. Honest Performance Benchmarks (5.5.7)

Measured in Node.js (`tests/phase5_5/runtime_and_detachment_integration.test.ts`, 120 Hz budget = **`8.3333 ms`**):

| Benchmark Stage | Samples | Median (ms) | p95 (ms) | Max (ms) | % of 8.333 ms (med) | Notes |
|---|---:|---:|---:|---:|---:|---|
| `rigid_body_tick` | 200 | `0.1761` | `0.3414` | `1.1230` | `2.1%` | Production default |
| `hybrid_cold_ticks` | 20 | `0.6814` | `39.2636` | `39.2636` | `8.2%` | Cold-JIT outlier honestly included |
| `hybrid_steady_tick` | 200 | `0.6260` | `0.8919` | `22.1428` | `7.5%` | GC spike outlier honestly included |
| `├─ collisionWorld` | 200 | `0.0248` | `0.0442` | `0.0840` | `0.3%` | Default obstacle range |
| `├─ structuralSolver` | 200 | `0.3659` | `0.4606` | `1.2221` | `4.4%` | 34N / 154B / 20Bend / 5Tor |
| `├─ damageSystem` | 200 | `0.0052` | `0.0113` | `0.0186` | `0.06%` | Per-tick reset active |
| `├─ propagation` | 200 | `0.0000` | `0.0000` | `0.0000` | `0.0%` | Idle ticks |
| `└─ detachment/kinematics` | 200 | `0.0040` | `0.0096` | `0.0768` | `0.05%` | Per-tick reset active |

---

## 8. Limitations, Provenance & Deferred Items

1. **Not Certified Crash Simulation:** Structural material properties (`chassis_spaceframe_proto`), tube cross-sections, `sectionBucklingFactor = 0.50`, bending/torsional stiffnesses, and damage `impulseScaleNS` values are `PLACEHOLDER` / `ESTIMATED` prototype parameters.
2. **Numerical Residual Honesty:** XPBD implicit backward-Euler damping produces negative `numericalResidualJ` under high stiffness/low substep counts; residual is reported verbatim.
3. **Cooling Sensitivity Stacking:** At `5.0 m/s` front impact, direct + propagated `engine_cooling` damage currently stacks to `failed`. Calibration decoupling is deferred to Phase 5.6.
4. **Cylinder Wheel Contact:** Detached wheels use `sphere_with_wheel_inertia` rather than an exact analytical cylinder collider.
5. **Dynamic Detached Mass Removal:** Rigid-body chassis mass (`1,280 kg`) does not yet subtract `21.5 kg` upon wheel detachment.
6. **Browser Verification:** `UNVERIFIED` — no interactive headless browser tool is available in this environment.
7. **Scope Boundary:** Phase 5.5 stops strictly here; Phase 5.6 has not been started.
