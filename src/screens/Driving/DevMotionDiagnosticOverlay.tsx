import type { EngineOperatingStatus } from '../../simulation/core/SimulationTypes';
import type { SimulationSnapshot } from '../../simulation/snapshots/SimulationSnapshot';
import type { LongitudinalAnomalyCounters } from '../../simulation/diagnostics/LongitudinalDiagnostics';
import type { OdometerSnapshotState } from '../../rendering/driving/OdometerTracker';
import type { DrivingCameraMode } from '../../rendering/driving/CameraRigMath';

export interface Vec3Telemetry {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface QuatTelemetry {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

export interface MotionDiagnosticSnapshot {
  readonly cameraPositionErrorM: number;
  readonly cameraTargetErrorM: number;
  readonly cameraMode: DrivingCameraMode;
  readonly cameraPosition: Vec3Telemetry;
  readonly cameraTarget: Vec3Telemetry;
  readonly interpolationAlpha: number;
  readonly bufferedSnapshots: number;
  readonly rejectedSnapshots: number;
  readonly renderForwardSpeedMS: number;
  readonly renderPosX: number;
  readonly renderPosition: Vec3Telemetry;
  readonly renderOrientation: QuatTelemetry;
  readonly renderTick: number;
  readonly renderSimTimeS: number;
}

export interface MotionHistoryPoint {
  readonly snapshotTick: number;
  readonly simTimeS: number;
  readonly renderSimTimeS: number;
  readonly speedMS: number;
  readonly renderSpeedMS: number;
  readonly longitudinalAccelMS2: number;
  readonly totalTyreForceN: number;
  readonly engineRpm: number;
  readonly engineStatus: EngineOperatingStatus;
  readonly transmissionGear: number;
  readonly transmissionGearLabel: string;
  readonly throttle: number;
  readonly brake: number;
  readonly clutch: number;
  readonly engineTorqueNm: number;
  readonly clutchTorqueNm: number;
  readonly drivenWheelOmegaRadS: readonly number[];
  readonly drivenWheelSlipRatio: readonly number[];
  readonly physicsPosition: Vec3Telemetry;
  readonly renderPosition: Vec3Telemetry;
  readonly physicsOrientation: QuatTelemetry;
  readonly renderOrientation: QuatTelemetry;
  readonly cameraPosition: Vec3Telemetry;
  readonly cameraTarget: Vec3Telemetry;
  readonly cameraMode: DrivingCameraMode;
}

export type DiagnosticCaptureStatus = 'IDLE' | 'RECORDING' | 'STOPPED';

export interface DiagnosticCaptureMeta {
  readonly status: DiagnosticCaptureStatus;
  readonly scenario: string;
  readonly startedAt: string | null;
  readonly stoppedAt: string | null;
  readonly intervalMs: number;
}

export function formatGearLabel(gear: number): string {
  if (gear < 0) return 'R';
  if (gear === 0) return 'N';
  return String(gear);
}

/**
 * Pure serializer producing the Phase 4.4.5 unambiguous telemetry export schema.
 * Strictly separates `engineStatus` (string enum) from `transmissionGear` (-1..6)
 * so binary transport codes can never be confused with gearbox ratios.
 */
export function buildDiagnosticExportPayload(params: {
  snapshot: SimulationSnapshot | null;
  odometer: OdometerSnapshotState;
  motionDiag: MotionDiagnosticSnapshot;
  anomalies: LongitudinalAnomalyCounters;
  history: readonly MotionHistoryPoint[];
  capture: DiagnosticCaptureMeta;
}) {
  const { snapshot, odometer, motionDiag, anomalies, history, capture } = params;
  const firstSim = history.length > 0 ? history[0].simTimeS : null;
  const lastSim = history.length > 0 ? history[history.length - 1].simTimeS : null;
  const peakSpeedMS =
    history.length > 0 ? Math.max(...history.map((h) => Math.abs(h.speedMS))) : 0;

  return {
    schemaVersion: '4.4.5-telemetry',
    exportedAt: new Date().toISOString(),
    capture: {
      ...capture,
      sampleCount: history.length,
      startSimTimeS: firstSim,
      endSimTimeS: lastSim,
      durationS: firstSim !== null && lastSim !== null ? Math.max(0, lastSim - firstSim) : 0,
      peakSpeedKmh: Number((peakSpeedMS * 3.6).toFixed(2)),
      wasMovingDuringCapture: peakSpeedMS > 0.5,
    },
    latestState: snapshot
      ? {
          snapshotTick: snapshot.tick,
          simTimeS: snapshot.simTimeS,
          engineStatus: snapshot.engineStatus,
          engineRpm: snapshot.engineRpm,
          transmissionGear: snapshot.selectedGear,
          transmissionGearLabel: formatGearLabel(snapshot.selectedGear),
          engineTorqueNm: snapshot.engineTorqueNm,
          clutchTorqueNm: snapshot.clutchTransmittedTorqueNm,
          throttle: snapshot.throttle,
          brake: snapshot.brake,
          clutch: snapshot.clutch,
        }
      : null,
    odometer,
    motionDiag,
    anomalies,
    history,
  };
}

interface DevMotionDiagnosticOverlayProps {
  snapshot: SimulationSnapshot | null;
  odometer: OdometerSnapshotState;
  motionDiag: MotionDiagnosticSnapshot;
  anomalies: LongitudinalAnomalyCounters;
  history: readonly MotionHistoryPoint[];
  captureMeta: DiagnosticCaptureMeta;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onChangeScenario: (scenario: string) => void;
  onClear: () => void;
  onClose: () => void;
}

function buildPolyline(
  points: readonly MotionHistoryPoint[],
  accessor: (p: MotionHistoryPoint) => number,
  minVal: number,
  maxVal: number,
  width: number,
  height: number,
): string {
  if (points.length === 0) return '';
  const span = Math.max(1e-3, maxVal - minVal);
  const stepX = points.length > 1 ? width / (points.length - 1) : 0;
  return points
    .map((pt, i) => {
      const clamped = Math.max(minVal, Math.min(maxVal, accessor(pt)));
      const x = i * stepX;
      const y = height - ((clamped - minVal) / span) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function exportDiagnosticsJson(
  payload: ReturnType<typeof buildDiagnosticExportPayload>,
): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  const tag = payload.capture.scenario.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'capture';
  anchor.download = `kinetraxis-diag-${tag}-${payload.latestState?.snapshotTick ?? 0}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

const SCENARIO_PRESETS = [
  'progressive-accel',
  'steady-high-speed',
  'throttle-release',
  'gear-shifts',
  'camera-check',
];

/**
 * Development-only toggleable longitudinal motion & camera diagnostic recorder.
 * Default OFF and guarded by `import.meta.env.DEV` so production builds incur zero runtime cost.
 */
export function DevMotionDiagnosticOverlay({
  snapshot,
  odometer,
  motionDiag,
  anomalies,
  history,
  captureMeta,
  onStartRecording,
  onStopRecording,
  onChangeScenario,
  onClear,
  onClose,
}: DevMotionDiagnosticOverlayProps) {
  const vehicle = snapshot?.vehicle ?? null;
  const vxMS = vehicle?.diagnostics.forwardSpeedMS ?? 0;
  const axMS2 = vehicle?.diagnostics.longitudinalAccelMS2 ?? 0;
  const rpm = snapshot?.engineRpm ?? 0;
  const gearLabel = snapshot === null ? '—' : formatGearLabel(snapshot.selectedGear);

  const drivenWheels = vehicle ? vehicle.wheels.filter((w) => w.isDriven) : [];
  const avgWheelOmega =
    drivenWheels.length > 0
      ? drivenWheels.reduce((sum, w) => sum + w.angularVelocityRadS, 0) / drivenWheels.length
      : 0;
  const avgSlip =
    drivenWheels.length > 0
      ? drivenWheels.reduce((sum, w) => sum + w.slipRatio, 0) / drivenWheels.length
      : 0;

  const drivenFxSummary =
    drivenWheels.length > 0
      ? drivenWheels.map((w) => `${w.corner}:${w.longitudinalForceN.toFixed(0)}`).join(' ')
      : '—';
  const drivenRxnSummary =
    drivenWheels.length > 0
      ? drivenWheels.map((w) => `${w.corner}:${w.tyreReactionTorqueNm.toFixed(0)}`).join(' ')
      : '—';

  const totalAnomalies =
    anomalies.velocitySignReversals +
    anomalies.accelSignReversals +
    anomalies.alternatingForceOscillations +
    anomalies.wheelSpeedDiscontinuities +
    anomalies.rpmDiscontinuities +
    anomalies.snapshotTickRollbacks +
    anomalies.snapshotTimeRegressions +
    anomalies.chassisPositionJumps +
    anomalies.highSpeedForceSpikes +
    anomalies.highSpeedAccelReversals +
    anomalies.highSpeedSlipSpikes;

  const previewPoints = history.slice(-180);
  const graphW = 248;
  const graphH = 54;
  const maxV = Math.max(10, ...previewPoints.map((h) => Math.abs(h.speedMS)));
  const minV = Math.min(0, ...previewPoints.map((h) => h.speedMS));
  const maxA = Math.max(6, ...previewPoints.map((h) => h.longitudinalAccelMS2));
  const minA = Math.min(-6, ...previewPoints.map((h) => h.longitudinalAccelMS2));

  const vxLine = buildPolyline(previewPoints, (p) => p.speedMS, minV, maxV, graphW, graphH);
  const axLine = buildPolyline(
    previewPoints,
    (p) => p.longitudinalAccelMS2,
    minA,
    maxA,
    graphW,
    graphH,
  );
  const zeroAY = graphH - ((0 - minA) / Math.max(1e-3, maxA - minA)) * graphH;

  const isRecording = captureMeta.status === 'RECORDING';
  const statusBadgeClass =
    captureMeta.status === 'RECORDING'
      ? 'text-emerald-300'
      : captureMeta.status === 'STOPPED'
        ? 'text-amber-300'
        : 'text-zinc-400';

  return (
    <aside
      className="pointer-events-auto fixed left-2 bottom-2 z-40 w-[19.5rem] border border-amber-400/45 bg-[#0a0c0f]/94 p-2.5 font-mono text-[10px] leading-tight text-zinc-200 shadow-2xl backdrop-blur-md"
      aria-label="Development motion diagnostics"
    >
      <div className="mb-1.5 flex items-center justify-between border-b border-white/12 pb-1">
        <span className="font-semibold uppercase tracking-[0.14em] text-amber-300">
          Dev Motion Diag
        </span>
        <div className="flex items-center gap-1">
          <span className={`text-[9px] font-semibold uppercase ${statusBadgeClass}`}>
            {captureMeta.status}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="ml-1 px-1 text-[10px] text-zinc-400 hover:text-white cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>

      {/* Explicit recording controls */}
      <div className="mb-1.5 flex flex-wrap items-center gap-1 border-b border-white/10 pb-1.5">
        <select
          value={captureMeta.scenario}
          onChange={(e) => onChangeScenario(e.target.value)}
          className="h-5 flex-1 min-w-[7rem] border border-white/15 bg-[#12161b] px-1 text-[9px] text-zinc-200"
          aria-label="Diagnostic scenario"
        >
          {SCENARIO_PRESETS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        {isRecording ? (
          <button
            type="button"
            onClick={onStopRecording}
            className="border border-amber-400/60 bg-amber-500/20 px-1.5 py-0.5 text-[9px] text-amber-200 hover:bg-amber-500/30 cursor-pointer"
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            onClick={onStartRecording}
            className="border border-emerald-400/60 bg-emerald-500/20 px-1.5 py-0.5 text-[9px] text-emerald-200 hover:bg-emerald-500/30 cursor-pointer"
          >
            Record
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            exportDiagnosticsJson(
              buildDiagnosticExportPayload({
                snapshot,
                odometer,
                motionDiag,
                anomalies,
                history,
                capture: captureMeta,
              }),
            )
          }
          className="border border-white/15 px-1.5 py-0.5 text-[9px] text-sky-300 hover:bg-white/10 cursor-pointer"
        >
          Export
        </button>
        <button
          type="button"
          onClick={onClear}
          className="border border-white/15 px-1.5 py-0.5 text-[9px] text-zinc-300 hover:bg-white/10 cursor-pointer"
        >
          Clear
        </button>
      </div>

      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 tabular-nums">
        <span className="text-zinc-500">Captured Samples</span>
        <span className="text-right">{history.length} / 3600</span>
        <span className="text-zinc-500">Sim / Ren Tick</span>
        <span className="text-right">
          {snapshot ? snapshot.tick : '—'} / {motionDiag.renderTick}
        </span>
        <span className="text-zinc-500">Sim / Ren Time</span>
        <span className="text-right">
          {snapshot ? snapshot.simTimeS.toFixed(2) : '—'} / {motionDiag.renderSimTimeS.toFixed(2)} s
        </span>
        <span className="text-zinc-500">Physics vx</span>
        <span className="text-right">
          {vxMS.toFixed(2)} m/s ({(vxMS * 3.6).toFixed(1)} km/h)
        </span>
        <span className="text-zinc-500">Rendered vx</span>
        <span className="text-right">
          {motionDiag.renderForwardSpeedMS.toFixed(2)} m/s (
          {(motionDiag.renderForwardSpeedMS * 3.6).toFixed(1)} km/h)
        </span>
        <span className="text-zinc-500">Accel (ax)</span>
        <span className="text-right">{axMS2.toFixed(3)} m/s²</span>
        <span className="text-zinc-500">Engine / Gear</span>
        <span className="text-right">
          {snapshot?.engineStatus ?? 'OFF'} / {gearLabel}
        </span>
        <span className="text-zinc-500">RPM / Te / Tc</span>
        <span className="text-right">
          {Math.round(rpm)} / {(snapshot?.engineTorqueNm ?? 0).toFixed(0)} /{' '}
          {(snapshot?.clutchTransmittedTorqueNm ?? 0).toFixed(0)}
        </span>
        <span className="text-zinc-500">Thr / Brk / Clt</span>
        <span className="text-right">
          {snapshot
            ? `${(snapshot.throttle * 100).toFixed(0)} / ${(snapshot.brake * 100).toFixed(0)} / ${(snapshot.clutch * 100).toFixed(0)}%`
            : '—'}
        </span>
        <span className="text-zinc-500">Wheel ω / Slip</span>
        <span className="text-right">
          {avgWheelOmega.toFixed(2)} / {avgSlip.toFixed(4)}
        </span>
        <span className="text-zinc-500">Driven Fx (N)</span>
        <span className="text-right text-[9px]">{drivenFxSummary}</span>
        <span className="text-zinc-500">Driven Trxn</span>
        <span className="text-right text-[9px]">{drivenRxnSummary}</span>
        <span className="text-zinc-500">Camera / Err</span>
        <span className="text-right">
          {motionDiag.cameraMode} · {motionDiag.cameraPositionErrorM.toFixed(3)}m
        </span>
        <span className="text-zinc-500">Interp α / Buf</span>
        <span className="text-right">
          {motionDiag.interpolationAlpha.toFixed(2)} / {motionDiag.bufferedSnapshots}
        </span>
      </div>

      <div className="mt-1.5 border-t border-white/10 pt-1">
        <div className="mb-0.5 flex items-center justify-between text-[9px]">
          <span className="uppercase tracking-[0.1em] text-zinc-400">Anomalies</span>
          <span className={totalAnomalies > 0 ? 'text-rose-400' : 'text-emerald-400'}>
            {totalAnomalies}
          </span>
        </div>
        <div className="grid grid-cols-4 gap-x-1 gap-y-0.5 text-[9px] tabular-nums text-zinc-400">
          <span>vRev:{anomalies.velocitySignReversals}</span>
          <span>aRev:{anomalies.accelSignReversals}</span>
          <span>fxOsc:{anomalies.alternatingForceOscillations}</span>
          <span>whlD:{anomalies.wheelSpeedDiscontinuities}</span>
          <span>rpmD:{anomalies.rpmDiscontinuities}</span>
          <span>tBack:{anomalies.snapshotTickRollbacks}</span>
          <span>tmBk:{anomalies.snapshotTimeRegressions}</span>
          <span>posJ:{anomalies.chassisPositionJumps}</span>
          <span>hsFx:{anomalies.highSpeedForceSpikes}</span>
          <span>hsAx:{anomalies.highSpeedAccelReversals}</span>
          <span>hsSl:{anomalies.highSpeedSlipSpikes}</span>
        </div>
      </div>

      <div className="mt-1.5 border-t border-white/10 pt-1.5">
        <div className="mb-1 flex items-center justify-between text-[9px] text-zinc-400">
          <span className="text-sky-400">
            vx [{minV.toFixed(0)}..{maxV.toFixed(0)} m/s]
          </span>
          <span className="text-amber-400">
            ax [{minA.toFixed(0)}..{maxA.toFixed(0)} m/s²]
          </span>
        </div>
        <svg
          width={graphW}
          height={graphH}
          viewBox={`0 0 ${graphW} ${graphH}`}
          className="w-full border border-white/10 bg-[#050709]"
        >
          <line
            x1={0}
            y1={zeroAY}
            x2={graphW}
            y2={zeroAY}
            stroke="rgba(255,255,255,0.16)"
            strokeWidth={1}
          />
          {vxLine && <polyline fill="none" stroke="#38bdf8" strokeWidth={1.4} points={vxLine} />}
          {axLine && <polyline fill="none" stroke="#fbbf24" strokeWidth={1.4} points={axLine} />}
        </svg>
      </div>
    </aside>
  );
}
