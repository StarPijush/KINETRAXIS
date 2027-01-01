/**
 * Phase 6.3.6 & 6.3.7 — Unified Simulation-Driven Smoke & Particle Effects System.
 *
 * Uses one shared procedural soft radial sprite texture and strictly bounded
 * Babylon.js ParticleSystem capacities scaled by QualityTier so mobile browsers
 * never suffer unbounded memory growth or per-frame heap allocation.
 *
 * Driven strictly one-way from authoritative SimulationSnapshot / ThermalVfxAdapter:
 *   - Tyre smoke (4 wheel corners, slip + thermal smoke intensity)
 *   - Surface spray/dust/gravel/mud/snow (actual roadSurfaceId + speed)
 *   - Exhaust plume (active engine RPM/throttle — zero when OFF)
 *   - Radiator steam (boiling/hot leak only)
 *   - Environmental mist / rain / snow precipitation (optional weather mood)
 *   - Sparks/debris burst API on collision/damage events
 */

import { Scene } from '@babylonjs/core/scene';
import { ParticleSystem } from '@babylonjs/core/Particles/particleSystem';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color4 } from '@babylonjs/core/Maths/math.color';
import '@babylonjs/core/Particles/particleSystemComponent';
import type { QualityTier } from '../../data/settings';
import type { RoadSurfaceId } from '../../simulation/surfaces/RoadSurfaceTypes';
import type { ScaledThermalVfxFrame } from '../driving/ThermalVfxAdapter';

export type WeatherPrecipitation = 'none' | 'rain' | 'snow' | 'mist';

export interface ParticleUpdateInput {
  readonly dtSeconds: number;
  readonly chassisWorldPos: Readonly<Vector3>;
  readonly chassisForwardDir: Readonly<Vector3>;
  readonly wheelWorldPositions: readonly [Vector3, Vector3, Vector3, Vector3];
  readonly wheelSlips: readonly [number, number, number, number];
  readonly wheelInContact: readonly [boolean, boolean, boolean, boolean];
  readonly vehicleSpeedMS: number;
  readonly engineRunning: boolean;
  readonly throttle: number;
  readonly roadSurfaceId: RoadSurfaceId;
  readonly thermalVfx: ScaledThermalVfxFrame;
}

const BUDGET_SCALE: Readonly<Record<QualityTier, number>> = {
  low: 0.28,
  medium: 0.6,
  high: 0.85,
  ultra: 1.0,
};

