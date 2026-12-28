import type { EngineFamily } from '../../engineering/engine/core/types';
import type { BaseAssetDescriptor } from '../core/AssetTypes';

/**
 * Stable modular descriptor for an engine GLB/glTF asset.
 * Maps mechanical subsystems directly to stable hierarchy identifiers.
 */
export interface EngineAssetPipelineDescriptor extends BaseAssetDescriptor {
  category: 'engine';
  engineId: string;
  architecture: EngineFamily;
  blockNode?: string;
  cylinderAssemblies: string[];
  crankshaftNode?: string;
  connectingRodNodes: string[];
  pistonNodes: string[];
  cylinderHeadNode?: string;
  valvetrainNodes: string[];
  accessoryNodes: Record<string, string>;
  attachmentNodes: Record<string, string>;
}
