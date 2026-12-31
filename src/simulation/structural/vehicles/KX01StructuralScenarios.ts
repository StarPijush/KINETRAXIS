import { StructuralSolver } from '../StructuralSolver';
import type { StructuralDiagnosticsSnapshot } from '../StructuralTypes';
import { buildKX01StructuralChassis, type KX01StructuralChassisBuild } from './KX01StructuralChassis';

export type KX01ScenarioId =
  | 'A_static_equilibrium'
  | 'B_front_impact'
  | 'C_rear_impact'
  | 'D_side_impact'
  | 'E_vertical_load'
  | 'F_asymmetric_corner_load'
  | 'G_release_recovery'
  | 'H_repeated_load_release';

export interface KX01ScenarioResult {
  readonly id: KX01ScenarioId;
  readonly label: string;
  readonly stepsExecuted: number;
  readonly peakDisplacementM: number;
  readonly finalDisplacementM: number;
  readonly peakAbsStrain: number;
  readonly finalAbsStrain: number;
  readonly finalDiagnostics: StructuralDiagnosticsSnapshot;
  readonly chassis: KX01StructuralChassisBuild;
}

const DEFAULT_DT = 1 / 120;

/**
 * Executes any of the 8 controlled Phase 5.2.5 KX-01 structural engineering scenarios.
 * All scenarios use pinned axle mounts for deterministic, repeatable load-bench evaluation.
 */
export function runKX01StructuralScenario(
  id: KX01ScenarioId,
  dtS = DEFAULT_DT,
  options: { enablePlasticity?: boolean; enableBeamBreaking?: boolean; enablePhase53Constraints?: boolean } = {},
): KX01ScenarioResult {
  const chassis = buildKX01StructuralChassis({ pinAxleMounts: true });
  const enableP53 = options.enablePhase53Constraints ?? true;
  const solver = new StructuralSolver(
    chassis.graph,
    {
      substeps: 2,
      constraintIterations: 10,
      gravityZMS2: 9.80665,
      enablePlasticity: options.enablePlasticity ?? false,
      enableBeamBreaking: options.enableBeamBreaking ?? false,
    },
    true,
    enableP53
      ? {
          bendingConstraints: chassis.bendingConstraints,
          torsionConstraints: chassis.torsionConstraints,
          mountMappings: chassis.mountMappings,
        }
      : {},
  );

  let peakDisp = 0;
  let peakStrain = 0;
  let steps = 0;

  const track = (d: StructuralDiagnosticsSnapshot) => {
    if (d.maxNodeDisplacementM > peakDisp) peakDisp = d.maxNodeDisplacementM;
    if (d.maxAbsStrain > peakStrain) peakStrain = d.maxAbsStrain;
  };

  const stepWithLoad = (count: number, applyLoad?: () => void) => {
    for (let i = 0; i < count; i += 1) {
      if (applyLoad) applyLoad();
      track(solver.step(dtS));
      steps += 1;
    }
  };

  let label = '';
  switch (id) {
    case 'A_static_equilibrium':
      label = 'A. Static chassis equilibrium (1g gravity)';
      stepWithLoad(180);
      break;

    case 'B_front_impact':
      label = 'B. Front impact load (-X longitudinal push on front bumper)';
      stepWithLoad(40, () => {
        for (const n of chassis.regionNodes.frontBumper) {
          solver.addNodeForce(n, { x: -45_000, y: 0, z: 0 });
        }
      });
      stepWithLoad(80);
      break;

    case 'C_rear_impact':
      label = 'C. Rear impact load (+X longitudinal push on rear bumper)';
      stepWithLoad(40, () => {
        for (const n of chassis.regionNodes.rearBumper) {
          solver.addNodeForce(n, { x: 45_000, y: 0, z: 0 });
        }
      });
      stepWithLoad(80);
      break;

    case 'D_side_impact':
      label = 'D. Side impact load (-Y lateral push on left sill)';
      stepWithLoad(40, () => {
        for (const n of chassis.regionNodes.leftSide) {
          solver.addNodeForce(n, { x: 0, y: -42_000, z: 0 });
        }
      });
      stepWithLoad(80);
      break;

    case 'E_vertical_load':
      label = 'E. Vertical roof/cabin downward load (-Z)';
      stepWithLoad(60, () => {
        for (const n of chassis.regionNodes.roof) {
          solver.addNodeForce(n, { x: 0, y: 0, z: -22_000 });
        }
      });
      stepWithLoad(60);
      break;

    case 'F_asymmetric_corner_load':
      label = 'F. Asymmetric front-left bumper diagonal load';
      stepWithLoad(50, () => {
        solver.addNodeForce('f_bmp_ll', { x: -45_000, y: -22_000, z: -12_000 });
        solver.addNodeForce('f_bmp_ul', { x: -45_000, y: -22_000, z: -12_000 });
      });
      stepWithLoad(60);
      break;

    case 'G_release_recovery':
      label = 'G. Load, release, and damped recovery to equilibrium';
      stepWithLoad(40, () => {
        for (const n of chassis.regionNodes.frontBumper) {
          solver.addNodeForce(n, { x: -40_000, y: 0, z: 0 });
        }
      });
      stepWithLoad(200);
      break;

    case 'H_repeated_load_release':
      label = 'H. Repeated cyclic load and release (3 cycles)';
      for (let cycle = 0; cycle < 3; cycle += 1) {
        stepWithLoad(25, () => {
          for (const n of chassis.regionNodes.frontBumper) {
            solver.addNodeForce(n, { x: -35_000, y: 0, z: 0 });
          }
        });
        stepWithLoad(55);
      }
      break;
  }

  const finalDiagnostics = solver.getDiagnostics();
  return {
    id,
    label,
    stepsExecuted: steps,
    peakDisplacementM: peakDisp,
    finalDisplacementM: finalDiagnostics.maxNodeDisplacementM,
    peakAbsStrain: peakStrain,
    finalAbsStrain: finalDiagnostics.maxAbsStrain,
    finalDiagnostics,
    chassis,
  };
}
