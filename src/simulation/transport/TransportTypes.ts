import type { TransportMode } from '../core/SimulationConfig';

/**
 * Fixed-layout Float64 binary frame for zero-copy Transferable ArrayBuffer
 * and optional SharedArrayBuffer snapshot transport.
 *
 * Layout (indices of Float64 elements):
 *   0: version
 *   1: tick
 *   2: simTimeS
 *   3: engineRpm
 *   4: engineTorqueNm
 *   5: enginePowerWatts
 *   6: throttle
 *   7: brake
 *   8: clutch
 *   9: clutchEngagement
 *  10: clutchSlipRadS
 *  11: clutchTransmittedTorqueNm
 *  12: handbrake
 *  13: selectedGear
 *  14: transmissionInputRpm
 *  15: transmissionOutputRpm
 *  16: differentialOutputTorqueNm
 *  17: totalTractiveForceN
 *  18: estimatedLongitudinalSpeedMS
 *  19: fuelFlowKgS
 *  20: boostGaugePa
 *  21..24: wheel angular velocities [0..3] (rad/s)
 *  25..28: wheel drive torques [0..3] (N·m)
 *  29..32: wheel tractive forces [0..3] (N)
 *  33: simulationStatusCode
 *  34: engineStatusCode
 *  35: avgTickDurationMs
 *  36: p95TickDurationMs
 *  37: overloadCount
 *  38: totalDroppedTimeS
 *  39: sequenceCounter (for SharedArrayBuffer atomic/torn-read check)
 */
export const BINARY_SNAPSHOT_FLOAT64_COUNT = 40 as const;
export const BINARY_SNAPSHOT_BYTE_LENGTH = BINARY_SNAPSHOT_FLOAT64_COUNT * 8; // 320 bytes

export interface PackedSnapshotFrame {
  mode: TransportMode;
  buffer: ArrayBuffer;
  byteLength: number;
}

export interface UnpackedBinarySnapshot {
  version: number;
  tick: number;
  simTimeS: number;
  engineRpm: number;
  engineTorqueNm: number;
  enginePowerWatts: number;
  throttle: number;
  brake: number;
  clutch: number;
  clutchEngagement: number;
  clutchSlipRadS: number;
  clutchTransmittedTorqueNm: number;
  handbrake: number;
  selectedGear: number;
  transmissionInputRpm: number;
  transmissionOutputRpm: number;
  differentialOutputTorqueNm: number;
  totalTractiveForceN: number;
  estimatedLongitudinalSpeedMS: number;
  fuelFlowKgS: number;
  boostGaugePa: number;
  wheelAngularVelocitiesRadS: [number, number, number, number];
  wheelTorquesNm: [number, number, number, number];
  wheelTractiveForcesN: [number, number, number, number];
  simulationStatusCode: number;
  engineStatusCode: number;
  avgTickDurationMs: number;
  p95TickDurationMs: number;
  overloadCount: number;
  totalDroppedTimeS: number;
  sequenceCounter: number;
}

export const SIMULATION_STATUS_CODES = {
  IDLE: 0,
  INITIALIZED: 1,
  RUNNING: 2,
  PAUSED: 3,
  STOPPED: 4,
  ERROR: 5,
} as const;

export const ENGINE_STATUS_CODES = {
  OFF: 0,
  IDLE: 1,
  RUNNING: 2,
  STALLED: 3,
  REV_LIMITED: 4,
  OVER_REV: 5,
  STARTING: 6,
  CRANKING: 7,
  STALLING: 8,
  SHUTTING_DOWN: 9,
  FAILED: 10,
} as const;

