import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Droplets,
  FastForward,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { computePlantSizing, MATERIAL_SPECS } from '../physics/lowFidelity';
import {
  computeCapacityScalingCurve,
  computeCoagulationEffect,
  computePlantEconomics,
  computePoreFatigueAnalysis,
  createPlantTwinState,
  DEFAULT_ECONOMICS_INPUTS,
  DEFAULT_PLANT_CONFIG,
  stepPlantTwin,
  triggerPlantBackwash,
  triggerPlantCip,
} from '../physics/plantTwin';
import type {
  CfdValidationResult,
  EvaluatedCandidate,
  FeedProfile,
  PlantEconomicsInputs,
  PlantTwinConfig,
  PlantTwinState,
  PolishingStageMode,
} from '../physics/types';
import { computeFinancialProjection, fatigueLifetimeYears } from '../physics/financialProjection';
import { CapacityScalingChart } from './CapacityScalingChart';
import { CapexOpexPanel } from './CapexOpexPanel';
import { FinancialProjectionCard } from './FinancialProjectionCard';
import { PoreFatigueCard } from './PoreFatigueCard';

interface PlantDigitalTwinViewProps {
  candidate: EvaluatedCandidate;
  feed: FeedProfile;
  cfdResult: CfdValidationResult | null;
}

const ARCH_LABELS = {
  surface_sieving: 'Surface Sieving (Backwashable)',
  balanced: 'Balanced Asymmetric',
  deep_tortuous: 'Deep Tortuous',
} as const;

const POLISH_LABELS: Record<PolishingStageMode, { short: string; title: string; pressure: string }> = {
  bypass: { short: 'Bypass (UF)', title: 'UF Only', pressure: '0 bar' },
  nf: { short: 'NF (8 bar)', title: 'Nanofiltration', pressure: '8.2 bar' },
  ro: { short: 'RO (18 bar)', title: 'Reverse Osmosis', pressure: '18.5 bar' },
};

