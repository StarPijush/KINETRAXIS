# Phase 5.1 — Deterministic Collision Detection & Physical Contact Response

## 1. Architecture Overview
Phase 5.1 introduces a pure TypeScript, deterministic rigid-body collision detection and impulse-based contact response foundation inside `src/simulation/collision/`:

- **`CollisionTypes.ts`** — Data contracts for shapes, bodies, collision layers, materials, contact manifolds, candidate pairs, solver config, diagnostics, and events.
- **`ContactMaterials.ts`** — Initial configurable materials (`concrete`, `asphalt`, `metal`, `rubber`, `wood`), validation, and symmetric material combination rules.
- **`CollisionGeometry.ts`** — Validated shape factories, analytical primitive inverse inertia, and zero-allocation world-space cache sync (`updateBodyWorldData`).
- **`BroadPhaseSAP.ts`** — Deterministic X-axis Sweep-and-Prune (SAP) broad-phase with static–static rejection, layer/mask filtering, and canonical `(bodyAId < bodyBId)` pair ordering.
- **`NarrowPhase.ts`** — Exact contact generation for all 7 required primitive pairs (plus `OBB–AABB` seamlessly) with strict contact classification and finite-value guards.
- **`CollisionContactSolver.ts`** — Deterministic sequential-impulse solver with restitution velocity threshold, 2D orthonormal Coulomb friction cone, angular velocity response via `worldInverseInertia`, and bounded slop positional correction.
- **`CollisionDiagnostics.ts`** — Read-only timing & telemetry snapshot helpers safe in both Node.js and Web Workers.
- **`CollisionWorld.ts`** — Orchestrates body registration (sorted by `id`), standalone stepping (`step(dtS)`), external-integrator collision solving (`stepCollisionOnly()`), static obstacle factories, and diagnostics.
- **`VehicleCollisionAdapter.ts`** — Bridges `VehicleDynamicsSystem`'s 6-DOF `RigidBodyState` to a chassis OBB `CollisionBody` without duplicating normal wheel–ground reaction forces.

All modules strictly obey the simulation boundary: **zero React or Babylon.js imports**, **strict SI units**, and **deterministic execution inside the 120 Hz Web Worker**.

---

## 2. Coordinate System & Contact Normal Convention
- **World Frame:** ISO 8855 (`+X` forward, `+Y` left, `+Z` up).
- **Units:** meters (`m`), kilograms (`kg`), seconds (`s`), newtons (`N`), newton-meters (`N·m`), newton-seconds (`N·s`), radians (`rad`).
- **Mandatory Contact Normal Convention:** `normalWorld` **ALWAYS points from Body A → Body B** (`penetrationM >= 0`).
  - Relative velocity at contact point: `vRel = vB_p - vA_p`.
  - Closing velocity along normal: `vn = dot(vRel, n)`. Bodies approach when **`vn < 0`**.
  - Normal impulse `j_n >= 0` is applied as **`-j_n * n` to Body A** and **`+j_n * n` to Body B**.
  - Positional correction shifts Body A along **`-n`** and Body B along **`+n`**.

---

## 3. Supported Shape Pairs
1. `Sphere – Sphere` (distance + coincident center `+Z` fallback)
2. `Sphere – Plane` (handles both `(Plane, Sphere)` and `(Sphere, Plane)` orderings cleanly)
3. `AABB – AABB` (minimum overlap axis, overlap-region midpoint)
4. `OBB – OBB` (full 3D SAT over 15 axes: 3 face A, 3 face B, 9 edge cross products with degenerate/parallel guard, face-bias tiebreaker, up to 4 manifold points or closest edge-segment midpoint)
5. `Sphere – AABB` (clamped closest point + minimum exit face for center-inside-box)
6. `Sphere – OBB` (inverse transform into OBB local frame, shared clamped-box solver, transform back to world)
7. `OBB – Plane` (all 8 world-space corners tested against plane for multi-point resting/tipping manifolds)

*(Plus `OBB – AABB` via the shared oriented-box SAT solver and `AABB – Plane` via corner testing.)*

---

## 4. Broad-Phase Rationale (X-Axis Sweep-and-Prune)
Driving-range environments are spread predominantly horizontally along ISO 8855 `X`/`Y`. A 1D SAP using deterministic insertion sort on `worldAabb.min.x` (tiebreaking on `body.id`):
- Runs near `O(n)` under frame coherence.
- Avoids heap churn by reusing its sorted index array.
- Immediately culls non-overlapping pairs, static–static pairs, and masked-out layers.
- Canonicalizes pair order (`bodyAId < bodyBId`) so results are independent of insertion order.

