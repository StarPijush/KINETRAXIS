import type { SimulationSnapshot } from '../snapshots/SimulationSnapshot';
import {
  BINARY_SNAPSHOT_BYTE_LENGTH,
  readSnapshotFromFloat64View,
  writeSnapshotToFloat64View,
  type UnpackedBinarySnapshot,
} from './TransportTypes';

/**
 * Safely checks whether SharedArrayBuffer transport is available and usable
 * in the current host environment (requires cross-origin isolation in browsers).
 */
export function isSharedArrayBufferTransportAvailable(): boolean {
  const sabAvailable = typeof SharedArrayBuffer !== 'undefined';
  const isolated =
    typeof globalThis !== 'undefined' &&
    'crossOriginIsolated' in globalThis &&
    (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
  return sabAvailable && isolated;
}

/**
 * Optional SharedArrayBuffer double-buffered snapshot transport.
 * Uses a small Int32 sequence slot + Float64 payload to prevent torn reads.
 * Safely disabled whenever SharedArrayBuffer or crossOriginIsolated is absent.
 */
export class SharedMemoryTransport {
  public readonly buffer: SharedArrayBuffer;
  private readonly payloadView: Float64Array;
  private readonly headerSeq: Int32Array;
  private sequence = 0;

  constructor(existingBuffer?: SharedArrayBuffer) {
    if (typeof SharedArrayBuffer === 'undefined') {
      throw new Error('SharedArrayBuffer is not available in this environment.');
    }
    const totalBytes = 8 + BINARY_SNAPSHOT_BYTE_LENGTH;
    if (existingBuffer) {
      if (existingBuffer.byteLength < totalBytes) {
        throw new RangeError('Provided SharedArrayBuffer is too small for snapshot layout.');
      }
      this.buffer = existingBuffer;
    } else {
      this.buffer = new SharedArrayBuffer(totalBytes);
    }
    this.headerSeq = new Int32Array(this.buffer, 0, 2);
    this.payloadView = new Float64Array(this.buffer, 8, BINARY_SNAPSHOT_BYTE_LENGTH / 8);
  }

  public publish(snapshot: SimulationSnapshot): void {
    // Odd sequence signals write-in-progress (seqlock pattern)
    const startSeq = (this.sequence * 2) + 1;
    Atomics.store(this.headerSeq, 0, startSeq);
    writeSnapshotToFloat64View(this.payloadView, snapshot, this.sequence + 1);
    this.sequence += 1;
    Atomics.store(this.headerSeq, 0, this.sequence * 2);
  }

  /** Lock-free snapshot read; returns null if a concurrent write collided across retries. */
  public readLatest(maxRetries = 3): UnpackedBinarySnapshot | null {
    for (let attempt = 0; attempt < maxRetries; attempt += 1) {
      const before = Atomics.load(this.headerSeq, 0);
      if (before % 2 === 1) continue; // write in progress
      const data = readSnapshotFromFloat64View(this.payloadView);
      const after = Atomics.load(this.headerSeq, 0);
      if (before === after) return data;
    }
    return null;
  }
}