export function writeSnapshotToFloat64View(
  view: Float64Array,
  snapshot: {
    version: number;
    tick: number;
    simTimeS: number;
    engineRpm: number;
    engineTorqueNm: number;
    enginePowerWatts: number;
    throttle: number;
    brake: number;
    clutch: number;
    clutchEngagement: number;
    clutchSlipRadS: number;
    clutchTransmittedTorqueNm: number;
    handbrake: number;
    selectedGear: number;
    transmissionInputRpm: number;
    transmissionOutputRpm: number;
    differentialOutputTorqueNm: number;
    totalTractiveForceN: number;
    estimatedLongitudinalSpeedMS: number;
    fuelFlowKgS: number;
    boostGaugePa: number;
    wheels: readonly {
      angularVelocityRadS: number;
      driveTorqueNm: number;
      tractiveForceN: number;
    }[];
    simulationStatus: keyof typeof SIMULATION_STATUS_CODES;
    engineStatus: keyof typeof ENGINE_STATUS_CODES;
    diagnostics: {
      avgTickDurationMs: number;
      p95TickDurationMs: number;
      overloadCount: number;
      totalDroppedTimeS: number;
    };
  },
  sequenceCounter: number,
): void {
  view[0] = snapshot.version;
  view[1] = snapshot.tick;
  view[2] = snapshot.simTimeS;
  view[3] = snapshot.engineRpm;
  view[4] = snapshot.engineTorqueNm;
  view[5] = snapshot.enginePowerWatts;
  view[6] = snapshot.throttle;
  view[7] = snapshot.brake;
  view[8] = snapshot.clutch;
  view[9] = snapshot.clutchEngagement;
  view[10] = snapshot.clutchSlipRadS;
  view[11] = snapshot.clutchTransmittedTorqueNm;
  view[12] = snapshot.handbrake;
  view[13] = snapshot.selectedGear;
  view[14] = snapshot.transmissionInputRpm;
  view[15] = snapshot.transmissionOutputRpm;
  view[16] = snapshot.differentialOutputTorqueNm;
  view[17] = snapshot.totalTractiveForceN;
  view[18] = snapshot.estimatedLongitudinalSpeedMS;
  view[19] = snapshot.fuelFlowKgS;
  view[20] = snapshot.boostGaugePa;
  for (let i = 0; i < 4; i += 1) {
    const w = snapshot.wheels[i];
    view[21 + i] = w ? w.angularVelocityRadS : 0;
    view[25 + i] = w ? w.driveTorqueNm : 0;
    view[29 + i] = w ? w.tractiveForceN : 0;
  }
  view[33] = SIMULATION_STATUS_CODES[snapshot.simulationStatus] ?? 0;
  view[34] = ENGINE_STATUS_CODES[snapshot.engineStatus] ?? 0;
  view[35] = snapshot.diagnostics.avgTickDurationMs;
  view[36] = snapshot.diagnostics.p95TickDurationMs;
  view[37] = snapshot.diagnostics.overloadCount;
  view[38] = snapshot.diagnostics.totalDroppedTimeS;
  view[39] = sequenceCounter;
}

export function readSnapshotFromFloat64View(view: Float64Array): UnpackedBinarySnapshot {
  if (view.length < BINARY_SNAPSHOT_FLOAT64_COUNT) {
    throw new RangeError(
      `Binary snapshot buffer too small: got ${view.length} Float64 elements, need ${BINARY_SNAPSHOT_FLOAT64_COUNT}.`,
    );
  }
  return {
    version: view[0],
    tick: view[1],
    simTimeS: view[2],
    engineRpm: view[3],
    engineTorqueNm: view[4],
    enginePowerWatts: view[5],
    throttle: view[6],
    brake: view[7],
    clutch: view[8],
    clutchEngagement: view[9],
    clutchSlipRadS: view[10],
    clutchTransmittedTorqueNm: view[11],
    handbrake: view[12],
    selectedGear: view[13],
    transmissionInputRpm: view[14],
    transmissionOutputRpm: view[15],
    differentialOutputTorqueNm: view[16],
    totalTractiveForceN: view[17],
    estimatedLongitudinalSpeedMS: view[18],
    fuelFlowKgS: view[19],
    boostGaugePa: view[20],
    wheelAngularVelocitiesRadS: [view[21], view[22], view[23], view[24]],
    wheelTorquesNm: [view[25], view[26], view[27], view[28]],
    wheelTractiveForcesN: [view[29], view[30], view[31], view[32]],
    simulationStatusCode: view[33],
    engineStatusCode: view[34],
    avgTickDurationMs: view[35],
    p95TickDurationMs: view[36],
    overloadCount: view[37],
    totalDroppedTimeS: view[38],
    sequenceCounter: view[39],
  };
}
