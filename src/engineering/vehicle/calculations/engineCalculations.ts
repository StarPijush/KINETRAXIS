/**
 * Pure SI mechanical calculation foundation for internal combustion engines.
 *
 * Units:
 * - Lengths: metres (m)
 * - Volumes: cubic metres (m³)
 * - Velocities: metres per second (m/s)
 * - Angles: radians (rad)
 * - Angular velocity: radians per second (rad/s)
 * - Torque: newton-metres (N·m)
 * - Power: watts (W)
 * - Mass: kilograms (kg)
 * - Inertia: kilogram-metre² (kg·m²)
 *
 * Every function validates finite positive inputs where physically required.
 * Approximations and pending empirical/thermodynamic models are explicitly noted.
 */

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a finite positive number (got ${value}).`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite non-negative number (got ${value}).`);
  }
}

/**
 * Single-cylinder swept volume: Vd_cyl = (π / 4) × bore² × stroke
 * Units: m³
 */
export function calculateCylinderDisplacement(boreM: number, strokeM: number): number {
  assertPositiveFinite(boreM, 'boreM');
  assertPositiveFinite(strokeM, 'strokeM');
  return (Math.PI / 4) * boreM * boreM * strokeM;
}

/**
 * Total engine displacement: Vd = (π / 4) × bore² × stroke × cylinderCount
 * Units: m³
 */
export function calculateEngineDisplacement(
  boreM: number,
  strokeM: number,
  cylinderCount: number,
): number {
  if (!Number.isInteger(cylinderCount) || cylinderCount <= 0) {
    throw new RangeError(`cylinderCount must be a positive integer (got ${cylinderCount}).`);
  }
  return calculateCylinderDisplacement(boreM, strokeM) * cylinderCount;
}

/**
 * Geometric static compression ratio: CR = (Vd_cyl + Vc) / Vc
 * Note: Effective/dynamic CR depends on intake valve closing angle and gas dynamics (not modeled here).
 */
export function calculateCompressionRatio(
  sweptVolumePerCylM3: number,
  clearanceVolumePerCylM3: number,
): number {
  assertPositiveFinite(sweptVolumePerCylM3, 'sweptVolumePerCylM3');
  assertPositiveFinite(clearanceVolumePerCylM3, 'clearanceVolumePerCylM3');
  return (sweptVolumePerCylM3 + clearanceVolumePerCylM3) / clearanceVolumePerCylM3;
}

/**
 * Inverse geometric clearance volume per cylinder: Vc = Vd_cyl / (CR - 1)
 * Units: m³
 */
export function calculateClearanceVolumeFromCR(
  sweptVolumePerCylM3: number,
  compressionRatio: number,
): number {
  assertPositiveFinite(sweptVolumePerCylM3, 'sweptVolumePerCylM3');
  if (!Number.isFinite(compressionRatio) || compressionRatio <= 1) {
    throw new RangeError(`compressionRatio must be > 1 (got ${compressionRatio}).`);
  }
  return sweptVolumePerCylM3 / (compressionRatio - 1);
}

/**
 * Mean piston speed: Up = 2 × stroke × RPM / 60
 * Units: m/s
 */
export function calculateMeanPistonSpeed(strokeM: number, rpm: number): number {
  assertPositiveFinite(strokeM, 'strokeM');
  assertNonNegativeFinite(rpm, 'rpm');
  return (2 * strokeM * rpm) / 60;
}

/**
 * Crankshaft angular velocity from rotational speed: ω = 2π × RPM / 60
 * Units: rad/s
 */
export function calculateAngularVelocityFromRpm(rpm: number): number {
  assertNonNegativeFinite(rpm, 'rpm');
  return (2 * Math.PI * rpm) / 60;
}

/**
 * Crankshaft rotational speed from angular velocity: RPM = ω × 60 / (2π)
 */
export function calculateRpmFromAngularVelocity(angularVelocityRadS: number): number {
  assertNonNegativeFinite(angularVelocityRadS, 'angularVelocityRadS');
  return (angularVelocityRadS * 60) / (2 * Math.PI);
}

/**
 * Mechanical shaft power: P = T × ω
 * Units: Watts (W)
 */
export function calculatePowerWatts(torqueNm: number, angularVelocityRadS: number): number {
  if (!Number.isFinite(torqueNm)) {
    throw new RangeError(`torqueNm must be finite (got ${torqueNm}).`);
  }
  if (!Number.isFinite(angularVelocityRadS)) {
    throw new RangeError(`angularVelocityRadS must be finite (got ${angularVelocityRadS}).`);
  }
  return torqueNm * angularVelocityRadS;
}

/**
 * Power from torque (N·m) and engine speed (RPM): P = T × (2π × RPM / 60)
 * Units: Watts (W)
 */
export function calculatePowerFromTorqueAndRpm(torqueNm: number, rpm: number): number {
  return calculatePowerWatts(torqueNm, calculateAngularVelocityFromRpm(rpm));
}

/**
 * Torque from power (W) and engine speed (RPM): T = P / ω
 * Units: N·m
 */
export function calculateTorqueFromPowerAndRpm(powerW: number, rpm: number): number {
  if (!Number.isFinite(powerW)) {
    throw new RangeError(`powerW must be finite (got ${powerW}).`);
  }
  assertPositiveFinite(rpm, 'rpm');
  return powerW / calculateAngularVelocityFromRpm(rpm);
}

/**
 * Mechanical efficiency: η_m = P_brake / P_indicated
 * Note: Indicated power requires a combustion/P-V thermodynamic model (not yet implemented).
 */
