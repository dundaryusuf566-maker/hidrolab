import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import {
  computeMaterialClassComparison,
  inferMaterialClass,
  type MaterialClassId,
} from '../physics/materialStressAnalysis';
import { isCeramicMaterial } from '../physics/lowFidelity';
import type { FeedProfile, LowFidelityResult, MembraneGenome } from '../physics/types';

interface CadMaterialStressCardProps {
  genome: MembraneGenome;
  lowFi: LowFidelityResult;
  feed: FeedProfile;
  selectedClass?: MaterialClassId;
  onSelectClass?: (nextClass: MaterialClassId) => void;
  onSyncGenomeMaterial?: (material: MembraneGenome['material']) => void;
}

const CLASS_TABS: Array<{ id: MaterialClassId; label: string }> = [
  { id: 'polymer', label: 'Polymer' },
  { id: 'ceramic', label: 'Ceramic' },
  { id: 'composite', label: 'Composite' },
];

function formatModulus(mpa: number): string {
  if (mpa >= 1000) {
    return `${(mpa / 1000).toFixed(1)} GPa`;
  }
  return `${Math.round(mpa)} MPa`;
}

export const CadMaterialStressCard: React.FC<CadMaterialStressCardProps> = ({
  genome,
  lowFi,
  feed,
  selectedClass: controlledClass,
  onSelectClass,
  onSyncGenomeMaterial,
}) => {
  const [internalClass, setInternalClass] = useState<MaterialClassId>(() =>
    inferMaterialClass(genome.material)
  );

  // Sync default class whenever the underlying genome material changes externally (uncontrolled mode)
  useEffect(() => {
    setInternalClass(inferMaterialClass(genome.material));
  }, [genome.material]);

  const selectedClass = controlledClass ?? internalClass;

  const suite = useMemo(
    () => computeMaterialClassComparison(genome, lowFi, feed),
    [genome, lowFi, feed]
  );

  const active = suite.byClass[selectedClass];

  const handleSelectClass = (nextClass: MaterialClassId) => {
    setInternalClass(nextClass);
    onSelectClass?.(nextClass);
    if (!onSyncGenomeMaterial) return;
    if (nextClass === 'ceramic' && !isCeramicMaterial(genome.material)) {
      onSyncGenomeMaterial('Ceramic_Al2O3');
    } else if (nextClass === 'polymer' && isCeramicMaterial(genome.material)) {
      onSyncGenomeMaterial('PVDF');
    }
  };

  const verdictTone =
    active.verdict === 'production_ready'
      ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
      : active.verdict === 'conditional'
        ? 'text-amber-800 bg-amber-50 border-amber-200'
        : 'text-rose-800 bg-rose-50 border-rose-200';

  const sfTone =
    active.mechanicalRisk === 'safe'
      ? 'text-emerald-700'
      : active.mechanicalRisk === 'caution'
        ? 'text-amber-700'
        : 'text-rose-700';

  return (
    <section
      data-testid="cad-material-stress-card"
      className="bg-white border border-slate-200 p-4 space-y-3.5"
    >
      {/* Header & Material Class Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-sky-700 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900">
              Material Manufacturability &amp; Mechanical Stress Analysis
            </h3>
            <span
              data-testid="material-stress-verdict"
              className={`px-2 py-0.5 text-[10.5px] font-mono font-semibold border rounded ${verdictTone}`}
            >
              {active.verdictLabel} ({active.manufacturabilityScore}/100)
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5 font-mono" data-testid="material-stress-formulation">
            {active.formulationTitle} · ε={(genome.porosity * 100).toFixed(0)}% · δ=
            {genome.thicknessUm.toFixed(0)} µm · TMP {feed.operatingTmpBar.toFixed(1)} bar
          </p>
        </div>

        {/* 3-Way Material Class Selector: Polimer | Seramik | Kompozit */}
        <div
          className="flex items-center gap-1 p-0.5 bg-slate-100 border border-slate-200 rounded"
          role="tablist"
          aria-label="Membrane material class selection"
        >
          {CLASS_TABS.map((tab) => {
            const isSelected = selectedClass === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`material-class-${tab.id}`}
                onClick={() => handleSelectClass(tab.id)}
                className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  isSelected
                    ? 'bg-sky-700 text-white shadow-xs'
                    : 'text-slate-700 hover:text-slate-900 hover:bg-white/70'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4-Column Mechanical Stress & Manufacturability KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="text-[10.5px] font-medium text-slate-500">Peak von Mises Stress</div>
          <div
            data-testid="material-stress-vonmises"
            className="text-lg font-mono font-semibold tabular-nums text-slate-900 mt-0.5"
          >
            {active.operatingVonMisesMPa.toFixed(2)}{' '}
            <span className="text-[11px] font-normal text-slate-500">MPa</span>
          </div>
          <div className="text-[10.5px] font-mono tabular-nums text-slate-500">
            Limit {active.effectiveStrengthMPa.toFixed(1)} MPa · Kₜ={active.stressConcentrationKt}
          </div>
        </div>

        <div className="border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="text-[10.5px] font-medium text-slate-500">Burst Pressure &amp; SF</div>
          <div
            data-testid="material-stress-burst"
            className={`text-lg font-mono font-semibold tabular-nums mt-0.5 ${sfTone}`}
          >
            {active.burstPressureBar.toFixed(1)}{' '}
            <span className="text-[11px] font-normal text-slate-500">bar</span>
          </div>
          <div className="text-[10.5px] font-mono tabular-nums text-slate-500">
            SF {active.structuralSafetyFactor.toFixed(2)}× · K_Ic {active.fractureToughnessMPaSqrtM}
          </div>
        </div>

        <div className="border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="text-[10.5px] font-medium text-slate-500">Effective Modulus &amp; Compaction</div>
          <div
            data-testid="material-stress-modulus"
            className="text-lg font-mono font-semibold tabular-nums text-slate-900 mt-0.5"
          >
            {formatModulus(active.effectiveModulusMPa)}
          </div>
          <div className="text-[10.5px] font-mono tabular-nums text-slate-500">
            Compaction {active.compactionStrainPct.toFixed(3)}% · {active.backwashFatigueCyclesK.toFixed(0)}k BW
          </div>
        </div>

        <div className="border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="text-[10.5px] font-medium text-slate-500">Production Yield &amp; Thermal</div>
          <div
            data-testid="material-stress-yield"
            className="text-lg font-mono font-semibold tabular-nums text-slate-900 mt-0.5"
          >
            {active.estimatedYieldPct.toFixed(1)}%
          </div>
          <div className="text-[10.5px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
            Max {active.maxProcessTempC} °C · {active.relativeUnitCostIndex.toFixed(2)}× cost
          </div>
        </div>
      </div>

      {/* 2-Column Mechanical Load Envelope + Material-Specific DFM Gates */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left 6 Cols: Hydraulic Load Cases Stress Utilization Bars & Fabrication Route */}
        <div className="lg:col-span-6 space-y-3">
          <div className="border border-slate-200 p-3 space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 whitespace-nowrap">
                Hydraulic Load Envelope
              </span>
              <span className="text-[10.5px] font-mono text-slate-500 whitespace-nowrap">
                σ_allow = {active.effectiveStrengthMPa.toFixed(1)} MPa
              </span>
            </div>

            <div className="space-y-2">
              {active.stressEnvelope.map((pt) => {
                const barWidth = Math.min(100, Math.max(3, pt.utilizationPct));
                const barColor =
                  pt.utilizationPct >= 85
                    ? 'bg-rose-600'
                    : pt.utilizationPct >= 55
                      ? 'bg-amber-500'
                      : 'bg-emerald-600';
                const pctText =
                  pt.utilizationPct >= 85
                    ? 'text-rose-700 font-semibold'
                    : pt.utilizationPct >= 55
                      ? 'text-amber-700 font-medium'
                      : 'text-emerald-700 font-medium';
                return (
                  <div key={pt.loadLabel} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-700 font-medium">
                        {pt.loadLabel}{' '}
                        <span className="font-mono text-slate-400">({pt.pressureBar} bar)</span>
                      </span>
                      <span className={`font-mono tabular-nums ${pctText}`}>
                        {pt.vonMisesMPa.toFixed(2)} MPa · {pt.utilizationPct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 border border-slate-200 overflow-hidden rounded-xs">
                      <div
                        className={`h-full transition-all duration-200 ${barColor}`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="border border-slate-200 bg-slate-50/60 p-3 space-y-1.5 text-[11px] text-slate-600 leading-relaxed">
            <div>
              <strong className="text-slate-900">Manufacturing Process:</strong> {active.fabricationRoute}
            </div>
            <div>
              <strong className="text-slate-900">Chemical / CIP Resistance:</strong>{' '}
              <span className="font-mono text-slate-800">{active.chemicalWindow}</span>
            </div>
            <p className="pt-1 border-t border-slate-200 text-slate-700">
              {active.engineeringSummary}
            </p>
          </div>
        </div>

        {/* Right 6 Cols: 5 Material-Specific Manufacturability Gates */}
        <div className="lg:col-span-6 border border-slate-200 p-3">
          <div className="flex items-baseline justify-between border-b border-slate-200 pb-2 mb-2">
            <span className="text-xs font-semibold text-slate-800">
              {active.classLabel} Manufacturability (DFM) Criteria
            </span>
            <span className="text-[10.5px] font-mono text-slate-500">
              {active.gates.filter((g) => g.status === 'pass').length}/{active.gates.length} passed
            </span>
          </div>

          <div className="divide-y divide-slate-100 text-[11px]">
            {active.gates.map((gate) => (
              <div key={gate.id} className="py-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {gate.status === 'pass' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : gate.status === 'warn' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  )}
                  <span className="text-slate-700 truncate">{gate.label}</span>
                </div>
                <span className="font-mono tabular-nums text-right shrink-0 text-slate-800">
                  {gate.measured}{' '}
                  <span className="text-slate-400">({gate.target})</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom 3-Class Engineering Comparison Matrix (Polimer vs Seramik vs Kompozit) */}
      <div className="overflow-x-auto border-t border-slate-200 pt-3">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500 text-left">
              <th className="py-1.5 pl-2 pr-2 font-medium">Material Class</th>
              <th className="py-1.5 px-2 font-medium text-right">Manufacturability</th>
              <th className="py-1.5 px-2 font-medium text-right">Effective Modulus</th>
              <th className="py-1.5 px-2 font-medium text-right">Peak Stress</th>
              <th className="py-1.5 px-2 font-medium text-right">Burst</th>
              <th className="py-1.5 px-2 font-medium text-right">Safety (SF)</th>
              <th className="py-1.5 pl-2 pr-2 font-medium text-right">Yield</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
            {CLASS_TABS.map((tab) => {
              const row = suite.byClass[tab.id];
              const isSelected = selectedClass === tab.id;
              return (
                <tr
                  key={tab.id}
                  onClick={() => handleSelectClass(tab.id)}
                  className={`cursor-pointer transition-colors ${
                    isSelected ? 'bg-sky-50/70 font-semibold text-slate-900' : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <td className="py-1.5 pl-2 pr-2 font-sans">
                    <span className={isSelected ? 'text-sky-900 font-semibold' : 'text-slate-800'}>
                      {row.classLabel}
                    </span>
                    {tab.id === suite.defaultClass && (
                      <span className="ml-1.5 text-[10px] font-mono text-slate-400">
                        (active genome)
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 px-2 text-right">{row.manufacturabilityScore}/100</td>
                  <td className="py-1.5 px-2 text-right">{formatModulus(row.effectiveModulusMPa)}</td>
                  <td className="py-1.5 px-2 text-right">{row.operatingVonMisesMPa.toFixed(2)} MPa</td>
                  <td className="py-1.5 px-2 text-right">{row.burstPressureBar.toFixed(1)} bar</td>
                  <td
                    className={`py-1.5 px-2 text-right ${
                      row.mechanicalRisk === 'safe'
                        ? 'text-emerald-700'
                        : row.mechanicalRisk === 'caution'
                          ? 'text-amber-700'
                          : 'text-rose-700'
                    }`}
                  >
                    {row.structuralSafetyFactor.toFixed(2)}×
                  </td>
                  <td className="py-1.5 pl-2 pr-2 text-right">{row.estimatedYieldPct.toFixed(1)}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};
