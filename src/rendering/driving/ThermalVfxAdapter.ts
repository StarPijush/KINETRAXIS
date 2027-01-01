import type { DrivingTelemetrySnapshot } from '../../simulation/snapshots/SimulationSnapshot';
import type { QualityTier } from '../../data/settings';

export interface ScaledThermalVfxFrame {
  readonly enabled: boolean;
  readonly brakeDiscGlow: readonly [number, number, number, number];
  readonly engineHeatHaze: number;
  readonly radiatorSteam: number;
  readonly exhaustHeat: number;
  readonly tyreSmoke: readonly [number, number, number, number];
}

const ZERO_FRAME: ScaledThermalVfxFrame = {
  enabled: false,
  brakeDiscGlow: [0, 0, 0, 0],
  engineHeatHaze: 0,
  radiatorSteam: 0,
  exhaustHeat: 0,
  tyreSmoke: [0, 0, 0, 0],
};

function clamp01(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return v >= 1 ? 1 : v;
}

/**
 * Pure, one-way rendering adapter converting authoritative simulation thermal VFX
 * intensities into quality-scaled visual parameters.
 *
 * Quality tiers only attenuate visual output for mobile frame-rate protection —
 * they never feed back into physics or alter temperatures.
 */
export function mapThermalVfxForQuality(
  vfx: DrivingTelemetrySnapshot['thermalVfx'] | undefined,
  qualityTier: QualityTier,
): ScaledThermalVfxFrame {
  if (!vfx || qualityTier === 'low') return ZERO_FRAME;

  const scale = qualityTier === 'medium' ? 0.55 : qualityTier === 'high' ? 0.85 : 1.0;
  const allowSecondaryHaze = qualityTier === 'high' || qualityTier === 'ultra';

  return {
    enabled: true,
    brakeDiscGlow: [
      clamp01(vfx.brakeDiscGlow[0] * scale),
      clamp01(vfx.brakeDiscGlow[1] * scale),
      clamp01(vfx.brakeDiscGlow[2] * scale),
      clamp01(vfx.brakeDiscGlow[3] * scale),
    ],
    engineHeatHaze: allowSecondaryHaze ? clamp01(vfx.engineHeatHaze * scale) : 0,
    radiatorSteam: clamp01(vfx.radiatorSteam * scale),
    exhaustHeat: allowSecondaryHaze ? clamp01(vfx.exhaustHeat * scale) : 0,
    tyreSmoke: [
      clamp01(vfx.tyreSmoke[0] * scale),
      clamp01(vfx.tyreSmoke[1] * scale),
      clamp01(vfx.tyreSmoke[2] * scale),
      clamp01(vfx.tyreSmoke[3] * scale),
    ],
  };
}
