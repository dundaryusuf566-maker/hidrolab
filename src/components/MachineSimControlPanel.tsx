import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  FastForward,
  Gauge,
  Layers,
  RotateCcw,
  ShieldAlert,
  Sliders,
} from 'lucide-react';
import { MATERIAL_SPECS } from '../physics/lowFidelity';
import type { PlcControlState, PlcComputedTelemetry } from '../physics/machinePlc';
import {
  MACHINE_FAULT_CATALOG,
  type MachineFaultType,
  type MachineSimParams,
  type MachineSimState,
  type MachineTimeScale,
} from '../physics/machineSim';
import type {
  FeedProfile,
  LowFidelityResult,
  MembraneGenome,
} from '../physics/types';

interface MachineSimControlPanelProps {
  genome: MembraneGenome;
  lowFi: LowFidelityResult;
  feed: FeedProfile;
  isChampion: boolean;
  championId: string;
  plcState: PlcControlState;
  telemetry: PlcComputedTelemetry;
  simParams: MachineSimParams;
  simState: MachineSimState;
  onSimParamsChange: (patch: Partial<MachineSimParams>) => void;
  onVfdFreqChange: (hz: number) => void;
  onStepForward30Min: () => void;
  onResetSim: () => void;
  onInjectFault: (fault: MachineFaultType) => void;
  onManualGenomeChange: (patch: Partial<MembraneGenome>) => void;
  onSelectChampion: () => void;
}

const MATERIALS: Array<{ id: MembraneGenome['material']; label: string }> = Object.values(
  MATERIAL_SPECS
).map((m) => ({ id: m.id, label: m.family === 'ceramic' ? `Seramik ${m.shortLabel}` : m.shortLabel }));

const TIME_SCALES: Array<{ value: MachineTimeScale; label: string }> = [
  { value: 1, label: '1×' },
  { value: 10, label: '10×' },
  { value: 60, label: '60×' },
];

function formatSimTime(minutes: number): string {
  const totalMin = Math.max(0, Math.round(minutes));
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs === 0) return `${mins} dk`;
  return `${hrs} sa ${String(mins).padStart(2, '0')} dk`;
}

