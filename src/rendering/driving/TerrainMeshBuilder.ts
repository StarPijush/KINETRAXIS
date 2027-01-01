import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Material } from '@babylonjs/core/Materials/material';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { TerrainField, TerrainSurfaceZone } from '../../simulation/contact/TerrainField';
import type { RoadSurfaceId } from '../../simulation/surfaces/RoadSurfaceTypes';
import type { PBRMaterialLibrary } from '../environment/PBRMaterialLibrary';
import { isoToBabylonDirectionInto, isoToBabylonPositionInto } from './CoordinateMapping';

export type TerrainRenderQuality = 'low' | 'medium' | 'high' | 'ultra';

interface SurfaceVisualStyle {
  readonly color: readonly [number, number, number];
  readonly specular: readonly [number, number, number];
  readonly specularPower: number;
}

/** Distinct matte/reflective automotive surface palette covering all 9 RoadSurfaceId types. */
const SURFACE_VISUAL_STYLES: Readonly<Record<RoadSurfaceId, SurfaceVisualStyle>> = {
  dry_asphalt: { color: [0.24, 0.25, 0.28], specular: [0.08, 0.08, 0.09], specularPower: 22 },
  wet_asphalt: { color: [0.16, 0.19, 0.23], specular: [0.42, 0.46, 0.52], specularPower: 48 },
  gravel: { color: [0.48, 0.45, 0.40], specular: [0.05, 0.05, 0.04], specularPower: 10 },
  dirt: { color: [0.44, 0.34, 0.24], specular: [0.04, 0.03, 0.02], specularPower: 8 },
  mud: { color: [0.28, 0.21, 0.14], specular: [0.22, 0.19, 0.16], specularPower: 28 },
  sand: { color: [0.74, 0.65, 0.46], specular: [0.06, 0.05, 0.04], specularPower: 10 },
  grass: { color: [0.29, 0.39, 0.22], specular: [0.03, 0.04, 0.02], specularPower: 8 },
  snow: { color: [0.85, 0.89, 0.93], specular: [0.26, 0.29, 0.34], specularPower: 32 },
  ice: { color: [0.68, 0.82, 0.93], specular: [0.58, 0.66, 0.74], specularPower: 72 },
};

const QUALITY_GRID_CELL_M: Readonly<Record<TerrainRenderQuality, number>> = {
  low: 4.0,
  medium: 2.2,
  high: 1.25,
  ultra: 0.9,
};

export interface BuiltTerrainZoneSet {
  readonly root: TransformNode;
  readonly meshCount: number;
  dispose: () => void;
}

/**
 * Generates Babylon.js terrain zone meshes directly from `TerrainField.sampleHeightM()`
 * and `TerrainField.sampleNormalInto()`, guaranteeing exact vertex-for-vertex alignment
 * with simulation wheel-ground raycasts in ISO 8855 -> Babylon.js space.
 */
export function buildTerrainZoneMeshes(
  scene: Scene,
  parent: TransformNode,
  field: TerrainField,
  quality: TerrainRenderQuality = 'medium',
  pbrLibrary?: PBRMaterialLibrary,
): BuiltTerrainZoneSet {
  const root = new TransformNode('kxpg_unified_terrain_zones', scene);
  root.parent = parent;

  const ownedMaterials = new Map<RoadSurfaceId, StandardMaterial>();
  const meshes: Mesh[] = [];
  const cellSizeM = QUALITY_GRID_CELL_M[quality];

  const getMaterial = (surfaceId: RoadSurfaceId): Material => {
    if (pbrLibrary) return pbrLibrary.get(surfaceId);
    const existing = ownedMaterials.get(surfaceId);
    if (existing) return existing;
    const style = SURFACE_VISUAL_STYLES[surfaceId];
    const mat = new StandardMaterial(`kxpg_terrain_mat_${surfaceId}`, scene);
    mat.diffuseColor = new Color3(style.color[0], style.color[1], style.color[2]);
    mat.specularColor = new Color3(style.specular[0], style.specular[1], style.specular[2]);
    mat.specularPower = style.specularPower;
    mat.backFaceCulling = false;
    ownedMaterials.set(surfaceId, mat);
    return mat;
  };

  const buildZoneMesh = (zone: TerrainSurfaceZone) => {
    // Skip the full-map grass base & flat main asphalt slabs already built with procedural textures
    if (
      zone.id === 'zone_grass_field' ||
      zone.id === 'zone_main_straight' ||
      zone.id === 'zone_slalom'
    ) {
      return;
    }

    const spanX = zone.maxXM - zone.minXM;
    const spanY = zone.maxYM - zone.minYM;
    const isElevated = Boolean(zone.peakHeightM && Math.abs(zone.peakHeightM) > 1e-4);
    const stepX = isElevated ? cellSizeM : Math.max(cellSizeM * 2, spanX / 4);
    const stepY = isElevated ? cellSizeM : Math.max(cellSizeM * 2, spanY / 4);

    const nx = Math.max(2, Math.min(96, Math.ceil(spanX / stepX)));
    const ny = Math.max(2, Math.min(96, Math.ceil(spanY / stepY)));

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const isoPos = { x: 0, y: 0, z: 0 };
    const babPos = { x: 0, y: 0, z: 0 };
    const isoNorm = { x: 0, y: 0, z: 1 };
    const babNorm = { x: 0, y: 1, z: 0 };

    // Tiny positive bias (+0.004m) only for flat decals to prevent z-fighting with turf
    const zBias = isElevated ? 0.003 : 0.005;

    for (let iy = 0; iy <= ny; iy += 1) {
      const v = iy / ny;
      const yIso = zone.minYM + v * spanY;
      for (let ix = 0; ix <= nx; ix += 1) {
        const u = ix / nx;
        const xIso = zone.minXM + u * spanX;
        const zIso = field.sampleHeightM(xIso, yIso) + zBias;

        isoPos.x = xIso;
        isoPos.y = yIso;
        isoPos.z = zIso;
        isoToBabylonPositionInto(isoPos, babPos);

        field.sampleNormalInto(xIso, yIso, isoNorm);
        isoToBabylonDirectionInto(isoNorm, babNorm);

        positions.push(babPos.x, babPos.y, babPos.z);
        normals.push(babNorm.x, babNorm.y, babNorm.z);
        uvs.push(u * (spanX / 10), v * (spanY / 10));
      }
    }

    const rowStride = nx + 1;
    for (let iy = 0; iy < ny; iy += 1) {
      for (let ix = 0; ix < nx; ix += 1) {
        const a = iy * rowStride + ix;
        const b = a + 1;
        const c = a + rowStride;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const mesh = new Mesh(`kxpg_zone_${zone.id}`, scene);
    const vData = new VertexData();
    vData.positions = positions;
    vData.normals = normals;
    vData.uvs = uvs;
    vData.indices = indices;
    vData.applyToMesh(mesh, false);

    mesh.material = getMaterial(zone.surfaceId);
    mesh.receiveShadows = true;
    mesh.parent = root;
    meshes.push(mesh);
  };

  for (let i = 0; i < field.config.zones.length; i += 1) {
    buildZoneMesh(field.config.zones[i]);
  }

  return {
    root,
    meshCount: meshes.length,
    dispose: () => {
      for (const m of meshes) m.dispose();
      for (const mat of ownedMaterials.values()) mat.dispose();
      root.dispose();
    },
  };
}
