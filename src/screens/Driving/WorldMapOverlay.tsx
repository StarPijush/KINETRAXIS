import { useMemo, useState } from 'react';
import {
  RoadNetworkSystem,
  type LandmarkCode,
} from '../../world/RoadNetworkSystem';
import { createWaterNetwork } from '../../world/WaterNetworkSystem';
import {
  NavigationSystem,
  type MapViewportState,
} from '../../world/NavigationSystem';
import { OPEN_WORLD_CONFIG } from '../../world/WorldCoordinates';

interface WorldMapOverlayProps {
  /** Vehicle position in Open-World/Babylon coordinates (bx = -isoY, bz = isoX). */
  vehicleX: number;
  vehicleZ: number;
  vehicleHeadingRad: number;
  /** Optional shared road network instance from DrivingScene. */
  roadNetwork?: RoadNetworkSystem;
}

const DEFAULT_ROADS = new RoadNetworkSystem();
const DEFAULT_WATER = createWaterNetwork(OPEN_WORLD_CONFIG.waterLevelM);

/**
 * Mobile & desktop friendly compact minimap toggle expanding into an interactive
 * SVG world map driven strictly by the generated 4,096 × 4,096 m road network,
 * river/lake drainage, 15 landmarks (A–O), and real Dijkstra route solver.
 */