export const MachineSimControlPanel: React.FC<MachineSimControlPanelProps> = ({
  genome,
  lowFi,
  feed,
  isChampion,
  championId,
  plcState,
  telemetry,
  simParams,
  simState,
  onSimParamsChange,
  onVfdFreqChange,
  onStepForward30Min,
  onResetSim,
  onInjectFault,
  onManualGenomeChange,
  onSelectChampion,
}) => {
  const [activeTab, setActiveTab] = useState<'process' | 'membrane' | 'faults'>('process');
  const matSpec = MATERIAL_SPECS[genome.material];
  const activeFaultSpec =
    MACHINE_FAULT_CATALOG.find((f) => f.id === simParams.activeFault) ?? MACHINE_FAULT_CATALOG[0];

  // Compact Dual-Axis Live Sensor Chart Geometry tailored for side-by-side cockpit
  const chartW = 480;
  const chartH = 186;
  const padL = 38;
  const padR = 40;
  const padT = 22;
  const padB = 26;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const pts = simState.history.length > 0 ? simState.history : [];
  const minT = pts.length > 0 ? pts[0].min : 0;
  const maxT = pts.length > 1 ? Math.max(pts[pts.length - 1].min, minT + 10) : minT + 20;
  const maxTmpAxis = Math.max(
    4.5,
    Math.ceil((Math.max(simParams.autoBackwashTmpBar, simState.effectiveTmpBar) + 0.6) * 2) / 2
  );

  const mapX = (t: number) =>
    padL + ((t - minT) / Math.max(maxT - minT, 1)) * plotW;
  const mapTmpY = (bar: number) =>
    padT + plotH - (Math.min(Math.max(bar, 0), maxTmpAxis) / maxTmpAxis) * plotH;
  const mapPctY = (pct: number) =>
    padT + plotH - (Math.min(Math.max(pct, 0), 100) / 100) * plotH;

  const tmpPath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${mapX(p.min).toFixed(1)},${mapTmpY(p.tmpBar).toFixed(1)}`)
    .join(' ');
  const permPath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${mapX(p.min).toFixed(1)},${mapPctY(p.permeabilityPct).toFixed(1)}`)
    .join(' ');
  const foulPath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${mapX(p.min).toFixed(1)},${mapPctY(p.foulingIndexPct).toFixed(1)}`)
    .join(' ');

  const bwThresholdY = mapTmpY(simParams.autoBackwashTmpBar);
  const eventPoints = pts.filter((p) => p.event);
  const lastPt = pts[pts.length - 1];

  const specEnergyLive =
    simState.cumulativePermeateM3 > 0.05
      ? simState.cumulativeEnergyKwh / simState.cumulativePermeateM3
      : lowFi.specificEnergyKwhM3;

  return (
    <div
      className="bg-white border border-slate-200 flex flex-col"
      data-testid="machine-sim-panel"
    >
      {/* Cockpit Header & Live Clock / Time-Acceleration Controls */}
      <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50/80 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-sky-700 shrink-0" />
            <h2 className="text-xs font-semibold text-slate-900">
              Canlı Makine Simülasyonu &amp; Parametreler
            </h2>
          </div>
          <span
            data-testid="machine-sim-clock"
            className="text-[11px] font-mono font-semibold tabular-nums text-sky-800"
          >
            {formatSimTime(simState.simMinutes)}
            {simParams.autoCycleEnabled && simState.activeAutoMode !== 'filtration' && (
              <span className="ml-1.5 text-amber-700">
                [{simState.activeAutoMode === 'backwash' ? 'Oto-BW' : 'Oto-CIP'}:{' '}
                {simState.phaseRemainingMin.toFixed(1)} dk]
              </span>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-0.5 bg-slate-200/80 rounded">
            {TIME_SCALES.map((s) => (
              <button
                key={s.value}
                type="button"
                data-testid={`machine-sim-speed-${s.value}`}
                onClick={() => onSimParamsChange({ timeScale: s.value })}
                className={`px-2 py-0.5 text-[11px] font-mono font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  simParams.timeScale === s.value
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="machine-sim-step30"
              onClick={onStepForward30Min}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-sky-700 hover:bg-sky-800 rounded whitespace-nowrap shrink-0 transition-colors"
            >
              <FastForward className="w-3 h-3" />
              +30 dk İlerle
            </button>

            <button
              type="button"
              data-testid="machine-sim-reset"
              onClick={onResetSim}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              Sıfırla
            </button>
          </div>
        </div>
      </div>

      {/* Live 4-Metric Production & Effluent Readout Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 gap-px bg-slate-200 border-b border-slate-200">
        <div className="bg-white px-3 py-2">
          <div className="text-[10px] font-medium text-slate-500">Arıtılan Toplam Su</div>
          <div
            data-testid="sim-cum-water"
            className="text-sm font-mono font-semibold tabular-nums text-slate-900"
          >
            {simState.cumulativePermeateM3.toFixed(1)}{' '}
            <span className="text-[10px] font-normal text-slate-500">m³</span>
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-500">
            {simState.cumulativeEnergyKwh.toFixed(1)} kWh · {specEnergyLive.toFixed(2)} kWh/m³
          </div>
        </div>

        <div className="bg-white px-3 py-2">
          <div className="text-[10px] font-medium text-slate-500">Geçirgenlik / Tıkanma</div>
          <div
            data-testid="sim-permeability"
            className={`text-sm font-mono font-semibold tabular-nums ${
              simState.permeabilityPct < 60
                ? 'text-rose-700'
                : simState.permeabilityPct < 78
                  ? 'text-amber-700'
                  : 'text-emerald-700'
            }`}
          >
            %{simState.permeabilityPct.toFixed(1)}
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-500">
            Kek &amp; Tıkanma: %{simState.foulingIndexPct.toFixed(0)}
          </div>
        </div>

        <div className="bg-white px-3 py-2">
          <div className="text-[10px] font-medium text-slate-500">Çıkış Suyu Kalitesi</div>
          <div
            data-testid="sim-effluent-quality"
            className={`text-sm font-mono font-semibold tabular-nums ${
              simState.effluentTurbidityNtu >= 1.5 ? 'text-rose-700' : 'text-slate-900'
            }`}
          >
            {simState.effluentTssMgL.toFixed(1)}{' '}
            <span className="text-[10px] font-normal text-slate-500">mg/L TSS</span>
            <span className="text-[10px] font-normal text-slate-400"> · </span>
            <span data-testid="sim-turbidity-ntu" className="text-xs">
              {simState.effluentTurbidityNtu.toFixed(2)} NTU
            </span>
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
            KOİ {simState.effluentCodMgL} mg/L · R %{simState.effectiveRejectionPct.toFixed(1)}
          </div>
        </div>

        <div className="bg-white px-3 py-2">
          <div className="text-[10px] font-medium text-slate-500">CIP Tankı &amp; Çevrimler</div>
          <div
            data-testid="sim-cip-cycles"
            className="text-sm font-mono font-semibold tabular-nums text-slate-900"
          >
            %{simState.cipTankLevelPct.toFixed(0)}{' '}
            <span className="text-[10px] font-normal text-slate-500">650 L</span>
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-500">
            BW: {simState.backwashCount} · CIP: {simState.cipCount}
          </div>
        </div>
      </div>

      {/* Live Multi-Curve Sensor Chart */}
      <div className="px-3.5 pt-2.5 pb-2 border-b border-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1.5">
          <div className="flex items-center gap-1">
            <Gauge className="w-3.5 h-3.5 text-slate-500" />
            <span className="text-[11px] font-semibold text-slate-800">
              Canlı Sensör Eğrileri
            </span>
          </div>
          <div className="flex items-center gap-2.5 text-[10px] font-mono">
            <span className="text-sky-700 font-medium">━ TMP</span>
            <span className="text-emerald-700 font-medium">━ Geçirgenlik</span>
            <span className="text-amber-600 font-medium">┄ Tıkanma</span>
          </div>
        </div>

        <div className="border border-slate-200 bg-slate-50/50 p-1">
          <svg
            data-testid="machine-sim-chart"
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="w-full h-auto block"
            role="img"
            aria-label="Canlı Makine TMP, Geçirgenlik ve Membran Tıkanma Grafiği"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const y = padT + plotH * (1 - f);
              const tmpVal = (maxTmpAxis * f).toFixed(1);
              const pctVal = Math.round(100 * f);
              return (
                <g key={f}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={padL + plotW}
                    y2={y}
                    stroke="#e2e8f0"
                    strokeWidth={1}
                  />
                  <text
                    x={padL - 5}
                    y={y + 3}
                    textAnchor="end"
                    className="fill-sky-700 text-[9px] font-mono"
                  >
                    {tmpVal}
                  </text>
                  <text
                    x={padL + plotW + 5}
                    y={y + 3}
                    textAnchor="start"
                    className="fill-emerald-700 text-[9px] font-mono"
                  >
                    {pctVal}%
                  </text>
                </g>
              );
            })}

            <text
              x={padL - 5}
              y={10}
              textAnchor="end"
              className="fill-sky-800 text-[8.5px] font-mono font-semibold"
            >
              bar
            </text>
            <text
              x={padL + plotW + 5}
              y={10}
              textAnchor="start"
              className="fill-emerald-800 text-[8.5px] font-mono font-semibold"
            >
              %
            </text>

            {/* Auto-BW TMP Threshold */}
            <line
              x1={padL}
              y1={bwThresholdY}
              x2={padL + plotW}
              y2={bwThresholdY}
              stroke="#0284c7"
              strokeWidth={1}
              strokeDasharray="4 3"
              opacity={0.75}
            />
            <text
              x={padL + 4}
              y={Math.max(padT + 10, bwThresholdY - 4)}
              className="fill-sky-700 text-[8.5px] font-mono"
            >
              Oto-BW ({simParams.autoBackwashTmpBar.toFixed(1)} bar)
            </text>

            {/* BW / CIP Event Vertical Markers */}
            {eventPoints.map((ev, idx) => {
              const ex = mapX(ev.min);
              const isCip = ev.event === 'cip';
              return (
                <g key={`${ev.min}-${idx}`}>
                  <line
                    x1={ex}
                    y1={padT}
                    x2={ex}
                    y2={padT + plotH}
                    stroke={isCip ? '#d97706' : '#0284c7'}
                    strokeWidth={1.2}
                    strokeDasharray="2 2"
                  />
                  <text
                    x={ex + 3}
                    y={padT + 10}
                    className={`text-[8px] font-mono font-semibold ${
                      isCip ? 'fill-amber-700' : 'fill-sky-700'
                    }`}
                  >
                    {isCip ? 'CIP' : 'BW'}
                  </text>
                </g>
              );
            })}

            {foulPath && (
              <path
                d={foulPath}
                fill="none"
                stroke="#d97706"
                strokeWidth={1.6}
                strokeDasharray="4 3"
              />
            )}
            {permPath && (
              <path
                d={permPath}
                fill="none"
                stroke="#047857"
                strokeWidth={2}
              />
            )}
            {tmpPath && (
              <path
                d={tmpPath}
                fill="none"
                stroke="#0369a1"
                strokeWidth={2.2}
              />
            )}

            {lastPt && (
              <>
                <circle
                  cx={mapX(lastPt.min)}
                  cy={mapTmpY(lastPt.tmpBar)}
                  r={3}
                  fill="#0369a1"
                />
                <circle
                  cx={mapX(lastPt.min)}
                  cy={mapPctY(lastPt.permeabilityPct)}
                  r={2.8}
                  fill="#047857"
                />
              </>
            )}

            {[0, 0.5, 1].map((frac) => {
              const tVal = minT + (maxT - minT) * frac;
              const x = padL + plotW * frac;
              return (
                <text
                  key={frac}
                  x={x}
                  y={chartH - 7}
                  textAnchor={frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}
                  className="fill-slate-500 text-[9px] font-mono"
                >
                  {formatSimTime(tVal)}
                </text>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Tabbed In-Machine Parameter Interface */}
      <div className="p-3.5 space-y-2.5">
        <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-100 border border-slate-200 rounded">
          <button
            type="button"
            data-testid="sim-tab-process"
            onClick={() => setActiveTab('process')}
            className={`inline-flex items-center justify-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded whitespace-nowrap transition-colors ${
              activeTab === 'process'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Sliders className="w-3 h-3 shrink-0" />
            Proses
          </button>
          <button
            type="button"
            data-testid="sim-tab-membrane"
            onClick={() => setActiveTab('membrane')}
            className={`inline-flex items-center justify-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded whitespace-nowrap transition-colors ${
              activeTab === 'membrane'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3 h-3 shrink-0" />
            Membran
          </button>
          <button
            type="button"
            data-testid="sim-tab-faults"
            onClick={() => setActiveTab('faults')}
            className={`inline-flex items-center justify-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded whitespace-nowrap transition-colors ${
              activeTab === 'faults'
                ? 'bg-white text-slate-900 shadow-xs'
                : simParams.activeFault !== 'none'
                  ? 'text-rose-700 font-semibold hover:text-rose-900'
                  : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ShieldAlert className="w-3 h-3 shrink-0" />
            Arıza Testi{simParams.activeFault !== 'none' ? ' !' : ''}
          </button>
        </div>

        {activeTab === 'process' ? (
          <div className="space-y-2" data-testid="sim-process-controls">
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-medium text-slate-800">
                Otomatik PLC Çevrimi (BW / CIP)
              </div>
              <button
                type="button"
                data-testid="sim-auto-cycle-toggle"
                onClick={() =>
                  onSimParamsChange({ autoCycleEnabled: !simParams.autoCycleEnabled })
                }
                className={`px-2 py-0.5 text-[10.5px] font-mono font-semibold border rounded whitespace-nowrap shrink-0 transition-colors ${
                  simParams.autoCycleEnabled
                    ? 'bg-emerald-700 border-emerald-700 text-white'
                    : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {simParams.autoCycleEnabled ? 'AKTİF' : 'MANUEL'}
              </button>
            </div>

            <label className="block">
              <div className="flex items-baseline justify-between text-[11px] mb-0.5">
                <span className="font-medium text-slate-700">VFD Pompa Frekansı</span>
                <span className="font-mono tabular-nums text-slate-900 font-semibold">
                  {plcState.vfdFreqHz.toFixed(1)} Hz · {telemetry.pumpRpm} RPM
                </span>
              </div>
              <input
                type="range"
                min={25}
                max={50}
                step={0.5}
                value={plcState.vfdFreqHz}
                onChange={(e) => onVfdFreqChange(Number(e.target.value))}
                className="w-full accent-sky-700 h-1.5"
              />
            </label>

            <label className="block">
              <div className="flex items-baseline justify-between text-[11px] mb-0.5">
                <span className="font-medium text-slate-700">Besleme Suyu Sıcaklığı</span>
                <span className="font-mono tabular-nums text-slate-900 font-semibold">
                  {simParams.feedTempC.toFixed(0)} °C · μ={simState.viscosityMPaS.toFixed(2)} mPa·s
                </span>
              </div>
              <input
                data-testid="sim-temp-slider"
                type="range"
                min={10}
                max={45}
                step={1}
                value={simParams.feedTempC}
                onChange={(e) => onSimParamsChange({ feedTempC: Number(e.target.value) })}
                className="w-full accent-sky-700 h-1.5"
              />
            </label>

            <label className="block">
              <div className="flex items-baseline justify-between text-[11px] mb-0.5">
                <span className="font-medium text-slate-700">Giriş Kirlilik Yükü</span>
                <span className="font-mono tabular-nums text-slate-900 font-semibold">
                  {simParams.pollutionLoadFactor.toFixed(2)}× · TSS {simState.inletTssMgL} mg/L
                </span>
              </div>
              <input
                data-testid="sim-load-slider"
                type="range"
                min={0.5}
                max={2.5}
                step={0.1}
                value={simParams.pollutionLoadFactor}
                onChange={(e) =>
                  onSimParamsChange({ pollutionLoadFactor: Number(e.target.value) })
                }
                className="w-full accent-sky-700 h-1.5"
              />
            </label>

            <label className="block">
              <div className="flex items-baseline justify-between text-[11px] mb-0.5">
                <span className="font-medium text-slate-700">Koagülant Dozajı (PAC/FeCl₃)</span>
                <span className="font-mono tabular-nums text-slate-900 font-semibold">
                  {simParams.coagulantDoseMgL} mg/L
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={simParams.coagulantDoseMgL}
                onChange={(e) =>
                  onSimParamsChange({ coagulantDoseMgL: Number(e.target.value) })
                }
                className="w-full accent-sky-700 h-1.5"
              />
            </label>

            <label className="block">
              <div className="flex items-baseline justify-between text-[11px] mb-0.5">
                <span className="font-medium text-slate-700">Oto-BW TMP Tetik Eşiği</span>
                <span className="font-mono tabular-nums text-slate-900 font-semibold">
                  {simParams.autoBackwashTmpBar.toFixed(1)} bar
                </span>
              </div>
              <input
                type="range"
                min={1.6}
                max={4.0}
                step={0.1}
                value={simParams.autoBackwashTmpBar}
                onChange={(e) =>
                  onSimParamsChange({ autoBackwashTmpBar: Number(e.target.value) })
                }
                className="w-full accent-sky-700 h-1.5"
              />
            </label>
          </div>
        ) : activeTab === 'membrane' ? (
          <div className="space-y-2" data-testid="sim-membrane-controls">
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-50 border border-slate-200 text-[11px]">
              <span className="font-mono text-slate-700">
                <strong className="text-slate-900">{genome.id}</strong> ({matSpec.shortLabel})
              </span>
              {!isChampion ? (
                <button
                  type="button"
                  onClick={onSelectChampion}
                  className="text-[11px] font-medium text-sky-700 hover:text-sky-900 underline whitespace-nowrap"
                >
                  Şampiyona Dön ({championId})
                </button>
              ) : (
                <span className="text-[10.5px] font-mono text-emerald-700 font-medium">
                  GA Şampiyonu
                </span>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1">
              {MATERIALS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  data-testid={`sim-mat-${m.id}`}
                  onClick={() => onManualGenomeChange({ material: m.id })}
                  className={`px-1.5 py-1 text-[10.5px] font-mono font-medium border rounded whitespace-nowrap transition-colors ${
                    genome.material === m.id
                      ? 'border-sky-700 bg-sky-700 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <label className="block">
              <div className="flex items-baseline justify-between text-[11px] mb-0.5">
                <span className="font-medium text-slate-700">Gözenek Çapı (d_p)</span>
                <span className="font-mono tabular-nums text-slate-900 font-semibold">
                  {genome.poreDiameterNm.toFixed(1)} nm
                </span>
              </div>
              <input
                data-testid="sim-pore-slider"
                type="range"
                min={12}
                max={120}
                step={1}
                value={genome.poreDiameterNm}
                onChange={(e) =>
                  onManualGenomeChange({ poreDiameterNm: Number(e.target.value) })
                }
                className="w-full accent-sky-700 h-1.5"
              />
            </label>

            <label className="block">
              <div className="flex items-baseline justify-between text-[11px] mb-0.5">
                <span className="font-medium text-slate-700">Yüzey Gözenekliliği (ε)</span>
                <span className="font-mono tabular-nums text-slate-900 font-semibold">
                  {(genome.porosity * 100).toFixed(0)} %
                </span>
              </div>
              <input
                type="range"
                min={18}
                max={72}
                step={1}
                value={Math.round(genome.porosity * 100)}
                onChange={(e) =>
                  onManualGenomeChange({ porosity: Number(e.target.value) / 100 })
                }
                className="w-full accent-sky-700 h-1.5"
              />
            </label>

            <label className="block">
              <div className="flex items-baseline justify-between text-[11px] mb-0.5">
                <span className="font-medium text-slate-700">Gözenek Konikliği</span>
                <span className="font-mono tabular-nums text-slate-900 font-semibold">
                  {genome.taperRatio.toFixed(2)}×
                </span>
              </div>
              <input
                type="range"
                min={0.65}
                max={1.75}
                step={0.05}
                value={genome.taperRatio}
                onChange={(e) =>
                  onManualGenomeChange({ taperRatio: Number(e.target.value) })
                }
                className="w-full accent-sky-700 h-1.5"
              />
            </label>

            <label className="block">
              <div className="flex items-baseline justify-between text-[11px] mb-0.5">
                <span className="font-medium text-slate-700">Su Temas Açısı (θ)</span>
                <span className="font-mono tabular-nums text-slate-900 font-semibold">
                  {genome.surfaceHydrophilicityDeg.toFixed(0)}°
                </span>
              </div>
              <input
                type="range"
                min={22}
                max={92}
                step={1}
                value={genome.surfaceHydrophilicityDeg}
                onChange={(e) =>
                  onManualGenomeChange({ surfaceHydrophilicityDeg: Number(e.target.value) })
                }
                className="w-full accent-sky-700 h-1.5"
              />
            </label>

            <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-slate-200 text-[10.5px] font-mono tabular-nums">
              <div>
                <span className="text-slate-500 font-sans">J₂₄: </span>
                <strong className="text-slate-900">{lowFi.flux24hLmh.toFixed(1)}</strong>
              </div>
              <div>
                <span className="text-slate-500 font-sans">BW: </span>
                <strong className="text-emerald-700">%{lowFi.backwashRecoveryPct.toFixed(0)}</strong>
              </div>
              <div>
                <span className="text-slate-500 font-sans">İç Tık.: </span>
                <strong className="text-amber-700">%{lowFi.internalPluggingRiskPct.toFixed(0)}</strong>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2" data-testid="sim-fault-controls">
            <div
              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 border text-[11px] ${
                simParams.activeFault === 'none'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : activeFaultSpec.severity === 'critical'
                    ? 'bg-rose-50 border-rose-300 text-rose-900'
                    : 'bg-amber-50 border-amber-300 text-amber-900'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="font-medium truncate" data-testid="sim-active-fault-label">
                  {activeFaultSpec.label}
                </span>
              </div>
              {simParams.activeFault !== 'none' && (
                <button
                  type="button"
                  data-testid="sim-fault-clear"
                  onClick={() => onInjectFault('none')}
                  className="px-2 py-0.5 text-[10.5px] font-medium bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 rounded whitespace-nowrap shrink-0"
                >
                  Normalleştir
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              {MACHINE_FAULT_CATALOG.filter((f) => f.id !== 'none').map((fault) => {
                const isActive = simParams.activeFault === fault.id;
                const isCritical = fault.severity === 'critical';
                return (
                  <button
                    key={fault.id}
                    type="button"
                    data-testid={`sim-fault-${fault.id}`}
                    onClick={() => onInjectFault(isActive ? 'none' : fault.id)}
                    className={`w-full text-left px-2.5 py-2 border rounded transition-colors ${
                      isActive
                        ? isCritical
                          ? 'bg-rose-50 border-rose-600'
                          : 'bg-amber-50 border-amber-600'
                        : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-900">
                        {fault.label}
                      </span>
                      <span
                        className={`text-[9.5px] font-mono font-semibold uppercase ${
                          isCritical ? 'text-rose-700' : 'text-amber-700'
                        }`}
                      >
                        {isActive ? 'AKTİF' : isCritical ? 'KRİTİK' : 'UYARI'}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-slate-500 mt-0.5 leading-snug">
                      {fault.description}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-slate-200 text-[10.5px] font-mono tabular-nums">
              <div>
                <span className="text-slate-500 font-sans">Bulanıklık: </span>
                <strong
                  className={
                    simState.effluentTurbidityNtu >= 1.5 ? 'text-rose-700' : 'text-slate-900'
                  }
                >
                  {simState.effluentTurbidityNtu.toFixed(2)} NTU
                </strong>
              </div>
              <div>
                <span className="text-slate-500 font-sans">Alarm: </span>
                <strong
                  data-testid="sim-alarm-count"
                  className={telemetry.alarms.length > 0 ? 'text-rose-700' : 'text-emerald-700'}
                >
                  {telemetry.alarms.length} aktif
                </strong>
              </div>
              <div>
                <span className="text-slate-500 font-sans">Işık: </span>
                <strong className="text-slate-800">{telemetry.stackLightState}</strong>
              </div>
            </div>
          </div>
        )}

        <div className="pt-2 border-t border-slate-100 text-[10.5px] text-slate-500 truncate">
          {simState.lastCycleEvent
            ? `Son Çevrim (${formatSimTime(simState.lastCycleEvent.atMin)}): ${simState.lastCycleEvent.message}`
            : `${feed.name} (${feed.tssMgL} mg/L TSS · ${feed.codMgL} mg/L KOİ)`}
        </div>
      </div>
    </div>
  );
};
