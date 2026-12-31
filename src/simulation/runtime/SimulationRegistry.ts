import type { DrivetrainRuntimeProfile } from '../../engineering/drivetrain/DrivetrainTypes';
import type { EngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeProfile';

export interface RegisteredSimulationEntity {
  id: string;
  label: string;
  engineProfile: EngineRuntimeProfile;
  drivetrainProfile: DrivetrainRuntimeProfile;
}

/**
 * Registry of immutable compiled Phase 1 profiles loaded into the simulation world.
 * Strictly read-only references; simulation state mutates separately in SimulationWorld.
 */
export class SimulationRegistry {
  private readonly entities = new Map<string, RegisteredSimulationEntity>();

  public register(entity: RegisteredSimulationEntity): void {
    if (!entity.id || typeof entity.id !== 'string') {
      throw new RangeError('Simulation entity id must be a non-empty string.');
    }
    this.entities.set(entity.id, Object.freeze({ ...entity }));
  }

  public get(id: string): RegisteredSimulationEntity | undefined {
    return this.entities.get(id);
  }

  public getDefault(): RegisteredSimulationEntity | undefined {
    return this.entities.values().next().value;
  }

  public list(): RegisteredSimulationEntity[] {
    return Array.from(this.entities.values());
  }

  public clear(): void {
    this.entities.clear();
  }
}
