# Phase 5.3 — Advanced Structural Mechanics, Plastic Deformation, Fracture & Live Vehicle Integration

## Scope & Coordinates
- **Target Vehicle:** KX-01 Roadster (`1280 kg`, `4.18 m × 1.88 m × 1.26 m`, wheelbase `2.47 m`, front/rear track `1.66 m`, CoM offset `-0.05 m`, nominal CoM height `0.51 m`).
- **Coordinate System:** ISO 8855 (`+X forward`, `+Y left`, `+Z up`).
- **Units:** Strict SI (`m`, `kg`, `s`, `N`, `Pa`, `N/m`, `N·m/rad`, `N·s/m`, `N·m`, `J`).
- **Default Production Mode:** Strictly `rigid_body` (bit-exact unchanged driving physics).

## Implemented Subphases (5.3.1–5.3.6)

### 5.3.1 — Singularity-Free Bending Constraints (`BendingConstraintSolver.ts`)
- Compiled deterministically in sorted constraint-ID order across `(nodeA, pivot, nodeB)` triplets.
- Avoids the classic $\theta = \arccos(u_1 \cdot u_2)$ division-by-zero singularity at straight beams ($\theta_0 = \pi$) via two modes:
  - **Near-collinear mode (`|sin(theta0)| <= 0.01`):** Perpendicular 3-point bending vector $e_\perp = e - (e \cdot \hat{c})\hat{c}$, subtracting exact rest perpendicular magnitude `restPerpMagM` so $C \equiv 0$ at rest pose and axial stretching produces zero bending force.
  - **Angled-joint mode (`|sin(theta0)| > 0.01`):** Chord-length constraint preserving exact rest chord distance between `nodeA` and `nodeB` ($C \equiv 0$ at rest pose, zero zero-force drift).
- KX-01 chassis defines **20 bending constraints** across left/right lower rails, left/right upper beltline rails, and roof/A-pillar joints.

### 5.3.2 — Torsional Rigidity Constraints (`TorsionalConstraintSolver.ts`)
- Measures signed cross-section twist angle $\phi = \operatorname{atan2}((\hat{f}_\perp \times \hat{r}_\perp)\cdot \hat{a},\; \hat{f}_\perp \cdot \hat{r}_\perp)$ about the longitudinal axis $\hat{a}$ between front `(FL, FR)` and rear `(RL, RR)` transverse pairs.
- Applies momentum-conserving equal-and-opposite tangential couples strictly perpendicular to $\hat{a}$ with exact gradient signs: $\nabla_{FL}\phi = -\hat{t}_F/(2r_f)$, $\nabla_{FR}\phi = +\hat{t}_F/(2r_f)$, $\nabla_{RL}\phi = +\hat{t}_R/(2r_r)$, $\nabla_{RR}\phi = -\hat{t}_R/(2r_r)$.
- KX-01 chassis defines **5 torsional constraints** (`tor_front_bay`, `tor_front_cabin`, `tor_cabin_core`, `tor_global_axles`, `tor_rear_bay`). Stiffnesses are `ESTIMATED` prototype values (`180k–340k N·m/rad`), not certified rig measurements.

### 5.3.3 — Elastoplastic Deformation (`BeamConstraintSolver.ts`, `StructuralGraph.ts`)
- 1D elastoplastic return mapping gated by `config.enablePlasticity`:
  - Below yield (`maxTensionN` / `maxCompressionN`): zero plastic strain, zero plastic work, full elastic recovery.
  - Beyond yield: permanently updates `beamRestLen` with hardening ratio $H$ (`dLp = (fTrial - Fy) / (k * (1 + H))`), accumulates `plasticWorkJ` and normalized cyclic `beamAccumulatedDamage`.
  - Unloading recovers only `elasticStrain`; `plasticStrain = (L0 - L0_init) / L0_init` remains permanently until `reset()`.
- Added packed `Float64Array` buffers: `beamInitialRestLen`, `beamHardeningRatio`, `beamFractureStressMult`, `beamPlasticStrain`, `beamElasticStrain`, `beamAccumulatedDamage`.

### 5.3.4 — Controlled Fracture & Failure Events (`BeamConstraintSolver.ts`, `StructuralSolver.ts`)
- Distinct from yielding: yielding sets `yield_tension` / `yield_compression` while keeping beams load-bearing; fracture (`broken`) triggers only when `enableBeamBreaking = true` and one of:
  1. `|totalStrain| >= breakStrain` (`cause: 'strain'`)
  2. `fAxial > maxTensionN * fractureStressMultiplier` (`cause: 'tension'`)
  3. `-fAxial > maxCompressionN * fractureStressMultiplier` (`cause: 'compression'`)
  4. `accumulatedDamage >= 1.0` (`cause: 'damage'`)
