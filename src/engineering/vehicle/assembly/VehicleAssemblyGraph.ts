import {
  IDENTITY_TRANSFORM,
  addEuler,
  addVector3,
  type TransformSI,
  type Vector3SI,
} from '../../core/units';
import {
  calculateCentreOfMass,
  calculateTotalMass,
  type MassEntry,
} from '../calculations/massCalculations';
import {
  validateComponentCompatibility,
  type CompatibilityResult,
} from '../compatibility/CompatibilityEngine';
import type { ComponentRegistry } from '../registry/ComponentRegistry';

export interface AssemblyNodeSpec {
  slotId: string;
  parentSlotId: string | null;
  required: boolean;
  mountingPointId: string;
  connectedSlotIds?: string[];
  dependencies?: string[];
  localTransform?: TransformSI;
  initialComponentId?: string | null;
}

export interface AssemblyNode extends AssemblyNodeSpec {
  childSlotIds: string[];
  connectedSlotIds: string[];
  dependencies: string[];
  localTransform: TransformSI;
  worldTransform: TransformSI;
  componentId: string | null;
}

export interface AssemblyOperationResult {
  ok: boolean;
  slotId: string;
  compatibility?: CompatibilityResult;
  error?: string;
}

export interface AssemblyValidationSummary {
  valid: boolean;
  missingRequiredSlots: string[];
  incompatibleResults: CompatibilityResult[];
  warningResults: CompatibilityResult[];
  missingRequirementResults: CompatibilityResult[];
  totalMassKg: number;
  centreOfMass: Vector3SI | null;
}

/**
 * Modular vehicle assembly graph managing component hierarchy, mounting connections,
 * dependencies, world transforms, compatibility validation, and SI mass aggregation.
 */
export class VehicleAssemblyGraph {
  public readonly vehicleId: string;
  private readonly registry: ComponentRegistry;
  private readonly nodes = new Map<string, AssemblyNode>();

  constructor(vehicleId: string, registry: ComponentRegistry, specs: readonly AssemblyNodeSpec[]) {
    this.vehicleId = vehicleId;
    this.registry = registry;

    for (const spec of specs) {
      if (this.nodes.has(spec.slotId)) {
        throw new Error(`Duplicate assembly slotId "${spec.slotId}".`);
      }
      this.nodes.set(spec.slotId, {
        ...spec,
        childSlotIds: [],
        connectedSlotIds: [...(spec.connectedSlotIds ?? [])],
        dependencies: [...(spec.dependencies ?? [])],
        localTransform: spec.localTransform
          ? {
              position: { ...spec.localTransform.position },
              rotation: { ...spec.localTransform.rotation },
            }
          : {
              position: { ...IDENTITY_TRANSFORM.position },
              rotation: { ...IDENTITY_TRANSFORM.rotation },
            },
        worldTransform: {
          position: { ...IDENTITY_TRANSFORM.position },
          rotation: { ...IDENTITY_TRANSFORM.rotation },
        },
        componentId: spec.initialComponentId ?? null,
      });
    }

    // Wire parent -> child indices
    for (const node of this.nodes.values()) {
      if (node.parentSlotId) {
        const parent = this.nodes.get(node.parentSlotId);
        if (!parent) {
          throw new Error(
            `Assembly slot "${node.slotId}" references unknown parent "${node.parentSlotId}".`,
          );
        }
        parent.childSlotIds.push(node.slotId);
      }
    }

    this.recomputeWorldTransforms();
  }

  public getNode(slotId: string): AssemblyNode | undefined {
    return this.nodes.get(slotId);
  }

  public getAllNodes(): AssemblyNode[] {
    return Array.from(this.nodes.values());
  }

  public getInstalledMap(): Map<string, string | null> {
    const map = new Map<string, string | null>();
    for (const [slotId, node] of this.nodes.entries()) {
      map.set(slotId, node.componentId);
    }
    return map;
  }

