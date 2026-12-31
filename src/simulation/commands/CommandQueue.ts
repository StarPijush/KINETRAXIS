import type { RejectedCommandDiagnostic, SimulationCommand } from './SimulationCommands';
import { validateAndNormalizeCommand, type CommandValidationContext } from './CommandValidation';

export interface CommandQueueDiagnostics {
  depth: number;
  enqueuedCount: number;
  processedCount: number;
  rejectedCount: number;
  duplicateCount: number;
  lastSequenceSeen: number;
  recentRejections: readonly RejectedCommandDiagnostic[];
}

/**
 * Deterministic command buffer guaranteeing:
 * - Strict sequence-number duplicate rejection.
 * - Stable ordering by (targetTick ascending, sequence ascending).
 * - Validation and range clamping prior to entering the queue.
 */
export class CommandQueue {
  private readonly items: SimulationCommand[] = [];
  private readonly seenSequences = new Set<number>();
  private readonly recentRejections: RejectedCommandDiagnostic[] = [];
  private readonly maxRecentRejections = 20;
  private enqueuedCount = 0;
  private processedCount = 0;
  private rejectedCount = 0;
  private duplicateCount = 0;
  private lastSequenceSeen = -1;

  public enqueue(raw: unknown, ctx: CommandValidationContext): {
    accepted: boolean;
    diagnostic?: RejectedCommandDiagnostic;
  } {
    const validation = validateAndNormalizeCommand(raw, ctx);
    if (!validation.valid) {
      this.recordRejection(validation.diagnostic);
      return { accepted: false, diagnostic: validation.diagnostic };
    }

    const cmd = validation.command;
    if (this.seenSequences.has(cmd.sequence)) {
      this.duplicateCount += 1;
      const diag: RejectedCommandDiagnostic = {
        sequence: cmd.sequence,
        type: cmd.type,
        code: 'DUPLICATE_SEQUENCE',
        reason: `Duplicate command sequence ${cmd.sequence} rejected.`,
      };
      this.recordRejection(diag);
      return { accepted: false, diagnostic: diag };
    }

    this.seenSequences.add(cmd.sequence);
    if (cmd.sequence > this.lastSequenceSeen) {
      this.lastSequenceSeen = cmd.sequence;
    }

    // Bound seenSequences memory for very long runs (safe window of 16,384 sequences)
    if (this.seenSequences.size > 16_384) {
      const oldest = this.seenSequences.values().next().value;
      if (oldest !== undefined) this.seenSequences.delete(oldest);
    }

    this.items.push(cmd);
    this.enqueuedCount += 1;
    // Keep stable deterministic order: (targetTick ?? -1) then sequence
    this.items.sort((a, b) => {
      const ta = a.targetTick ?? -1;
      const tb = b.targetTick ?? -1;
      if (ta !== tb) return ta - tb;
      return a.sequence - b.sequence;
    });

    return { accepted: true };
  }

  /** Drains all commands eligible to execute on or before `currentTick` in deterministic order. */
  public drainForTick(currentTick: number): SimulationCommand[] {
    if (this.items.length === 0) return [];
    const ready: SimulationCommand[] = [];
    let i = 0;
    while (i < this.items.length) {
      const target = this.items[i].targetTick;
      if (target === undefined || target <= currentTick) {
        ready.push(this.items[i]);
        i += 1;
      } else {
        break;
      }
    }
    if (ready.length > 0) {
      this.items.splice(0, ready.length);
      this.processedCount += ready.length;
    }
    return ready;
  }

  public get depth(): number {
    return this.items.length;
  }

  public getDiagnostics(): CommandQueueDiagnostics {
    return {
      depth: this.items.length,
      enqueuedCount: this.enqueuedCount,
      processedCount: this.processedCount,
      rejectedCount: this.rejectedCount,
      duplicateCount: this.duplicateCount,
      lastSequenceSeen: this.lastSequenceSeen,
      recentRejections: this.recentRejections.slice(),
    };
  }

  public reset(): void {
    this.items.length = 0;
    this.seenSequences.clear();
    this.recentRejections.length = 0;
    this.enqueuedCount = 0;
    this.processedCount = 0;
    this.rejectedCount = 0;
    this.duplicateCount = 0;
    this.lastSequenceSeen = -1;
  }

  private recordRejection(diag: RejectedCommandDiagnostic): void {
    this.rejectedCount += 1;
    this.recentRejections.push(diag);
    if (this.recentRejections.length > this.maxRecentRejections) {
      this.recentRejections.shift();
    }
  }
}