- Broken beams zero axial force & stress, are skipped permanently in future XPBD iterations, record deterministic `StructuralFractureEvent` entries, and refresh `connectedComponentCount`.

### 5.3.5 — Live Suspension Mounting-Point Coupling & Hybrid Mode (`StructuralRigidBodyBridge.ts`, `VehicleForcePipeline.ts`)
- `KX01StructuralChassis.ts` maps 4 corner mounts (`FL`, `FR`, `RL`, `RR`) to exact axle/tower node pairs (`f_axl_ll/f_twr_ul`, etc., weights `[0.6, 0.4]`, clamped to `maxOffsetM = 0.25 m`).
- `StructuralRigidBodyBridge.getMountOffsetsBodyM()` returns `undefined` outside `'hybrid_test'`.
- `VehicleForcePipeline.execute()` accepts optional `mountOffsetsBodyM` and applies it in steps `4a` and `5b` using reusable `scratchMountPosBody` (zero-overhead no-op when `undefined`, keeping `'rigid_body'` bit-exact unchanged).
- `transferCollisionEvents()` transfers non-ground collision impulses (`ground_plane` explicitly ignored to avoid double-counting road suspension loads).

### 5.3.6 — Visualization, Validation & Measured Results
- `StructuralVisualizer.ts` (read-only, dev-only): highlights plastically yielded beams in magenta (`#f240d9`), renders suspension mounting-point spheres and rest-to-current displacement lines.
- **Measured Integrated Validation Scenarios A–J (`tests/phase5_3/hybrid_integration_and_validation.test.ts`):**
  - `A` Undamaged rest: `disp=0.00mm | bend=0.00deg | twist=0.00deg | epsP=0.000% | broken=0 | stable`
  - `B` Front impact: `disp=92.88mm | bend=2.21deg | twist=0.00deg | epsP=0.000% | broken=0 | stable`
  - `C` Rear impact: `disp=125.77mm | bend=1.44deg | twist=0.00deg | epsP=0.000% | broken=0 | stable`
  - `D` Side impact: `disp=463.41mm | bend=3.26deg | twist=0.38deg | epsP=0.000% | broken=1 | warning`
  - `E` Torsion load: `disp=33.22mm | bend=1.46deg | twist=2.94deg | epsP=0.000% | broken=0 | stable`
  - `F` Yield deformation: `disp=901.55mm | bend=72.96deg | twist=0.00deg | epsP=16.022% | broken=20 | warning`
  - `G` Controlled fracture: `disp=530.56mm | bend=16.11deg | twist=0.00deg | epsP=13.182% | broken=2 | warning`
  - `H` Deformed mount driving: `disp=120.00mm | bend=1.50deg | twist=3.29deg | epsP=0.000% | broken=0 | stable`
  - `I` Reset recovery: `disp=0.00mm | bend=0.00deg | twist=0.00deg | epsP=0.000% | broken=0 | stable`
  - `J` Repeated collision: `disp=805.28mm | bend=32.88deg | twist=0.00deg | epsP=19.428% | broken=12 | warning`
- **Measured Performance Benchmark (KX-01 `34N / 154B / 20Bend / 5Tor` @ 120 Hz, `8.333 ms` tick budget, 200 steps after 30 warm-up steps):**
  - `nodeUpdate`: `0.0091 ms [0.0086..0.0742]`
  - `axialSolve`: `0.1313 ms [0.1248..0.2651]`
  - `bendingSolve`: `0.0212 ms [0.0200..0.0908]`
  - `torsionSolve`: `0.0348 ms [0.0303..0.7731]`
  - `plastic+fracture`: `0.0076 ms [0.0071..0.0123]`
  - `bridgeTransfer`: `0.0004 ms [0.0004..0.0017]`
  - `totalStep`: **`0.2260 ms [0.2100..0.9974]`** (~36.9× faster than 120 Hz budget)

## Known Limitations
- Simplified 34-node space-frame prototype — NOT 3D solid FEA, NOT crash-certified, and NOT full BeamNG-level fidelity.
- Bending and torsional stiffnesses, hardening ratios, and fracture thresholds are `ESTIMATED` prototype parameters.
- No wheel detachment, drivetrain destruction, aerodynamic deformation, or body-panel tearing (deferred beyond Phase 5.3).
