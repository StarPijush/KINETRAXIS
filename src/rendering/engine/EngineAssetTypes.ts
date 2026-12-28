import type { Vector3SI } from '../../engineering/core/units';

export type EngineMaterialKey =
  | 'castAluminum'
  | 'machinedAluminum'
  | 'castIron'
  | 'forgedSteel'
  | 'hardenedSteel'
  | 'bearingBronze'
  | 'copperGasket'
  | 'blackRubber'
  | 'darkPolymer'
  | 'paintedMetal'
  | 'heatTintedExhaust'
  | 'coolantAnodized'
  | 'ceramicWhite'
  | 'rotaryGold';

export type EngineAnimationRole =
  | 'static'
  | 'crank_spin'
  | 'cam_spin'
  | 'piston_recip'
  | 'rod_articulate'
  | 'valve_intake'
  | 'valve_exhaust'
  | 'rotor_orbit';

/**
 * Modular engine component asset descriptor.
 * Keeps visual asset metadata strictly separate from Babylon.js Mesh instances
 * and prepares individual procedural components for future GLB/glTF replacement.
 */
export interface EngineAssetDescriptor {
  assetId: string;
  componentId: string | null;
  slotId: string;
  parentAssembly: string;
  localPosition: Vector3SI;
  localRotation: Vector3SI;
  localScale: Vector3SI;
  mountingInfo: string;
  materialKey: EngineMaterialKey;
  animationRole: EngineAnimationRole;
  isExterior: boolean;
  /** Decorative elements (fasteners, studio plinth) cannot masquerade as selectable mechanical parts. */
  isDecorative: boolean;
  /** Future production GLB/glTF asset path when bundled. */
  glbAssetUrl?: string;
}

export interface EngineAssetSourceInfo {
  kind: 'procedural-cad-standin' | 'glb';
  architectureLabel: string;
  isReferenceModel: boolean;
  notice: string;
}

/** Normalized viewport rectangle inside the persistent canvas (CSS pixel origin: top-left). */
export interface ViewportBoundsPx {
  left: number;
  top: number;
  width: number;
  height: number;
}