function createSoftSpriteTexture(scene: Scene): DynamicTexture {
  const size = 64;
  const tex = new DynamicTexture('kxpg_particle_soft_sprite', { width: size, height: size }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.48)');
  g.addColorStop(1, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  tex.hasAlpha = true;
  tex.update(false);
  return tex;
}

export class ParticleEffectsSystem {
  private readonly spriteTex: DynamicTexture;
  private readonly tyreSmokeSys: ParticleSystem;
  private readonly surfaceSpraySys: ParticleSystem;
  private readonly exhaustSys: ParticleSystem;
  private readonly steamSys: ParticleSystem;
  private readonly sparkSys: ParticleSystem;
  private readonly weatherSys: ParticleSystem;

  private readonly scratchEmitter = new Vector3();
  private quality: QualityTier;
  private weather: WeatherPrecipitation = 'none';
  private smokeOverride = 0;

  constructor(scene: Scene, quality: QualityTier = 'high') {
    this.quality = quality;
    this.spriteTex = createSoftSpriteTexture(scene);

    const makeSys = (name: string, maxCap: number): ParticleSystem => {
      const cap = Math.max(16, Math.round(maxCap * BUDGET_SCALE[quality]));
      const ps = new ParticleSystem(name, cap, scene);
      ps.particleTexture = this.spriteTex;
      ps.emitter = this.scratchEmitter.clone();
      ps.emitRate = 0;
      ps.start();
      return ps;
    };

    // 1. Tyre smoke (bounded soft billboards)
    this.tyreSmokeSys = makeSys('kxpg_tyre_smoke', 180);
    this.tyreSmokeSys.color1 = new Color4(0.92, 0.92, 0.94, 0.42);
    this.tyreSmokeSys.color2 = new Color4(0.78, 0.8, 0.82, 0.25);
    this.tyreSmokeSys.colorDead = new Color4(0.72, 0.74, 0.76, 0);
    this.tyreSmokeSys.minSize = 0.35;
    this.tyreSmokeSys.maxSize = 1.65;
    this.tyreSmokeSys.minLifeTime = 0.6;
    this.tyreSmokeSys.maxLifeTime = 1.5;
    this.tyreSmokeSys.gravity = new Vector3(0, 0.85, 0);
    this.tyreSmokeSys.minEmitPower = 0.4;
    this.tyreSmokeSys.maxEmitPower = 1.6;
    this.tyreSmokeSys.direction1 = new Vector3(-0.6, 0.5, -0.6);
    this.tyreSmokeSys.direction2 = new Vector3(0.6, 1.4, 0.6);

    // 2. Surface particles (water spray / dust / gravel / mud / snow)
    this.surfaceSpraySys = makeSys('kxpg_surface_spray', 140);
    this.surfaceSpraySys.minSize = 0.14;
    this.surfaceSpraySys.maxSize = 0.65;
    this.surfaceSpraySys.minLifeTime = 0.35;
    this.surfaceSpraySys.maxLifeTime = 0.9;
    this.surfaceSpraySys.gravity = new Vector3(0, -2.5, 0);
    this.surfaceSpraySys.minEmitPower = 1.2;
    this.surfaceSpraySys.maxEmitPower = 4.2;

    // 3. Exhaust plume
    this.exhaustSys = makeSys('kxpg_exhaust_smoke', 60);
    this.exhaustSys.color1 = new Color4(0.62, 0.65, 0.7, 0.24);
    this.exhaustSys.color2 = new Color4(0.5, 0.52, 0.56, 0.12);
    this.exhaustSys.colorDead = new Color4(0.45, 0.47, 0.5, 0);
    this.exhaustSys.minSize = 0.14;
    this.exhaustSys.maxSize = 0.58;
    this.exhaustSys.minLifeTime = 0.3;
    this.exhaustSys.maxLifeTime = 0.75;
    this.exhaustSys.gravity = new Vector3(0, 0.6, 0);
    this.exhaustSys.minEmitPower = 0.6;
    this.exhaustSys.maxEmitPower = 2.1;

    // 4. Radiator steam (boiling / leak only)
    this.steamSys = makeSys('kxpg_radiator_steam', 90);
    this.steamSys.color1 = new Color4(0.95, 0.97, 1.0, 0.5);
    this.steamSys.color2 = new Color4(0.86, 0.9, 0.95, 0.32);
    this.steamSys.colorDead = new Color4(0.85, 0.88, 0.92, 0);
    this.steamSys.minSize = 0.32;
    this.steamSys.maxSize = 1.35;
    this.steamSys.minLifeTime = 0.7;
    this.steamSys.maxLifeTime = 1.8;
    this.steamSys.gravity = new Vector3(0, 2.2, 0);
    this.steamSys.minEmitPower = 0.5;
    this.steamSys.maxEmitPower = 1.4;

    // 5. Collision sparks (manual burst only)
    this.sparkSys = makeSys('kxpg_collision_sparks', 80);
    this.sparkSys.color1 = new Color4(1.0, 0.85, 0.35, 1.0);
    this.sparkSys.color2 = new Color4(1.0, 0.42, 0.08, 0.9);
    this.sparkSys.colorDead = new Color4(0.4, 0.12, 0.02, 0);
    this.sparkSys.minSize = 0.04;
    this.sparkSys.maxSize = 0.12;
    this.sparkSys.minLifeTime = 0.15;
    this.sparkSys.maxLifeTime = 0.45;
    this.sparkSys.gravity = new Vector3(0, -9.8, 0);
    this.sparkSys.minEmitPower = 3.0;
    this.sparkSys.maxEmitPower = 8.0;

    // 6. Environmental precipitation / alpine mist
    this.weatherSys = makeSys('kxpg_weather_particles', 260);
    this.weatherSys.minEmitBox = new Vector3(-28, 12, -28);
    this.weatherSys.maxEmitBox = new Vector3(28, 18, 28);
    this.weatherSys.minLifeTime = 0.8;
    this.weatherSys.maxLifeTime = 2.2;
    this.setWeather('none');
  }

  public setQuality(quality: QualityTier): void {
    this.quality = quality;
    this.setWeather(this.weather);
  }

  public setWeather(weather: WeatherPrecipitation): void {
    this.weather = weather;
    const scale = BUDGET_SCALE[this.quality];
    if (weather === 'rain') {
      this.weatherSys.color1 = new Color4(0.72, 0.8, 0.92, 0.48);
      this.weatherSys.color2 = new Color4(0.65, 0.74, 0.86, 0.28);
      this.weatherSys.minSize = 0.06;
      this.weatherSys.maxSize = 0.14;
      this.weatherSys.gravity = new Vector3(0, -24, 0);
      this.weatherSys.emitRate = Math.round(140 * scale);
    } else if (weather === 'snow') {
      this.weatherSys.color1 = new Color4(0.95, 0.97, 1.0, 0.72);
      this.weatherSys.color2 = new Color4(0.88, 0.92, 0.97, 0.5);
      this.weatherSys.minSize = 0.12;
      this.weatherSys.maxSize = 0.26;
      this.weatherSys.gravity = new Vector3(0.4, -2.1, 0.2);
      this.weatherSys.emitRate = Math.round(95 * scale);
    } else if (weather === 'mist') {
      this.weatherSys.color1 = new Color4(0.86, 0.9, 0.94, 0.12);
      this.weatherSys.color2 = new Color4(0.82, 0.86, 0.9, 0.08);
      this.weatherSys.minSize = 4.0;
      this.weatherSys.maxSize = 8.5;
      this.weatherSys.gravity = new Vector3(0.3, 0.08, 0.1);
      this.weatherSys.emitRate = this.quality === 'low' ? 0 : Math.round(14 * scale);
    } else {
      this.weatherSys.emitRate = 0;
    }
  }

  /** Used only by the Tyre Smoke & Particles validation preset. */
  public setSmokeDemoOverride(intensity01: number): void {
    this.smokeOverride = Math.max(0, Math.min(1, intensity01));
  }

  public triggerSparkBurst(worldPos: Readonly<Vector3>, count = 24): void {
    const emitter = this.sparkSys.emitter as Vector3;
    emitter.copyFrom(worldPos);
    this.sparkSys.manualEmitCount = Math.min(60, Math.round(count * BUDGET_SCALE[this.quality]));
  }

  public update(input: ParticleUpdateInput): void {
    const scale = BUDGET_SCALE[this.quality];
    const absSpeed = Math.abs(input.vehicleSpeedMS);

    // 1. Tyre smoke at highest-slip wheel
    let maxSlipIdx = 2;
    let maxSmoke = this.smokeOverride;
    for (let i = 0; i < 4; i += 1) {
      const slipMag = input.wheelInContact[i] ? Math.max(0, input.wheelSlips[i] - 0.18) : 0;
      const thermalSmoke = input.thermalVfx.tyreSmoke[i];
      const combined = Math.min(1, Math.max(slipMag * 0.85, thermalSmoke));
      if (combined > maxSmoke) {
        maxSmoke = combined;
        maxSlipIdx = i;
      }
    }
    const smokeEmitter = this.tyreSmokeSys.emitter as Vector3;
    smokeEmitter.copyFrom(input.wheelWorldPositions[maxSlipIdx]);
    smokeEmitter.y -= 0.24;
    this.tyreSmokeSys.emitRate = maxSmoke > 0.06 ? Math.round(maxSmoke * 72 * scale) : 0;

    // 2. Surface-dependent spray / dust / gravel / mud / snow
    const sprayEmitter = this.surfaceSpraySys.emitter as Vector3;
    sprayEmitter.copyFrom(input.wheelWorldPositions[2]);
    sprayEmitter.y -= 0.22;
    if (absSpeed > 2.5 && input.roadSurfaceId !== 'dry_asphalt') {
      const speedFactor = Math.min(1, (absSpeed - 2.5) / 20);
      if (input.roadSurfaceId === 'wet_asphalt') {
        this.surfaceSpraySys.color1 = new Color4(0.84, 0.89, 0.94, 0.34);
        this.surfaceSpraySys.color2 = new Color4(0.76, 0.82, 0.9, 0.16);
      } else if (input.roadSurfaceId === 'dirt' || input.roadSurfaceId === 'sand') {
        this.surfaceSpraySys.color1 = new Color4(0.68, 0.56, 0.4, 0.42);
        this.surfaceSpraySys.color2 = new Color4(0.58, 0.48, 0.34, 0.2);
      } else if (input.roadSurfaceId === 'gravel') {
        this.surfaceSpraySys.color1 = new Color4(0.55, 0.52, 0.46, 0.55);
        this.surfaceSpraySys.color2 = new Color4(0.45, 0.42, 0.38, 0.3);
      } else if (input.roadSurfaceId === 'mud') {
        this.surfaceSpraySys.color1 = new Color4(0.28, 0.2, 0.13, 0.62);
        this.surfaceSpraySys.color2 = new Color4(0.22, 0.16, 0.1, 0.35);
      } else {
        this.surfaceSpraySys.color1 = new Color4(0.92, 0.95, 0.98, 0.46);
        this.surfaceSpraySys.color2 = new Color4(0.84, 0.88, 0.94, 0.2);
      }
      this.surfaceSpraySys.emitRate = Math.round(speedFactor * 64 * scale);
    } else {
      this.surfaceSpraySys.emitRate = 0;
    }

    // 3. Exhaust plume behind rear bumper (zero when engine OFF)
    const exEmitter = this.exhaustSys.emitter as Vector3;
    exEmitter.set(
      input.chassisWorldPos.x - input.chassisForwardDir.x * 2.05,
      input.chassisWorldPos.y - 0.12,
      input.chassisWorldPos.z - input.chassisForwardDir.z * 2.05,
    );
    const exhIntensity = input.engineRunning
      ? Math.max(0.15 + input.throttle * 0.65, input.thermalVfx.exhaustHeat)
      : 0;
    this.exhaustSys.emitRate = exhIntensity > 0 ? Math.round(exhIntensity * 22 * scale) : 0;

    // 4. Radiator steam from under front hood ONLY when thermalVfx.radiatorSteam > 0
    const stEmitter = this.steamSys.emitter as Vector3;
    stEmitter.set(
      input.chassisWorldPos.x + input.chassisForwardDir.x * 1.75,
      input.chassisWorldPos.y + 0.32,
      input.chassisWorldPos.z + input.chassisForwardDir.z * 1.75,
    );
    this.steamSys.emitRate =
      input.thermalVfx.radiatorSteam > 0.04
        ? Math.round(input.thermalVfx.radiatorSteam * 48 * scale)
        : 0;

    // 5. Follow vehicle with weather volume
    const wEmitter = this.weatherSys.emitter as Vector3;
    wEmitter.set(input.chassisWorldPos.x, input.chassisWorldPos.y, input.chassisWorldPos.z);
  }

  public getStats(): {
    readonly activeSystems: number;
    readonly totalCapacity: number;
    readonly weather: WeatherPrecipitation;
  } {
    const all = [
      this.tyreSmokeSys,
      this.surfaceSpraySys,
      this.exhaustSys,
      this.steamSys,
      this.sparkSys,
      this.weatherSys,
    ];
    let totalCapacity = 0;
    for (const ps of all) totalCapacity += ps.getCapacity();
    return { activeSystems: all.length, totalCapacity, weather: this.weather };
  }

  public dispose(): void {
    this.tyreSmokeSys.dispose();
    this.surfaceSpraySys.dispose();
    this.exhaustSys.dispose();
    this.steamSys.dispose();
    this.sparkSys.dispose();
    this.weatherSys.dispose();
    this.spriteTex.dispose();
  }
}
