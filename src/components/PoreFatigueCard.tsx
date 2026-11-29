import React, { useMemo } from 'react';
import { ShieldAlert } from 'lucide-react';
import type {
  FeedProfile,
  MembraneGenome,
  PoreFatigueAnalysis,
  PoreFatigueMechanism,
  PoreFatigueRating,
} from '../physics/types';

interface PoreFatigueCardProps {
  analysis: PoreFatigueAnalysis;
  genome: MembraneGenome;
  materialLabel: string;
  feed: FeedProfile;
  activeShockLoadFactor: number;
  cfdGuided: boolean;
  onShockLoadChange: (nextShockFactor: number) => void;
}

const RATING_META: Record<
  PoreFatigueRating,
  { symbol: string; label: string; toneClass: string }
> = {
  optimal: {
    symbol: '●',
    label: 'Long-Lived (Industrial Target)',
    toneClass: 'text-emerald-700',
  },
  moderate: {
    symbol: '●',
    label: 'Standard Service Life',
    toneClass: 'text-sky-700',
  },
  accelerated: {
    symbol: '▲',
    label: 'Accelerated Pore Fatigue',
    toneClass: 'text-amber-700',
  },
  critical: {
    symbol: '✖',
    label: 'Critical Fatigue — Early Replacement Risk',
    toneClass: 'text-rose-700',
  },
};

const MECHANISM_LABELS: Record<PoreFatigueMechanism, string> = {
  irreversible_fouling: 'Irreversible Internal Pore Clogging',
  chemical_cip: 'Chemical CIP Oxidation (NaOCl)',
  cyclic_hydraulic: 'Hydraulic Pressure & Backwash Cycling',
};