---

## 5. Impulse Solver, Friction & Positional Correction
Default configuration (`DEFAULT_COLLISION_SOLVER_CONFIG`):
- `solverIterations = 6`
- `restitutionThresholdMS = 0.8 m/s`
- `penetrationSlopM = 0.005 m`
- `positionCorrectionPercent = 0.35`
- `maxPositionCorrectionPerStepM = 0.05 m`

Per contact:
- **Effective inverse mass along unit direction `d`:**
  $$k_d = m_A^{-1} + m_B^{-1} + d \cdot \Big( (I_A^{-1}(r_A \times d)) \times r_A + (I_B^{-1}(r_B \times d)) \times r_B \Big)$$
- **Normal impulse (with precomputed restitution velocity bias):**
  - Bias $b = (-v_{n,0} > v_{\text{thresh}}) \;?\; e \cdot (-v_{n,0}) : 0$
  - $\Delta j_n = -(v_n - b) / k_n$, clamped so accumulated $J_n \ge 0$.
- **Coulomb friction cone in orthonormal tangent plane `(t1, t2)`:**
  - Accumulated tangential impulse magnitude compared against $\mu_s J_n$.
  - If sliding ($|J_t| > \mu_s J_n$), clamped cleanly to $\mu_d J_n$.
- **Bounded slop positional correction:**
  - Excess penetration $\max(0, p - \text{slop})$ scaled by `percent` and inversely weighted by body mass, capped to `maxPositionCorrectionPerStepM` per body per tick. No artificial velocity injected.

---

## 6. Contact Material Combination Rules
`combineContactMaterials(a, b)` is strictly symmetric (`combine(A, B) == combine(B, A)`):
- `restitution = Math.min(a.restitution, b.restitution)` (conservative; prevents metallic chassis vs concrete behaving like rubber)
- `staticFriction = Math.sqrt(a.staticFriction * b.staticFriction)`
- `dynamicFriction = Math.min(staticFriction, Math.sqrt(a.dynamicFriction * b.dynamicFriction))`

---

## 7. Ground-Contact Ownership (Anti-Duplication Invariant)
- **Normal road suspension, vertical tire load, and traction forces** are owned **EXCLUSIVELY** by `ContactSolver.ts` + `GroundPlane.ts` inside `VehicleForcePipeline`.
- **Chassis collision (`VehicleCollisionAdapter`)** uses an OBB derived from `VehicleConfig.chassis` (`halfExtents = [length/2, width/2, ~0.42m]`) offset upward (`localCenter.z = 0.25m`), providing ~`0.34 m` ground clearance at static ride height (`CoM.z ≈ 0.51 m`).
- Normal flat-ground driving generates **0** chassis-vs-ground contacts. The chassis collider only responds to static obstacles, walls, barriers, dynamic bodies, and severe rollovers/bottom-outs.

---

## 8. Simulation Update Order (`SimulationWorld.step`)
1. `PowertrainSystem.stepPowertrainForVehicle(...)` — computes differential torque.
2. `VehicleDynamicsSystem.step(...)` — integrates wheels, suspension, tires, and 6-DOF chassis rigid body.
3. `CollisionWorld.stepCollisionOnly()` (via `VehicleCollisionAdapter`) — skipped in O(1) when no obstacles exist; writes back & refreshes speed diagnostics **only** if the vehicle body actually received an impulse or positional correction.
4. Synchronize read-only legacy powertrain telemetry fields.

---

## 9. Limitations & Phase 5.2+ Soft-Body Extension Points
- **Current Scope (Phase 5.1):** Rigid-body primitives only (`Sphere`, `AABB`, `OBB`, `Plane`); no continuous collision detection (CCD / swept tests) for extreme-velocity thin walls; no persistent warm-starting contact cache across frames; no structural deformation, fracture, or node-beam meshes.
- **Extension Points:**
  - `CollisionBody.tag` & `CollisionWorld.getLastEvents()` already expose exact world impact points, normals, penetration depths, and normal/friction impulses (`N·s`) ready to drive future damage/deformation energy thresholds.
  - Broad-phase SAP and contact material combination can be reused directly by future composite colliders, convex hulls, and soft-body proxy clusters.
  - `ContactRecord` supports stable feature IDs (`${bodyAId}|${bodyBId}|${featureId}`) for future warm-starting and impact-audio synthesis.