  public validateInstall(
    slotId: string,
    componentId: string,
    overrideInstalled?: Map<string, string | null>,
  ): CompatibilityResult | { error: string } {
    const node = this.nodes.get(slotId);
    if (!node) {
      return { error: `Unknown assembly slot "${slotId}".` };
    }
    const component = this.registry.get(componentId);
    if (!component) {
      return { error: `Component "${componentId}" is not registered.` };
    }
    const installedBySlot = overrideInstalled ?? this.getInstalledMap();
    return validateComponentCompatibility(component, slotId, {
      vehicleId: this.vehicleId,
      registry: this.registry,
      installedBySlot,
    });
  }

  /**
   * Installs or replaces a component in a slot after running compatibility checks.
   * Rejects INCOMPATIBLE and MISSING_REQUIREMENTS unless allowWarnings/bypass is requested.
   */
  public installComponent(
    slotId: string,
    componentId: string,
    options?: { force?: boolean },
  ): AssemblyOperationResult {
    const node = this.nodes.get(slotId);
    if (!node) {
      return { ok: false, slotId, error: `Unknown assembly slot "${slotId}".` };
    }
    const component = this.registry.get(componentId);
    if (!component) {
      return { ok: false, slotId, error: `Component "${componentId}" is not registered.` };
    }

    const compatibility = validateComponentCompatibility(component, slotId, {
      vehicleId: this.vehicleId,
      registry: this.registry,
      installedBySlot: this.getInstalledMap(),
    });

    if (
      !options?.force &&
      (compatibility.status === 'INCOMPATIBLE' || compatibility.status === 'MISSING_REQUIREMENTS')
    ) {
      return {
        ok: false,
        slotId,
        compatibility,
        error: compatibility.issues.map((i) => i.message).join(' '),
      };
    }

    node.componentId = componentId;
    this.recomputeWorldTransforms();
    return { ok: true, slotId, compatibility };
  }

  public replaceComponent(
    slotId: string,
    componentId: string,
    options?: { force?: boolean },
  ): AssemblyOperationResult {
    return this.installComponent(slotId, componentId, options);
  }

  /**
   * Removes a component from a slot. Refuses removal if installed child/dependent slots
   * still depend on this component unless `force: true`.
   */
  public removeComponent(
    slotId: string,
    options?: { force?: boolean },
  ): AssemblyOperationResult {
    const node = this.nodes.get(slotId);
    if (!node) {
      return { ok: false, slotId, error: `Unknown assembly slot "${slotId}".` };
    }

    if (!options?.force) {
      const blockingDependents: string[] = [];
      for (const other of this.nodes.values()) {
        if (other.componentId && other.dependencies.includes(slotId)) {
          blockingDependents.push(other.slotId);
        }
      }
      if (blockingDependents.length > 0) {
        return {
          ok: false,
          slotId,
          error: `Cannot remove "${slotId}" while dependent slots are installed: ${blockingDependents.join(', ')}.`,
        };
      }
    }

    node.componentId = null;
    this.recomputeWorldTransforms();
    return { ok: true, slotId };
  }

  /**
   * Atomically validates and replaces multiple slots together (e.g., engine + HD gearbox + radiator swap).
   */
  public swapAssembly(
    updates: Record<string, string | null>,
    options?: { force?: boolean },
  ): { ok: boolean; results: CompatibilityResult[]; errors: string[] } {
    const staged = this.getInstalledMap();
    const errors: string[] = [];
    const results: CompatibilityResult[] = [];

    for (const [slotId, compId] of Object.entries(updates)) {
      if (!this.nodes.has(slotId)) {
        errors.push(`Unknown assembly slot "${slotId}".`);
        continue;
      }
      if (compId !== null && !this.registry.has(compId)) {
        errors.push(`Component "${compId}" is not registered.`);
        continue;
      }
      staged.set(slotId, compId);
    }

    if (errors.length > 0) {
      return { ok: false, results, errors };
    }

    for (const [slotId, compId] of Object.entries(updates)) {
      if (compId === null) continue;
      const comp = this.registry.require(compId);
      const res = validateComponentCompatibility(comp, slotId, {
        vehicleId: this.vehicleId,
        registry: this.registry,
        installedBySlot: staged,
      });
      results.push(res);
      if (
        !options?.force &&
        (res.status === 'INCOMPATIBLE' || res.status === 'MISSING_REQUIREMENTS')
      ) {
        errors.push(`${slotId}: ${res.issues.map((i) => i.message).join(' ')}`);
      }
    }

    if (errors.length > 0) {
      return { ok: false, results, errors };
    }

    for (const [slotId, compId] of Object.entries(updates)) {
      const node = this.nodes.get(slotId)!;
      node.componentId = compId;
    }
    this.recomputeWorldTransforms();
    return { ok: true, results, errors: [] };
  }

