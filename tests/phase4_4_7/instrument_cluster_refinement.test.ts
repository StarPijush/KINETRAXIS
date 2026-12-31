import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InstrumentCluster } from '../../src/screens/Driving/InstrumentCluster';
import type { DrivingSessionState } from '../../src/rendering/driving/DrivingWorkerSession';
import type { SimulationSnapshot } from '../../src/simulation/snapshots/SimulationSnapshot';
import {
  SNAPSHOT_PROTOCOL_ID,
  SNAPSHOT_SCHEMA_VERSION,
} from '../../src/simulation/snapshots/SnapshotVersion';

function makeSessionState(overrides: Partial<DrivingSessionState> = {}): DrivingSessionState {
  return {
    phase: 'running',
    workerStatus: 'RUNNING',
    transportMode: 'transferable',
    crossOriginIsolated: false,
    sharedArrayBufferSupported: false,
    fixedHz: 120,
    maxForwardGear: 6,
    currentGear: 2,
    snapshotCount: 100,
    lastSnapshotAtMs: 1000,
    staleSnapshot: false,
    error: null,
    lastDiagnostics: null,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<SimulationSnapshot> = {}): SimulationSnapshot {
  return {
    protocol: SNAPSHOT_PROTOCOL_ID,
    version: SNAPSHOT_SCHEMA_VERSION,
    tick: 600,
    simTimeS: 5.0,
    simulationStatus: 'RUNNING',
    engineRpm: 7509,
    engineTorqueNm: 185,
    enginePowerWatts: 145_000,
    engineStatus: 'RUNNING',
    throttle: 0.85,
    brake: 0,
    clutch: 0,
    clutchEngagement: 1,
    clutchSlipRadS: 0,
    clutchTransmittedTorqueNm: 185,
    handbrake: 0,
    steer: 0,
    selectedGear: 2,
    transmissionInputRpm: 7509,
    transmissionOutputRpm: 3400,
    differentialOutputTorqueNm: 680,
    wheelAngularVelocitiesRadS: [96, 96, 96, 96],
    wheelTorquesNm: [0, 0, 340, 340],
    wheels: [],
    totalTractiveForceN: 1400,
    estimatedLongitudinalSpeedMS: 110 / 3.6,
    fuelFlowKgS: 0.0085,
    boostGaugePa: 0,
    warnings: [],
    diagnostics: {
      tick: 600,
      simTimeS: 5.0,
      fixedHz: 120,
      fixedDtS: 1 / 120,
      simulationSpeed: 1,
      paused: false,
      lastTickDurationMs: 0.2,
      avgTickDurationMs: 0.2,
      p95TickDurationMs: 0.3,
      maxTickDurationMs: 0.5,
      workerUtilizationRatio: 0.05,
      totalTicksExecuted: 600,
      overloadCount: 0,
      totalDroppedTimeS: 0,
      snapshotCount: 300,
      snapshotHzEstimate: 60,
      bufferAllocationCount: 0,
      activeTransport: 'transferable',
      crossOriginIsolated: false,
      commandQueueDepth: 0,
      commandsProcessed: 0,
      commandsRejected: 0,
      duplicateCommandsRejected: 0,
    },
    ...overrides,
  };
}

function renderCluster(options: {
  snapshot?: SimulationSnapshot | null;
  renderForwardSpeedMS?: number | null;
  speedUnit?: 'kmh' | 'mph';
  rpmStyle?: 'sweep' | 'segmented' | 'bar';
  redlineRpm?: number;
  idleRpm?: number;
} = {}): string {
  return renderToStaticMarkup(
    createElement(InstrumentCluster, {
      sessionState: makeSessionState(),
      snapshot: options.snapshot === undefined ? makeSnapshot() : options.snapshot,
      renderForwardSpeedMS: options.renderForwardSpeedMS ?? null,
      redlineRpm: options.redlineRpm ?? 8000,
      idleRpm: options.idleRpm ?? 850,
      maxForwardGear: 6,
      odometer: {
        totalDistanceM: 2450,
        tripAM: 450,
        tripBM: 1200,
      },
      speedUnit: options.speedUnit ?? 'kmh',
      dashboardSettings: {
        brightness: 1.0,
        scale: 1.0,
        rpmStyle: options.rpmStyle ?? 'sweep',
      },
      onResetTripA: () => {},
      onResetTripB: () => {},
      onStartEngine: () => {},
    }),
  );
}

describe('Phase 4.4.7 — Instrument Cluster Refinement & Layout', () => {
  it('renders speed as prominent clean number without KM/H or MPH label while keeping exact size classes', () => {
    const htmlKmh = renderCluster({ speedUnit: 'kmh' });
    const htmlMph = renderCluster({ speedUnit: 'mph' });

    assert.match(htmlKmh, /data-testid="cluster-speed-value"[^>]*>110</);
    assert.match(htmlKmh, /text-\[2\.6rem\] sm:text-\[3\.05rem\] landscape:text-\[2\.85rem\]/);
    assert.doesNotMatch(htmlKmh, /km\/h/i);
    assert.doesNotMatch(htmlMph, />mph</i);
  });

  it('places a single numeric RPM readout inside the tachometer section and never duplicates it', () => {
    for (const rpmStyle of ['sweep', 'segmented', 'bar'] as const) {
      const html = renderCluster({ rpmStyle });
      const tachIdx = html.indexOf('data-cluster-section="tachometer"');
      const speedIdx = html.indexOf('data-testid="cluster-speed-value"');
      const rpmIdx = html.indexOf('data-testid="cluster-rpm-value"');

      assert.ok(tachIdx >= 0, `${rpmStyle} must wrap tachometer section`);
      assert.ok(rpmIdx > tachIdx && rpmIdx < speedIdx, `${rpmStyle} RPM must live inside tachometer area before speed row`);
      assert.match(html, /data-testid="cluster-rpm-value"[^>]*>7,509</);
      const matches = html.match(/7,509/g) ?? [];
      assert.equal(matches.length, 1, `${rpmStyle} must render numeric RPM value exactly once`);
    }
  });

  it('keeps sweep SVG tick labels strictly inside the viewBox without overflow-visible collisions', () => {
    const html = renderCluster({ rpmStyle: 'sweep', redlineRpm: 8000 });
    assert.doesNotMatch(html, /overflow-visible/);
    const viewBoxMatch = html.match(/viewBox="0 0 300 (\d+)"/);
    assert.ok(viewBoxMatch, 'expected sweep viewBox');
    const maxHeight = Number(viewBoxMatch[1]);
    const textYs = [...html.matchAll(/<text[^>]*y="([0-9.]+)"/g)].map((m) => Number(m[1]));
    assert.ok(textYs.length >= 4, 'expected RPM scale numerals');
    for (const y of textYs) {
      assert.ok(y <= maxHeight, `tick label y=${y} must fit inside viewBox height=${maxHeight}`);
    }
  });

  it('removes redundant bottom GEAR label while preserving the central gear indicator and START button', () => {
    const html = renderCluster({ snapshot: makeSnapshot({ selectedGear: 2, engineStatus: 'RUNNING' }) });
    assert.doesNotMatch(html, />GEAR</i);
    assert.match(html, /data-testid="cluster-gear-value"[^>]*>2</);
    assert.match(html, /aria-label="Start engine"[^>]*>Start</);
    assert.match(html, />RUN</);
  });

  it('handles stopped, starting, and redline states accurately using live telemetry', () => {
    const startingHtml = renderCluster({
      snapshot: makeSnapshot({
        selectedGear: 1,
        engineStatus: 'STARTING',
        starterActive: true,
        engineRpm: 280,
        estimatedLongitudinalSpeedMS: 0,
      }),
    });
    assert.match(startingHtml, /data-testid="cluster-speed-value"[^>]*>0</);
    assert.match(startingHtml, /data-testid="cluster-rpm-value"[^>]*>280</);
    assert.match(startingHtml, /data-testid="cluster-gear-value"[^>]*>1</);
    assert.match(startingHtml, /disabled=""[^>]*aria-label="Engine starting"[^>]*>Starting</);
    assert.match(startingHtml, />STARTING</);

    const redlineHtml = renderCluster({
      snapshot: makeSnapshot({
        engineStatus: 'REV_LIMITED',
        engineRpm: 8000,
      }),
      redlineRpm: 8000,
    });
    assert.match(redlineHtml, /data-testid="cluster-rpm-value" class="[^"]*text-red-400[^"]*">8,000</);
    assert.match(redlineHtml, />LIMIT</);
  });
});
