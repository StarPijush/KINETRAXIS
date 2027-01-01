import type { Vec3 } from '../dynamics/CoordinateTransforms';

export interface SuspensionState {
  /** Unloaded strut rest length (m). */
  restLengthM: number;
  /** Current strut length from upper mount to wheel center (m), clamped within [L_min, L_max]. */
  currentLengthM: number;
  /** Compression displacement x = restLengthM - currentLengthM (m). Positive = compressed. */
  compressionM: number;
  /** Normalized compression in [0, 1] relative to maxCompressionM (0 at rest or extended). */
  compressionRatio: number;
  /** Strut compression velocity (m/s). Positive = compressing. */
  velocityMS: number;
  /** Spring + static preload force (N). Positive pushes chassis away from wheel. */
  springForceN: number;
  /** Damper force (N). Positive resists compression, negative resists extension. */
  dampingForceN: number;
  /** Progressive bump stop force (N). Zero outside bump-stop engagement zone. */
  bumpStopForceN: number;
  /** Total upward strut force acting on chassis along strut axis (N, >= 0). */
  totalForceN: number;
  /** True when compression has reached or exceeded bump stop start threshold. */
  bumpStopActive: boolean;
  /** True when wheel has reached maximum droop/extension limit. */
  atExtensionLimit: boolean;
  /** True when strut has reached hard compression travel limit. */
  atCompressionLimit: boolean;
  /** World-space upper strut attachment point (m). */
  mountPositionWorldM: Vec3;
  /** World-space strut unit direction pointing toward chassis roof (up). */
  strutUpDirWorld: Vec3;
  /** Diagnostic: compression minus expected static sag (m). Positive = more compressed than static. */
  staticRideHeightErrorM: number;
  /** Diagnostic: normalized travel utilization [0..1] toward compression or extension limit. */
  travelUtilization: number;
  /** Optional Phase 6.0 kinematic camber angle (rad, negative = top tilted inward). */
  camberAngleRad?: number;
  /** Optional Phase 6.0 kinematic bump-steer toe angle (rad, positive = toe-in). */
  toeAngleRad?: number;
  /** Optional Phase 6.0 anti-roll bar vertical force transfer added to this corner (N). */
  arbForceN?: number;
}
