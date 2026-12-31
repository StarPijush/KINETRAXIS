import {
  detectAssetFormat,
  isLoadableAssetUrl,
  isPendingAssetRef,
  type AssetSceneInspection,
  type AssetValidationIssue,
  type AssetValidationReport,
  type BaseAssetDescriptor,
} from './AssetTypes';

const MIN_REASONABLE_SCALE = 1e-4;
const MAX_REASONABLE_SCALE = 1e4;

function isFiniteVec3(v: { x: number; y: number; z: number }): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function isFiniteEuler(e: { roll: number; pitch: number; yaw: number }): boolean {
  return Number.isFinite(e.roll) && Number.isFinite(e.pitch) && Number.isFinite(e.yaw);
}

/**
 * Validates an asset descriptor prior to attempting network/GLB loading.
 * Explicitly flags pending:// references and missing ISO 8855 import transforms.
 */
export function validateAssetDescriptor(descriptor: BaseAssetDescriptor): AssetValidationReport {
  const issues: AssetValidationIssue[] = [];

  if (!descriptor.assetId.trim()) {
    issues.push({
      severity: 'error',
      code: 'EMPTY_ASSET_ID',
      message: 'Asset descriptor is missing a non-empty assetId.',
    });
  }

  if (isPendingAssetRef(descriptor.url)) {
    issues.push({
      severity: 'warning',
      code: 'PENDING_ASSET_REF',
      message: `Asset "${descriptor.url}" is a placeholder pending reference and is not yet bundled.`,
    });
  } else if (!isLoadableAssetUrl(descriptor.url)) {
    issues.push({
      severity: 'error',
      code: 'INVALID_ASSET_URL',
      message: `Asset URL "${descriptor.url}" is not a valid loadable URL.`,
    });
  } else {
    const detected = detectAssetFormat(descriptor.url);
    if (!detected) {
      issues.push({
        severity: 'error',
        code: 'UNSUPPORTED_FORMAT',
        message: `Asset URL "${descriptor.url}" does not specify a supported .glb or .gltf format.`,
      });
    } else if (detected !== descriptor.format) {
      issues.push({
        severity: 'warning',
        code: 'FORMAT_MISMATCH',
        message: `Descriptor declares "${descriptor.format}" but URL resolves to "${detected}".`,
      });
    }
  }

  if (descriptor.coordinateConvention !== 'iso8855' && !descriptor.importTransform) {
    issues.push({
      severity: 'error',
      code: 'MISSING_IMPORT_TRANSFORM',
      message: `Asset uses coordinate convention "${descriptor.coordinateConvention}" instead of ISO 8855 (+X forward, +Y left, +Z up) and must specify an explicit importTransform.`,
    });
  }

  if (descriptor.importTransform) {
    if (
      !isFiniteVec3(descriptor.importTransform.position) ||
      !isFiniteEuler(descriptor.importTransform.rotation)
    ) {
      issues.push({
        severity: 'error',
        code: 'INVALID_IMPORT_TRANSFORM',
        message: 'Import transform contains non-finite position or rotation values.',
      });
    }
    if (descriptor.importTransform.scale) {
      const s = descriptor.importTransform.scale;
      if (!isFiniteVec3(s) || s.x <= 0 || s.y <= 0 || s.z <= 0) {
        issues.push({
          severity: 'error',
          code: 'INVALID_IMPORT_SCALE',
          message: 'Import transform scale must be strictly positive and finite.',
        });
      }
    }
  }

  if (descriptor.assetScale !== undefined) {
    if (
      !Number.isFinite(descriptor.assetScale) ||
      descriptor.assetScale <= 0 ||
      descriptor.assetScale < MIN_REASONABLE_SCALE ||
      descriptor.assetScale > MAX_REASONABLE_SCALE
    ) {
      issues.push({
        severity: 'error',
        code: 'INVALID_ASSET_SCALE',
        message: `assetScale (${descriptor.assetScale}) must be finite and within [${MIN_REASONABLE_SCALE}, ${MAX_REASONABLE_SCALE}].`,
      });
    }
  }

  // Licence & commercial-use verification gate for external assets
  if (descriptor.metadata.source === 'licensed-external') {
    const info = descriptor.metadata.licenseInfo;
    if (!info || !info.name.trim() || !info.author.trim()) {
      issues.push({
        severity: 'error',
        code: 'MISSING_LICENSE_INFO',
        message: `External asset "${descriptor.assetId}" must specify licenseInfo (name, author, commercialUseAllowed, modificationAllowed).`,
      });
    } else {
      if (!info.commercialUseAllowed) {
        issues.push({
          severity: 'error',
          code: 'COMMERCIAL_USE_NOT_ALLOWED',
          message: `External asset "${descriptor.assetId}" licence "${info.name}" does not permit commercial use.`,
        });
      }
      if (!info.modificationAllowed) {
        issues.push({
          severity: 'warning',
          code: 'MODIFICATION_NOT_ALLOWED',
          message: `External asset "${descriptor.assetId}" licence "${info.name}" restricts modification.`,
        });
      }
      if (info.attributionRequired && !info.attributionText?.trim()) {
        issues.push({
          severity: 'warning',
          code: 'MISSING_ATTRIBUTION_TEXT',
          message: `External asset "${descriptor.assetId}" requires attributionText under licence "${info.name}".`,
        });
      }
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  return {
    assetId: descriptor.assetId,
    url: descriptor.url,
    valid: errorCount === 0,
    coordinateConvention: descriptor.coordinateConvention,
    importTransformApplied: Boolean(descriptor.importTransform),
    issues,
    errorCount,
    warningCount,
  };
}

/**
 * Validates an inspected loaded GLB/glTF scene hierarchy against descriptor contracts,
 * SI scale sanity, transform finiteness, geometry presence, and material bindings.
 */
export function validateInspectedAsset(
  descriptor: BaseAssetDescriptor,
  inspection: AssetSceneInspection,
): AssetValidationReport {
  const issues: AssetValidationIssue[] = [];

  if (inspection.nodes.length === 0 && inspection.meshes.length === 0) {
    issues.push({
      severity: 'error',
      code: 'EMPTY_SCENE_HIERARCHY',
      message: 'Loaded asset contains zero nodes and zero meshes.',
    });
  }

  if (descriptor.expectedRootNode) {
    const hasRoot =
      inspection.rootNodes.includes(descriptor.expectedRootNode) ||
      inspection.nodes.some((n) => n.name === descriptor.expectedRootNode);
    if (!hasRoot) {
      issues.push({
        severity: 'error',
        code: 'MISSING_ROOT_NODE',
        message: `Expected root node "${descriptor.expectedRootNode}" was not found in scene hierarchy.`,
        nodeOrMesh: descriptor.expectedRootNode,
      });
    }
  }

  const nodeNames = new Set(inspection.nodes.map((n) => n.name));
  for (const requiredNode of descriptor.expectedAttachmentNodes ?? []) {
    if (!nodeNames.has(requiredNode)) {
      issues.push({
        severity: 'error',
        code: 'MISSING_ATTACHMENT_NODE',
        message: `Expected attachment node "${requiredNode}" is missing.`,
        nodeOrMesh: requiredNode,
      });
    }
  }

  // Transform & scale checks on every node
  for (const node of inspection.nodes) {
    if (!isFiniteVec3(node.position) || !isFiniteVec3(node.rotation) || !isFiniteVec3(node.scale)) {
      issues.push({
        severity: 'error',
        code: 'INVALID_NODE_TRANSFORM',
        message: `Node "${node.name}" has non-finite transform values.`,
        nodeOrMesh: node.name,
      });
      continue;
    }
    const axes = [Math.abs(node.scale.x), Math.abs(node.scale.y), Math.abs(node.scale.z)];
    if (axes.some((a) => a === 0 || a < MIN_REASONABLE_SCALE || a > MAX_REASONABLE_SCALE)) {
      issues.push({
        severity: 'warning',
        code: 'UNEXPECTED_SCALE',
        message: `Node "${node.name}" has unusual scale (${node.scale.x.toFixed(4)}, ${node.scale.y.toFixed(4)}, ${node.scale.z.toFixed(4)}). Check metre/SI export units.`,
        nodeOrMesh: node.name,
      });
    }
  }

  // Mesh & material checks
  if (inspection.meshes.length === 0) {
    issues.push({
      severity: 'error',
      code: 'NO_MESHES',
      message: 'Asset contains no renderable meshes.',
    });
  }

  const materialNames = new Set(inspection.materials.map((m) => m.name));
  for (const mesh of inspection.meshes) {
    if (!mesh.hasGeometry || mesh.vertexCount === 0) {
      issues.push({
        severity: 'warning',
        code: 'EMPTY_GEOMETRY',
        message: `Mesh "${mesh.name}" has zero vertices.`,
        nodeOrMesh: mesh.name,
      });
    }
    if (!mesh.materialName) {
      issues.push({
        severity: 'warning',
        code: 'MISSING_MATERIAL',
        message: `Mesh "${mesh.name}" has no assigned material.`,
        nodeOrMesh: mesh.name,
      });
    }
  }

  for (const requiredMat of descriptor.expectedMaterialSlots ?? []) {
    if (!materialNames.has(requiredMat)) {
      issues.push({
        severity: 'warning',
        code: 'MISSING_MATERIAL_SLOT',
        message: `Expected material slot "${requiredMat}" was not found.`,
        nodeOrMesh: requiredMat,
      });
    }
  }

  if (descriptor.coordinateConvention !== 'iso8855' && !descriptor.importTransform) {
    issues.push({
      severity: 'error',
      code: 'MISSING_IMPORT_TRANSFORM',
      message: `Asset uses "${descriptor.coordinateConvention}" without an explicit ISO 8855 importTransform.`,
    });
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  return {
    assetId: descriptor.assetId,
    url: descriptor.url,
    valid: errorCount === 0,
    coordinateConvention: descriptor.coordinateConvention,
    importTransformApplied: Boolean(descriptor.importTransform),
    issues,
    errorCount,
    warningCount,
  };
}
