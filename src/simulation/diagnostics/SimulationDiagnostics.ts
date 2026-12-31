import type { TransportMode } from '../core/SimulationConfig';
import type { SchedulerDiagnostics } from '../core/FixedTimestepScheduler';
import type { CommandQueueDiagnostics } from '../commands/CommandQueue';
import { SimulationStatistics } from './SimulationStatistics';

export interface SimulationDiagnosticsReport {
  tick: number;
  simTimeS: number;
  fixedHz: number;
  fixedDtS: number;
  simulationSpeed: number;
  paused: boolean;
  lastTickDurationMs: number;
  avgTickDurationMs: number;
  p95TickDurationMs: number;
  maxTickDurationMs: number;
  /** Estimated utilization ratio of the fixed timestep budget (avgMs / budgetMs). */
  workerUtilizationRatio: number;
  totalTicksExecuted: number;
  overloadCount: number;
  totalDroppedTimeS: number;
  snapshotCount: number;
  snapshotHzEstimate: number;
  bufferAllocationCount: number;
  activeTransport: TransportMode;
  crossOriginIsolated: boolean;
  commandQueueDepth: number;
  commandsProcessed: number;
  commandsRejected: number;
  duplicateCommandsRejected: number;
}

export class SimulationDiagnostics {
  public readonly stats: SimulationStatistics;
  private snapshotCount = 0;
  private bufferAllocationCount = 0;
  private lastSnapshotSimTimeS = 0;
  private snapshotHzEstimate = 0;

  constructor(windowSize = 240) {
    this.stats = new SimulationStatistics(windowSize);
  }

  public recordSnapshot(simTimeS: number, allocatedNewBuffer: boolean): void {
    this.snapshotCount += 1;
    if (allocatedNewBuffer) {
      this.bufferAllocationCount += 1;
    }
    const dt = simTimeS - this.lastSnapshotSimTimeS;
    if (dt > 1e-4) {
      this.snapshotHzEstimate = 1 / dt;
      this.lastSnapshotSimTimeS = simTimeS;
    }
  }

  public recordBufferAllocation(): void {
    this.bufferAllocationCount += 1;
  }

  public buildReport(params: {
    fixedHz: number;
    fixedDtS: number;
    scheduler: SchedulerDiagnostics;
    commandQueue: CommandQueueDiagnostics;
    activeTransport: TransportMode;
    crossOriginIsolated: boolean;
  }): SimulationDiagnosticsReport {
    const budgetMs = params.fixedDtS * 1000;
    const avgMs = this.stats.getAverageMs();
    return {
      tick: params.scheduler.tick,
      simTimeS: params.scheduler.simTimeS,
      fixedHz: params.fixedHz,
      fixedDtS: params.fixedDtS,
      simulationSpeed: params.scheduler.simulationSpeed,
      paused: params.scheduler.paused,
      lastTickDurationMs: this.stats.getLastMs(),
      avgTickDurationMs: avgMs,
      p95TickDurationMs: this.stats.getP95Ms(),
      maxTickDurationMs: this.stats.getMaxMs(),
      workerUtilizationRatio: budgetMs > 0 ? avgMs / budgetMs : 0,
      totalTicksExecuted: this.stats.getTotalUpdates(),
      overloadCount: params.scheduler.overloadCount,
      totalDroppedTimeS: params.scheduler.totalDroppedTimeS,
      snapshotCount: this.snapshotCount,
      snapshotHzEstimate: this.snapshotHzEstimate,
      bufferAllocationCount: this.bufferAllocationCount,
      activeTransport: params.activeTransport,
      crossOriginIsolated: params.crossOriginIsolated,
      commandQueueDepth: params.commandQueue.depth,
      commandsProcessed: params.commandQueue.processedCount,
      commandsRejected: params.commandQueue.rejectedCount,
      duplicateCommandsRejected: params.commandQueue.duplicateCount,
    };
  }

  public reset(): void {
    this.stats.reset();
    this.snapshotCount = 0;
    this.bufferAllocationCount = 0;
    this.lastSnapshotSimTimeS = 0;
    this.snapshotHzEstimate = 0;
  }
}
