import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { SimulationSnapshot } from '../../simulation/snapshots/SimulationSnapshot';
import type { DrivingSessionState } from '../../rendering/driving/DrivingWorkerSession';
import type { OdometerSnapshotState } from '../../rendering/driving/OdometerTracker';
import type { DashboardSettings, SpeedUnit } from '../../data/settings';

interface InstrumentClusterProps {
  sessionState: DrivingSessionState;
  snapshot: SimulationSnapshot | null;
  renderForwardSpeedMS?: number | null;
  redlineRpm: number;
  idleRpm: number;
  maxForwardGear: number;
  odometer: OdometerSnapshotState;
  speedUnit: SpeedUnit;
  dashboardSettings: DashboardSettings;
  onResetTripA: () => void;
  onResetTripB: () => void;
  onStartEngine: () => void;
}

function formatGear(gear: number): string {
  if (gear < 0) return 'R';
  if (gear === 0) return 'N';
  return String(gear);
}

/**
 * Computes evenly spaced major RPM tick marks derived strictly from the configured redline.
 */
export function computeRpmTicks(redlineRpm: number): number[] {
  const safeRedline = Math.max(3000, Number.isFinite(redlineRpm) ? redlineRpm : 7200);
  const maxK = Math.ceil(safeRedline / 1000);
  const stepK = maxK <= 8 ? 2 : maxK <= 12 ? 2 : 3;
  const ticks: number[] = [];
  for (let k = 0; k <= maxK; k += stepK) {
    ticks.push(k * 1000);
  }
  if (ticks[ticks.length - 1] < maxK * 1000 && maxK * 1000 - ticks[ticks.length - 1] >= 1000) {
    ticks.push(maxK * 1000);
  }
  return ticks;
}

/**
 * Pure presentation helper converting real simulation snapshot telemetry into
 * instrument cluster display metrics (exported for deterministic unit tests).
 *
 * Unsupported systems (coolant temp, oil temp, fuel tank level, live battery voltage)
 * are explicitly omitted rather than fabricated.
 */
