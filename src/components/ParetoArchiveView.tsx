import React, { useMemo, useState } from 'react';
import { ArrowUpDown, FlaskConical, GitCompare } from 'lucide-react';
import { ALL_MATERIALS, MATERIAL_SPECS } from '../physics/lowFidelity';
import {
  computePlantEconomics,
  computePoreFatigueAnalysis,
  createPlantTwinState,
  DEFAULT_ECONOMICS_INPUTS,
  DEFAULT_PLANT_CONFIG,
} from '../physics/plantTwin';
import type { EvaluatedCandidate, FeedProfile, PolymerMaterial } from '../physics/types';
import { fatigueLifetimeYears } from '../physics/financialProjection';

interface ParetoArchiveViewProps {
  population: EvaluatedCandidate[];
  selectedId: string;
  feed: FeedProfile;
  onSelectAndValidate: (candidate: EvaluatedCandidate) => void;
}

type SortKey = 'fitness' | 'flux' | 'rejection' | 'fouling' | 'safety' | 'sec';

interface BenchmarkSnapshot {
  candidate: EvaluatedCandidate;
  lifetimeDays: number;
  lifetimeYears: number;
  npvUsd: number;
  capexUsd: number;
  lwcUsdM3: number;
  paybackYears: number | null;
}

function evaluateBenchmark(cand: EvaluatedCandidate, feed: FeedProfile): BenchmarkSnapshot {
  const twin = createPlantTwinState(cand.genome, cand.lowFi, feed, DEFAULT_PLANT_CONFIG);
  const fatigue = computePoreFatigueAnalysis(
    cand.genome,
    cand.lowFi,
    feed,
    DEFAULT_PLANT_CONFIG,
    twin,
    cand.cfd
  );
  // NPV / LWC / payback use the same fatigue-derived lifetime shown in this table
  const econ = computePlantEconomics(cand.genome, cand.lowFi, feed, DEFAULT_PLANT_CONFIG, twin, {
    ...DEFAULT_ECONOMICS_INPUTS,
    membraneLifetimeYearsOverride: fatigueLifetimeYears(fatigue.expectedLifetimeDays),
  });
  return {
    candidate: cand,
    lifetimeDays: fatigue.expectedLifetimeDays,
    lifetimeYears: fatigue.expectedLifetimeYears,
    npvUsd: econ.npvUsd,
    capexUsd: econ.capex.totalCapexUsd,
    lwcUsdM3: econ.levelizedWaterCostUsdM3,
    paybackYears: econ.simplePaybackYears,
  };
}

function formatDeltaPct(valA: number, valB: number, higherIsBetter = true): {
  text: string;
  tone: string;
} {
  const denom = Math.max(Math.abs(valA), 1e-6);
  const pct = ((valB - valA) / denom) * 100;
  if (Math.abs(pct) < 0.2) return { text: '0.0%', tone: 'text-slate-500' };
  const bBetter = higherIsBetter ? pct > 0 : pct < 0;
  return {
    text: `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`,
    tone: bBetter ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-medium',
  };
}

