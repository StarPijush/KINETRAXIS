import { ENGINEERING_MATERIALS } from '../../core/materials';
import type { ComponentCategory, ComponentDefinition } from '../components/types';

export interface RegistryIntegrityIssue {
  componentId: string;
  message: string;
}

/**
 * Centralized registry of modular vehicle components.
 * Enforces unique component IDs, positive SI masses/dimensions, and material validity.
 */
export class ComponentRegistry {
  private readonly components = new Map<string, ComponentDefinition>();

  public register(component: ComponentDefinition): void {
    if (!component.id || typeof component.id !== 'string' || !component.id.trim()) {
      throw new Error('Component ID must be a non-empty string.');
    }
    if (this.components.has(component.id)) {
      throw new Error(`Duplicate component ID detected: "${component.id}".`);
    }
    if (!Number.isFinite(component.mass.value) || component.mass.value <= 0) {
      throw new Error(
        `Component "${component.id}" must have a finite positive mass in kg (got ${component.mass.value}).`,
      );
    }
    const { length, width, height } = component.dimensions;
    for (const [axis, dim] of [
      ['length', length],
      ['width', width],
      ['height', height],
    ] as const) {
      if (!Number.isFinite(dim.value) || dim.value <= 0) {
        throw new Error(
          `Component "${component.id}" must have a finite positive ${axis} in m (got ${dim.value}).`,
        );
      }
    }
    this.components.set(component.id, component);
  }

  public registerMany(components: readonly ComponentDefinition[]): void {
    for (const component of components) {
      this.register(component);
    }
  }

  public has(id: string): boolean {
    return this.components.has(id);
  }

  public get(id: string): ComponentDefinition | undefined {
    return this.components.get(id);
  }

  public require(id: string): ComponentDefinition {
    const found = this.components.get(id);
    if (!found) {
      throw new Error(`Component "${id}" is not registered in ComponentRegistry.`);
    }
    return found;
  }

  public getAll(): ComponentDefinition[] {
    return Array.from(this.components.values());
  }

  public getByCategory(category: ComponentCategory): ComponentDefinition[] {
    return this.getAll().filter((c) => c.category === category);
  }

  public getByType(componentType: string): ComponentDefinition[] {
    return this.getAll().filter((c) => c.componentType === componentType);
  }

  public get size(): number {
    return this.components.size;
  }

  public validateIntegrity(): RegistryIntegrityIssue[] {
    const issues: RegistryIntegrityIssue[] = [];
    for (const comp of this.components.values()) {
      if (!ENGINEERING_MATERIALS[comp.materialId]) {
        issues.push({
          componentId: comp.id,
          message: `Unknown materialId "${comp.materialId}".`,
        });
      }
      const seenCp = new Set<string>();
      for (const cp of comp.connectionPoints) {
        if (seenCp.has(cp.id)) {
          issues.push({
            componentId: comp.id,
            message: `Duplicate connection point ID "${cp.id}".`,
          });
        }
        seenCp.add(cp.id);
      }
    }
    return issues;
  }
}
