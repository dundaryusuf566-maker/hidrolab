import React, { useState } from 'react';
import type { EvaluatedCandidate, GenerationSummary } from '../physics/types';

interface EvolutionChartsProps {
  history: GenerationSummary[];
  population: EvaluatedCandidate[];
  selectedId: string;
  onSelectCandidate: (candidate: EvaluatedCandidate) => void;
}

export const EvolutionCharts: React.FC<EvolutionChartsProps> = ({
  history,
  population,
  selectedId,
  onSelectCandidate,
}) => {
  const [hoveredGen, setHoveredGen] = useState<GenerationSummary | null>(null);

  // Convergence Chart geometry
  const cW = 460;
  const cH = 190;
  const padL = 42;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const innerW = cW - padL - padR;
  const innerH = cH - padT - padB;

  const maxGen = Math.max(history.length, 2);
  const xForGen = (g: number) =>
    padL + ((g - 1) / Math.max(maxGen - 1, 1)) * innerW;
  const yForFit = (fit: number) =>
    padT + innerH - (Math.max(0, Math.min(100, fit)) / 100) * innerH;

  const bestPath = history
    .map((h, i) => `${i === 0 ? 'M' : 'L'} ${xForGen(h.generation).toFixed(1)} ${yForFit(h.bestFitness).toFixed(1)}`)
    .join(' ');
  const meanPath = history
    .map((h, i) => `${i === 0 ? 'M' : 'L'} ${xForGen(h.generation).toFixed(1)} ${yForFit(h.meanFitness).toFixed(1)}`)
    .join(' ');

  // Pareto Scatter geometry (Flux 24h vs Rejection %)
  const pW = 460;
  const pH = 190;
  const fluxes = population.map((c) => c.lowFi.flux24hLmh);
  const maxFlux = Math.max(120, Math.ceil(Math.max(...fluxes, 60) / 20) * 20);
  const minRej = 60;

  const xForFlux = (f: number) =>
    padL + (Math.max(0, Math.min(maxFlux, f)) / maxFlux) * innerW;
  const yForRej = (r: number) =>
    padT + innerH - ((Math.max(minRej, Math.min(100, r)) - minRej) / (100 - minRej)) * innerH;

  // Sort rank-1 Pareto front points for connecting frontier polyline
  const front1 = population
    .filter((c) => c.paretoRank === 1 && c.lowFi.feasible)
    .sort((a, b) => a.lowFi.flux24hLmh - b.lowFi.flux24hLmh);
  const frontPath = front1
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${xForFlux(c.lowFi.flux24hLmh).toFixed(1)} ${yForRej(c.lowFi.rejectionPct).toFixed(1)}`)
    .join(' ');

  const latestSummary = history[history.length - 1];
  const agentDiag = latestSummary?.agentDiagnostics;

  return (
    <div className="space-y-3.5">
      {/* Compact Memetic NSGA-II & Closed-Loop CFD Agent Intelligence Bar */}
      {agentDiag && (
        <div
          data-testid="agent-intelligence-bar"
          className="bg-white border border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="font-mono font-semibold text-sky-800 whitespace-nowrap">
              {agentDiag.algorithmLabel}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              |
            </span>
            <span className="text-slate-700 truncate" data-testid="agent-strategy-note">
              {agentDiag.strategyNote}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] tabular-nums text-slate-600 whitespace-nowrap shrink-0">
            <span>
              Diversity:{' '}
              <strong className="text-slate-900" data-testid="agent-diversity">
                {agentDiag.diversityPct.toFixed(0)}%
              </strong>
            </span>
            <span>
              Hypervolume:{' '}
              <strong className="text-slate-900" data-testid="agent-hypervolume">
                {agentDiag.hypervolumeScore.toFixed(1)}
              </strong>
            </span>
            <span>
              Memetic:{' '}
              <strong
                className={agentDiag.memeticGain > 0 ? 'text-emerald-700' : 'text-slate-700'}
                data-testid="agent-memetic-gain"
              >
                +{agentDiag.memeticGain.toFixed(2)}
              </strong>
            </span>
            <span>
              Class A:{' '}
              <strong className="text-emerald-700">
                {agentDiag.classACount}/{population.length}
              </strong>
            </span>
            <span>
              σ:{' '}
              <strong className="text-slate-900">{agentDiag.adaptiveSigma.toFixed(2)}</strong>
            </span>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Chart 1: GA Convergence */}
      <div className="bg-white border border-slate-200 p-4">
        <div className="flex items-baseline justify-between gap-2 mb-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Evolutionary Convergence Curve</h3>
            <p className="text-xs text-slate-500">
              Best candidate (solid) · Population mean (dashed)
            </p>
          </div>
          <div className="font-mono text-xs tabular-nums text-slate-600">
            {hoveredGen ? (
              <span>
                Generation {hoveredGen.generation}: {hoveredGen.bestFitness.toFixed(1)} / Mean {hoveredGen.meanFitness.toFixed(1)}
              </span>
            ) : (
              <span>
                Generation {history[history.length - 1]?.generation ?? 1} · Best{' '}
                {(history[history.length - 1]?.bestFitness ?? 0).toFixed(1)}
              </span>
            )}
          </div>
        </div>

        <svg
          viewBox={`0 0 ${cW} ${cH}`}
          className="w-full h-44 select-none"
          role="img"
          aria-label="Genetic algorithm convergence chart"
          onMouseLeave={() => setHoveredGen(null)}
        >
          {[0, 25, 50, 75, 100].map((tick) => {
            const y = yForFit(tick);
            return (
              <g key={tick}>
                <line x1={padL} y1={y} x2={cW - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                <text
                  x={padL - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Axes */}
          <line x1={padL} y1={padT} x2={padL} y2={cH - padB} stroke="#cbd5e1" strokeWidth="1" />
          <line x1={padL} y1={cH - padB} x2={cW - padR} y2={cH - padB} stroke="#cbd5e1" strokeWidth="1" />

          {/* Mean fitness dashed */}
          {history.length > 1 && (
            <path
              d={meanPath}
              fill="none"
              stroke="#64748b"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
          )}

          {/* Best fitness solid */}
          {history.length > 1 && (
            <path d={bestPath} fill="none" stroke="#0284c7" strokeWidth="2" />
          )}

          {/* Points + hover capture */}
          {history.map((h) => {
            const cx = xForGen(h.generation);
            const cy = yForFit(h.bestFitness);
            return (
              <g key={h.generation} onMouseEnter={() => setHoveredGen(h)}>
                <rect
                  x={cx - 6}
                  y={padT}
                  width={12}
                  height={innerH}
                  fill="transparent"
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r={hoveredGen?.generation === h.generation ? 4 : 2.5}
                  fill={h.cfdValidatedFitness ? '#059669' : '#0284c7'}
                />
              </g>
            );
          })}

          <text
            x={padL + innerW / 2}
            y={cH - 5}
            textAnchor="middle"
            className="fill-slate-500 text-[10px] font-mono"
          >
            Generation (1 – {history.length})
          </text>
        </svg>
      </div>

      {/* Chart 2: Pareto Front (Flux vs Rejection) */}
      <div className="bg-white border border-slate-200 p-4">
        <div className="flex items-baseline justify-between gap-2 mb-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Pareto Front: Flux vs. Rejection</h3>
            <p className="text-xs text-slate-500">
              Click any membrane candidate to inspect it
            </p>
          </div>
          <div className="font-mono text-xs tabular-nums text-slate-600">
            Pareto-1: {front1.length} candidates
          </div>
        </div>

        <svg
          viewBox={`0 0 ${pW} ${pH}`}
          className="w-full h-44 select-none"
          role="img"
          aria-label="Pareto front flux vs rejection scatter chart"
        >
          {[60, 70, 80, 90, 100].map((tick) => {
            const y = yForRej(tick);
            return (
              <g key={tick}>
                <line x1={padL} y1={y} x2={pW - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                <text
                  x={padL - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono"
                >
                  {tick}%
                </text>
              </g>
            );
          })}

          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const val = Math.round(maxFlux * f);
            const x = xForFlux(val);
            return (
              <g key={val}>
                <line x1={x} y1={padT} x2={x} y2={pH - padB} stroke="#f1f5f9" strokeWidth="1" />
                <text
                  x={x}
                  y={pH - 12}
                  textAnchor="middle"
                  className="fill-slate-400 text-[10px] font-mono"
                >
                  {val}
                </text>
              </g>
            );
          })}

          <line x1={padL} y1={padT} x2={padL} y2={pH - padB} stroke="#cbd5e1" strokeWidth="1" />
          <line x1={padL} y1={pH - padB} x2={pW - padR} y2={pH - padB} stroke="#cbd5e1" strokeWidth="1" />

          {/* Pareto Frontier line */}
          {front1.length > 1 && (
            <path
              d={frontPath}
              fill="none"
              stroke="#0284c7"
              strokeWidth="1.5"
              strokeDasharray="3 3"
              opacity="0.7"
            />
          )}

          {/* Candidate points */}
          {population.map((cand) => {
            const cx = xForFlux(cand.lowFi.flux24hLmh);
            const cy = yForRej(cand.lowFi.rejectionPct);
            const isSelected = cand.genome.id === selectedId;
            const isPareto = cand.paretoRank === 1 && cand.lowFi.feasible;
            const fill = !cand.lowFi.feasible
              ? '#cbd5e1'
              : cand.cfd
                ? '#059669'
                : isPareto
                  ? '#0284c7'
                  : '#64748b';
            return (
              <g
                key={cand.genome.id}
                onClick={() => onSelectCandidate(cand)}
                className="cursor-pointer"
                role="button"
                tabIndex={0}
                aria-label={`Candidate ${cand.genome.id}, Flux ${cand.lowFi.flux24hLmh.toFixed(1)} LMH, Rejection ${cand.lowFi.rejectionPct.toFixed(1)}%`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectCandidate(cand);
                  }
                }}
              >
                {isSelected && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={8}
                    fill="none"
                    stroke="#0f172a"
                    strokeWidth="1.5"
                  />
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={isSelected ? 4.5 : isPareto ? 3.8 : 2.8}
                  fill={fill}
                  stroke="#ffffff"
                  strokeWidth="1"
                />
              </g>
            );
          })}

          <text
            x={padL + innerW / 2}
            y={pH - 1}
            textAnchor="middle"
            className="fill-slate-500 text-[10px] font-mono"
          >
            24 h Operating Flux (LMH)
          </text>
        </svg>
      </div>
      </div>
    </div>
  );
};
