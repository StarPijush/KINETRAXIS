import type { SimulationSnapshot } from '../snapshots/SimulationSnapshot';
import {
  BINARY_SNAPSHOT_BYTE_LENGTH,
  readSnapshotFromFloat64View,
  writeSnapshotToFloat64View,
  type PackedSnapshotFrame,
  type UnpackedBinarySnapshot,
} from './TransportTypes';

/**
 * Baseline Transferable ArrayBuffer transport.
 *
 * Buffer ownership discipline:
 * - Each `pack()` yields exclusive ownership of a detached ArrayBuffer suitable for
 *   `postMessage(msg, [frame.buffer])`.
 * - If the main thread returns consumed buffers via `recycle()`, the pool reuses them
 *   with zero heap churn.
 * - A buffer transferred away is NEVER retained inside this sender until returned.
 */
export class TransferableTransport {
  private readonly recycledPool: ArrayBuffer[] = [];
  private readonly maxPoolSize: number;
  private allocations = 0;
  private reuses = 0;
  private sequence = 0;

  constructor(maxPoolSize = 4) {
    this.maxPoolSize = Math.max(1, maxPoolSize);
  }

  public get allocationCount(): number {
    return this.allocations;
  }

  public get reuseCount(): number {
    return this.reuses;
  }

  /** Acquires a buffer exclusively for outgoing transfer; caller takes ownership. */
  public pack(snapshot: SimulationSnapshot): { frame: PackedSnapshotFrame; allocatedNew: boolean } {
    let buffer = this.recycledPool.pop();
    let allocatedNew = false;
    if (!buffer || buffer.byteLength !== BINARY_SNAPSHOT_BYTE_LENGTH) {
      buffer = new ArrayBuffer(BINARY_SNAPSHOT_BYTE_LENGTH);
      this.allocations += 1;
      allocatedNew = true;
    } else {
      this.reuses += 1;
    }
    this.sequence += 1;
    const view = new Float64Array(buffer);
    writeSnapshotToFloat64View(view, snapshot, this.sequence);
    return {
      frame: {
        mode: 'transferable',
        buffer,
        byteLength: BINARY_SNAPSHOT_BYTE_LENGTH,
      },
      allocatedNew,
    };
  }

  /** Returns ownership of an unused buffer back into the pool for reuse. */
  public recycle(buffer: ArrayBuffer): boolean {
    if (buffer.byteLength !== BINARY_SNAPSHOT_BYTE_LENGTH) return false;
    if (this.recycledPool.length >= this.maxPoolSize) return false;
    this.recycledPool.push(buffer);
    return true;
  }

  public unpack(buffer: ArrayBuffer): UnpackedBinarySnapshot {
    return readSnapshotFromFloat64View(new Float64Array(buffer));
  }

  public reset(): void {
    this.recycledPool.length = 0;
    this.sequence = 0;
  }
}