  public recomputeWorldTransforms(): void {
    const visited = new Set<string>();
    const resolve = (node: AssemblyNode): TransformSI => {
      if (visited.has(node.slotId)) {
        return node.worldTransform;
      }
      visited.add(node.slotId);
      if (!node.parentSlotId) {
        node.worldTransform = {
          position: { ...node.localTransform.position },
          rotation: { ...node.localTransform.rotation },
        };
      } else {
        const parent = this.nodes.get(node.parentSlotId)!;
        const parentWorld = resolve(parent);
        node.worldTransform = {
          position: addVector3(parentWorld.position, node.localTransform.position),
          rotation: addEuler(parentWorld.rotation, node.localTransform.rotation),
        };
      }
      return node.worldTransform;
    };

    for (const node of this.nodes.values()) {
      resolve(node);
    }
  }

  public getMassEntries(): MassEntry[] {
    const entries: MassEntry[] = [];
    for (const node of this.nodes.values()) {
      if (!node.componentId) continue;
      // Avoid double-counting internal engine sub-parts against the complete dressed engine mass:
      // treat powertrain.engine as authoritative assembly mass if installed.
      if (node.parentSlotId === 'powertrain.engine' && this.nodes.get('powertrain.engine')?.componentId) {
        continue;
      }
      const comp = this.registry.get(node.componentId);
      if (!comp) continue;
      entries.push({
        id: node.slotId,
        massKg: comp.mass.value,
        position: node.worldTransform.position,
      });
    }
    return entries;
  }

  public validateAssembly(): AssemblyValidationSummary {
    const installed = this.getInstalledMap();
    const missingRequiredSlots: string[] = [];
    const incompatibleResults: CompatibilityResult[] = [];
    const warningResults: CompatibilityResult[] = [];
    const missingRequirementResults: CompatibilityResult[] = [];

    for (const node of this.nodes.values()) {
      if (!node.componentId) {
        if (node.required) {
          missingRequiredSlots.push(node.slotId);
        }
        continue;
      }
      const comp = this.registry.get(node.componentId);
      if (!comp) continue;
      const res = validateComponentCompatibility(comp, node.slotId, {
        vehicleId: this.vehicleId,
        registry: this.registry,
        installedBySlot: installed,
      });
      if (res.status === 'INCOMPATIBLE') {
        incompatibleResults.push(res);
      } else if (res.status === 'MISSING_REQUIREMENTS') {
        missingRequirementResults.push(res);
      } else if (res.status === 'COMPATIBLE_WITH_WARNINGS') {
        warningResults.push(res);
      }
    }

    const massEntries = this.getMassEntries();
    const totalMassKg = calculateTotalMass(massEntries);
    const centreOfMass = totalMassKg > 0 ? calculateCentreOfMass(massEntries) : null;

    return {
      valid:
        missingRequiredSlots.length === 0 &&
        incompatibleResults.length === 0 &&
        missingRequirementResults.length === 0,
      missingRequiredSlots,
      incompatibleResults,
      warningResults,
      missingRequirementResults,
      totalMassKg,
      centreOfMass,
    };
  }
}
