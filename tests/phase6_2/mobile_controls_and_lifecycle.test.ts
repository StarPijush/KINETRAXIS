import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MultiTouchControlTracker } from '../../src/rendering/driving/TouchInputState';
import { deriveInstrumentMetrics } from '../../src/screens/Driving/InstrumentCluster';
import { createKxpgTerrainField } from '../../src/simulation/contact/TerrainField';
import type { SimulationSnapshot } from '../../src/simulation/snapshots/SimulationSnapshot';

describe('Phase 6.2 — Mobile Touch Controls, Live Fuel Cluster & Terrain Invariants', () => {
  it('isolates simultaneous multi-touch pointers across steering, throttle, brake, and clutch', () => {
    const tracker = new MultiTouchControlTracker();

    assert.equal(tracker.begin('wheel', 1, 0.4), true);
    assert.equal(tracker.begin('throttle', 2, 0.8), true);
    assert.equal(tracker.begin('clutch', 3, 1.0), true);
    // Reject stealing owned control or double-assigning same pointer
    assert.equal(tracker.begin('throttle', 99, 0.1), false);
    assert.equal(tracker.begin('brake', 2, 0.5), false);

    tracker.update('wheel', 1, -0.5);
    tracker.update('throttle', 2, 0.65);

    const mid = tracker.getSnapshot();
    assert.equal(mid.steering, -0.5);
    assert.equal(mid.throttle, 0.65);
    assert.equal(mid.clutch, 1.0);
    assert.equal(mid.brake, 0);

    // Releasing/cancelling one pointer must not affect any other active control
    assert.equal(tracker.cancel('throttle', 2), true);
    const afterCancel = tracker.getSnapshot();
    assert.equal(afterCancel.throttle, 0);
    assert.equal(afterCancel.steering, -0.5);
    assert.equal(afterCancel.clutch, 1.0);

    tracker.releaseAll();
    const cleared = tracker.getSnapshot();
    assert.equal(cleared.steering, 0);
    assert.equal(cleared.throttle, 0);
    assert.equal(cleared.clutch, 0);
    assert.equal(cleared.activePointers.length, 0);
  });

  it('deriveInstrumentMetrics exposes live fuel tank level, range, low-fuel, and empty states', () => {
    const mockSnapshot = {
      tick: 120,
      simTimeS: 1.0,
      engineRpm: 1800,
      engineStatus: 'RUNNING',
      selectedGear: 2,
      throttle: 0.4,
      brake: 0,
      clutch: 0,
      handbrake: 0,
      steer: 0,
      enginePowerWatts: 45000,
      engineTorqueNm: 180,
      fuelFlowKgS: 0.002,
      estimatedLongitudinalSpeedMS: 12,
      warnings: [],
      telemetry: {
        coolantTempC: 90,
        oilTempC: 92,
        batteryVoltageV: 14.1,
        fuelLiters: 5.5,
        fuelCapacityLiters: 55,
        fuelLevelPct: 10,
        fuelMassKg: 4.1,
        fuelFlowLPerH: 9.6,
        instantConsumptionLPer100Km: 11.2,
        averageConsumptionLPer100Km: 10.5,
        estimatedRangeKm: 52.3,
        fuelEmpty: false,
        lowFuelWarning: true,
      },
    } as unknown as SimulationSnapshot;

    const metrics = deriveInstrumentMetrics({
      snapshot: mockSnapshot,
      renderForwardSpeedMS: 12,
      redlineRpm: 7200,
      idleRpm: 850,
      speedUnit: 'kmh',
      currentGearFallback: 2,
      maxForwardGear: 6,
    });

    assert.equal(metrics.fuelLevelPct, 10);
    assert.equal(metrics.fuelLiters, 5.5);
    assert.equal(metrics.fuelCapacityLiters, 55);
    assert.equal(metrics.lowFuelWarning, true);
    assert.equal(metrics.fuelEmpty, false);
    assert.equal(metrics.unsupportedTelemetry.fuelLevelPct, 10);
  });

  it('keeps KXPG-01 main straight strictly flat z = 0 across full launch length', () => {
    const field = createKxpgTerrainField(0);
    for (let x = -15; x <= 255; x += 15) {
      for (let y = -10; y <= 10; y += 5) {
        assert.equal(field.sampleHeightM(x, y), 0, `Main straight not flat at (${x}, ${y})`);
        assert.equal(field.sampleSurfaceId(x, y), 'dry_asphalt');
      }
    }
  });
});
