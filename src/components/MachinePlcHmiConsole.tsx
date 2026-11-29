import React from 'react';
import {
  AlertTriangle,
  Gauge,
  OctagonAlert,
  Power,
  ShieldAlert,
  SlidersHorizontal,
  Terminal,
  X,
} from 'lucide-react';
import {
  VALVE_CATALOG,
  type MachineOperatingMode,
  type PlcComputedTelemetry,
  type PlcControlState,
  type PlcEventLogEntry,
  type ValveRole,
} from '../physics/machinePlc';
import type { MembraneGenome } from '../physics/types';

interface MachinePlcHmiConsoleProps {
  plcState: PlcControlState;
  telemetry: PlcComputedTelemetry;
  genome: MembraneGenome;
  eventLog: PlcEventLogEntry[];
  onTogglePower: () => void;
  onToggleEStop: () => void;
  onModeChange: (mode: MachineOperatingMode) => void;
  onVfdFreqChange: (hz: number) => void;
  onValveModeChange: (mode: 'auto' | 'manual') => void;
  onToggleManualValve: (role: ValveRole) => void;
  onClose: () => void;
}

const VFD_PRESETS = [30, 38, 44, 50];

export const MachinePlcHmiConsole: React.FC<MachinePlcHmiConsoleProps> = ({
  plcState,
  telemetry,
  genome,
  eventLog,
  onTogglePower,
  onToggleEStop,
  onModeChange,
  onVfdFreqChange,
  onValveModeChange,
  onToggleManualValve,
  onClose,
}) => {
  const controlsDisabled = !plcState.powerOn || plcState.eStopActive;
  const hasCritical = telemetry.alarms.some((a) => a.severity === 'critical');
  const hasWarning = telemetry.alarms.some((a) => a.severity === 'warning');

  return (
    <section
      data-testid="plc-hmi-console"
      className="bg-white border border-slate-300"
      aria-label="IP65 PLC ve HMI Operatör Kontrol Konsolu"
    >
      {/* Top Operator Console Header */}
      <div className="px-4 py-2.5 bg-slate-900 text-slate-100 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-sky-400 shrink-0" />
            <h2 className="text-xs font-semibold tracking-wide uppercase">
              IP65 PLC / HMI Operatör Konsolu
            </h2>
          </div>
          <span className="text-slate-600" aria-hidden="true">
            |
          </span>
          <span
            data-testid="hmi-status-label"
            className={`text-xs font-mono font-semibold ${
              !plcState.powerOn
                ? 'text-slate-400'
                : hasCritical
                  ? 'text-rose-400'
                  : hasWarning
                    ? 'text-amber-300'
                    : 'text-emerald-400'
            }`}
          >
            {!plcState.powerOn
              ? '○ ENERJİ KESİK'
              : hasCritical
                ? `✖ ${telemetry.statusLabel}`
                : hasWarning
                  ? `▲ ${telemetry.statusLabel}`
                  : `● ${telemetry.statusLabel}`}
          </span>
          <span className="text-[11px] font-mono text-slate-400 hidden md:inline">
            Kartuş: {genome.id} · 3D Pano ile çift yönlü senkron
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="hmi-estop-btn"
            onClick={onToggleEStop}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded whitespace-nowrap shrink-0 transition-colors ${
              plcState.eStopActive
                ? 'bg-rose-600 text-white hover:bg-rose-500 border border-rose-400'
                : 'bg-rose-950 text-rose-200 hover:bg-rose-900 border border-rose-700'
            }`}
          >
            <OctagonAlert className="w-3.5 h-3.5" />
            {plcState.eStopActive ? 'E-Stop Sıfırla (Serbest Bırak)' : 'Acil Durdurma (E-Stop)'}
          </button>

          <button
            type="button"
            data-testid="hmi-power-btn"
            onClick={onTogglePower}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 border transition-colors ${
              plcState.powerOn
                ? 'bg-emerald-950 text-emerald-200 border-emerald-700 hover:bg-emerald-900'
                : 'bg-slate-800 text-slate-300 border-slate-600 hover:bg-slate-700'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            Ana Şalter: {plcState.powerOn ? 'AÇIK' : 'KAPALI'}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="PLC Konsolunu Kapat"
            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs text-slate-300 hover:text-white border border-slate-700 hover:border-slate-500 rounded whitespace-nowrap shrink-0 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            Kapat
          </button>
        </div>
      </div>

      {/* Main 12-Column Industrial SCADA Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {/* Left 4 cols: VFD Pump Frequency & Operating Mode */}
        <div className="lg:col-span-4 p-4 space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Gauge className="w-3.5 h-3.5 text-sky-700" />
              VFD Pompa Sürücüsü &amp; Çevrim
            </span>
            <span className="text-[11px] font-mono text-slate-500">IE4 · 25–50 Hz</span>
          </div>

          {/* Operating Mode Segmented Control */}
          <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-100 border border-slate-200 rounded">
            {(
              [
                { id: 'filtration', label: 'Süzme' },
                { id: 'backwash', label: 'Geri Yıkama' },
                { id: 'cip', label: 'Kimyasal CIP' },
              ] as Array<{ id: MachineOperatingMode; label: string }>
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={controlsDisabled}
                onClick={() => onModeChange(m.id)}
                className={`px-2 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                  plcState.operatingMode === m.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* VFD Frequency Slider */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <label htmlFor="hmi-vfd-freq" className="text-xs font-medium text-slate-700">
                VFD Frekans Hedefi
              </label>
              <span
                data-testid="hmi-vfd-readout"
                className="text-sm font-mono font-semibold tabular-nums text-sky-800"
              >
                {plcState.vfdFreqHz.toFixed(1)} Hz
              </span>
            </div>
            <input
              id="hmi-vfd-freq"
              data-testid="hmi-vfd-slider"
              type="range"
              min={25}
              max={50}
              step={0.5}
              disabled={controlsDisabled}
              value={plcState.vfdFreqHz}
              onChange={(e) => onVfdFreqChange(Number(e.target.value))}
              className="w-full accent-sky-700 disabled:opacity-40"
            />
            <div className="flex items-center justify-between gap-1.5 pt-0.5">
              {VFD_PRESETS.map((hz) => (
                <button
                  key={hz}
                  type="button"
                  disabled={controlsDisabled}
                  data-testid={`hmi-vfd-preset-${hz}`}
                  onClick={() => onVfdFreqChange(hz)}
                  className={`flex-1 py-1 text-[11px] font-mono tabular-nums border rounded transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                    Math.abs(plcState.vfdFreqHz - hz) < 0.3
                      ? 'border-sky-700 bg-sky-50 text-sky-900 font-semibold'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {hz} Hz
                </button>
              ))}
            </div>
          </div>

          {/* Live Analog Gauge / Drive Summary Readouts */}
          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100 text-xs font-mono tabular-nums">
            <div className="bg-slate-50 border border-slate-200 px-2.5 py-1.5">
              <div className="text-[10px] font-sans text-slate-500">Pompa Devri / Güç</div>
              <div className="text-slate-900 font-semibold" data-testid="hmi-rpm-readout">
                {telemetry.pumpRpm} RPM · {telemetry.powerKw.toFixed(1)} kW
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 px-2.5 py-1.5">
              <div className="text-[10px] font-sans text-slate-500">PI-101 / TMP / PI-103</div>
              <div
                className={`font-semibold ${
                  telemetry.tmpBar >= 3.8 ? 'text-rose-700' : 'text-slate-900'
                }`}
                data-testid="hmi-pressure-readout"
              >
                {telemetry.inletPressureBar.toFixed(1)} / {telemetry.tmpBar.toFixed(2)} /{' '}
                {telemetry.permeatePressureBar.toFixed(1)} b
              </div>
            </div>
          </div>
        </div>

        {/* Center 4 cols: Pneumatic Valve Matrix (Auto / Manual Interlock Testing) */}
        <div className="lg:col-span-4 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900">
              Pnömatik Vana Matrisi (XV-101..105)
            </span>
            <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded">
              <button
                type="button"
                disabled={controlsDisabled}
                data-testid="hmi-valve-mode-auto"
                onClick={() => onValveModeChange('auto')}
                className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap transition-colors disabled:opacity-45 ${
                  plcState.valveControlMode === 'auto'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Otomatik (PLC)
              </button>
              <button
                type="button"
                disabled={controlsDisabled}
                data-testid="hmi-valve-mode-manual"
                onClick={() => onValveModeChange('manual')}
                className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap transition-colors disabled:opacity-45 ${
                  plcState.valveControlMode === 'manual'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Manuel Test
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100 border border-slate-200">
            {VALVE_CATALOG.map((v) => {
              const isOpen = telemetry.effectiveValves[v.role];
              return (
                <div
                  key={v.code}
                  className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs bg-white"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-sky-800 mr-2">{v.code}</span>
                    <span className="text-slate-800 font-medium">{v.label}</span>
                    <span className="text-[10.5px] font-mono text-slate-400 ml-1.5 hidden xl:inline">
                      {v.line}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid={`hmi-valve-${v.role}`}
                    disabled={controlsDisabled}
                    onClick={() => onToggleManualValve(v.role)}
                    title={
                      plcState.valveControlMode === 'auto'
                        ? 'Tıklamak vanayı manuel test moduna geçirir'
                        : 'Vana konumunu değiştir'
                    }
                    className={`px-2.5 py-0.5 text-[11px] font-mono font-semibold border rounded whitespace-nowrap shrink-0 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                      isOpen
                        ? 'bg-emerald-50 border-emerald-600 text-emerald-800 hover:bg-emerald-100'
                        : 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {isOpen ? 'AÇIK' : 'KAPALI'}
                  </button>
                </div>
              );
            })}
          </div>

          <p className="text-[11px] text-slate-500 leading-snug">
            Herhangi bir vanayı tıklamak <strong>Manuel Test</strong> moduna geçirir; çıkış vanalarını
            kapatmak <strong>ALM-HH-TMP</strong> yüksek basınç kilidini tetikler.
          </p>
        </div>

        {/* Right 4 cols: Active Interlock Alarms & Chronological PLC Event Log */}
        <div className="lg:col-span-4 p-4 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <ShieldAlert className="w-3.5 h-3.5 text-slate-600" />
                Aktif Kilitler &amp; Alarmlar
              </span>
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {telemetry.alarms.length} kayıt
              </span>
            </div>

            {telemetry.alarms.length === 0 ? (
              <div className="px-2.5 py-2 bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-800 font-mono">
                ● Tüm hidrolik ve elektriksel kilitler normal.
              </div>
            ) : (
              <div className="space-y-1.5" data-testid="hmi-alarm-list">
                {telemetry.alarms.map((alarm) => (
                  <div
                    key={alarm.code}
                    className={`px-2.5 py-1.5 border text-xs flex items-start gap-2 ${
                      alarm.severity === 'critical'
                        ? 'bg-rose-50 border-rose-300 text-rose-900'
                        : 'bg-amber-50 border-amber-300 text-amber-900'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <div className="min-w-0 leading-snug">
                      <span className="font-mono font-semibold mr-1.5">{alarm.code}</span>
                      <span>{alarm.message}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* PLC Event Log */}
          <div className="pt-2 border-t border-slate-200 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
              <span className="inline-flex items-center gap-1">
                <Terminal className="w-3 h-3 text-slate-500" />
                PLC / 3D-Pano Olay Günlüğü
              </span>
              <span className="font-mono text-slate-400">Son {eventLog.length}</span>
            </div>
            <div className="bg-slate-950 text-slate-200 font-mono text-[10.5px] p-2 h-28 overflow-y-auto space-y-1 border border-slate-800">
              {eventLog.map((entry) => (
                <div key={entry.id} className="leading-tight flex items-start gap-1.5">
                  <span className="text-slate-500 shrink-0 tabular-nums">{entry.time}</span>
                  <span
                    className={`shrink-0 font-semibold ${
                      entry.source === '3D-Pano'
                        ? 'text-sky-400'
                        : entry.source === 'HMI'
                          ? 'text-emerald-400'
                          : 'text-amber-400'
                    }`}
                  >
                    [{entry.source}]
                  </span>
                  <span
                    className={
                      entry.tone === 'alarm'
                        ? 'text-rose-300'
                        : entry.tone === 'warn'
                          ? 'text-amber-200'
                          : 'text-slate-200'
                    }
                  >
                    {entry.text}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
