import type { EngineRuntimeProfile } from '../../engineering/engine/compiler/EngineRuntimeProfile';
import { wattsToKw } from '../../engineering/engine/performance/PerformanceTypes';

interface PerformanceCurveChartProps {
  profile: EngineRuntimeProfile;
  currentRpm?: number;
}

/**
 * Dependency-free inline SVG dual-series dyno chart plotting steady-state
 * brake torque (N·m) and brake power (kW) across engine RPM.
 */
export function PerformanceCurveChart({
  profile,
  currentRpm,
}: PerformanceCurveChartProps) {
  const width = 340;
  const height = 178;
  const pad = { top: 20, right: 38, bottom: 26, left: 38 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const samples = profile.torqueCurve.samples;
  if (samples.length < 2) {
    return null;
  }

  const minRpm = samples[0].rpm;
  const maxRpm = samples[samples.length - 1].rpm;
  const rpmSpan = Math.max(1, maxRpm - minRpm);

  const maxTorqueRaw = Math.max(50, ...samples.map((s) => s.brakeTorqueNm));
  const maxTorque = Math.ceil(maxTorqueRaw / 50) * 50;

  const maxPowerKwRaw = Math.max(25, ...samples.map((s) => wattsToKw(s.brakePowerWatts)));
  const maxPowerKw = Math.ceil(maxPowerKwRaw / 25) * 25;

  const xOf = (rpm: number) => pad.left + ((rpm - minRpm) / rpmSpan) * plotW;
  const yTorque = (nm: number) =>
    pad.top + plotH - (Math.max(0, Math.min(maxTorque, nm)) / maxTorque) * plotH;
  const yPower = (kw: number) =>
    pad.top + plotH - (Math.max(0, Math.min(maxPowerKw, kw)) / maxPowerKw) * plotH;

  const torquePath = samples
    .map((s, i) => `${i === 0 ? 'M' : 'L'}${xOf(s.rpm).toFixed(1)},${yTorque(s.brakeTorqueNm).toFixed(1)}`)
    .join(' ');

  const powerPath = samples
    .map((s, i) => `${i === 0 ? 'M' : 'L'}${xOf(s.rpm).toFixed(1)},${yPower(wattsToKw(s.brakePowerWatts)).toFixed(1)}`)
    .join(' ');

  const redlineX = xOf(profile.redlineRpm);
  const peakTorqueX = xOf(profile.peakTorqueRpm);
  const peakTorqueY = yTorque(profile.peakTorqueNm);
  const peakPowerX = xOf(profile.peakPowerRpm);
  const peakPowerY = yPower(wattsToKw(profile.peakPowerWatts));

  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const xTickCount = 4;
  const xTicks = Array.from({ length: xTickCount + 1 }, (_, i) =>
    Math.round((minRpm + (rpmSpan * i) / xTickCount) / 100) * 100,
  );

  return (
    <div className="rounded-[2px] border border-[var(--kx-border-subtle)] bg-[#101214] p-2">
      <div className="mb-1 flex items-center justify-between text-[10px]">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1 text-[#C7A36A]">
            <span className="inline-block h-0.5 w-3 bg-[#C7A36A]" />
            Torque (N·m)
          </span>
          <span className="flex items-center gap-1 text-[#6BA6CD]">
            <span className="inline-block h-0.5 w-3 bg-[#6BA6CD]" />
            Power (kW)
          </span>
        </div>
        <span className="font-mono text-[9.5px] uppercase text-[var(--kx-text-muted)]">
          Est. WOT
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full select-none"
        role="img"
        aria-label="Estimated engine torque and power curve"
      >
        {/* Horizontal grid */}
        {yTicks.map((frac) => {
          const y = pad.top + plotH * (1 - frac);
          return (
            <g key={frac}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y}
                y2={y}
                stroke="#23282D"
                strokeWidth={frac === 0 ? 1 : 0.75}
              />
              <text
                x={pad.left - 4}
                y={y + 3}
                textAnchor="end"
                className="fill-[#C7A36A]/80 font-mono text-[8.5px]"
              >
                {Math.round(maxTorque * frac)}
              </text>
              <text
                x={width - pad.right + 4}
                y={y + 3}
                textAnchor="start"
                className="fill-[#6BA6CD]/80 font-mono text-[8.5px]"
              >
                {Math.round(maxPowerKw * frac)}
              </text>
            </g>
          );
        })}

        {/* Redline marker */}
        <line
          x1={redlineX}
          x2={redlineX}
          y1={pad.top}
          y2={pad.top + plotH}
          stroke="#d17873"
          strokeWidth={1}
          strokeDasharray="3 2"
        />
        <text
          x={redlineX - 2}
          y={pad.top - 5}
          textAnchor="end"
          className="fill-[#d17873] font-mono text-[8px]"
        >
          RL {profile.redlineRpm}
        </text>

        {/* Active RPM cursor */}
        {currentRpm !== undefined && currentRpm >= minRpm && currentRpm <= maxRpm && (
          <line
            x1={xOf(currentRpm)}
            x2={xOf(currentRpm)}
            y1={pad.top}
            y2={pad.top + plotH}
            stroke="#ECEFF1"
            strokeOpacity={0.4}
            strokeWidth={1}
          />
        )}

        {/* Curves */}
        <path d={torquePath} fill="none" stroke="#C7A36A" strokeWidth={1.8} />
        <path d={powerPath} fill="none" stroke="#6BA6CD" strokeWidth={1.8} />

        {/* Peak markers */}
        <circle cx={peakTorqueX} cy={peakTorqueY} r={2.8} fill="#C7A36A" />
        <circle cx={peakPowerX} cy={peakPowerY} r={2.8} fill="#6BA6CD" />

        {/* X axis ticks */}
        {xTicks.map((t, idx) => (
          <text
            key={`${t}-${idx}`}
            x={xOf(Math.min(maxRpm, Math.max(minRpm, t)))}
            y={height - 8}
            textAnchor="middle"
            className="fill-[#8B949E] font-mono text-[8.5px]"
          >
            {(t / 1000).toFixed(1)}k
          </text>
        ))}
      </svg>
    </div>
  );
}
