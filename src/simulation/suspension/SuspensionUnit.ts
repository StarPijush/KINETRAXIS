import { clampFinite, sanitizeFinite } from '../core/SimulationTypes';
import type { AxleSuspensionConfig } from '../vehicle/VehicleTypes';
import type { SuspensionState } from './SuspensionTypes';

/**
 * Single independent coilover/strut suspension unit.
 *
 * Sign convention:
 *   x = restLengthM - rawLengthM  (> 0 when compressed, < 0 when extended)
 *   v_comp = compression velocity (> 0 when compressing, < 0 when rebounding)
 *   F_spring = k * x + staticPreloadN
 *   F_damper = c * v_comp         (bump damping when v_comp > 0, rebound when v_comp < 0)
 *   F_bumpStop = progressive quadratic/linear force beyond bumpStopStartRatio * maxCompressionM
 *   F_total = max(0, F_spring + F_damper + F_bumpStop)
 *
 * NOTE: A non-adhesive road surface cannot pull the chassis downward, so total
 * strut force is clamped to >= 0 when pushing chassis along +strutUp.
 */
export class SuspensionUnit {
  public readonly config: AxleSuspensionConfig;
  public readonly minLengthM: number;
  public readonly maxLengthM: number;
  public readonly bumpStopStartCompressionM: number;

  constructor(config: AxleSuspensionConfig) {
    this.config = config;
    this.minLengthM = config.restLengthM - config.maxCompressionM;
    this.maxLengthM = config.restLengthM + config.maxExtensionM;
    this.bumpStopStartCompressionM = config.maxCompressionM * config.bumpStopStartRatio;
  }

  public evaluateInto(
    out: SuspensionState,
    inContact: boolean,
    rawLengthM: number,
    compressionVelocityMS: number,
    springFactor = 1,
    dampingFactor = 1,
    collapsed = false,
  ): void {
    const cfg = this.config;
    out.restLengthM = cfg.restLengthM;

    if (!inContact) {
      out.currentLengthM = this.maxLengthM;
      out.compressionM = -cfg.maxExtensionM;
      out.compressionRatio = 0;
      out.velocityMS = 0;
      out.springForceN = 0;
      out.dampingForceN = 0;
      out.bumpStopForceN = 0;
      out.totalForceN = 0;
      out.bumpStopActive = false;
      out.atExtensionLimit = true;
      out.atCompressionLimit = false;
      return;
    }

    const safeRawLength = sanitizeFinite(rawLengthM, cfg.restLengthM);
    const clampedLength = collapsed
      ? this.minLengthM
      : clampFinite(safeRawLength, this.minLengthM, this.maxLengthM, cfg.restLengthM);
    const atCompressionLimit = collapsed || safeRawLength <= this.minLengthM;
    const atExtensionLimit = !collapsed && safeRawLength >= this.maxLengthM;

    // Raw compression includes overshoot below minLengthM so hard bump stop resists bottoming
    const rawCompression = cfg.restLengthM - safeRawLength;
    const clampedCompression = cfg.restLengthM - clampedLength;
    const vComp = sanitizeFinite(compressionVelocityMS, 0);

    // 1. Linear coil spring + static preload (scaled by optional Phase 5.4 damage springFactor)
    const springForceN =
      (cfg.springStiffnessNM * clampedCompression + cfg.staticPreloadN) * springFactor;

    // 2. Asymmetric bump/rebound viscous damper (scaled by optional Phase 5.4 damage dampingFactor)
    const dampingCoeff = (vComp >= 0 ? cfg.bumpDampingNSM : cfg.reboundDampingNSM) * dampingFactor;
    const dampingForceN = dampingCoeff * vComp;

    // 3. C1-smooth progressive bump stop engaging near max compression.
    // Force and damping both ramp continuously from 0 at bumpStopStartCompressionM
    // to eliminate discontinuous step impulses when crossing the threshold.
    let bumpStopForceN = 0;
    let bumpStopActive = false;
    if (rawCompression > this.bumpStopStartCompressionM) {
      bumpStopActive = true;
      const pen = rawCompression - this.bumpStopStartCompressionM;
      const range = Math.max(1e-4, cfg.maxCompressionM - this.bumpStopStartCompressionM);
      const normPen = pen / range;
      const ramp = Math.min(1, normPen);
      const progressiveTerm = cfg.bumpStopStiffnessNM * pen * Math.min(2.5, normPen * 1.4);
      const extraHardStop = atCompressionLimit
        ? Math.max(0, this.minLengthM - safeRawLength) * cfg.bumpStopStiffnessNM * 2.0
        : 0;
      const bumpDamper = vComp > 0 ? cfg.bumpStopDampingNSM * ramp * vComp : 0;
      bumpStopForceN = progressiveTerm + extraHardStop + bumpDamper;
    }

    // Clamp total upward force >= 0 (tyre cannot pull down on flat road)
    const rawTotal = springForceN + dampingForceN + bumpStopForceN;
    const totalForceN = Math.max(0, sanitizeFinite(rawTotal, 0));

    out.currentLengthM = clampedLength;
    out.compressionM = clampedCompression;
    out.compressionRatio = clampFinite(
      Math.max(0, clampedCompression) / Math.max(1e-4, cfg.maxCompressionM),
      0,
      1,
      0,
    );
    out.velocityMS = vComp;
    out.springForceN = sanitizeFinite(springForceN, 0);
    out.dampingForceN = sanitizeFinite(dampingForceN, 0);
    out.bumpStopForceN = sanitizeFinite(bumpStopForceN, 0);
    out.totalForceN = totalForceN;
    out.bumpStopActive = bumpStopActive;
    out.atExtensionLimit = atExtensionLimit;
    out.atCompressionLimit = atCompressionLimit;

    // Layout-differentiated kinematic camber & bump-steer toe approximation
    const layout = cfg.layout ?? 'double_wishbone';
    const baseStaticCamberRad = layout === 'solid_axle' ? 0 : layout === 'torsion_beam' ? -0.008 : -0.014;
    const camberGainPerM =
      layout === 'double_wishbone'
        ? -0.42
        : layout === 'multi_link'
          ? -0.34
          : layout === 'macpherson'
            ? -0.22
            : layout === 'torsion_beam'
              ? -0.08
              : 0.0; // solid_axle has ~0 independent camber gain
    const toeGainPerM =
      layout === 'multi_link'
        ? 0.08
        : layout === 'double_wishbone'
          ? 0.04
          : layout === 'macpherson'
            ? 0.06
            : layout === 'torsion_beam'
              ? 0.02
              : 0.0;
    out.camberAngleRad = clampFinite(baseStaticCamberRad + camberGainPerM * clampedCompression, -0.14, 0.06, 0);
    out.toeAngleRad = clampFinite(toeGainPerM * clampedCompression, -0.04, 0.04, 0);
  }
}
