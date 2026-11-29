import React, { useMemo, useState } from 'react';
import type { FeedProfile, FoulingAccumulationPoint, MembraneGenome } from '../physics/types';

interface PollutantAccumulationChartProps {
  history: FoulingAccumulationPoint[];
  genome: MembraneGenome;
  feed: FeedProfile;
  isSolving: boolean;
}

type LeftAxisMetric = 'particles' | 'mass';

export const PollutantAccumulationChart: React.FC<PollutantAccumulationChartProps> = ({
  history,
  genome,
  feed,
  isSolving,
}) => {
  const [leftMetric, setLeftMetric] = useState<LeftAxisMetric>('particles');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const latest = history.length > 0 ? history[history.length - 1] : null;
  const activePoint =
    hoverIdx !== null && history[hoverIdx] ? history[hoverIdx] : latest;

  // Chart geometry (1260x270 viewBox matches full desktop container width with zero letterboxing)
  const W = 1260;
  const H = 270;
  const padL = 62;
  const padR = 58;
  const padT = 22;
  const padB = 42;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const {
    maxTimeMin,
    leftMax,
    rightMaxPct,
    totalPath,
    totalAreaPath,
    internalPath,
    internalAreaPath,
    massPath,
    massAreaPath,
    cloggingPath,
    xTicks,
    leftTicks,
    rightTicks,
    backwashThresholdY,
  } = useMemo(() => {
    const pts = history;
    const maxMin = Math.max(pts[pts.length - 1]?.elapsedMin ?? 15, 5);

    const maxParticlesRaw = pts.reduce(
      (acc, p) => Math.max(acc, p.totalAccumulatedParticles),
      0
    );
    const maxMassRaw = pts.reduce(
      (acc, p) => Math.max(acc, p.accumulatedMassMgM2),
      0
    );
    const maxClogRaw = pts.reduce((acc, p) => Math.max(acc, p.cloggingRatioPct), 0);

    // Compute clean rounded axis ceilings
    const niceLeftParticles = Math.max(20, Math.ceil(maxParticlesRaw / 10) * 10);
    const niceLeftMass =
      maxMassRaw <= 100
        ? Math.max(50, Math.ceil(maxMassRaw / 25) * 25)
        : Math.ceil(maxMassRaw / 100) * 100;
    const computedLeftMax = leftMetric === 'particles' ? niceLeftParticles : niceLeftMass;

    const computedRightMax = Math.min(
      100,
      Math.max(40, Math.ceil((maxClogRaw + 6) / 10) * 10)
    );

    const xOf = (elapsedMin: number) => padL + (elapsedMin / maxMin) * innerW;
    const yLeftOf = (val: number) =>
      padT + innerH - (Math.min(val, computedLeftMax) / computedLeftMax) * innerH;
    const yRightOf = (pct: number) =>
      padT + innerH - (Math.min(pct, computedRightMax) / computedRightMax) * innerH;

    const buildLine = (getter: (p: FoulingAccumulationPoint) => number, yFn: (v: number) => number) =>
      pts
        .map((p, i) => {
          const x = xOf(p.elapsedMin);
          const y = yFn(getter(p));
          return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
        })
        .join(' ');

    const buildArea = (getter: (p: FoulingAccumulationPoint) => number, yFn: (v: number) => number) => {
      if (pts.length < 2) return '';
      const line = buildLine(getter, yFn);
      const lastX = xOf(pts[pts.length - 1].elapsedMin);
      const firstX = xOf(pts[0].elapsedMin);
      const baseY = padT + innerH;
      return `${line} L ${lastX.toFixed(1)} ${baseY.toFixed(1)} L ${firstX.toFixed(1)} ${baseY.toFixed(1)} Z`;
    };

    const tPath = buildLine((p) => p.totalAccumulatedParticles, yLeftOf);
    const tArea = buildArea((p) => p.totalAccumulatedParticles, yLeftOf);
    const iPath = buildLine((p) => p.internalPluggedParticles, yLeftOf);
    const iArea = buildArea((p) => p.internalPluggedParticles, yLeftOf);
    const mPath = buildLine((p) => p.accumulatedMassMgM2, yLeftOf);
    const mArea = buildArea((p) => p.accumulatedMassMgM2, yLeftOf);
    const cPath = buildLine((p) => p.cloggingRatioPct, yRightOf);

    const xTickCount = 5;
    const computedXTicks = Array.from({ length: xTickCount + 1 }, (_, k) => {
      const frac = k / xTickCount;
      return {
        x: padL + frac * innerW,
        minVal: frac * maxMin,
        iterVal: Math.round(frac * (pts[pts.length - 1]?.iter ?? 60)),
      };
    });

    const computedLeftTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
      y: padT + innerH - f * innerH,
      val: f * computedLeftMax,
    }));

    const computedRightTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
      y: padT + innerH - f * innerH,
      val: f * computedRightMax,
    }));

    const bwY = computedRightMax >= 25 ? yRightOf(25) : null;

    return {
      maxTimeMin: maxMin,
      leftMax: computedLeftMax,
      rightMaxPct: computedRightMax,
      totalPath: tPath,
      totalAreaPath: tArea,
      internalPath: iPath,
      internalAreaPath: iArea,
      massPath: mPath,
      massAreaPath: mArea,
      cloggingPath: cPath,
      xTicks: computedXTicks,
      leftTicks: computedLeftTicks,
      rightTicks: computedRightTicks,
      backwashThresholdY: bwY,
    };
  }, [history, leftMetric, innerW, innerH]);

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (history.length < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    const frac = Math.max(0, Math.min(1, (svgX - padL) / innerW));
    const targetMin = frac * maxTimeMin;

    let bestIdx = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < history.length; i++) {
      const dist = Math.abs(history[i].elapsedMin - targetMin);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setHoverIdx(bestIdx);
  };

  // Explicit non-hue-only clogging status indicator
  const cloggingPct = latest?.cloggingRatioPct ?? 0;
  const cloggingStatus =
    cloggingPct >= 30
      ? { glyph: '✖', label: 'Critical Fouling', tone: 'text-rose-700' }
      : cloggingPct >= 15
        ? { glyph: '▲', label: 'Backwash Due Soon', tone: 'text-amber-700' }
        : { glyph: '●', label: 'Nominal Flow', tone: 'text-emerald-700' };

  const totalAcc = latest?.totalAccumulatedParticles ?? 0;
  const internalSharePct =
    totalAcc > 0 ? ((latest?.internalPluggedParticles ?? 0) / totalAcc) * 100 : 0;
  const dominantMechanism =
    totalAcc === 0
      ? 'Clean Start'
      : internalSharePct >= 48
        ? 'Internal Pore Clogging Dominant'
        : internalSharePct >= 25
          ? 'Mixed Cake + Pore Clogging'
          : 'Surface Cake Dominant (Backwashable)';

  const depositionRateMgM2Min =
    latest && latest.elapsedMin > 0 ? latest.accumulatedMassMgM2 / latest.elapsedMin : 0;

  // Compute hovered crosshair coordinates
  const hoverPt = hoverIdx !== null && history[hoverIdx] ? history[hoverIdx] : null;
  const hoverX = hoverPt ? padL + (hoverPt.elapsedMin / maxTimeMin) * innerW : 0;
  const hoverLeftVal = hoverPt
    ? leftMetric === 'particles'
      ? hoverPt.totalAccumulatedParticles
      : hoverPt.accumulatedMassMgM2
    : 0;
  const hoverLeftY =
    padT + innerH - (Math.min(hoverLeftVal, leftMax) / leftMax) * innerH;
  const hoverRightY = hoverPt
    ? padT + innerH - (Math.min(hoverPt.cloggingRatioPct, rightMaxPct) / rightMaxPct) * innerH
    : 0;

  return (
    <section
      data-testid="pollutant-accumulation-panel"
      className="bg-white border border-slate-200 p-5"
    >
      {/* Panel Header & Metric Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            Pollutant Accumulation & Pore Clogging Profile
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Particle load accumulating at pore mouths and inner walls over time ·{' '}
            <span className="font-mono text-slate-700">{genome.id}</span> · Feed TSS{' '}
            <span className="font-mono tabular-nums text-slate-700">{feed.tssMgL} mg/L</span> · Contact Angle{' '}
            <span className="font-mono tabular-nums text-slate-700">
              {genome.surfaceHydrophilicityDeg.toFixed(0)}°
            </span>
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => setLeftMetric('particles')}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
              leftMetric === 'particles'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Particle Count
          </button>
          <button
            type="button"
            onClick={() => setLeftMetric('mass')}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
              leftMetric === 'mass'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Mass Load (mg/m²)
          </button>
        </div>
      </div>

      {/* 4-Column Hairline Quantitative Strip (Zero nested bordered boxes) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-b border-slate-200 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="py-3.5 pr-4">
          <div className="text-[11px] font-medium text-slate-500">Total Accumulated Particles</div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="acc-total-particles"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              {latest ? latest.totalAccumulatedParticles : 0}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1.5">particles</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
            Surface: {latest?.surfaceCakeParticles ?? 0} · In-pore:{' '}
            <span className="text-rose-700 font-medium">
              {latest?.internalPluggedParticles ?? 0}
            </span>
          </div>
        </div>

        <div className="py-3.5 lg:px-4">
          <div className="text-[11px] font-medium text-slate-500">Pore Clogging Ratio</div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="acc-clogging-pct"
              className="text-2xl font-mono font-semibold tabular-nums text-amber-700"
            >
              {latest ? latest.cloggingRatioPct.toFixed(1) : '0.0'}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1">%</span>
          </div>
          <div className={`mt-1 text-[11px] font-medium ${cloggingStatus.tone}`}>
            <span aria-hidden="true">{cloggingStatus.glyph}</span> {cloggingStatus.label}
          </div>
        </div>

        <div className="py-3.5 lg:px-4">
          <div className="text-[11px] font-medium text-slate-500">Specific Pollutant Load</div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="acc-mass-load"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              {latest ? latest.accumulatedMassMgM2.toFixed(1) : '0.0'}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1.5">mg/m²</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
            Rate: {depositionRateMgM2Min.toFixed(1)} mg/(m²·min)
          </div>
        </div>

        <div className="py-3.5 lg:pl-4">
          <div className="text-[11px] font-medium text-slate-500">Permeability Loss (ΔK)</div>
          <div className="mt-1 flex items-baseline">
            <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
              {latest ? latest.permeabilityLossPct.toFixed(1) : '0.0'}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1">%</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 truncate" title={dominantMechanism}>
            {dominantMechanism}
          </div>
        </div>
      </div>

      {/* Dual-Axis SVG Time-Series Stage */}
      <div className="mt-4">
        {/* Compact Legend + Active Crosshair Telemetry Readout */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-2 text-xs">
          <div className="flex flex-wrap items-center gap-4 text-slate-600">
            {leftMetric === 'particles' ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block w-3.5 h-0.5 bg-sky-600" />
                  Total Accumulated (count)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block w-3.5 h-0 border-t-2 border-dashed border-rose-600"
                  />
                  Internally Clogged (count)
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block w-3.5 h-0.5 bg-teal-700" />
                Specific Mass Load (mg/m²)
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3.5 h-0.5 bg-amber-600" />
              Clogging Ratio (%)
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-500">
              <span className="inline-block w-3.5 h-0 border-t border-dashed border-slate-400" />
              25% Backwash Threshold
            </span>
          </div>

          {activePoint && (
            <div
              data-testid="acc-probe-readout"
              className="font-mono text-[11px] tabular-nums text-slate-700 bg-slate-50 border border-slate-200 px-2.5 py-1"
            >
              t={activePoint.elapsedMin.toFixed(1)} min (Iter #{activePoint.iter}) ·{' '}
              <span className="text-sky-700 font-semibold">
                {activePoint.totalAccumulatedParticles} particles
              </span>{' '}
              (Internal: {activePoint.internalPluggedParticles}) ·{' '}
              <span className="text-teal-700">
                {activePoint.accumulatedMassMgM2.toFixed(1)} mg/m²
              </span>{' '}
              ·{' '}
              <span className="text-amber-700 font-semibold">
                Clogging {activePoint.cloggingRatioPct.toFixed(1)}%
              </span>
            </div>
          )}
        </div>

        {history.length < 2 ? (
          <div className="h-56 border border-slate-200 bg-slate-50 flex items-center justify-center text-xs text-slate-500">
            {isSolving
              ? 'Solving CFD iterations — collecting pollutant accumulation data...'
              : 'Run the CFD solver to build the accumulation curve.'}
          </div>
        ) : (
          <div className="relative border border-slate-200 bg-slate-50/40">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="w-full h-auto max-h-[300px] block cursor-crosshair select-none"
              role="img"
              aria-label="Pollutant accumulation and pore clogging ratio time-series chart"
              data-testid="pollutant-accumulation-svg"
              onMouseMove={handleMouseMove}
              onMouseLeave={() => setHoverIdx(null)}
            >
              <defs>
                <linearGradient id="accTotalGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0284c7" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="#0284c7" stopOpacity="0.01" />
                </linearGradient>
                <linearGradient id="accInternalGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#e11d48" stopOpacity="0.14" />
                  <stop offset="100%" stopColor="#e11d48" stopOpacity="0.02" />
                </linearGradient>
                <linearGradient id="accMassGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0f766e" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="#0f766e" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {/* Horizontal Gridlines & Left/Right Axis Ticks */}
              {leftTicks.map((tk, i) => (
                <g key={i}>
                  <line
                    x1={padL}
                    y1={tk.y}
                    x2={W - padR}
                    y2={tk.y}
                    stroke="#e2e8f0"
                    strokeWidth="1"
                  />
                  <text
                    x={padL - 8}
                    y={tk.y + 3.5}
                    textAnchor="end"
                    className="fill-slate-500 text-[10px] font-mono"
                  >
                    {leftMetric === 'particles'
                      ? Math.round(tk.val)
                      : tk.val >= 1000
                        ? `${(tk.val / 1000).toFixed(1)}k`
                        : Math.round(tk.val)}
                  </text>
                </g>
              ))}

              {rightTicks.map((tk, i) => (
                <text
                  key={i}
                  x={W - padR + 8}
                  y={tk.y + 3.5}
                  textAnchor="start"
                  className="fill-amber-700 text-[10px] font-mono"
                >
                  {Math.round(tk.val)}%
                </text>
              ))}

              {/* Backwash Trigger Threshold Line (25% Pore Clogging) */}
              {backwashThresholdY !== null && (
                <g>
                  <line
                    x1={padL}
                    y1={backwashThresholdY}
                    x2={W - padR}
                    y2={backwashThresholdY}
                    stroke="#94a3b8"
                    strokeWidth="1.2"
                    strokeDasharray="5 4"
                  />
                  <text
                    x={W - padR - 6}
                    y={backwashThresholdY - 5}
                    textAnchor="end"
                    className="fill-slate-500 text-[10px] font-mono"
                  >
                    Backwash Threshold (25%)
                  </text>
                </g>
              )}

              {/* Primary Axes */}
              <line x1={padL} y1={padT} x2={padL} y2={H - padB} stroke="#cbd5e1" strokeWidth="1" />
              <line
                x1={W - padR}
                y1={padT}
                x2={W - padR}
                y2={H - padB}
                stroke="#cbd5e1"
                strokeWidth="1"
              />
              <line
                x1={padL}
                y1={H - padB}
                x2={W - padR}
                y2={H - padB}
                stroke="#cbd5e1"
                strokeWidth="1"
              />

              {/* Left Axis Curves */}
              {leftMetric === 'particles' ? (
                <>
                  {totalAreaPath && <path d={totalAreaPath} fill="url(#accTotalGrad)" />}
                  {internalAreaPath && <path d={internalAreaPath} fill="url(#accInternalGrad)" />}
                  {totalPath && (
                    <path d={totalPath} fill="none" stroke="#0284c7" strokeWidth="2.2" />
                  )}
                  {internalPath && (
                    <path
                      d={internalPath}
                      fill="none"
                      stroke="#e11d48"
                      strokeWidth="1.8"
                      strokeDasharray="4 3"
                    />
                  )}
                </>
              ) : (
                <>
                  {massAreaPath && <path d={massAreaPath} fill="url(#accMassGrad)" />}
                  {massPath && (
                    <path d={massPath} fill="none" stroke="#0f766e" strokeWidth="2.2" />
                  )}
                </>
              )}

              {/* Right Axis Curve: Pore Clogging Ratio (%) */}
              {cloggingPath && (
                <path d={cloggingPath} fill="none" stroke="#d97706" strokeWidth="2.4" />
              )}

              {/* X-Axis Ticks & Labels */}
              {xTicks.map((tk, i) => (
                <g key={i}>
                  <line
                    x1={tk.x}
                    y1={H - padB}
                    x2={tk.x}
                    y2={H - padB + 4}
                    stroke="#94a3b8"
                    strokeWidth="1"
                  />
                  <text
                    x={tk.x}
                    y={H - padB + 16}
                    textAnchor="middle"
                    className="fill-slate-500 text-[10px] font-mono"
                  >
                    {tk.minVal.toFixed(1)} min
                  </text>
                </g>
              ))}

              {/* Axis Titles */}
              <text
                x={padL + innerW / 2}
                y={H - 6}
                textAnchor="middle"
                className="fill-slate-500 text-[10px] font-mono"
              >
                Simulated Filtration Time (min) · LBM Iteration (0 →{' '}
                {history[history.length - 1]?.iter ?? 0})
              </text>
              <text
                x={14}
                y={padT + innerH / 2}
                textAnchor="middle"
                transform={`rotate(-90 14 ${padT + innerH / 2})`}
                className="fill-slate-500 text-[10px] font-mono"
              >
                {leftMetric === 'particles' ? 'Accumulated Particles (count)' : 'Mass (mg/m²)'}
              </text>
              <text
                x={W - 12}
                y={padT + innerH / 2}
                textAnchor="middle"
                transform={`rotate(90 ${W - 12} ${padT + innerH / 2})`}
                className="fill-amber-700 text-[10px] font-mono"
              >
                Clogging Ratio (%)
              </text>

              {/* Interactive Hairline Crosshair & Snapped Data Markers */}
              {hoverPt && (
                <g>
                  <line
                    x1={hoverX}
                    y1={padT}
                    x2={hoverX}
                    y2={H - padB}
                    stroke="#475569"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={hoverX}
                    cy={hoverLeftY}
                    r="4"
                    fill={leftMetric === 'particles' ? '#0284c7' : '#0f766e'}
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  />
                  <circle
                    cx={hoverX}
                    cy={hoverRightY}
                    r="4"
                    fill="#d97706"
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  />
                </g>
              )}
            </svg>
          </div>
        )}
      </div>
    </section>
  );
};