export const PoreFatigueCard: React.FC<PoreFatigueCardProps> = ({
  analysis,
  genome,
  materialLabel,
  feed,
  activeShockLoadFactor,
  cfdGuided,
  onShockLoadChange,
}) => {
  const ratingMeta = RATING_META[analysis.rating];

  const chartGeom = useMemo(() => {
    const width = 620;
    const height = 224;
    const padL = 44;
    const padR = 26;
    const padT = 18;
    const padB = 34;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const maxDays = Math.max(analysis.expectedLifetimeDays, 90);
    const xOf = (d: number) => padL + (d / maxDays) * innerW;
    const yOf = (pct: number) => padT + innerH - (Math.min(Math.max(pct, 0), 100) / 100) * innerH;

    const pts = analysis.degradationCurve;
    const integrityPath = pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(p.day).toFixed(1)},${yOf(p.residualIntegrityPct).toFixed(1)}`)
      .join(' ');

    const integrityAreaPath =
      pts.length > 1
        ? `${integrityPath} L${xOf(pts[pts.length - 1].day).toFixed(1)},${yOf(
            analysis.eolIntegrityThresholdPct
          ).toFixed(1)} L${xOf(0).toFixed(1)},${yOf(analysis.eolIntegrityThresholdPct).toFixed(1)} Z`
        : '';

    const occlusionPath = pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(p.day).toFixed(1)},${yOf(p.cumulativeOcclusionPct).toFixed(1)}`)
      .join(' ');

    const eolY = yOf(analysis.eolIntegrityThresholdPct);
    const eolX = xOf(analysis.expectedLifetimeDays);

    const xTicks = [0, Math.round(maxDays * 0.25), Math.round(maxDays * 0.5), Math.round(maxDays * 0.75), maxDays];

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      innerW,
      innerH,
      xOf,
      yOf,
      integrityPath,
      integrityAreaPath,
      occlusionPath,
      eolY,
      eolX,
      xTicks,
    };
  }, [analysis]);

  const mechanisms: Array<{
    key: PoreFatigueMechanism;
    label: string;
    sharePct: number;
    limitDays: number;
    barColor: string;
    detail: string;
  }> = [
    {
      key: 'irreversible_fouling',
      label: MECHANISM_LABELS.irreversible_fouling,
      sharePct: analysis.foulingSharePct,
      limitDays: analysis.foulingLimitDays,
      barColor: 'bg-sky-700',
      detail: `Taper ${genome.taperRatio.toFixed(2)}× · Tortuosity ${genome.tortuosity.toFixed(2)}`,
    },
    {
      key: 'chemical_cip',
      label: MECHANISM_LABELS.chemical_cip,
      sharePct: analysis.chemicalSharePct,
      limitDays: analysis.chemicalLimitDays,
      barColor: 'bg-amber-600',
      detail: `${analysis.chlorineExposurePpmHrYr.toLocaleString('en-US')} / ${(
        analysis.materialChlorineBudgetPpmHr / 1000
      ).toFixed(0)}k ppm·s`,
    },
    {
      key: 'cyclic_hydraulic',
      label: MECHANISM_LABELS.cyclic_hydraulic,
      sharePct: analysis.mechanicalSharePct,
      limitDays: analysis.mechanicalLimitDays,
      barColor: 'bg-slate-700',
      detail: `Cyclic Stress ${analysis.cyclicStressRatioPct.toFixed(1)}% · ${analysis.cumulativeBackwashCyclesToEol.toLocaleString('en-US')} BW`,
    },
  ];

  const chlorineUtilPct = Math.min(
    100,
    ((analysis.chlorineExposurePpmHrYr * analysis.expectedLifetimeYears) /
      Math.max(analysis.materialChlorineBudgetPpmHr, 1)) *
      100
  );

  return (
    <section
      data-testid="pore-fatigue-card"
      className="bg-white border border-slate-200 p-4 space-y-4"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Pore Fatigue Analysis
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              {genome.id} ({materialLabel}) · d_p {genome.poreDiameterNm.toFixed(0)} nm · σ{' '}
              {genome.poreSizeSigma.toFixed(2)} · Taper {genome.taperRatio.toFixed(2)}× · Feed:{' '}
              {feed.shortName}
              {cfdGuided ? ' · CFD Fouling Calibration Active' : ''}
            </p>
          </div>
        </div>

        <div className="text-right">
          <div className={`text-xs font-semibold ${ratingMeta.toneClass}`}>
            {ratingMeta.symbol} {ratingMeta.label}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
            Dominant Mechanism: {MECHANISM_LABELS[analysis.dominantMechanism]}
          </div>
        </div>
      </div>

      {/* 4-Column Fatigue Service-Life KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="border border-slate-200 bg-slate-50 px-3.5 py-3">
          <div className="text-[11px] font-medium text-slate-500">
            Expected Pore Lifetime (Active Load)
          </div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="fatigue-lifetime-days"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              {analysis.expectedLifetimeDays.toLocaleString('en-US')}
            </span>
            <span className="text-xs font-mono text-slate-500 ml-1.5">days</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-600">
            ≈ <strong className="text-slate-900">{analysis.expectedLifetimeYears.toFixed(2)} yr</strong> ·
            Threshold {analysis.eolIntegrityThresholdPct}% integrity
          </div>
        </div>

        <div className="border border-slate-200 bg-white px-3.5 py-3">
          <div className="text-[11px] font-medium text-slate-500">
            Typical Wastewater Load Reference (1.0×)
          </div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="fatigue-typical-days"
              className="text-2xl font-mono font-semibold tabular-nums text-sky-800"
            >
              {analysis.typicalLoadLifetimeDays.toLocaleString('en-US')}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1.5">days</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
            Active Shock ({activeShockLoadFactor.toFixed(1)}×):{' '}
            <strong
              className={
                analysis.lifetimeDeltaVsTypicalPct < -5
                  ? 'text-rose-700'
                  : analysis.lifetimeDeltaVsTypicalPct > 0
                    ? 'text-emerald-700'
                    : 'text-slate-700'
              }
            >
              {analysis.lifetimeDeltaVsTypicalPct === 0
                ? 'Base Scenario'
                : `${analysis.lifetimeDeltaVsTypicalPct > 0 ? '+' : '-'}${Math.abs(analysis.lifetimeDeltaVsTypicalPct).toFixed(1)}%`}
            </strong>
          </div>
        </div>

        <div className="border border-slate-200 bg-white px-3.5 py-3">
          <div className="text-[11px] font-medium text-slate-500">
            Chemical CIP Frequency &amp; Chlorine Budget
          </div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="fatigue-cip-days"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              {analysis.effectiveCipIntervalDays.toFixed(1)}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1.5">days / CIP</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
            Lifetime {analysis.cumulativeCipCyclesToEol} CIP · Chlorine {chlorineUtilPct.toFixed(0)}%
          </div>
        </div>

        <div className="border border-slate-200 bg-white px-3.5 py-3">
          <div className="text-[11px] font-medium text-slate-500">
            Specific Pollution Load &amp; Hydraulic Cycling
          </div>
          <div className="mt-1 flex items-baseline">
            <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
              {analysis.dailyPollutionLoadKgM2.toFixed(2)}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1.5">kg/m²·day</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
            {analysis.cumulativeBackwashCyclesToEol.toLocaleString('en-US')} backwashes · Stress {analysis.cyclicStressRatioPct.toFixed(0)}%
          </div>
        </div>
      </div>

      {/* Main 2-Column Analytical Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Left (5 cols): Palmgren-Miner Mechanism Breakdown + Pollution Load Scenarios */}
        <div className="lg:col-span-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-baseline justify-between">
              <h3 className="text-xs font-semibold text-slate-900">
                Palmgren–Miner Fatigue Breakdown
              </h3>
              <span className="text-[11px] font-mono text-slate-500">
                Mechanism Share / Individual Limit
              </span>
            </div>

            <div className="space-y-2.5">
              {mechanisms.map((m) => {
                const isDominant = m.key === analysis.dominantMechanism;
                return (
                  <div key={m.key} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span
                        className={
                          isDominant ? 'font-semibold text-slate-900' : 'font-medium text-slate-700'
                        }
                      >
                        {m.label}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-700 whitespace-nowrap shrink-0">
                        <strong>{m.sharePct.toFixed(1)}%</strong> ·{' '}
                        <span className="text-slate-500">
                          {m.limitDays.toLocaleString('en-US')} days
                        </span>
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full ${m.barColor}`}
                        style={{ width: `${Math.max(4, Math.min(100, m.sharePct))}%` }}
                      />
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-slate-500">
                      {m.detail}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Interactive 3-Tier Wastewater Pollution Load Lifetime Comparison */}
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <div className="flex items-baseline justify-between">
              <h3 className="text-xs font-semibold text-slate-900">
                Wastewater Pollution Load Scenarios
              </h3>
              <span className="text-[10px] text-slate-500">
                Click to apply as active load
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {analysis.loadScenarios.map((sc) => {
                const isActive = Math.abs(sc.shockFactor - activeShockLoadFactor) < 0.05;
                return (
                  <button
                    key={sc.shockFactor}
                    type="button"
                    data-testid={`fatigue-load-${sc.shockFactor}`}
                    onClick={() => onShockLoadChange(sc.shockFactor)}
                    className={`text-left px-2.5 py-2 border transition-colors ${
                      isActive
                        ? 'bg-sky-50 border-sky-600 text-slate-900'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-[11px] font-semibold whitespace-nowrap">{sc.label}</div>
                    <div className="mt-1 font-mono tabular-nums text-sm font-bold text-slate-900">
                      {sc.expectedDays.toLocaleString('en-US')}{' '}
                      <span className="text-[10px] font-normal text-slate-500">days</span>
                    </div>
                    <div className="mt-0.5 text-[10px] font-mono tabular-nums text-slate-500">
                      TSS {sc.tssMgL} · COD {sc.codMgL}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right (7 cols): Non-Linear Pore Fatigue Degradation Curve SVG */}
        <div className="lg:col-span-7 flex flex-col justify-between border border-slate-200 bg-slate-50/50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-900">
                Lifetime Pore Integrity &amp; Irreversible Clogging Projection
              </h3>
              <p className="text-[11px] text-slate-500">
                Structural/hydraulic integrity decline under cumulative fatigue and the replacement threshold (EOL)
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-mono">
              <span className="text-sky-700 font-semibold">━ Integrity (%)</span>
              <span className="text-amber-700 font-medium">╌ Irreversible Clogging (%)</span>
              <span className="text-rose-700">┆ EOL ({analysis.eolIntegrityThresholdPct}%)</span>
            </div>
          </div>

          <svg
            data-testid="pore-fatigue-svg"
            viewBox={`0 0 ${chartGeom.width} ${chartGeom.height}`}
            className="w-full h-auto block"
            role="img"
            aria-label="Fatigue and integrity decline of the selected membrane's pore structure over days"
          >
            {/* Horizontal gridlines & Y ticks */}
            {[0, 25, 50, 75, 100].map((val) => {
              const y = chartGeom.yOf(val);
              return (
                <g key={val}>
                  <line
                    x1={chartGeom.padL}
                    y1={y}
                    x2={chartGeom.padL + chartGeom.innerW}
                    y2={y}
                    stroke="#e2e8f0"
                    strokeWidth="1"
                  />
                  <text
                    x={chartGeom.padL - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fill="#64748b"
                    fontSize="10"
                    fontFamily="monospace"
                  >
                    {val}%
                  </text>
                </g>
              );
            })}

            {/* EOL Threshold Line (35% residual integrity) */}
            <line
              x1={chartGeom.padL}
              y1={chartGeom.eolY}
              x2={chartGeom.padL + chartGeom.innerW}
              y2={chartGeom.eolY}
              stroke="#e11d48"
              strokeWidth="1.2"
              strokeDasharray="4 3"
              opacity={0.85}
            />
            <text
              x={chartGeom.padL + 6}
              y={chartGeom.eolY - 5}
              fill="#be123c"
              fontSize="9.5"
              fontWeight="600"
              fontFamily="monospace"
            >
              Replacement Threshold ({analysis.eolIntegrityThresholdPct}%)
            </text>

            {/* Usable service life envelope shading */}
            {chartGeom.integrityAreaPath && (
              <path d={chartGeom.integrityAreaPath} fill="#0284c7" opacity={0.08} />
            )}

            {/* Cumulative Irreversible Occlusion Curve */}
            <path
              d={chartGeom.occlusionPath}
              fill="none"
              stroke="#d97706"
              strokeWidth="2"
              strokeDasharray="5 3"
              strokeLinejoin="round"
            />

            {/* Residual Pore Integrity Curve */}
            <path
              d={chartGeom.integrityPath}
              fill="none"
              stroke="#0369a1"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />

            {/* EOL Vertical Drop Line & Marker */}
            <line
              x1={chartGeom.eolX}
              y1={chartGeom.eolY}
              x2={chartGeom.eolX}
              y2={chartGeom.padT + chartGeom.innerH}
              stroke="#be123c"
              strokeWidth="1.2"
              strokeDasharray="3 3"
            />
            <circle
              cx={chartGeom.eolX}
              cy={chartGeom.eolY}
              r={4.5}
              fill="#be123c"
              stroke="#ffffff"
              strokeWidth="1.6"
            />
            <text
              x={chartGeom.eolX - 8}
              y={chartGeom.eolY + 16}
              textAnchor="end"
              fill="#9f1239"
              fontSize="10"
              fontWeight="700"
              fontFamily="monospace"
            >
              EOL: {analysis.expectedLifetimeDays.toLocaleString('en-US')} days
            </text>

            {/* X-Axis Day Ticks */}
            {chartGeom.xTicks.map((dayTick, idx) => (
              <text
                key={`${dayTick}-${idx}`}
                x={chartGeom.xOf(dayTick)}
                y={chartGeom.height - 10}
                textAnchor={
                  idx === 0
                    ? 'start'
                    : idx === chartGeom.xTicks.length - 1
                      ? 'end'
                      : 'middle'
                }
                fill="#64748b"
                fontSize="10"
                fontFamily="monospace"
              >
                {dayTick.toLocaleString('en-US')} d
              </text>
            ))}
          </svg>
        </div>
      </div>

      {/* Concise Engineering Takeaway Footer */}
      <div className="pt-3 border-t border-slate-200 text-xs text-slate-600 leading-relaxed">
        <span className="font-semibold text-slate-900">Engineering Assessment: </span>
        {analysis.engineeringInsight}
      </div>
    </section>
  );
};