export function calculateMechanicalEfficiency(brakePowerW: number, indicatedPowerW: number): number {
  assertNonNegativeFinite(brakePowerW, 'brakePowerW');
  assertPositiveFinite(indicatedPowerW, 'indicatedPowerW');
  if (brakePowerW > indicatedPowerW) {
    throw new RangeError(
      `brakePowerW (${brakePowerW}) cannot exceed indicatedPowerW (${indicatedPowerW}) without an external power input.`,
    );
  }
  return brakePowerW / indicatedPowerW;
}

/**
 * Exact zero-offset slider-crank piston pin position measured downward from TDC (0 at TDC, 2r at BDC).
 * s(θ) = r(1 - cos θ) + L - sqrt(L² - r² sin² θ)
 * Assumption: zero wrist-pin offset and zero crankshaft axial offset.
 * Units: m
 */
export function calculateInstantaneousPistonPosition(
  crankAngleRad: number,
  crankRadiusM: number,
  rodLengthM: number,
): number {
  if (!Number.isFinite(crankAngleRad)) {
    throw new RangeError(`crankAngleRad must be finite (got ${crankAngleRad}).`);
  }
  assertPositiveFinite(crankRadiusM, 'crankRadiusM');
  assertPositiveFinite(rodLengthM, 'rodLengthM');
  if (rodLengthM <= crankRadiusM) {
    throw new RangeError(
      `rodLengthM (${rodLengthM}) must exceed crankRadiusM (${crankRadiusM}) for valid slider-crank geometry.`,
    );
  }
  const sinT = Math.sin(crankAngleRad);
  const cosT = Math.cos(crankAngleRad);
  return (
    crankRadiusM * (1 - cosT) +
    rodLengthM -
    Math.sqrt(rodLengthM * rodLengthM - crankRadiusM * crankRadiusM * sinT * sinT)
  );
}

/**
 * Exact zero-offset slider-crank piston velocity (positive moving from TDC toward BDC).
 * v(θ) = r ω [ sin θ + (r sin θ cos θ) / sqrt(L² - r² sin² θ) ]
 * Units: m/s
 */
export function calculateInstantaneousPistonVelocity(
  crankAngleRad: number,
  angularVelocityRadS: number,
  crankRadiusM: number,
  rodLengthM: number,
): number {
  if (!Number.isFinite(crankAngleRad) || !Number.isFinite(angularVelocityRadS)) {
    throw new RangeError('crankAngleRad and angularVelocityRadS must be finite.');
  }
  assertPositiveFinite(crankRadiusM, 'crankRadiusM');
  assertPositiveFinite(rodLengthM, 'rodLengthM');
  if (rodLengthM <= crankRadiusM) {
    throw new RangeError('rodLengthM must exceed crankRadiusM.');
  }
  const sinT = Math.sin(crankAngleRad);
  const cosT = Math.cos(crankAngleRad);
  const denom = Math.sqrt(rodLengthM * rodLengthM - crankRadiusM * crankRadiusM * sinT * sinT);
  return crankRadiusM * angularVelocityRadS * (sinT + (crankRadiusM * sinT * cosT) / denom);
}

/**
 * Exact zero-offset slider-crank piston acceleration (positive toward BDC).
 * Obtained by analytical differentiation of v(θ) with constant ω.
 * Units: m/s²
 */
export function calculateInstantaneousPistonAcceleration(
  crankAngleRad: number,
  angularVelocityRadS: number,
  crankRadiusM: number,
  rodLengthM: number,
): number {
  if (!Number.isFinite(crankAngleRad) || !Number.isFinite(angularVelocityRadS)) {
    throw new RangeError('crankAngleRad and angularVelocityRadS must be finite.');
  }
  assertPositiveFinite(crankRadiusM, 'crankRadiusM');
  assertPositiveFinite(rodLengthM, 'rodLengthM');
  if (rodLengthM <= crankRadiusM) {
    throw new RangeError('rodLengthM must exceed crankRadiusM.');
  }
  const r = crankRadiusM;
  const L = rodLengthM;
  const sinT = Math.sin(crankAngleRad);
  const cosT = Math.cos(crankAngleRad);
  const cos2T = Math.cos(2 * crankAngleRad);
  const sin2T = Math.sin(2 * crankAngleRad);
  const q = L * L - r * r * sinT * sinT;
  const term1 = cosT;
  const term2 = (r * cos2T) / Math.sqrt(q);
  const term3 = (r * r * r * sin2T * sin2T) / (4 * Math.pow(q, 1.5));
  return r * angularVelocityRadS * angularVelocityRadS * (term1 + term2 + term3);
}

/**
 * Rotational moment of inertia for a uniform solid cylinder (approximation for flywheel/disc).
 * I = 0.5 × m × r²
 * Production engine rotational inertia requires CAD-derived mass tensors including counterweights & rods.
 * Units: kg·m²
 */
export function calculateCylinderRotationalInertia(massKg: number, radiusM: number): number {
  assertPositiveFinite(massKg, 'massKg');
  assertPositiveFinite(radiusM, 'radiusM');
  return 0.5 * massKg * radiusM * radiusM;
}

/**
 * Rotational moment of inertia for a point mass at radius r: I = m × r²
 * Units: kg·m²
 */
export function calculatePointMassInertia(massKg: number, radiusM: number): number {
  assertPositiveFinite(massKg, 'massKg');
  assertNonNegativeFinite(radiusM, 'radiusM');
  return massKg * radiusM * radiusM;
}

/**
 * Summary documenting which mechanical quantities are exact vs. requiring future physical models.
 */
export const PENDING_PHYSICAL_MODELS = [
  'Combustion thermodynamics & cylinder pressure P(θ) curve',
  'Volumetric efficiency & intake/exhaust wave tuning',
  'Empirical friction mean effective pressure (FMEP) & pumping loss',
  'CAD-derived full 3×3 rotational inertia tensors',
  'Dynamic thermal expansion clearances & oil film hydrodynamics',
] as const;
