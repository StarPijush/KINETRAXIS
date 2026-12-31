# Phase 5.2 — Structural Node-and-Beam Architecture

## 1. Overview
Phase 5.2 establishes a pure TypeScript, deterministic **node-and-beam structural simulation foundation** inside `src/simulation/structural/`, built to operate cleanly alongside KINETRAXIS's existing Phase 3 rigid-body vehicle physics and Phase 5.1 collision system.

**Zero React or Babylon.js dependencies** exist inside `src/simulation/structural/`. All coordinates follow **ISO 8855 (`+X forward, +Y left, +Z up`)** and strict **SI units (`m, kg, s, N, Pa, N/m, N·s/m, N·m, J`)**.

## 2. Module Map
- `StructuralTypes.ts` — Shared contracts, beam modes (`normal`, `tension_only`, `compression_only`, `link`), states (`intact`, `yield_tension`, `yield_compression`, `broken`), simulation modes (`rigid_body`, `structural_prototype`, `hybrid_test`), provenance labels, energy & diagnostic snapshots.
- `StructuralMaterial.ts` — Validated baseline materials (`mild_steel`, `hsla_steel`, `aluminum_6061`, `chassis_spaceframe_proto`) with explicit `REFERENCE_VALUE` / `ESTIMATED` / `PLACEHOLDER` / `USER_CONFIGURED` provenance.
- `StructuralNode.ts` / `StructuralBeam.ts` — Validated specs, fixed-node zero-inverse-mass rule, self-link rejection, analytical axial stiffness `k = E * A / L0`.
- `StructuralGraph.ts` — Data-oriented graph backed by packed `Float64Array` / `Int32Array` / `Uint8Array` buffers, sorted deterministically by node/beam ID, with adjacency lists and safe immutable topology update helpers (`withAddedBeam`, `withRemovedNode`, `withRemovedBeam`).
- `StructuralTopology.ts` — Deterministic BFS connected-component detection, isolated-node checks, and integrity reports.
- `BeamConstraintSolver.ts` — Zero-allocation Gauss-Seidel XPBD damped axial constraint solver.
- `StructuralSolver.ts` — Substepped fixed-timestep simulator, external force/impulse application, energy tracking, stability diagnostics, and read-only snapshots.
- `StructuralEnergy.ts` — Mechanical energy accounting (`Ek`, `Ep`, `Eg`, `W_ext`, `E_damp`, balance drift).
- `StructuralValidation.ts` — Explicit numerical stability detector (`stable`, `warning`, `unstable`) that never silently hides invalid states.
- `StructuralRigidBodyBridge.ts` — Transform & impulse bridge between `RigidBodyState` / `CollisionPairEvent` and the structural graph. Default mode remains **`rigid_body`**.
- `vehicles/KX01StructuralChassis.ts` & `KX01StructuralScenarios.ts` — 3D KX-01 Roadster space-frame prototype + 8 engineering load scenarios.
- `src/rendering/driving/StructuralVisualizer.ts` — Developer-only Babylon.js line/node viewer reading authoritative `StructuralSnapshot`.

## 3. Simulation Mode Ownership
| Mode | Authoritative Pose | Structural Solver | Production Default? |
| --- | --- | --- | --- |
| `rigid_body` | `VehicleDynamicsSystem` | No-op | **Yes** |
| `structural_prototype` | `StructuralGraph` | Standalone load bench | No |
| `hybrid_test` | `RigidBodyState` reference frame + local `StructuralGraph` | Receives non-ground collision impulses | No |

Ground-plane collision events (`ground_plane`) are explicitly excluded from `transferCollisionEvents(...)` to guarantee **zero duplication** of 4-wheel road suspension reaction forces.
