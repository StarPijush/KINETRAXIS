import type { SimulationStatus } from './SimulationTypes';

const ALLOWED_TRANSITIONS: Record<SimulationStatus, readonly SimulationStatus[]> = {
  IDLE: ['INITIALIZED', 'ERROR'],
  INITIALIZED: ['INITIALIZED', 'RUNNING', 'PAUSED', 'STOPPED', 'ERROR'],
  RUNNING: ['PAUSED', 'STOPPED', 'INITIALIZED', 'ERROR'],
  PAUSED: ['RUNNING', 'STOPPED', 'INITIALIZED', 'ERROR'],
  STOPPED: ['INITIALIZED', 'RUNNING', 'ERROR'],
  ERROR: ['INITIALIZED', 'STOPPED', 'IDLE'],
};

/**
 * Explicit finite-state machine governing simulation runtime lifecycle.
 * Prevents illegal transitions (e.g. starting before initialization).
 */
export class SimulationLifecycle {
  private _status: SimulationStatus = 'IDLE';
  private _lastErrorMessage: string | null = null;
  private _transitionCount = 0;

  public get status(): SimulationStatus {
    return this._status;
  }

  public get lastErrorMessage(): string | null {
    return this._lastErrorMessage;
  }

  public get transitionCount(): number {
    return this._transitionCount;
  }

  public canTransitionTo(next: SimulationStatus): boolean {
    return ALLOWED_TRANSITIONS[this._status].includes(next);
  }

  public transitionTo(next: SimulationStatus, errorMessage?: string): SimulationStatus {
    if (!this.canTransitionTo(next)) {
      throw new Error(
        `Invalid simulation lifecycle transition: ${this._status} -> ${next}.`,
      );
    }
    this._status = next;
    this._transitionCount += 1;
    this._lastErrorMessage = next === 'ERROR' ? (errorMessage ?? 'Unknown simulation error.') : null;
    return this._status;
  }

  public reset(): void {
    this._status = 'IDLE';
    this._lastErrorMessage = null;
    this._transitionCount = 0;
  }
}