export function deriveInstrumentMetrics(params: {
  snapshot: SimulationSnapshot | null;
  renderForwardSpeedMS?: number | null;
  redlineRpm: number;
  idleRpm: number;
  speedUnit: SpeedUnit;
  currentGearFallback: number;
  maxForwardGear?: number;
}) {
  const {
    snapshot,
    renderForwardSpeedMS,
    redlineRpm,
    idleRpm,
    speedUnit,
    currentGearFallback,
    maxForwardGear = 6,
  } = params;
  const safeRedline = Math.max(2000, Number.isFinite(redlineRpm) ? redlineRpm : 7200);
  const safeIdle = Math.max(
    400,
    Math.min(safeRedline * 0.4, Number.isFinite(idleRpm) ? idleRpm : 850),
  );
  const safeMaxGear = Math.max(1, Math.floor(Number.isFinite(maxForwardGear) ? maxForwardGear : 6));

  const rawSpeedMS =
    typeof renderForwardSpeedMS === 'number' && Number.isFinite(renderForwardSpeedMS)
      ? renderForwardSpeedMS
      : (snapshot?.vehicle?.diagnostics.forwardSpeedMS ??
        snapshot?.estimatedLongitudinalSpeedMS ??
        0);
  const safeSpeedMS = Number.isFinite(rawSpeedMS) ? rawSpeedMS : 0;
  const speedDisplay =
    speedUnit === 'mph' ? Math.abs(safeSpeedMS) * 2.23694 : Math.abs(safeSpeedMS) * 3.6;
  const speedMaxScale = speedUnit === 'mph' ? 160 : 260;

  const rpm =
    snapshot && Number.isFinite(snapshot.engineRpm) ? Math.max(0, snapshot.engineRpm) : 0;
  const rpmRatio = Math.min(1, rpm / safeRedline);
  const rpmScaleMax = Math.ceil(safeRedline / 1000) * 1000;
  const rpmDisplayRatio = Math.min(1, rpm / Math.max(1000, rpmScaleMax));

  const throttle =
    snapshot && Number.isFinite(snapshot.throttle)
      ? Math.min(1, Math.max(0, snapshot.throttle))
      : 0;
  const brake =
    snapshot && Number.isFinite(snapshot.brake) ? Math.min(1, Math.max(0, snapshot.brake)) : 0;
  const clutch =
    snapshot && Number.isFinite(snapshot.clutch) ? Math.min(1, Math.max(0, snapshot.clutch)) : 0;
  const handbrake =
    snapshot && Number.isFinite(snapshot.handbrake)
      ? Math.min(1, Math.max(0, snapshot.handbrake))
      : 0;
  const steer =
    snapshot && Number.isFinite(snapshot.steer) ? Math.min(1, Math.max(-1, snapshot.steer)) : 0;

  const powerKw =
    snapshot && Number.isFinite(snapshot.enginePowerWatts)
      ? snapshot.enginePowerWatts / 1000
      : 0;
  const torqueNm =
    snapshot && Number.isFinite(snapshot.engineTorqueNm) ? snapshot.engineTorqueNm : 0;
  const fuelFlowGS =
    snapshot && Number.isFinite(snapshot.fuelFlowKgS) ? Math.max(0, snapshot.fuelFlowKgS * 1000) : 0;

  const gear =
    snapshot && Number.isFinite(snapshot.selectedGear) ? snapshot.selectedGear : currentGearFallback;
  const engineStatus = snapshot?.engineStatus ?? 'OFF';
  const warnings = snapshot?.warnings ?? [];

  const hasEngineWarning = warnings.some(
    (w) =>
      w.code.startsWith('ENGINE_') &&
      w.code !== 'ENGINE_STALLED' &&
      w.code !== 'ENGINE_OVER_REV',
  );
  const hasTransmissionWarning = warnings.some(
    (w) =>
      w.code.includes('GEAR') ||
      w.code.includes('TRANSMISSION') ||
      w.code.includes('DIFF') ||
      w.code.includes('CLUTCH'),
  );

  const supportedGears: number[] = [-1, 0];
  for (let g = 1; g <= safeMaxGear; g += 1) supportedGears.push(g);

  return {
    safeRedline,
    safeIdle,
    rpmScaleMax,
    rpmDisplayRatio,
    speedMS: safeSpeedMS,
    speedDisplay,
    speedMaxScale,
    speedUnitLabel: speedUnit === 'mph' ? 'mph' : 'km/h',
    rpm,
    rpmRatio,
    throttle,
    brake,
    clutch,
    handbrake,
    steer,
    powerKw,
    torqueNm,
    fuelFlowGS,
    gear,
    gearLabel: formatGear(gear),
    supportedGears,
    engineStatus,
    isReversing: safeSpeedMS < -0.2,
    isStalled: engineStatus === 'STALLED' || engineStatus === 'OFF',
    isStarting: engineStatus === 'STARTING' || snapshot?.starterActive === true,
    starterFeedback: snapshot?.starterLastFeedback ?? null,
    isOverRev: engineStatus === 'OVER_REV' || engineStatus === 'REV_LIMITED',
    isShiftZone: rpmRatio >= 0.84,
    hasEngineWarning,
    hasTransmissionWarning,
    hasWarnings: warnings.length > 0,
    // Real Phase 6.0 + 6.2 authoritative telemetry values when present
    telemetry: snapshot?.telemetry ?? null,
    fuelLiters: snapshot?.telemetry?.fuelLiters ?? null,
    fuelCapacityLiters: snapshot?.telemetry?.fuelCapacityLiters ?? null,
    fuelLevelPct: snapshot?.telemetry?.fuelLevelPct ?? null,
    estimatedRangeKm: snapshot?.telemetry?.estimatedRangeKm ?? null,
    lowFuelWarning: snapshot?.telemetry?.lowFuelWarning ?? false,
    fuelEmpty: snapshot?.telemetry?.fuelEmpty ?? false,
    // Real Phase 6.3 thermal & lubrication warning flags
    coolingStatus: snapshot?.telemetry?.coolingStatus ?? null,
    coolantTempC: snapshot?.telemetry?.coolantTempC ?? null,
    oilPressureKpa: snapshot?.telemetry?.oilPressureKpa ?? null,
    oilStarved: snapshot?.telemetry?.oilStarved ?? false,
    coolantBoiling: snapshot?.telemetry?.coolantBoiling ?? false,
    isThermalCritical:
      snapshot?.telemetry?.coolingStatus === 'BOILING' ||
      snapshot?.telemetry?.coolingStatus === 'OVERHEATING' ||
      Boolean(snapshot?.telemetry?.coolantBoiling),
    isThermalFault:
      snapshot?.telemetry?.coolingStatus === 'LOW_COOLANT' ||
      snapshot?.telemetry?.coolingStatus === 'FAULT',
    isOilWarning:
      Boolean(snapshot?.telemetry?.oilStarved) ||
      ((engineStatus === 'RUNNING' || engineStatus === 'IDLE' || engineStatus === 'REV_LIMITED' || engineStatus === 'OVER_REV') &&
        typeof snapshot?.telemetry?.oilPressureKpa === 'number' &&
        snapshot.telemetry.oilPressureKpa < 60),
    unsupportedTelemetry: {
      coolantTemp: snapshot?.telemetry ? snapshot.telemetry.coolantTempC : null,
      oilTemp: snapshot?.telemetry ? snapshot.telemetry.oilTempC : null,
      fuelLevelPct: snapshot?.telemetry?.fuelLevelPct ?? null,
      batteryVoltageV: snapshot?.telemetry ? snapshot.telemetry.batteryVoltageV : null,
    },
  };
}