export const ParetoArchiveView: React.FC<ParetoArchiveViewProps> = ({
  population,
  selectedId,
  feed,
  onSelectAndValidate,
}) => {
  const [materialFilter, setMaterialFilter] = useState<'ALL' | PolymerMaterial>('ALL');
  const [onlyPareto, setOnlyPareto] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('fitness');
  const [compareAId, setCompareAId] = useState<string>(() => population[0]?.genome.id ?? '');
  const [compareBId, setCompareBId] = useState<string>(() => {
    const first = population[0];
    const altMat = population.find((c) => first && c.genome.material !== first.genome.material);
    return (altMat ?? population[1] ?? population[0])?.genome.id ?? '';
  });

  const filtered = useMemo(() => {
    const list = population.filter((c) => {
      if (materialFilter !== 'ALL' && c.genome.material !== materialFilter) return false;
      if (onlyPareto && c.paretoRank !== 1) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortKey) {
        case 'flux':
          return b.lowFi.flux24hLmh - a.lowFi.flux24hLmh;
        case 'rejection':
          return b.lowFi.rejectionPct - a.lowFi.rejectionPct;
        case 'fouling':
          return b.lowFi.foulingRetentionPct - a.lowFi.foulingRetentionPct;
        case 'safety':
          return b.lowFi.mechanicalSafetyFactor - a.lowFi.mechanicalSafetyFactor;
        case 'sec':
          return a.lowFi.specificEnergyKwhM3 - b.lowFi.specificEnergyKwhM3;
        default:
          return b.lowFi.fitness - a.lowFi.fitness;
      }
    });
  }, [population, materialFilter, onlyPareto, sortKey]);

  const candA = useMemo(
    () => population.find((c) => c.genome.id === compareAId) ?? population[0],
    [population, compareAId]
  );
  const candB = useMemo(() => {
    const found = population.find((c) => c.genome.id === compareBId);
    if (found && found.genome.id !== candA?.genome.id) return found;
    return (
      population.find((c) => candA && c.genome.material !== candA.genome.material) ??
      population.find((c) => c.genome.id !== candA?.genome.id) ??
      population[0]
    );
  }, [population, compareBId, candA]);

  const benchA = useMemo(() => (candA ? evaluateBenchmark(candA, feed) : null), [candA, feed]);
  const benchB = useMemo(() => (candB ? evaluateBenchmark(candB, feed) : null), [candB, feed]);

  return (
    <div className="space-y-5">
      {/* Side-by-Side A/B Membrane Benchmark Studio */}
      {benchA && benchB && (
        <section
          data-testid="ab-benchmark-card"
          className="bg-white border border-slate-200 p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <GitCompare className="w-4 h-4 text-sky-700 shrink-0" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Side-by-Side A/B Membrane Benchmark
                </h2>
                <p className="text-xs text-slate-500">
                  Flux, lifetime and 10-year NPV differences between two membrane candidates on the active wastewater profile ({feed.shortName}, 2,500 m³/day)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="flex items-center gap-1.5">
                <span className="font-mono font-semibold text-sky-800">A:</span>
                <select
                  data-testid="benchmark-select-a"
                  value={benchA.candidate.genome.id}
                  onChange={(e) => setCompareAId(e.target.value)}
                  className="px-2 py-1 font-mono text-xs bg-slate-50 border border-slate-300 rounded"
                >
                  {population.map((c) => (
                    <option key={c.genome.id} value={c.genome.id}>
                      {c.genome.id} · {MATERIAL_SPECS[c.genome.material].shortLabel} ({c.lowFi.fitness.toFixed(1)})
                    </option>
                  ))}
                </select>
              </label>

              <span className="text-slate-400 font-mono">vs</span>

              <label className="flex items-center gap-1.5">
                <span className="font-mono font-semibold text-emerald-800">B:</span>
                <select
                  data-testid="benchmark-select-b"
                  value={benchB.candidate.genome.id}
                  onChange={(e) => setCompareBId(e.target.value)}
                  className="px-2 py-1 font-mono text-xs bg-slate-50 border border-slate-300 rounded"
                >
                  {population.map((c) => (
                    <option key={c.genome.id} value={c.genome.id}>
                      {c.genome.id} · {MATERIAL_SPECS[c.genome.material].shortLabel} ({c.lowFi.fitness.toFixed(1)})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2 px-3 text-left font-semibold">Engineering Metric</th>
                  <th className="py-2 px-3 text-right font-semibold text-sky-900">
                    Candidate A · {benchA.candidate.genome.id} ({MATERIAL_SPECS[benchA.candidate.genome.material].shortLabel})
                  </th>
                  <th className="py-2 px-3 text-right font-semibold text-emerald-900">
                    Candidate B · {benchB.candidate.genome.id} ({MATERIAL_SPECS[benchB.candidate.genome.material].shortLabel})
                  </th>
                  <th className="py-2 px-3 text-right font-semibold">Difference (B vs A)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {[
                  {
                    label: '24 h Operating Flux (J₂₄)',
                    aStr: `${benchA.candidate.lowFi.flux24hLmh.toFixed(1)} LMH`,
                    bStr: `${benchB.candidate.lowFi.flux24hLmh.toFixed(1)} LMH`,
                    delta: formatDeltaPct(
                      benchA.candidate.lowFi.flux24hLmh,
                      benchB.candidate.lowFi.flux24hLmh,
                      true
                    ),
                  },
                  {
                    label: 'Contaminant Rejection & EPA LRV',
                    aStr: `${benchA.candidate.lowFi.rejectionPct.toFixed(2)}% (LRV ${benchA.candidate.lowFi.industrialAudit.lrv100Nm.toFixed(2)})`,
                    bStr: `${benchB.candidate.lowFi.rejectionPct.toFixed(2)}% (LRV ${benchB.candidate.lowFi.industrialAudit.lrv100Nm.toFixed(2)})`,
                    delta: formatDeltaPct(
                      benchA.candidate.lowFi.rejectionPct,
                      benchB.candidate.lowFi.rejectionPct,
                      true
                    ),
                  },
                  {
                    label: 'Pore Fatigue Lifetime (Palmgren-Miner)',
                    aStr: `${benchA.lifetimeDays.toLocaleString('en-US')} days (${benchA.lifetimeYears} yr)`,
                    bStr: `${benchB.lifetimeDays.toLocaleString('en-US')} days (${benchB.lifetimeYears} yr)`,
                    delta: formatDeltaPct(benchA.lifetimeDays, benchB.lifetimeDays, true),
                  },
                  {
                    label: 'Specific Energy Consumption (SEC)',
                    aStr: `${benchA.candidate.lowFi.specificEnergyKwhM3.toFixed(3)} kWh/m³`,
                    bStr: `${benchB.candidate.lowFi.specificEnergyKwhM3.toFixed(3)} kWh/m³`,
                    delta: formatDeltaPct(
                      benchA.candidate.lowFi.specificEnergyKwhM3,
                      benchB.candidate.lowFi.specificEnergyKwhM3,
                      false
                    ),
                  },
                  {
                    label: 'Total Plant CapEx (2,500 m³/day)',
                    aStr: `$${benchA.capexUsd.toLocaleString('en-US')}`,
                    bStr: `$${benchB.capexUsd.toLocaleString('en-US')}`,
                    delta: formatDeltaPct(benchA.capexUsd, benchB.capexUsd, false),
                  },
                  {
                    label: 'Levelized Water Cost (LWC)',
                    aStr: `$${benchA.lwcUsdM3.toFixed(3)}/m³`,
                    bStr: `$${benchB.lwcUsdM3.toFixed(3)}/m³`,
                    delta: formatDeltaPct(benchA.lwcUsdM3, benchB.lwcUsdM3, false),
                  },
                  {
                    label: '10-Year Net Present Value (NPV)',
                    aStr: `$${benchA.npvUsd.toLocaleString('en-US')}`,
                    bStr: `$${benchB.npvUsd.toLocaleString('en-US')}`,
                    delta: formatDeltaPct(benchA.npvUsd, benchB.npvUsd, true),
                  },
                  {
                    label: 'Backwash Recovery · Safety (SF)',
                    aStr: `${benchA.candidate.lowFi.backwashRecoveryPct.toFixed(1)}% · ${benchA.candidate.lowFi.mechanicalSafetyFactor.toFixed(2)}×`,
                    bStr: `${benchB.candidate.lowFi.backwashRecoveryPct.toFixed(1)}% · ${benchB.candidate.lowFi.mechanicalSafetyFactor.toFixed(2)}×`,
                    delta: formatDeltaPct(
                      benchA.candidate.lowFi.backwashRecoveryPct,
                      benchB.candidate.lowFi.backwashRecoveryPct,
                      true
                    ),
                  },
                ].map((row) => (
                  <tr key={row.label}>
                    <td className="py-1.5 px-3 font-sans text-slate-700">{row.label}</td>
                    <td className="py-1.5 px-3 text-right text-slate-900">{row.aStr}</td>
                    <td className="py-1.5 px-3 text-right text-slate-900">{row.bStr}</td>
                    <td className={`py-1.5 px-3 text-right ${row.delta.tone}`}>{row.delta.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Full Pareto Archive Table */}
      <div className="bg-white border border-slate-200">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Pareto Membrane Design Archive</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {population.length} membrane genomes in the active population · A/B benchmark and CFD validation archive
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md max-w-full">
              {/* Only materials present in the population (11-material catalogue would overflow) */}
              {(
                [
                  'ALL',
                  ...ALL_MATERIALS.filter(
                    (m) => m === materialFilter || population.some((c) => c.genome.material === m)
                  ),
                ] as Array<'ALL' | PolymerMaterial>
              ).map((mat) => (
                <button
                  key={mat}
                  type="button"
                  onClick={() => setMaterialFilter(mat)}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    materialFilter === mat
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {mat === 'ALL' ? 'All' : MATERIAL_SPECS[mat].shortLabel}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setOnlyPareto((v) => !v)}
              className={`px-3 py-1.5 text-xs font-medium border rounded whitespace-nowrap shrink-0 transition-colors ${
                onlyPareto
                  ? 'bg-sky-700 text-white border-sky-700'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Pareto Front 1 Only
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
                <th className="py-3 px-4 font-semibold">Genome ID</th>
                <th className="py-3 px-3 font-semibold">Material</th>
                <th className="py-3 px-3 text-right font-semibold">Pore (nm)</th>
                <th className="py-3 px-3 text-right font-semibold">Porosity</th>
                <th className="py-3 px-3 text-right font-semibold">Thickness / τ</th>
                <th className="py-3 px-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => setSortKey('flux')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap"
                  >
                    24 h Flux (LMH)
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => setSortKey('rejection')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap"
                  >
                    Rejection (%)
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => setSortKey('fouling')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap"
                  >
                    Fouling Res.
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => setSortKey('safety')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap"
                  >
                    Safety (SF)
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => setSortKey('fitness')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap"
                  >
                    Fitness
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3 font-semibold">CFD Status</th>
                <th className="py-3 px-4 text-right font-semibold">Compare / Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.map((cand) => {
                const isSelected = cand.genome.id === selectedId;
                const isA = benchA?.candidate.genome.id === cand.genome.id;
                const isB = benchB?.candidate.genome.id === cand.genome.id;
                return (
                  <tr
                    key={cand.genome.id}
                    className={`transition-colors ${
                      isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900 whitespace-nowrap">
                      {cand.genome.id}
                      {cand.paretoRank === 1 && (
                        <span className="ml-2 text-[11px] font-sans font-medium text-sky-700">
                          · P1
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                      {MATERIAL_SPECS[cand.genome.material].shortLabel}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                      {cand.genome.poreDiameterNm.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                      {(cand.genome.porosity * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                      {cand.genome.thicknessUm.toFixed(0)} µm / {cand.genome.tortuosity.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                      {cand.lowFi.flux24hLmh.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                      {cand.lowFi.rejectionPct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                      {cand.lowFi.foulingRetentionPct.toFixed(1)}%
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                        cand.lowFi.mechanicalSafetyFactor >= 1.8
                          ? 'text-slate-800'
                          : 'text-rose-700 font-semibold'
                      }`}
                    >
                      {cand.lowFi.mechanicalSafetyFactor.toFixed(2)}×
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-sky-800">
                      {cand.lowFi.fitness.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {cand.cfd ? (
                        <span
                          className={
                            cand.cfd.status === 'validated'
                              ? 'text-emerald-700 font-medium'
                              : 'text-amber-700 font-medium'
                          }
                        >
                          {cand.cfd.status === 'validated' ? 'Validated' : 'Deviation'} (
                          {cand.cfd.cfdFluxLmh.toFixed(0)} LMH)
                        </span>
                      ) : (
                        <span className="text-slate-400">Low-Fi Only</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setCompareAId(cand.genome.id)}
                          title="Set as benchmark candidate A"
                          className={`px-1.5 py-1 text-[11px] font-mono font-semibold border rounded transition-colors ${
                            isA
                              ? 'bg-sky-700 text-white border-sky-700'
                              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          A
                        </button>
                        <button
                          type="button"
                          onClick={() => setCompareBId(cand.genome.id)}
                          title="Set as benchmark candidate B"
                          className={`px-1.5 py-1 text-[11px] font-mono font-semibold border rounded transition-colors ${
                            isB
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          B
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectAndValidate(cand)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-sky-800 bg-white border border-slate-300 hover:border-sky-600 hover:bg-sky-50 rounded transition-colors"
                        >
                          <FlaskConical className="w-3.5 h-3.5" />
                          CFD
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