export const PlantDigitalTwinView: React.FC<PlantDigitalTwinViewProps> = ({
  candidate,
  feed,
  cfdResult,
}) => {
  const [config, setConfig] = useState<PlantTwinConfig>(() => ({
    ...DEFAULT_PLANT_CONFIG,
    polishingStage: feed.id === 'heavy_metal' ? 'nf' : DEFAULT_PLANT_CONFIG.polishingStage,
  }));
  const configRef = useRef<PlantTwinConfig>(config);
  configRef.current = config;

  const [twinState, setTwinState] = useState<PlantTwinState>(() =>
    createPlantTwinState(candidate.genome, candidate.lowFi, feed, DEFAULT_PLANT_CONFIG, cfdResult)
  );
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [flowPhase, setFlowPhase] = useState<number>(0);
  const [econInputs, setEconInputs] = useState<PlantEconomicsInputs>(DEFAULT_ECONOMICS_INPUTS);

  // All 9 genes + material: manual slider edits keep the same genome id, so every gene must be tracked
  // (skin thickness, pore-size sigma and zeta potential were previously missing).
  const genomeSignature = JSON.stringify(candidate.genome);

  // Re-initialize twin cleanly when active lab membrane, feed scenario, or plant design capacity changes
  useEffect(() => {
    setIsRunning(false);
    setTwinState(
      createPlantTwinState(candidate.genome, candidate.lowFi, feed, configRef.current, cfdResult)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [genomeSignature, feed.id, config.designFlowM3Day]);

  // Live simulation loop when running
  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      setFlowPhase((p) => (p + 1) % 28);
      setTwinState((prev) =>
        stepPlantTwin(prev, 0.5, candidate.genome, candidate.lowFi, feed, configRef.current, cfdResult)
      );
    }, 650);
    return () => window.clearInterval(timer);
  }, [isRunning, candidate.genome, candidate.lowFi, feed, cfdResult]);

  // Helper to update operational tuning knobs and immediately reflect chemistry/hydraulics in SCADA
  const updateLiveConfig = (patch: Partial<PlantTwinConfig>) => {
    const nextConfig: PlantTwinConfig = { ...configRef.current, ...patch };
    configRef.current = nextConfig;
    setConfig(nextConfig);
    if (patch.designFlowM3Day === undefined) {
      setTwinState((prev) =>
        stepPlantTwin(prev, 0.1, candidate.genome, candidate.lowFi, feed, nextConfig, cfdResult)
      );
    }
  };

  const handleAdvance4h = () => {
    const activeCfg = configRef.current;
    setFlowPhase((p) => (p + 4) % 28);
    setTwinState((prev) => {
      let cur = prev;
      for (let i = 0; i < 4; i++) {
        cur = stepPlantTwin(cur, 1.0, candidate.genome, candidate.lowFi, feed, activeCfg, cfdResult);
      }
      return cur;
    });
  };

  const handleManualBackwash = () => {
    setTwinState((prev) =>
      triggerPlantBackwash(prev, candidate.genome, candidate.lowFi, feed, configRef.current, cfdResult)
    );
  };

  const handleManualCip = () => {
    setTwinState((prev) =>
      triggerPlantCip(prev, candidate.genome, candidate.lowFi, feed, configRef.current, cfdResult)
    );
  };

  const handleResetTwin = () => {
    setIsRunning(false);
    setTwinState(
      createPlantTwinState(candidate.genome, candidate.lowFi, feed, configRef.current, cfdResult)
    );
  };

  const sizing = useMemo(
    () => computePlantSizing(candidate.genome, candidate.lowFi, feed, config.designFlowM3Day),
    [candidate.genome, candidate.lowFi, feed, config.designFlowM3Day]
  );

  const coag = useMemo(
    () => computeCoagulationEffect(config.coagulantDoseMgL),
    [config.coagulantDoseMgL]
  );

  const mat = MATERIAL_SPECS[candidate.genome.material];

  const poreFatigue = useMemo(
    () =>
      computePoreFatigueAnalysis(
        candidate.genome,
        candidate.lowFi,
        feed,
        config,
        twinState,
        cfdResult
      ),
    [candidate.genome, candidate.lowFi, feed, config, twinState, cfdResult]
  );

  // Single source of truth for UF membrane service life: the Pore Fatigue (Palmgren-Miner) lifetime
  // drives CapEx/OpEx, NPV, capacity scaling AND the 1-year financial projection consistently.
  const linkedEconInputs = useMemo<PlantEconomicsInputs>(
    () => ({
      ...econInputs,
      membraneLifetimeYearsOverride: fatigueLifetimeYears(poreFatigue.expectedLifetimeDays),
    }),
    [econInputs, poreFatigue.expectedLifetimeDays]
  );

  const economics = useMemo(
    () =>
      computePlantEconomics(
        candidate.genome,
        candidate.lowFi,
        feed,
        config,
        twinState,
        linkedEconInputs
      ),
    [candidate.genome, candidate.lowFi, feed, config, twinState, linkedEconInputs]
  );

  const capacityScalingCurve = useMemo(
    () =>
      computeCapacityScalingCurve(
        candidate.genome,
        candidate.lowFi,
        feed,
        config,
        twinState,
        linkedEconInputs
      ),
    [candidate.genome, candidate.lowFi, feed, config, twinState, linkedEconInputs]
  );

  const financialProjection = useMemo(
    () =>
      computeFinancialProjection(
        candidate.genome,
        config,
        twinState,
        poreFatigue,
        economics,
        econInputs
      ),
    [candidate.genome, config, twinState, poreFatigue, economics, econInputs]
  );

  const handleExportReport = () => {
    const payload = {
      schemaVersion: 'hidrolab-digital-twin-v2.3',
      exportedAt: new Date().toISOString(),
      activeMembrane: {
        genome: candidate.genome,
        lowFidelity: candidate.lowFi,
        cfdValidation: cfdResult,
      },
      feedScenario: feed,
      plantConfig: config,
      plantSizing: sizing,
      poreFatigueAnalysis: poreFatigue,
      financialProjection,
      economicsInputs: econInputs,
      capexOpexAnalysis: economics,
      liveTelemetrySnapshot: {
        ...twinState,
        historyPoints: twinState.history.length,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hidrolab-plant-twin-${candidate.genome.id.toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // SCADA Trend Chart Geometry
  const trendChart = useMemo(() => {
    const pts = twinState.history;
    const width = 640;
    const height = 228;
    const padL = 44;
    const padR = 44;
    const padT = 18;
    const padB = 30;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const minH = pts.length > 0 ? pts[0].hour : 0;
    const maxH = pts.length > 1 ? Math.max(pts[pts.length - 1].hour, minH + 1) : minH + 1;
    const peakObservedTmp = Math.max(...pts.map((p) => p.avgTmpBar), feed.operatingTmpBar);
    const maxTmp = Math.min(mat.maxTmpBar, Math.max(peakObservedTmp * 1.8, 2.4));

    const xOf = (h: number) => padL + ((h - minH) / (maxH - minH)) * innerW;
    const yTmp = (tmp: number) => padT + innerH - (Math.min(tmp, maxTmp) / maxTmp) * innerH;
    const yPerm = (perm: number) => padT + innerH - (Math.min(Math.max(perm, 0), 100) / 100) * innerH;

    const tmpPath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.hour).toFixed(1)},${yTmp(p.avgTmpBar).toFixed(1)}`)
      .join(' ');
    const permPath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.hour).toFixed(1)},${yPerm(p.permeabilityPct).toFixed(1)}`)
      .join(' ');

    const events = pts
      .filter((p) => p.event)
      .map((p) => ({
        x: xOf(p.hour),
        hour: p.hour,
        event: p.event as 'backwash' | 'cip',
      }));

    return { width, height, padL, padR, padT, padB, innerW, innerH, minH, maxH, maxTmp, tmpPath, permPath, events };
  }, [twinState.history, mat.maxTmpBar]);

  const qualityStatus = twinState.reuseCompliant
    ? { label: 'Process Reuse Compliant', tone: 'text-emerald-700' }
    : twinState.dischargeCompliant
      ? { label: 'Discharge Limits Met', tone: 'text-sky-700' }
      : { label: 'Discharge Limit Exceeded', tone: 'text-rose-700' };

  const pipeDashOffset = -flowPhase * 2;
  const polishSpec = POLISH_LABELS[config.polishingStage];

  return (
    <div className="space-y-4">
      {/* Header & Operator Controls */}
      <section className="bg-white border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-base font-semibold text-slate-900">
            Industrial Treatment Plant — Live Digital Twin (SCADA)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
            Active Membrane: {candidate.genome.id} ({mat.shortLabel}) ·{' '}
            {ARCH_LABELS[candidate.lowFi.poreArchitectureClass]} · Backwash Recovery{' '}
            {candidate.lowFi.backwashRecoveryPct.toFixed(0)}% · Feed: {feed.name}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsRunning((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
              isRunning
                ? 'bg-slate-900 text-white hover:bg-slate-800'
                : 'bg-sky-700 text-white hover:bg-sky-800'
            }`}
          >
            {isRunning ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                Pause Twin
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                Start Twin
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleAdvance4h}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 transition-colors"
          >
            <FastForward className="w-3.5 h-3.5" />
            +4 Hours
          </button>

          <button
            type="button"
            onClick={handleManualBackwash}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-300 hover:bg-sky-100 rounded whitespace-nowrap shrink-0 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Backwash
          </button>

          <button
            type="button"
            onClick={handleManualCip}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded whitespace-nowrap shrink-0 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Start CIP
          </button>

          <button
            type="button"
            onClick={handleResetTwin}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>

          <button
            type="button"
            onClick={handleExportReport}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Report (.json)
          </button>
        </div>
      </section>

      {/* Active SCADA Process Alarms */}
      {twinState.activeAlarms.length > 0 && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 px-4 py-2.5 flex items-start gap-2.5 text-xs text-rose-900"
        >
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-semibold">Active Process Alarms ({twinState.activeAlarms.length})</div>
            {twinState.activeAlarms.map((alarm) => (
              <div key={alarm} className="font-mono text-[11px] tabular-nums">
                {alarm}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4-Column Live SCADA KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Net Permeate Production</div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="twin-flow"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              {twinState.currentFlowM3Day.toLocaleString('en-US')}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1.5">m³/day</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
            Recovery {twinState.netRecoveryPct.toFixed(1)}% · Hour{' '}
            <strong data-testid="twin-hours" className="text-slate-800">
              {twinState.simHours.toFixed(1)}
            </strong>{' '}
            s
          </div>
        </div>

        <div className="bg-white border border-slate-200 p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Average TMP & Permeability</div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="twin-tmp"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              {twinState.avgTmpBar.toFixed(2)}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1.5">bar</span>
            <span className="text-xs font-mono tabular-nums text-emerald-700 ml-auto font-medium">
              {twinState.avgPermeabilityPct.toFixed(1)}%
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
            Avg. Flux {twinState.avgFluxLmh.toFixed(1)} LMH · {twinState.backwashCount} BW ·{' '}
            {twinState.cipCount} CIP
          </div>
        </div>

        <div className="bg-white border border-slate-200 p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Effluent Quality (Discharge Limits)</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              data-testid="twin-metal"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              {twinState.finalMetalMgL.toFixed(2)}
            </span>
            <span className="text-xs font-mono text-slate-400">mg/L Metal</span>
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
            <span className="text-slate-500">COD {twinState.finalCodMgL} mg/L</span>
            <span className={`font-sans font-medium ${qualityStatus.tone}`}>
              {qualityStatus.label}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Instant Power & Daily OPEX</div>
          <div className="mt-1 flex items-baseline">
            <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
              {twinState.totalPowerKw.toFixed(1)}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1.5">kW</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
            {twinState.specificEnergyKwhM3.toFixed(2)} kWh/m³ · $
            {(twinState.dailyEnergyCostUsd + twinState.dailyChemicalCostUsd).toLocaleString('en-US')}
            /day
          </div>
        </div>
      </div>

      {/* Live Industrial P&ID Process Flowsheet */}
      <section className="bg-white border border-slate-200 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-200">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Live Industrial Process Flow Diagram (P&amp;ID)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              5-stage integrated treatment train: Coagulation → VFD Pump → Parallel UF Membrane Skids →{' '}
              {polishSpec.title} → Permeate Recovery
            </p>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-600 flex items-center gap-3">
            <span>Inlet Shock: {config.shockLoadFactor.toFixed(1)}×</span>
            <span className="text-slate-300">|</span>
            <span>Coagulant: {config.coagulantDoseMgL} mg/L</span>
            <span className="text-slate-300">|</span>
            <span>Polishing: {polishSpec.short}</span>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <svg
            viewBox="0 0 1120 306"
            className="w-full min-w-[820px] h-auto block select-none"
            role="img"
            aria-label="Industrial treatment plant live P&ID process diagram"
          >
            <defs>
              <marker
                id="arrow-sky"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#0369a1" />
              </marker>
              <marker
                id="arrow-emerald"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#047857" />
              </marker>
              <marker
                id="arrow-amber"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#b45309" />
              </marker>
            </defs>

            {/* Subtle instrumentation grid background */}
            <rect x="0" y="0" width="1120" height="306" fill="#f8fafc" stroke="#e2e8f0" />

            {/* Primary Process Pipes */}
            {/* U-101 -> U-102 */}
            <line
              x1="202"
              y1="115"
              x2="258"
              y2="115"
              stroke="#0369a1"
              strokeWidth="3"
              strokeDasharray="8 5"
              strokeDashoffset={pipeDashOffset}
              markerEnd="url(#arrow-sky)"
            />
            {/* U-102 -> U-103 */}
            <line
              x1="400"
              y1="115"
              x2="452"
              y2="115"
              stroke="#0369a1"
              strokeWidth="3"
              strokeDasharray="8 5"
              strokeDashoffset={pipeDashOffset}
              markerEnd="url(#arrow-sky)"
            />
            {/* U-103 -> U-104 */}
            <line
              x1="696"
              y1="115"
              x2="750"
              y2="115"
              stroke="#0369a1"
              strokeWidth="3"
              strokeDasharray="8 5"
              strokeDashoffset={pipeDashOffset}
              markerEnd="url(#arrow-sky)"
            />
            {/* U-104 -> U-105 */}
            <line
              x1="900"
              y1="115"
              x2="948"
              y2="115"
              stroke="#047857"
              strokeWidth="3"
              strokeDasharray="8 5"
              strokeDashoffset={pipeDashOffset}
              markerEnd="url(#arrow-emerald)"
            />

            {/* Backwash & CIP Return Loop (Bottom) */}
            <path
              d="M 1020 190 L 1020 258 L 575 258 L 575 204"
              fill="none"
              stroke="#b45309"
              strokeWidth="2"
              strokeDasharray="6 5"
              strokeDashoffset={pipeDashOffset}
              markerEnd="url(#arrow-amber)"
            />
            <text x="795" y="251" textAnchor="middle" fill="#92400e" fontSize="10" fontFamily="monospace">
              Backwash / CIP Line ({twinState.backwashCount} BW · {twinState.cipCount} CIP)
            </text>

            {/* Concentrate / Sludge Reject Line */}
            <path
              d="M 110 190 L 110 278 L 826 278 L 826 190"
              fill="none"
              stroke="#64748b"
              strokeWidth="1.5"
              strokeDasharray="4 4"
            />
            <text x="370" y="294" textAnchor="middle" fill="#475569" fontSize="10" fontFamily="monospace">
              Sludge Dewatering &amp; Concentrate Recycle Line (Recovery {twinState.netRecoveryPct.toFixed(1)}%)
            </text>

            {/* UNIT U-101: Equalization & Coagulation */}
            <g transform="translate(18, 34)">
              <rect width="184" height="156" rx="3" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
              <rect width="184" height="24" rx="2" fill="#0f172a" />
              <text x="10" y="16" fill="#f8fafc" fontSize="10.5" fontWeight="600" fontFamily="monospace">
                U-101 · COAGULATION
              </text>
              <text x="10" y="42" fill="#334155" fontSize="10.5" fontWeight="600">
                Raw Wastewater &amp; Flocculation
              </text>
              <text x="10" y="64" fill="#475569" fontSize="10.5" fontFamily="monospace">
                TSS: {twinState.inletTssMgL} mg/L
              </text>
              <text x="10" y="82" fill="#475569" fontSize="10.5" fontFamily="monospace">
                COD: {twinState.inletCodMgL} mg/L
              </text>
              <text x="10" y="100" fill="#475569" fontSize="10.5" fontFamily="monospace">
                Metal: {twinState.inletMetalMgL.toFixed(1)} mg/L
              </text>
              <line x1="10" y1="112" x2="174" y2="112" stroke="#e2e8f0" />
              <text x="10" y="129" fill="#0369a1" fontSize="10" fontFamily="monospace">
                PAC/FeCl3: {config.coagulantDoseMgL} mg/L
              </text>
              <text x="10" y="145" fill="#047857" fontSize="10" fontFamily="monospace">
                Metal Precipitation: {coag.metalPrecipPct.toFixed(0)}%
              </text>
            </g>

            {/* UNIT U-102: VFD Feed Pump */}
            <g transform="translate(262, 46)">
              <rect width="138" height="134" rx="3" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
              <rect width="138" height="24" rx="2" fill="#0369a1" />
              <text x="10" y="16" fill="#ffffff" fontSize="10.5" fontWeight="600" fontFamily="monospace">
                U-102 · VFD PUMP
              </text>
              {/* Centrifugal pump symbol */}
              <circle cx="69" cy="60" r="18" fill="#f0f9ff" stroke="#0369a1" strokeWidth="1.8" />
              <polygon points="62,51 81,60 62,69" fill="#0369a1" />
              <text x="69" y="96" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="600" fontFamily="monospace">
                TMP {twinState.avgTmpBar.toFixed(2)} bar
              </text>
              <text x="69" y="114" textAnchor="middle" fill="#475569" fontSize="10" fontFamily="monospace">
                {twinState.totalPowerKw.toFixed(1)} kW · {config.designFlowM3Day} m³/g
              </text>
            </g>

            {/* UNIT U-103: Parallel UF Membrane Skids */}
            <g transform="translate(456, 22)">
              <rect width="240" height="178" rx="3" fill="#ffffff" stroke="#0369a1" strokeWidth="1.8" />
              <rect width="240" height="26" rx="2" fill="#0c4a6e" />
              <text x="10" y="17" fill="#ffffff" fontSize="10.5" fontWeight="600" fontFamily="monospace">
                U-103 · UF SKIDS ({candidate.genome.id})
              </text>

              <text x="10" y="42" fill="#334155" fontSize="10" fontFamily="monospace">
                {twinState.totalModules} Modules · {twinState.totalAreaM2} m² · Flux {twinState.avgFluxLmh.toFixed(1)} LMH
              </text>

              {/* Live Individual Skid Bars */}
              {twinState.skids.map((skid, idx) => {
                const y = 52 + idx * 20;
                const barW = Math.round((skid.permeabilityPct / 100) * 116);
                const barColor =
                  skid.mode === 'cip'
                    ? '#d97706'
                    : skid.mode === 'backwash'
                      ? '#0284c7'
                      : skid.permeabilityPct < 60
                        ? '#e11d48'
                        : '#059669';
                const modeTag =
                  skid.mode === 'filtration' ? 'FILT' : skid.mode === 'backwash' ? 'BW' : 'CIP';

                return (
                  <g key={skid.id} transform={`translate(10, ${y})`}>
                    <text x="0" y="11" fill="#334155" fontSize="9.5" fontFamily="monospace">
                      S{idx + 1}
                    </text>
                    <rect x="22" y="2" width="116" height="11" rx="1.5" fill="#e2e8f0" />
                    <rect x="22" y="2" width={Math.max(4, barW)} height="11" rx="1.5" fill={barColor} />
                    <text x="145" y="11" fill="#0f172a" fontSize="9.5" fontFamily="monospace">
                      {skid.permeabilityPct.toFixed(0)}%
                    </text>
                    <text x="184" y="11" fill={barColor} fontSize="9.5" fontWeight="600" fontFamily="monospace">
                      {modeTag}
                    </text>
                  </g>
                );
              })}

              <text x="10" y="170" fill="#475569" fontSize="9.5" fontFamily="monospace">
                UF Outlet: TSS {twinState.ufEffluentTssMgL} · Metal {twinState.ufEffluentMetalMgL} mg/L
              </text>
            </g>

            {/* UNIT U-104: Optional NF / RO Ionic Polishing */}
            <g transform="translate(754, 40)">
              <rect
                width="146"
                height="148"
                rx="3"
                fill={config.polishingStage === 'bypass' ? '#f8fafc' : '#ffffff'}
                stroke={config.polishingStage === 'bypass' ? '#94a3b8' : '#0284c7'}
                strokeWidth="1.5"
                strokeDasharray={config.polishingStage === 'bypass' ? '5 4' : undefined}
              />
              <rect
                width="146"
                height="24"
                rx="2"
                fill={config.polishingStage === 'bypass' ? '#64748b' : '#075985'}
              />
              <text x="10" y="16" fill="#ffffff" fontSize="10.5" fontWeight="600" fontFamily="monospace">
                U-104 · POLISHING
              </text>
              <text x="10" y="46" fill="#0f172a" fontSize="11" fontWeight="600">
                {polishSpec.title}
              </text>
              <text x="10" y="66" fill="#475569" fontSize="10" fontFamily="monospace">
                Pressure: {polishSpec.pressure}
              </text>
              <text x="10" y="84" fill="#475569" fontSize="9.5" fontFamily="monospace">
                {config.polishingStage === 'bypass'
                  ? 'Ionic Removal: 0%'
                  : config.polishingStage === 'nf'
                    ? 'Metal 94% · TDS 58%'
                    : 'Metal 99.4% · TDS 97%'}
              </text>
              <line x1="10" y1="98" x2="136" y2="98" stroke="#e2e8f0" />
              <text x="10" y="116" fill="#0369a1" fontSize="10" fontFamily="monospace">
                Outlet TDS: {twinState.finalTdsMgL}
              </text>
              <text x="10" y="134" fill="#047857" fontSize="10" fontFamily="monospace">
                Outlet COD: {twinState.finalCodMgL} mg/L
              </text>
            </g>

            {/* UNIT U-105: Permeate & Reuse Tank */}
            <g transform="translate(952, 34)">
              <rect
                width="150"
                height="156"
                rx="3"
                fill="#ffffff"
                stroke={twinState.dischargeCompliant ? '#059669' : '#e11d48'}
                strokeWidth="1.8"
              />
              <rect
                width="150"
                height="24"
                rx="2"
                fill={twinState.dischargeCompliant ? '#065f46' : '#9f1239'}
              />
              <text x="10" y="16" fill="#ffffff" fontSize="10.5" fontWeight="600" fontFamily="monospace">
                U-105 · PERMEATE
              </text>
              <text x="10" y="45" fill="#0f172a" fontSize="11.5" fontWeight="700" fontFamily="monospace">
                {twinState.currentFlowM3Day.toLocaleString('en-US')} m³/day
              </text>
              <text x="10" y="66" fill="#334155" fontSize="10" fontFamily="monospace">
                TSS: {twinState.finalTssMgL.toFixed(1)} mg/L
              </text>
              <text x="10" y="84" fill="#334155" fontSize="10" fontFamily="monospace">
                COD: {twinState.finalCodMgL} mg/L
              </text>
              <text x="10" y="102" fill="#334155" fontSize="10" fontFamily="monospace">
                Metal: {twinState.finalMetalMgL.toFixed(2)} mg/L
              </text>
              <text x="10" y="120" fill="#334155" fontSize="10" fontFamily="monospace">
                TDS: {twinState.finalTdsMgL} mg/L
              </text>
              <text
                x="10"
                y="144"
                fill={twinState.reuseCompliant ? '#047857' : twinState.dischargeCompliant ? '#0369a1' : '#be123c'}
                fontSize="9.5"
                fontWeight="700"
              >
                {twinState.reuseCompliant
                  ? 'REUSE OK'
                  : twinState.dischargeCompliant
                    ? 'DISCHARGE OK'
                    : 'LIMIT EXCEEDED!'}
              </text>
            </g>
          </svg>
        </div>
      </section>

      {/* Operator Control Desk + Live SCADA Multi-Trend Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Operator Control Desk (5 cols) */}
        <section className="lg:col-span-5 bg-white border border-slate-200 p-4 space-y-4">
          <div className="flex items-baseline justify-between pb-2.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Operator Control Desk</h2>
            <span className="text-[11px] font-mono text-slate-500">SCADA Set Points</span>
          </div>

          <div className="space-y-3">
            {/* Design Flow */}
            <div>
              <div className="flex justify-between text-xs mb-1">
                <label htmlFor="twin-flow-slider" className="text-slate-600">
                  Plant Design Flow
                </label>
                <span className="font-mono tabular-nums font-medium text-slate-900">
                  {config.designFlowM3Day.toLocaleString('en-US')} m³/day
                </span>
              </div>
              <input
                id="twin-flow-slider"
                type="range"
                min={500}
                max={10000}
                step={250}
                value={config.designFlowM3Day}
                onChange={(e) => updateLiveConfig({ designFlowM3Day: Number(e.target.value) })}
                className="w-full h-1.5"
              />
            </div>

            {/* Coagulant Dose */}
            <div>
              <div className="flex justify-between text-xs mb-1">
                <label htmlFor="twin-coag-slider" className="text-slate-600">
                  Coagulant Dose (PAC / FeCl₃)
                </label>
                <span className="font-mono tabular-nums font-medium text-slate-900">
                  {config.coagulantDoseMgL} mg/L
                </span>
              </div>
              <input
                id="twin-coag-slider"
                type="range"
                min={0}
                max={120}
                step={5}
                value={config.coagulantDoseMgL}
                onChange={(e) => updateLiveConfig({ coagulantDoseMgL: Number(e.target.value) })}
                className="w-full h-1.5"
              />
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                Metal Precipitation {coag.metalPrecipPct.toFixed(0)}% · Fouling Multiplier{' '}
                {coag.flocFoulingReduction.toFixed(2)}×
              </div>
            </div>

            {/* Ionic Polishing Stage */}
            <div>
              <div className="text-xs text-slate-600 mb-1.5">Ionic Polishing Stage (U-104)</div>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-md">
                {(['bypass', 'nf', 'ro'] as PolishingStageMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => updateLiveConfig({ polishingStage: mode })}
                    className={`px-2 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                      config.polishingStage === mode
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {POLISH_LABELS[mode].short}
                  </button>
                ))}
              </div>
            </div>

            {/* Shock Load Factor */}
            <div>
              <div className="text-xs text-slate-600 mb-1.5">Inlet Pollution Shock (Load Factor)</div>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-md">
                {[
                  { val: 1.0, label: '1.0× Normal' },
                  { val: 1.5, label: '1.5× Peak' },
                  { val: 2.2, label: '2.2× Heavy Shock' },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => updateLiveConfig({ shockLoadFactor: opt.val })}
                    className={`px-2 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                      Math.abs(config.shockLoadFactor - opt.val) < 0.05
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Backwash Interval */}
            <div>
              <div className="flex justify-between text-xs mb-1">
                <label htmlFor="twin-bw-slider" className="text-slate-600">
                  Automatic Backwash Interval
                </label>
                <span className="font-mono tabular-nums font-medium text-slate-900">
                  Every {config.backwashIntervalHours} h
                </span>
              </div>
              <input
                id="twin-bw-slider"
                type="range"
                min={2}
                max={8}
                step={1}
                value={config.backwashIntervalHours}
                onChange={(e) =>
                  updateLiveConfig({ backwashIntervalHours: Number(e.target.value) })
                }
                className="w-full h-1.5"
              />
            </div>
          </div>

          {/* Compact Live UF Skid Telemetry Table */}
          <div className="pt-2 border-t border-slate-200">
            <div className="text-xs font-semibold text-slate-800 mb-2">
              Parallel UF Skid Telemetry ({twinState.skids.length} Skids)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-1 font-medium">Skid</th>
                    <th className="py-1 font-medium">Status</th>
                    <th className="py-1 font-medium text-right">TMP</th>
                    <th className="py-1 font-medium text-right">Flux</th>
                    <th className="py-1 font-medium text-right">Permeability</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {twinState.skids.map((s) => (
                    <tr key={s.id}>
                      <td className="py-1.5 text-slate-800 font-medium">{s.id}</td>
                      <td className="py-1.5 font-sans">
                        {s.mode === 'filtration'
                          ? 'Filtration'
                          : s.mode === 'backwash'
                            ? 'Backwash'
                            : 'CIP'}
                      </td>
                      <td className="py-1.5 text-right text-slate-700">{s.tmpBar.toFixed(2)} bar</td>
                      <td className="py-1.5 text-right text-slate-700">{s.fluxLmh.toFixed(1)}</td>
                      <td
                        className={`py-1.5 text-right font-semibold ${
                          s.permeabilityPct < 60 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {s.permeabilityPct.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Live SCADA Multi-Trend Chart (7 cols) */}
        <section className="lg:col-span-7 bg-white border border-slate-200 p-4 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 border-b border-slate-200">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  SCADA Time Series — TMP (bar) &amp; Membrane Permeability (%)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Fouling build-up, stepwise backwash (BW) recovery and chemical CIP cycles
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-mono">
                <span className="text-sky-700 font-medium">━ TMP (bar)</span>
                <span className="text-emerald-700 font-medium">━ Permeability (%)</span>
                <span className="text-amber-700">┆ BW</span>
                <span className="text-rose-700">│ CIP</span>
              </div>
            </div>

            <div className="mt-3">
              <svg
                viewBox={`0 0 ${trendChart.width} ${trendChart.height}`}
                className="w-full h-auto block"
                role="img"
                aria-label="Live SCADA trend chart of TMP and membrane permeability"
              >
                {/* Horizontal gridlines */}
                {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                  const y = trendChart.padT + trendChart.innerH * (1 - frac);
                  const tmpVal = (trendChart.maxTmp * frac).toFixed(1);
                  const permVal = Math.round(100 * frac);
                  return (
                    <g key={frac}>
                      <line
                        x1={trendChart.padL}
                        y1={y}
                        x2={trendChart.padL + trendChart.innerW}
                        y2={y}
                        stroke="#e2e8f0"
                        strokeWidth="1"
                      />
                      <text
                        x={trendChart.padL - 6}
                        y={y + 3.5}
                        textAnchor="end"
                        fill="#0369a1"
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        {tmpVal}
                      </text>
                      <text
                        x={trendChart.padL + trendChart.innerW + 6}
                        y={y + 3.5}
                        textAnchor="start"
                        fill="#047857"
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        {permVal}%
                      </text>
                    </g>
                  );
                })}

                {/* Backwash & CIP Event Markers */}
                {trendChart.events.map((ev, idx) => {
                  const nearRight = ev.x > trendChart.padL + trendChart.innerW - 26;
                  return (
                    <g key={`${ev.hour}-${idx}`}>
                      <line
                        x1={ev.x}
                        y1={trendChart.padT}
                        x2={ev.x}
                        y2={trendChart.padT + trendChart.innerH}
                        stroke={ev.event === 'cip' ? '#e11d48' : '#d97706'}
                        strokeWidth={ev.event === 'cip' ? 1.5 : 1}
                        strokeDasharray={ev.event === 'cip' ? undefined : '3 3'}
                        opacity={0.75}
                      />
                      <text
                        x={nearRight ? ev.x - 3 : ev.x + 3}
                        y={trendChart.padT + 10}
                        textAnchor={nearRight ? 'end' : 'start'}
                        fill={ev.event === 'cip' ? '#be123c' : '#b45309'}
                        fontSize="9"
                        fontFamily="monospace"
                      >
                        {ev.event === 'cip' ? 'CIP' : 'BW'}
                      </text>
                    </g>
                  );
                })}

                {/* Permeability Curve */}
                <path
                  d={trendChart.permPath}
                  fill="none"
                  stroke="#059669"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />

                {/* TMP Curve */}
                <path
                  d={trendChart.tmpPath}
                  fill="none"
                  stroke="#0284c7"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />

                {/* X-Axis Hour Labels */}
                <text
                  x={trendChart.padL}
                  y={trendChart.height - 8}
                  fill="#64748b"
                  fontSize="10"
                  fontFamily="monospace"
                >
                  {trendChart.minH.toFixed(0)} s
                </text>
                <text
                  x={trendChart.padL + trendChart.innerW / 2}
                  y={trendChart.height - 8}
                  textAnchor="middle"
                  fill="#64748b"
                  fontSize="10"
                  fontFamily="monospace"
                >
                  Operating Time (hours)
                </text>
                <text
                  x={trendChart.padL + trendChart.innerW}
                  y={trendChart.height - 8}
                  textAnchor="end"
                  fill="#64748b"
                  fontSize="10"
                  fontFamily="monospace"
                >
                  {trendChart.maxH.toFixed(1)} s
                </text>
              </svg>
            </div>
          </div>

          {/* Pore Architecture Impact Callout Strip */}
          <div className="mt-4 pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="bg-slate-50 border border-slate-200 px-3 py-2">
              <div className="text-[10px] text-slate-500">Pore Architecture</div>
              <div className="font-medium text-slate-900 mt-0.5">
                {ARCH_LABELS[candidate.lowFi.poreArchitectureClass]}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 px-3 py-2">
              <div className="text-[10px] text-slate-500">Hydraulic Backwash Efficiency</div>
              <div className="font-mono tabular-nums font-semibold text-emerald-700 mt-0.5">
                {candidate.lowFi.backwashRecoveryPct.toFixed(1)}%
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 px-3 py-2">
              <div className="text-[10px] text-slate-500">Internal Pore Clogging Risk</div>
              <div
                className={`font-mono tabular-nums font-semibold mt-0.5 ${
                  candidate.lowFi.internalPluggingRiskPct > 35
                    ? 'text-rose-700'
                    : candidate.lowFi.internalPluggingRiskPct > 22
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                }`}
              >
                {candidate.lowFi.internalPluggingRiskPct.toFixed(1)}%
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Membrane Pore Fatigue & Expected Service Life Analysis Card */}
      <PoreFatigueCard
        analysis={poreFatigue}
        genome={candidate.genome}
        materialLabel={mat.shortLabel}
        feed={feed}
        activeShockLoadFactor={config.shockLoadFactor}
        cfdGuided={cfdResult !== null}
        onShockLoadChange={(nextShock) => updateLiveConfig({ shockLoadFactor: nextShock })}
      />

      {/* 1-Year OPEX & Estimated ROI Financial Projection Card (Membrane Lifetime + Energy Coupled) */}
      <FinancialProjectionCard
        projection={financialProjection}
        inputs={econInputs}
        materialLabel={mat.shortLabel}
        designFlowM3Day={config.designFlowM3Day}
        activeShockLoadFactor={config.shockLoadFactor}
        onInputsChange={(patch) => setEconInputs((prev) => ({ ...prev, ...patch }))}
        onShockLoadChange={(nextShock) => updateLiveConfig({ shockLoadFactor: nextShock })}
      />

      {/* Stage-by-Stage Water Quality Mass Balance */}
      <section className="bg-white border border-slate-200 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">
            Stage-by-Stage Water Quality Mass Balance (mg/L)
          </h2>
          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500">
            <Droplets className="w-3.5 h-3.5 text-sky-700" />
            Discharge &amp; Process Reuse Check
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 text-left">
                <th className="py-2 font-medium">Contaminant Parameter</th>
                <th className="py-2 font-medium text-right">Raw Inlet</th>
                <th className="py-2 font-medium text-right">UF Outlet</th>
                <th className="py-2 font-medium text-right">Final Permeate</th>
                <th className="py-2 font-medium text-right">Discharge / Reuse</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              <tr>
                <td className="py-2 font-sans font-medium text-slate-800">
                  Total Suspended Solids (TSS)
                </td>
                <td className="py-2 text-right text-slate-600">{twinState.inletTssMgL}</td>
                <td className="py-2 text-right text-slate-700">{twinState.ufEffluentTssMgL}</td>
                <td
                  className={`py-2 text-right font-semibold ${
                    twinState.finalTssMgL <= 30 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {twinState.finalTssMgL.toFixed(1)}
                </td>
                <td className="py-2 text-right text-slate-500">≤ 30 / ≤ 5</td>
              </tr>
              <tr>
                <td className="py-2 font-sans font-medium text-slate-800">
                  Chemical Oxygen Demand (COD)
                </td>
                <td className="py-2 text-right text-slate-600">{twinState.inletCodMgL}</td>
                <td className="py-2 text-right text-slate-700">{twinState.ufEffluentCodMgL}</td>
                <td
                  className={`py-2 text-right font-semibold ${
                    twinState.finalCodMgL <= 160 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {twinState.finalCodMgL}
                </td>
                <td className="py-2 text-right text-slate-500">≤ 160 / ≤ 50</td>
              </tr>
              <tr>
                <td className="py-2 font-sans font-medium text-slate-800">
                  Dissolved Heavy Metals (Cr/Ni/Zn)
                </td>
                <td className="py-2 text-right text-slate-600">
                  {twinState.inletMetalMgL.toFixed(1)}
                </td>
                <td className="py-2 text-right text-slate-700">
                  {twinState.ufEffluentMetalMgL.toFixed(2)}
                </td>
                <td
                  className={`py-2 text-right font-semibold ${
                    twinState.finalMetalMgL <= 2.0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {twinState.finalMetalMgL.toFixed(2)}
                </td>
                <td className="py-2 text-right text-slate-500">≤ 2.0 / ≤ 0.25</td>
              </tr>
              <tr>
                <td className="py-2 font-sans font-medium text-slate-800">
                  Total Dissolved Solids (TDS)
                </td>
                <td className="py-2 text-right text-slate-600">{twinState.inletTdsMgL}</td>
                <td className="py-2 text-right text-slate-700">{twinState.inletTdsMgL}</td>
                <td
                  className={`py-2 text-right font-semibold ${
                    twinState.finalTdsMgL <= 600 ? 'text-emerald-700' : 'text-slate-800'
                  }`}
                >
                  {twinState.finalTdsMgL}
                </td>
                <td className="py-2 text-right text-slate-500">— / ≤ 600</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Interactive Daily Capacity Slider & Non-Linear CapEx / OpEx Scaling Curve */}
      <CapacityScalingChart
        curve={capacityScalingCurve}
        capacityM3Day={config.designFlowM3Day}
        onCapacityChange={(nextCap) => updateLiveConfig({ designFlowM3Day: nextCap })}
      />

      {/* CapEx / OpEx, Module Sizing, Energy Projection & Amortization Panel */}
      <CapexOpexPanel
        economics={economics}
        inputs={econInputs}
        onInputsChange={(patch) => setEconInputs((prev) => ({ ...prev, ...patch }))}
        polishingStage={config.polishingStage}
        membraneId={candidate.genome.id}
        materialLabel={mat.shortLabel}
        flux24hLmh={candidate.lowFi.flux24hLmh}
        cipIntervalDays={sizing.cipIntervalDays}
        cfdDeltaPct={cfdResult?.fluxDeltaPct ?? null}
        dischargeCompliant={twinState.dischargeCompliant}
        reuseCompliant={twinState.reuseCompliant}
      />
    </div>
  );
};