/**
 * Premium OLED performance digital instrument cluster.
 *
 * Design principles:
 * - Deep obsidian glass panel with crisp hairline rim and zero decorative pulsing dots or pills.
 * - Speed is the clear primary focal readout using authoritative interpolated vehicle speed.
 * - Dynamic RPM tachometer (sweep / segmented / bar) derived strictly from engine redline.
 * - Transmission gear block strictly separated from engine running/starting/stopped state.
 * - Subtle brief transition highlight on real gear changes.
 * - Strictly real snapshot telemetry only (zero fabricated coolant/oil/fuel/battery data).
 */
export function InstrumentCluster({
  sessionState,
  snapshot,
  renderForwardSpeedMS = null,
  redlineRpm,
  idleRpm,
  maxForwardGear,
  odometer,
  speedUnit,
  dashboardSettings,
  onResetTripA,
  onResetTripB,
  onStartEngine,
}: InstrumentClusterProps) {
  const m = deriveInstrumentMetrics({
    snapshot,
    renderForwardSpeedMS,
    redlineRpm,
    idleRpm,
    speedUnit,
    currentGearFallback: sessionState.currentGear,
    maxForwardGear,
  });

  // Brief subtle compositor-only pulse when actual transmission gear changes
  const prevGearRef = useRef<number>(m.gear);
  const [gearFlash, setGearFlash] = useState(false);
  useEffect(() => {
    if (prevGearRef.current === m.gear) return;
    prevGearRef.current = m.gear;
    setGearFlash(true);
    const id = window.setTimeout(() => setGearFlash(false), 180);
    return () => window.clearTimeout(id);
  }, [m.gear]);

  const brightness = Math.min(1.25, Math.max(0.45, dashboardSettings.brightness));
  const scale = Math.min(1.2, Math.max(0.85, dashboardSettings.scale));
  const rpmStyle = dashboardSettings.rpmStyle;

  const engineStateLabel = m.isStarting
    ? 'STARTING'
    : m.isOverRev
      ? 'LIMIT'
      : m.engineStatus === 'STALLED'
        ? 'STALLED'
        : m.engineStatus === 'OFF'
          ? 'OFF'
          : m.engineStatus === 'IDLE'
            ? 'IDLE'
            : 'RUN';

  const engineStateCls = m.isStarting
    ? 'text-amber-300'
    : m.isOverRev
      ? 'text-red-400'
      : m.isStalled
        ? 'text-amber-400'
        : m.engineStatus === 'IDLE'
          ? 'text-emerald-400'
          : 'text-zinc-200';

  const workerIssue = sessionState.phase === 'error' || sessionState.phase === 'stopped';
  const simPaused = sessionState.phase === 'paused';

  const odoKm = odometer.totalDistanceM / 1000;
  const tripAKm = odometer.tripAM / 1000;
  const tripBKm = odometer.tripBM / 1000;

  // Dynamic tachometer zones
  const idleNorm = m.safeIdle / m.rpmScaleMax;
  const amberNorm = (m.safeRedline * 0.82) / m.rpmScaleMax;
  const redNorm = (m.safeRedline * 0.91) / m.rpmScaleMax;
  const redlineEndNorm = m.safeRedline / m.rpmScaleMax;
  const ticks = computeRpmTicks(m.safeRedline);

  // Shift-light array along top bezel (7 progressive motorsport segments)
  const shiftLightThresholds = [0.7, 0.76, 0.81, 0.86, 0.9, 0.94, 0.97];

  const sweepPointAt = (tRaw: number): { x: number; y: number } => {
    const t = Math.min(1, Math.max(0, tRaw));
    if (t < 0.24) {
      const u = t / 0.24;
      return {
        x: 10 + u * 52,
        y: 35 - Math.sin((u * Math.PI) / 2) * 23,
      };
    }
    const u = (t - 0.24) / 0.76;
    return {
      x: 62 + u * 228,
      y: 12 - Math.sin(u * 0.55) * 2.4,
    };
  };

  const buildSweepPolyline = (t0: number, t1: number, steps = 20): string => {
    const pts: string[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const t = t0 + ((t1 - t0) * i) / steps;
      const p = sweepPointAt(t);
      pts.push(`${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    }
    return pts.join(' ');
  };

  const segCount = 26;
  const activeSegs = Math.round(m.rpmDisplayRatio * segCount);
  const activeRpmColor = m.isOverRev || m.rpmRatio >= 0.91
    ? '#ef4444'
    : m.rpmRatio >= 0.82
      ? '#f59e0b'
      : '#f4f6f8';

  const roundedSpeed = Math.round(m.speedDisplay);
  const rpmFormatted = Math.round(m.rpm).toLocaleString('en-US');
  const rpmTextCls =
    m.isOverRev || m.rpmRatio >= 0.91
      ? 'text-red-400'
      : m.rpmRatio >= 0.82
        ? 'text-amber-300'
        : m.isStalled
          ? 'text-zinc-500'
          : 'text-[#b7c0cc]';

  return (
    <div
      aria-label="Digital instrument cluster"
      className={`pointer-events-auto relative w-[13.75rem] max-w-[calc(100vw-8rem)] sm:w-[16.25rem] landscape:w-[22.25rem] lg:landscape:w-[25.75rem] overflow-hidden rounded-xl border bg-gradient-to-b from-[#0b0e13]/96 via-[#07090c]/96 to-[#040507]/98 shadow-[0_16px_40px_rgba(0,0,0,0.78),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-md select-none transition-colors duration-150 ${
        m.isOverRev
          ? 'border-red-500/70'
          : m.isShiftZone
            ? 'border-amber-400/45'
            : 'border-white/14'
      }`}
      style={{
        filter: `brightness(${brightness})`,
        transform: `scale(${scale})`,
        transformOrigin: 'top left',
      }}
    >
      {/* Top Progressive Shift-Light Strip */}
      <div
        className="grid grid-cols-7 gap-[2px] px-2.5 pt-1.5 pb-1"
        aria-hidden="true"
      >
        {shiftLightThresholds.map((thr, idx) => {
          const lit = m.rpmRatio >= thr;
          const colorCls =
            idx >= 5
              ? 'bg-[#ef4444] shadow-[0_0_8px_rgba(239,68,68,0.85)]'
              : idx >= 3
                ? 'bg-[#f59e0b] shadow-[0_0_6px_rgba(245,158,11,0.65)]'
                : 'bg-[#e5e7eb]';
          return (
            <div
              key={thr}
              className={`h-[3px] rounded-[1px] transition-opacity duration-75 ${
                lit ? colorCls : 'bg-[#171b22]'
              }`}
            />
          );
        })}
      </div>

      {/* Main OLED Cluster Canvas */}
      <div className="px-3 pb-2.5 pt-1 landscape:px-3.5">
        {/* Dynamic Tachometer + Integrated Secondary RPM Readout */}
        <div className="relative" data-cluster-section="tachometer">
          {rpmStyle === 'sweep' && (
            <svg
              viewBox="0 0 300 46"
              className="block w-full h-[2.25rem] sm:h-[2.5rem] landscape:h-[2.2rem]"
              aria-label={`Tachometer ${Math.round(m.rpm)} RPM`}
            >
              {/* Recessed Track */}
              <path
                d={buildSweepPolyline(0, 1, 28)}
                fill="none"
                stroke="#181c23"
                strokeWidth="8.5"
                strokeLinecap="butt"
              />
              {/* Idle Reference Band */}
              <path
                d={buildSweepPolyline(0, Math.min(0.22, idleNorm * 1.15), 8)}
                fill="none"
                stroke="rgba(52,211,153,0.28)"
                strokeWidth="8.5"
              />
              {/* Pre-Redline Band */}
              <path
                d={buildSweepPolyline(amberNorm, redNorm, 8)}
                fill="none"
                stroke="rgba(245,158,11,0.38)"
                strokeWidth="8.5"
              />
              {/* Redline Band */}
              <path
                d={buildSweepPolyline(redNorm, 1, 8)}
                fill="none"
                stroke="rgba(239,68,68,0.68)"
                strokeWidth="8.5"
              />
              {/* Active Illuminated RPM Sweep */}
              {m.rpmDisplayRatio > 0.004 && (
                <path
                  d={buildSweepPolyline(0, m.rpmDisplayRatio, 26)}
                  fill="none"
                  stroke={activeRpmColor}
                  strokeWidth="6"
                />
              )}
              {/* Redline Boundary Tick */}
              {(() => {
                const p = sweepPointAt(redlineEndNorm);
                return (
                  <line
                    x1={p.x.toFixed(1)}
                    y1={(p.y - 6).toFixed(1)}
                    x2={p.x.toFixed(1)}
                    y2={(p.y + 6).toFixed(1)}
                    stroke="#ef4444"
                    strokeWidth="2"
                  />
                );
              })()}
              {/* Scale Numerals kept strictly inside the clipped SVG bounds */}
              {ticks.map((rpmVal) => {
                const t = Math.min(1, rpmVal / Math.max(1000, m.rpmScaleMax));
                const p = sweepPointAt(t);
                const isRed = rpmVal >= m.safeRedline * 0.9;
                const labelY = Math.min(43, p.y + (t < 0.24 ? 10 : 14.5));
                const labelX = t < 0.05 ? p.x + 12 : t > 0.95 ? p.x - 2 : p.x;
                return (
                  <text
                    key={rpmVal}
                    x={labelX.toFixed(1)}
                    y={labelY.toFixed(1)}
                    fill={isRed ? '#ef4444' : '#7a8492'}
                    fontSize="9"
                    fontFamily="'IBM Plex Mono', monospace"
                    fontWeight={isRed ? '600' : '500'}
                    textAnchor={t < 0.05 ? 'start' : t > 0.95 ? 'end' : 'middle'}
                  >
                    {rpmVal / 1000}
                  </text>
                );
              })}
            </svg>
          )}

          {rpmStyle === 'segmented' && (
            <div className="py-1" aria-label={`Tachometer ${Math.round(m.rpm)} RPM`}>
              <div
                className="grid gap-[2px]"
                style={{ gridTemplateColumns: `repeat(${segCount}, minmax(0, 1fr))` }}
              >
                {Array.from({ length: segCount }, (_, i) => {
                  const frac = (i + 1) / segCount;
                  const lit = i < activeSegs;
                  const isRed = frac >= redNorm;
                  const isAmber = frac >= amberNorm && !isRed;
                  const activeCls = isRed
                    ? 'bg-[#ef4444]'
                    : isAmber
                      ? 'bg-[#f59e0b]'
                      : 'bg-[#f4f6f8]';
                  const dimCls = isRed
                    ? 'bg-[#ef4444]/20'
                    : isAmber
                      ? 'bg-[#f59e0b]/16'
                      : 'bg-[#171b22]';
                  return (
                    <div
                      key={i}
                      className={`h-3 rounded-[1px] transition-colors duration-50 ${lit ? activeCls : dimCls}`}
                    />
                  );
                })}
              </div>
              <div className="mt-1 flex justify-between text-[8px] font-mono text-[#7a8492] tabular-nums">
                {ticks.map((rpmVal) => (
                  <span
                    key={rpmVal}
                    className={rpmVal >= m.safeRedline * 0.9 ? 'text-red-400 font-semibold' : undefined}
                  >
                    {rpmVal / 1000}
                  </span>
                ))}
              </div>
            </div>
          )}

          {rpmStyle === 'bar' && (
            <div className="py-1" aria-label={`Tachometer ${Math.round(m.rpm)} RPM`}>
              <div className="relative h-2.5 w-full rounded-[2px] bg-[#161a21] overflow-hidden">
                <div
                  className="absolute inset-y-0 right-0 bg-red-500/35"
                  style={{ width: `${Math.max(4, (1 - redNorm) * 100)}%` }}
                />
                <div
                  className="h-full origin-left transition-transform duration-75"
                  style={{
                    transform: `scaleX(${m.rpmDisplayRatio.toFixed(4)})`,
                    backgroundColor: activeRpmColor,
                  }}
                />
              </div>
              <div className="mt-1 flex justify-between text-[8px] font-mono text-[#7a8492] tabular-nums">
                {ticks.map((rpmVal) => (
                  <span
                    key={rpmVal}
                    className={rpmVal >= m.safeRedline * 0.9 ? 'text-red-400 font-semibold' : undefined}
                  >
                    {rpmVal / 1000}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Single Integrated RPM Readout (directly beneath tachometer arc/bar) */}
          <div className="mt-0.5 flex items-baseline justify-end gap-1.5 pr-0.5 text-[10px] font-mono tabular-nums leading-none">
            <span className="text-[8.5px] font-semibold uppercase tracking-[0.14em] text-[#6e7785]">
              RPM
            </span>
            <span
              data-testid="cluster-rpm-value"
              className={`font-semibold tracking-[0.02em] ${rpmTextCls}`}
            >
              {rpmFormatted}
            </span>
          </div>
        </div>

        {/* Center Hero Row: Primary Speed Number | Central Gear Block | Engine START Button */}
        <div className="mt-2 flex items-center justify-between gap-2.5 sm:gap-3">
          {/* Primary Focal Readout: Clean Speed Numeral Only (no KM/H or crowded RPM) */}
          <div className="flex items-center min-w-0 shrink-0">
            <span
              data-testid="cluster-speed-value"
              className="font-bold leading-[0.88] tracking-[-0.03em] text-[#f8fafc] tabular-nums text-[2.6rem] sm:text-[3.05rem] landscape:text-[2.85rem]"
              style={{ fontFamily: 'var(--kx-font-display)' }}
            >
              {roundedSpeed}
            </span>
          </div>

          {/* Central Gear Indicator (sole transmission gear display) + Engine START Button */}
          <div className="flex items-center gap-2 shrink-0">
            <div
              aria-label={`Gear ${m.gearLabel}`}
              data-testid="cluster-gear-value"
              className={`flex h-[2.55rem] w-[2.45rem] landscape:h-[2.7rem] landscape:w-[2.6rem] items-center justify-center rounded-md border font-bold leading-none tabular-nums text-[1.8rem] transition-transform duration-150 ${
                gearFlash ? 'scale-105' : 'scale-100'
              } ${
                m.gear < 0
                  ? 'border-red-500/75 bg-red-500/14 text-red-400'
                  : m.gear === 0
                    ? 'border-emerald-400/70 bg-emerald-500/12 text-emerald-400'
                    : m.isOverRev
                      ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                      : 'border-white/22 bg-[#10141a] text-[#f8fafc]'
              }`}
              style={{ fontFamily: 'var(--kx-font-display)' }}
            >
              {m.gearLabel}
            </div>

            <button
              type="button"
              onClick={onStartEngine}
              disabled={m.isStarting}
              aria-label={m.isStarting ? 'Engine starting' : 'Start engine'}
              title={m.isStarting ? 'Starting engine...' : 'Engine Start (I)'}
              className={`min-h-[41px] landscape:min-h-[43px] rounded-md border px-2 text-[8px] font-semibold uppercase tracking-[0.09em] transition-colors cursor-pointer ${
                m.isStarting
                  ? 'border-amber-400/85 bg-amber-500/22 text-amber-100 cursor-wait'
                  : m.isStalled
                    ? 'border-amber-400/90 bg-amber-500/20 text-amber-100 hover:bg-amber-500/32'
                    : 'border-white/14 bg-[#10141a] text-zinc-300 hover:border-emerald-400/60 hover:text-emerald-200'
              }`}
            >
              {m.isStarting ? 'Starting' : 'Start'}
            </button>
          </div>

          {/* Landscape Real Telemetry Rail (strictly from physics snapshot) */}
          <div className="hidden landscape:grid grid-cols-2 gap-x-2.5 gap-y-0.5 border-l border-white/10 pl-2.5 text-[9px] font-mono tabular-nums shrink-0">
            <span className="text-[#69727e]">PWR</span>
            <span className="text-right text-[#e5e8ec]">{Math.max(0, m.powerKw).toFixed(0)} kW</span>
            <span className="text-[#69727e]">TRQ</span>
            <span className="text-right text-[#e5e8ec]">{m.torqueNm.toFixed(0)} N·m</span>
            <span className={m.fuelEmpty ? 'text-red-400 font-semibold' : m.lowFuelWarning ? 'text-amber-300 font-semibold' : 'text-[#69727e]'}>
              FUEL
            </span>
            <span className={`text-right ${m.fuelEmpty ? 'text-red-400 font-semibold' : m.lowFuelWarning ? 'text-amber-300 font-semibold' : 'text-[#e5e8ec]'}`}>
              {m.fuelLevelPct !== null ? `${Math.round(m.fuelLevelPct)}%` : '—'}
            </span>
          </div>
        </div>

        {/* Live Driver Input Micro-Bars (Throttle / Brake / Clutch / Steer) */}
        <div className="mt-2 grid grid-cols-4 gap-1" aria-hidden="true">
          <div className="h-[2.5px] bg-[#161a21] overflow-hidden">
            <div
              className="h-full origin-left bg-emerald-400 transition-transform duration-50"
              style={{ transform: `scaleX(${m.throttle.toFixed(3)})` }}
            />
          </div>
          <div className="h-[2.5px] bg-[#161a21] overflow-hidden">
            <div
              className="h-full origin-left bg-red-400 transition-transform duration-50"
              style={{ transform: `scaleX(${m.brake.toFixed(3)})` }}
            />
          </div>
          <div className="h-[2.5px] bg-[#161a21] overflow-hidden">
            <div
              className="h-full origin-left bg-sky-400 transition-transform duration-50"
              style={{ transform: `scaleX(${m.clutch.toFixed(3)})` }}
            />
          </div>
          <div className="relative h-[2.5px] bg-[#161a21]">
            <div className="absolute left-1/2 top-0 h-full w-px bg-white/25" />
            <div
              className="absolute top-0 h-full w-1.5 -translate-x-1/2 bg-amber-300"
              style={{ left: `${(50 - m.steer * 44).toFixed(1)}%` }}
            />
          </div>
        </div>

        {/* Bottom Rail: Engine State + Real Warning Lamps + ODO / Trips */}
        <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-white/10 pt-1.5 text-[8px] font-mono tabular-nums">
          <div className="flex items-center gap-1.5 tracking-[0.06em]">
            <span className={`font-semibold ${workerIssue ? 'text-red-400' : simPaused ? 'text-amber-400' : engineStateCls}`}>
              {workerIssue ? 'ERR' : simPaused ? 'PAUSED' : engineStateLabel}
            </span>
            <span className="h-2.5 w-px bg-white/12" aria-hidden="true" />
            <span className={m.isStalled ? 'text-amber-400 font-semibold' : 'text-[#2e3540]'}>
              STL
            </span>
            <span className={m.isOverRev ? 'text-red-400 font-semibold' : 'text-[#2e3540]'}>
              REV
            </span>
            <span className={m.hasEngineWarning ? 'text-amber-400 font-semibold' : 'text-[#2e3540]'}>
              ENG
            </span>
            <span className={m.hasTransmissionWarning ? 'text-amber-400 font-semibold' : 'text-[#2e3540]'}>
              TRN
            </span>
            <span className={m.handbrake > 0.05 ? 'text-amber-300 font-semibold' : 'text-[#2e3540]'}>
              PKB
            </span>
            <span
              className={
                m.isThermalCritical
                  ? 'text-red-400 font-semibold'
                  : m.isThermalFault
                    ? 'text-amber-300 font-semibold'
                    : 'text-[#2e3540]'
              }
              title={
                m.coolantTempC !== null
                  ? `Coolant ${m.coolantTempC.toFixed(0)}°C${m.coolingStatus ? ` · ${m.coolingStatus}` : ''}`
                  : 'Coolant'
              }
            >
              TMP
            </span>
            <span
              className={m.isOilWarning ? 'text-red-400 font-semibold' : 'text-[#2e3540]'}
              title={
                m.oilPressureKpa !== null
                  ? `Oil ${m.oilPressureKpa.toFixed(0)} kPa${m.oilStarved ? ' · STARVED' : ''}`
                  : 'Oil pressure'
              }
            >
              OIL
            </span>
            <span
              className={
                m.fuelEmpty
                  ? 'text-red-400 font-semibold'
                  : m.lowFuelWarning
                    ? 'text-amber-300 font-semibold'
                    : 'text-[#2e3540]'
              }
              title={
                m.fuelLiters !== null && m.fuelCapacityLiters !== null
                  ? `Fuel ${m.fuelLiters.toFixed(1)} / ${m.fuelCapacityLiters.toFixed(0)} L`
                  : 'Fuel'
              }
            >
              FUEL
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-[#9ca4af] shrink-0">
            <span className="hidden landscape:inline">
              <span className="text-[#5d6673] mr-0.5">ODO</span>
              <span className="text-[#e8eaed]">{odoKm.toFixed(2)}</span>
            </span>
            <button
              type="button"
              onClick={onResetTripA}
              title="Reset Trip A"
              className="inline-flex items-center gap-0.5 hover:text-white cursor-pointer"
            >
              <span className="text-[#5d6673]">A</span>
              <span>{tripAKm.toFixed(1)}</span>
              <RotateCcw className="hidden landscape:inline h-2 w-2 opacity-60" />
            </button>
            <button
              type="button"
              onClick={onResetTripB}
              title="Reset Trip B"
              className="hidden sm:inline-flex items-center gap-0.5 hover:text-white cursor-pointer"
            >
              <span className="text-[#5d6673]">B</span>
              <span>{tripBKm.toFixed(1)}</span>
            </button>
          </div>
        </div>

        {/* Portrait-only compact Fuel + ODO row */}
        <div className="mt-0.5 flex landscape:hidden items-center justify-between gap-2 text-[8px] font-mono tabular-nums text-[#8d96a2]">
          <span
            className={`inline-flex items-center gap-1 ${
              m.fuelEmpty
                ? 'text-red-400 font-semibold'
                : m.lowFuelWarning
                  ? 'text-amber-300 font-semibold'
                  : 'text-[#9ca4af]'
            }`}
          >
            <span className="text-[#5d6673]">F</span>
            <span>{m.fuelLevelPct !== null ? `${Math.round(m.fuelLevelPct)}%` : '—'}</span>
            {m.fuelLiters !== null && (
              <span className="text-[#5d6673]">({m.fuelLiters.toFixed(1)}L)</span>
            )}
          </span>
          <span>
            <span className="text-[#5d6673] mr-0.5">ODO</span>
            <span className="text-[#e8eaed]">{odoKm.toFixed(2)} km</span>
          </span>
        </div>
      </div>
    </div>
  );
}
