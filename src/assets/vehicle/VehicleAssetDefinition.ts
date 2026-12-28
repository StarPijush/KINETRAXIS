import type { BaseAssetDescriptor } from '../core/AssetTypes';

/**
 * Stable modular descriptor for a vehicle GLB/glTF asset.
 * Uses logical node IDs rather than brittle display names.
 */
export interface VehicleAssetDescriptor extends BaseAssetDescriptor {
  category: 'vehicle';
  vehicleId: string;
  rootNode: string;
  bodyMeshes: string[];
  wheelMeshes: {
    frontLeft?: string;
    frontRight?: string;
    rearLeft?: string;
    rearRight?: string;
  };
  glassMeshes: string[];
  interiorMeshes: string[];
  attachmentNodes: Record<string, string>;
  componentMountNodes: Record<string, string>;
  materialSlots: Record<string, string>;
}
