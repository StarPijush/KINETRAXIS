import { clampFinite } from '../core/SimulationTypes';

export interface AckermannWheelAngles {
  readonly frontLeftRad: number;
  readonly frontRightRad: number;
  readonly centerReferenceRad: number;
}

/**
 * Low-speed Ackermann steering geometry approximation (ISO 8855):
 *   +angle = steer LEFT (counter-clockwise about +Z up).
 *   -angle = steer RIGHT (clockwise about +Z up).
 *
 * When turning LEFT (centerAngle > 0):
 *   FL is the INSIDE wheel  -> turns MORE sharply (|δ_FL| > |δ_FR|)
 *   FR is the OUTSIDE wheel -> turns LESS sharply
 *
 * Formula (turn center aligned with rear axle):
 *   R = L / tan(|δ_c|)
 *   δ_in  = atan(L / max(R - T/2, ε))
 *   δ_out = atan(L / (R + T/2))
 */
export function computeAckermannAngles(params: {
  centerSteerAngleRad: number;
  wheelbaseM: number;
  frontTrackWidthM: number;
  maxInnerWheelAngleRad: number;
  useAckermann: boolean;
}): AckermannWheelAngles {
  const { centerSteerAngleRad, wheelbaseM, frontTrackWidthM, maxInnerWheelAngleRad, useAckermann } =
    params;

  if (!Number.isFinite(centerSteerAngleRad) || Math.abs(centerSteerAngleRad) < 1e-6) {
    return { frontLeftRad: 0, frontRightRad: 0, centerReferenceRad: 0 };
  }

  const clampedCenter = clampFinite(
    centerSteerAngleRad,
    -maxInnerWheelAngleRad,
    maxInnerWheelAngleRad,
    0,
  );

  if (!useAckermann) {
    return {
      frontLeftRad: clampedCenter,
      frontRightRad: clampedCenter,
      centerReferenceRad: clampedCenter,
    };
  }

  const sign = Math.sign(clampedCenter);
  const absCenter = Math.abs(clampedCenter);
  const tanC = Math.tan(Math.min(absCenter, Math.PI * 0.45));
  if (tanC < 1e-6) {
    return { frontLeftRad: 0, frontRightRad: 0, centerReferenceRad: 0 };
  }

  const turnRadiusM = wheelbaseM / tanC;
  const halfTrack = frontTrackWidthM * 0.5;
  const innerDenom = Math.max(0.1, turnRadiusM - halfTrack);
  const outerDenom = turnRadiusM + halfTrack;

  const innerAngle = clampFinite(Math.atan(wheelbaseM / innerDenom), 0, maxInnerWheelAngleRad, 0);
  const outerAngle = clampFinite(Math.atan(wheelbaseM / outerDenom), 0, maxInnerWheelAngleRad, 0);

  if (sign > 0) {
    // Turning LEFT: FL is inside wheel, FR is outside wheel
    return {
      frontLeftRad: innerAngle,
      frontRightRad: outerAngle,
      centerReferenceRad: clampedCenter,
    };
  }

  // Turning RIGHT: FR is inside wheel, FL is outside wheel
  return {
    frontLeftRad: -outerAngle,
    frontRightRad: -innerAngle,
    centerReferenceRad: clampedCenter,
  };
}