export function WorldMapOverlay({
  vehicleX,
  vehicleZ,
  vehicleHeadingRad,
  roadNetwork,
}: WorldMapOverlayProps) {
  const roads = roadNetwork ?? DEFAULT_ROADS;
  const nav = useMemo(() => new NavigationSystem(roads, OPEN_WORLD_CONFIG), [roads]);

  const [expanded, setExpanded] = useState(false);
  const [destId, setDestId] = useState<LandmarkCode | null>(null);
  const [viewport, setViewport] = useState<MapViewportState>(() =>
    nav.createFullWorldViewport(),
  );

  const guidance = useMemo(() => {
    nav.setDestination(vehicleX, vehicleZ, destId);
    return nav.updateGuidance(vehicleX, vehicleZ, vehicleHeadingRad);
  }, [nav, vehicleX, vehicleZ, vehicleHeadingRad, destId]);

  const project = (wx: number, wz: number, size: number) => {
    const p = nav.projectWorldToMap(wx, wz, viewport);
    return { x: p.u * size, y: p.v * size };
  };

  const riverSvgPath = useMemo(() => {
    const pts = DEFAULT_WATER.riverPoints;
    return pts
      .map((p, i) => {
        const pt = project(p.x, p.z, 320);
        return `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      })
      .join(' ');
  }, [viewport]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomBy = (factor: number) => {
    setViewport((prev) => ({
      ...prev,
      spanM: Math.max(600, Math.min(OPEN_WORLD_CONFIG.worldSizeM * 1.05, prev.spanM * factor)),
    }));
  };

  const panBy = (dxFrac: number, dzFrac: number) => {
    setViewport((prev) => ({
      centerX: Math.max(
        -OPEN_WORLD_CONFIG.halfWorldM,
        Math.min(OPEN_WORLD_CONFIG.halfWorldM, prev.centerX + prev.spanM * dxFrac),
      ),
      centerZ: Math.max(
        -OPEN_WORLD_CONFIG.halfWorldM,
        Math.min(OPEN_WORLD_CONFIG.halfWorldM, prev.centerZ + prev.spanM * dzFrac),
      ),
      spanM: prev.spanM,
    }));
  };

  const miniSpan = 1400;
  const miniSize = 92;
  const miniViewport: MapViewportState = {
    centerX: vehicleX,
    centerZ: vehicleZ,
    spanM: miniSpan,
  };
  const projMini = (wx: number, wz: number) => {
    const p = nav.projectWorldToMap(wx, wz, miniViewport);
    return { x: p.u * miniSize, y: p.v * miniSize };
  };

  const vehPosFull = project(vehicleX, vehicleZ, 320);
  const headingDeg = (-vehicleHeadingRad * 180) / Math.PI;

  return (
    <>
      {/* Compact non-intrusive corner minimap toggle (keeps touch controls clear) */}
      <button
        type="button"
        onClick={() => setExpanded(true)}
        aria-label="Open world navigation map"
        className="fixed left-3 top-14 z-20 flex flex-col items-center overflow-hidden border border-white/18 bg-[#101318]/82 backdrop-blur-sm transition-colors hover:border-amber-400/70 cursor-pointer"
      >
        <svg width={miniSize} height={miniSize} viewBox={`0 0 ${miniSize} ${miniSize}`}>
          <rect width={miniSize} height={miniSize} fill="#141a18" />
          {/* Proving ground footprint */}
          {(() => {
            const p0 = projMini(-270, 270);
            const p1 = projMini(270, -270);
            return (
              <rect
                x={p0.x}
                y={p0.y}
                width={Math.max(2, p1.x - p0.x)}
                height={Math.max(2, p1.y - p0.y)}
                fill="#293138"
                stroke="#4a5562"
                strokeWidth="0.8"
              />
            );
          })()}
          {/* River */}
          <path
            d={DEFAULT_WATER.riverPoints
              .map((p, i) => {
                const pt = projMini(p.x, p.z);
                return `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
              })
              .join(' ')}
            fill="none"
            stroke="#2f7fa3"
            strokeWidth="2.4"
          />
          {/* Road network */}
          {roads.edges.map((edge) => (
            <path
              key={edge.id}
              d={edge.samples
                .filter((_, idx) => idx % 2 === 0)
                .map((p, i) => {
                  const pt = projMini(p.x, p.z);
                  return `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
                })
                .join(' ')}
              fill="none"
              stroke={
                edge.surfaceId === 'dirt'
                  ? '#8a6b48'
                  : edge.surfaceId === 'gravel'
                    ? '#9e978b'
                    : '#d6dade'
              }
              strokeWidth="1.35"
            />
          ))}
          {/* Active route highlight */}
          {guidance.activeRoute && (
            <path
              d={guidance.activeRoute.waypoints
                .filter((_, idx) => idx % 2 === 0)
                .map((p, i) => {
                  const pt = projMini(p.x, p.z);
                  return `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
                })
                .join(' ')}
              fill="none"
              stroke="#f59e0b"
              strokeWidth="2.2"
            />
          )}
          {/* Vehicle marker */}
          <g transform={`translate(${miniSize / 2}, ${miniSize / 2}) rotate(${headingDeg})`}>
            <polygon points="0,-5 4,4 0,2 -4,4" fill="#f59e0b" />
          </g>
        </svg>
        <div className="flex w-full items-center justify-between border-t border-white/10 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-[0.12em] text-zinc-200">
          <span>Map</span>
          <span className="text-amber-400">
            {guidance.destination
              ? `${(guidance.distanceToDestinationM / 1000).toFixed(1)}k`
              : `${(OPEN_WORLD_CONFIG.worldSizeM / 1000).toFixed(1)}km`}
          </span>
        </div>
      </button>

      {/* Expanded interactive map modal */}
      {expanded && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0b0e12]/80 p-3 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Open-world navigation map"
        >
          <div className="flex w-full max-w-[680px] flex-col gap-3 border border-white/14 bg-[#12161b] p-4 shadow-2xl sm:flex-row">
            <div className="flex flex-col items-center gap-2">
              <svg
                width={320}
                height={320}
                viewBox="0 0 320 320"
                className="w-[290px] max-w-full border border-white/12 bg-[#141a18] sm:w-[320px]"
              >
                {/* Lakes */}
                {DEFAULT_WATER.lakes.map((l) => {
                  const c = project(l.centerX, l.centerZ, 320);
                  const rx = (l.radiusXM / viewport.spanM) * 320;
                  const rz = (l.radiusZM / viewport.spanM) * 320;
                  return (
                    <ellipse
                      key={l.id}
                      cx={c.x}
                      cy={c.y}
                      rx={rx}
                      ry={rz}
                      fill="#236582"
                      opacity={0.78}
                    />
                  );
                })}
                {/* River */}
                <path d={riverSvgPath} fill="none" stroke="#2f7fa3" strokeWidth="3.5" opacity={0.85} />
                {/* Proving ground */}
                {(() => {
                  const p0 = project(-270, 270, 320);
                  const p1 = project(270, -270, 320);
                  return (
                    <rect
                      x={p0.x}
                      y={p0.y}
                      width={Math.max(4, p1.x - p0.x)}
                      height={Math.max(4, p1.y - p0.y)}
                      fill="#252d35"
                      stroke="#596675"
                      strokeWidth="1"
                    />
                  );
                })()}
                {/* Road network */}
                {roads.edges.map((edge) => (
                  <path
                    key={edge.id}
                    d={edge.samples
                      .map((p, i) => {
                        const pt = project(p.x, p.z, 320);
                        return `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
                      })
                      .join(' ')}
                    fill="none"
                    stroke={
                      edge.surfaceId === 'dirt'
                        ? '#94714a'
                        : edge.surfaceId === 'gravel'
                          ? '#aba396'
                          : '#e2e6ea'
                    }
                    strokeWidth={edge.category === 'highway' ? 2.4 : 1.7}
                  />
                ))}
                {/* Active Dijkstra route */}
                {guidance.activeRoute && (
                  <path
                    d={guidance.activeRoute.waypoints
                      .map((p, i) => {
                        const pt = project(p.x, p.z, 320);
                        return `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
                      })
                      .join(' ')}
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth="3.2"
                  />
                )}
                {/* Landmarks A–O + KXPG */}
                {roads.nodes.map((node) => {
                  const pt = project(node.x, node.z, 320);
                  const isDest = node.id === destId;
                  return (
                    <g
                      key={node.id}
                      onClick={() => setDestId(isDest ? null : node.id)}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isDest ? 7 : 5}
                        fill={isDest ? '#f59e0b' : '#181c22'}
                        stroke={isDest ? '#ffffff' : '#f59e0b'}
                        strokeWidth={1.4}
                      />
                      <text
                        x={pt.x + 7}
                        y={pt.y + 3}
                        fill="#e6e9ec"
                        fontSize="8.5"
                        fontFamily="monospace"
                      >
                        {node.id}
                      </text>
                    </g>
                  );
                })}
                {/* Live vehicle arrow */}
                <g transform={`translate(${vehPosFull.x}, ${vehPosFull.y}) rotate(${headingDeg})`}>
                  <polygon points="0,-7 5,5 0,2 -5,5" fill="#38bdf8" stroke="#0c1117" strokeWidth="1" />
                </g>
              </svg>

              {/* Zoom & pan bar */}
              <div className="flex w-full flex-wrap items-center justify-between gap-1 text-[10px] uppercase tracking-[0.1em]">
                <div className="flex gap-1">
                  <button type="button" onClick={() => zoomBy(0.7)} className="border border-white/15 bg-white/5 px-2 py-1 text-zinc-100 hover:bg-white/10 cursor-pointer">+</button>
                  <button type="button" onClick={() => zoomBy(1.35)} className="border border-white/15 bg-white/5 px-2 py-1 text-zinc-100 hover:bg-white/10 cursor-pointer">−</button>
                  <button type="button" onClick={() => panBy(-0.18, 0)} className="border border-white/15 bg-white/5 px-2 py-1 text-zinc-100 hover:bg-white/10 cursor-pointer">W</button>
                  <button type="button" onClick={() => panBy(0.18, 0)} className="border border-white/15 bg-white/5 px-2 py-1 text-zinc-100 hover:bg-white/10 cursor-pointer">E</button>
                  <button type="button" onClick={() => panBy(0, 0.18)} className="border border-white/15 bg-white/5 px-2 py-1 text-zinc-100 hover:bg-white/10 cursor-pointer">N</button>
                  <button type="button" onClick={() => panBy(0, -0.18)} className="border border-white/15 bg-white/5 px-2 py-1 text-zinc-100 hover:bg-white/10 cursor-pointer">S</button>
                </div>
                <button
                  type="button"
                  onClick={() => setViewport(nav.createFullWorldViewport())}
                  className="border border-white/15 bg-white/5 px-2 py-1 text-zinc-200 hover:bg-white/10 cursor-pointer"
                >
                  Reset
                </button>
              </div>
            </div>

            {/* Right panel: Landmarks & route summary */}
            <div className="flex flex-1 flex-col justify-between gap-3">
              <div>
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-[10px] uppercase tracking-[0.2em] text-amber-400">
                      {OPEN_WORLD_CONFIG.name}
                    </p>
                    <h2 className="text-sm font-semibold text-white">
                      4.1 × 4.1 km · {(roads.totalLengthM / 1000).toFixed(2)} km roads
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    className="border border-white/15 px-2 py-1 text-[10px] uppercase tracking-[0.12em] text-zinc-200 hover:bg-white/10 cursor-pointer"
                  >
                    Close
                  </button>
                </div>

                {guidance.destination ? (
                  <div className="mt-2 border border-amber-400/35 bg-amber-500/10 p-2 text-xs text-zinc-100">
                    <div className="font-semibold text-amber-300">
                      Route → {guidance.destination.id}: {guidance.destination.label}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-zinc-300">
                      {(guidance.distanceToDestinationM / 1000).toFixed(2)} km remaining · +
                      {Math.round(guidance.activeRoute?.totalElevationGainM ?? 0)} m climb
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 border border-white/10 bg-white/5 p-2 text-[11px] text-zinc-300">
                    Nearest: <span className="text-white">{guidance.nearestLandmark.label}</span>. Tap any landmark to plot a connected road route.
                  </div>
                )}

                <div className="mt-2 grid max-h-[195px] grid-cols-1 gap-1 overflow-y-auto pr-1">
                  {roads.nodes.map((node) => (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => setDestId(destId === node.id ? null : node.id)}
                      className={`flex items-center justify-between border px-2 py-1 text-left text-[11px] transition-colors cursor-pointer ${
                        destId === node.id
                          ? 'border-amber-400 bg-amber-500/20 text-white'
                          : 'border-white/8 bg-white/[0.03] text-zinc-300 hover:bg-white/8'
                      }`}
                    >
                      <span>
                        <span className="mr-1.5 font-mono text-amber-400">{node.id}</span>
                        {node.label}
                      </span>
                      <span className="font-mono text-[10px] text-zinc-400">
                        {Math.round(node.y)}m
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
