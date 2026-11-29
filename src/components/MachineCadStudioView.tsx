import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FileSpreadsheet,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
} from 'lucide-react';
import {
  computeMachineCadSpecs,
  exportMachineBomCsv,
  type CabinetInteractAction,
  type MachineCadSpecs,
  type MachineOperatingMode,
} from '../cad/filtrationMachineCad';
import { MATERIAL_SPECS } from '../physics/lowFidelity';
import {
  createInitialPlcState,
  evaluateMachinePlc,
  getAutoValveMap,
  VALVE_CATALOG,
  type PlcControlState,
  type PlcEventLogEntry,
  type ValveRole,
} from '../physics/machinePlc';
import {
  createMachineSimState,
  DEFAULT_MACHINE_SIM_PARAMS,
  MACHINE_FAULT_CATALOG,
  mergeDynamicTelemetry,
  stepMachineSimulation,
  type MachineFaultType,
  type MachineSimParams,
  type MachineSimState,
} from '../physics/machineSim';
import type { EvaluatedCandidate, FeedProfile, MembraneGenome } from '../physics/types';
import {
  MachineCadViewport3D,
  type MachineCameraPreset,
  type MachineCadViewportHandle,
} from './MachineCadViewport3D';
import { MachinePlcHmiConsole } from './MachinePlcHmiConsole';
import { MachineSimControlPanel } from './MachineSimControlPanel';

interface MachineCadStudioViewProps {
  candidate: EvaluatedCandidate;
  championId: string;
  generation: number;
  feed: FeedProfile;
  onManualGenomeChange: (patch: Partial<MembraneGenome>) => void;
  onSelectChampion: () => void;
  onJumpToMembraneCad: () => void;
  onJumpToPlantTwin: () => void;
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatClockNow(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

const MODE_META: Record<
  MachineOperatingMode,
  { label: string; desc: string; tone: string }
> = {
  filtration: {
    label: 'Süzme (Üretim)',
    desc: 'Ham atık su alttan 4 UF kazanına beslenir; seçici aktif deri kolloidleri tutarken temiz permeat üst kolektörden rotametreye aktarılır.',
    tone: 'text-emerald-700',
  },
  backwash: {
    label: 'Geri Yıkama (BW)',
    desc: 'Ters yönlü temiz su darbesi V-01..V-04 membran liflerinden aşağı doğru akarak yüzey kek tabakasını arka konsantre hattından tahliye eder.',
    tone: 'text-sky-700',
  },
  cip: {
    label: 'Kimyasal CIP',
    desc: '650 L CIP tankından kimyasal yıkama çözeltisi VFD pompa ile kapalı devre sirküle edilerek kalıcı tıkanma giderilir.',
    tone: 'text-amber-700',
  },
};

export const MachineCadStudioView: React.FC<MachineCadStudioViewProps> = ({
  candidate,
  championId,
  generation,
  feed,
  onManualGenomeChange,
  onSelectChampion,
  onJumpToMembraneCad,
  onJumpToPlantTwin,
}) => {
  const { genome, lowFi } = candidate;
  const isChampion = genome.id === championId;
  const matSpec = MATERIAL_SPECS[genome.material];
  const viewportRef = useRef<MachineCadViewportHandle | null>(null);
  const logSeqRef = useRef<number>(2);

  const [plcState, setPlcState] = useState<PlcControlState>(() => createInitialPlcState());
  const [hmiConsoleOpen, setHmiConsoleOpen] = useState<boolean>(false);
  const [eventLog, setEventLog] = useState<PlcEventLogEntry[]>(() => [
    {
      id: 1,
      time: formatClockNow(),
      source: 'PLC',
      text: 'IP65 PLC başlatıldı — Otomatik Süzme (44.0 Hz), XV-101/102 açık.',
      tone: 'info',
    },
  ]);

  const [vesselCutaway, setVesselCutaway] = useState<boolean>(true);
  const [wireframe, setWireframe] = useState<boolean>(false);
  const [explodeFactor, setExplodeFactor] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [specs, setSpecs] = useState<MachineCadSpecs>(() =>
    computeMachineCadSpecs(genome, lowFi, feed)
  );
  const [simParams, setSimParams] = useState<MachineSimParams>(() => ({
    ...DEFAULT_MACHINE_SIM_PARAMS,
    feedTempC: feed.temperatureC,
  }));

  const appendLog = useCallback(
    (source: PlcEventLogEntry['source'], text: string, tone: PlcEventLogEntry['tone'] = 'info') => {
      const id = logSeqRef.current++;
      setEventLog((prev) => [{ id, time: formatClockNow(), source, text, tone }, ...prev].slice(0, 18));
    },
    []
  );

  const handleSpecsComputed = useCallback((computed: MachineCadSpecs) => {
    setSpecs(computed);
  }, []);

  const handleCameraPreset = useCallback((preset: MachineCameraPreset) => {
    viewportRef.current?.applyCameraPreset(preset);
  }, []);

  // Base PLC / SCADA Hydraulic & Interlock Telemetry (clean membrane baseline)
  const basePlcTelemetry = useMemo(
    () =>
      evaluateMachinePlc(
        plcState,
        specs.nominalFlowM3Hr,
        specs.motorPowerKw,
        lowFi,
        feed,
        isPlaying
      ),
    [plcState, specs.nominalFlowM3Hr, specs.motorPowerKw, lowFi, feed, isPlaying]
  );

  // Membrane-coupled dynamic simulation state (Hermia fouling, viscosity, auto BW/CIP, cumulative yield)
  const [simState, setSimState] = useState<MachineSimState>(() =>
    createMachineSimState(genome, lowFi, feed, simParams, plcState, basePlcTelemetry)
  );

  const latestInputsRef = useRef({
    genome,
    lowFi,
    feed,
    simParams,
    plcState,
    basePlcTelemetry,
  });
  latestInputsRef.current = {
    genome,
    lowFi,
    feed,
    simParams,
    plcState,
    basePlcTelemetry,
  };

  const prevFeedIdRef = useRef(feed.id);
  const prevGenomeKeyRef = useRef(
    `${genome.id}:${genome.material}:${genome.poreDiameterNm}:${genome.porosity}:${genome.taperRatio}:${genome.surfaceHydrophilicityDeg}`
  );
  const lastLoggedCycleMinRef = useRef<number>(-1);

  const advanceSimBy = useCallback((dtMinutes: number) => {
    const {
      genome: g,
      lowFi: lf,
      feed: f,
      simParams: sp,
      plcState: plc,
      basePlcTelemetry: baseTel,
    } = latestInputsRef.current;

    setSimState((prev) => stepMachineSimulation(prev, dtMinutes, g, lf, f, sp, plc, baseTel));
  }, []);

  // Sync autonomous PLC cycle transitions & cycle logs cleanly after simState updates
  useEffect(() => {
    if (simParams.autoCycleEnabled && simState.activeAutoMode !== plcState.operatingMode) {
      const nextMode = simState.activeAutoMode;
      setPlcState((prev) =>
        prev.operatingMode === nextMode
          ? prev
          : {
              ...prev,
              operatingMode: nextMode,
              manualValves:
                prev.valveControlMode === 'auto'
                  ? getAutoValveMap(nextMode)
                  : prev.manualValves,
            }
      );
    }

    if (
      simState.lastCycleEvent &&
      simState.lastCycleEvent.atMin !== lastLoggedCycleMinRef.current
    ) {
      lastLoggedCycleMinRef.current = simState.lastCycleEvent.atMin;
      appendLog(
        'PLC',
        simState.lastCycleEvent.message,
        simState.lastCycleEvent.mode === 'cip' ? 'warn' : 'info'
      );
    }
  }, [
    simState.activeAutoMode,
    simState.lastCycleEvent,
    simParams.autoCycleEnabled,
    plcState.operatingMode,
    appendLog,
  ]);

  // Real-time machine simulation ticker (paused automatically when E-Stop, power OFF, or paused)
  useEffect(() => {
    if (!isPlaying || !plcState.powerOn || plcState.eStopActive) return;
    const id = window.setInterval(() => {
      const scale = latestInputsRef.current.simParams.timeScale;
      const dtMin = scale === 1 ? 0.5 : scale === 10 ? 3.0 : 12.0;
      advanceSimBy(dtMin);
    }, 700);
    return () => window.clearInterval(id);
  }, [isPlaying, plcState.powerOn, plcState.eStopActive, advanceSimBy]);

  // Reset cleanly when wastewater feed profile changes
  useEffect(() => {
    if (prevFeedIdRef.current === feed.id) return;
    prevFeedIdRef.current = feed.id;
    const nextParams: MachineSimParams = {
      ...latestInputsRef.current.simParams,
      feedTempC: feed.temperatureC,
    };
    setSimParams(nextParams);
    lastLoggedCycleMinRef.current = -1;
    setSimState(
      createMachineSimState(
        latestInputsRef.current.genome,
        latestInputsRef.current.lowFi,
        feed,
        nextParams,
        latestInputsRef.current.plcState,
        latestInputsRef.current.basePlcTelemetry
      )
    );
  }, [feed]);

  // Instant step-response when active membrane cartridge parameters are modified in-machine
  useEffect(() => {
    const key = `${genome.id}:${genome.material}:${genome.poreDiameterNm}:${genome.porosity}:${genome.taperRatio}:${genome.surfaceHydrophilicityDeg}`;
    if (prevGenomeKeyRef.current === key) return;
    prevGenomeKeyRef.current = key;
    advanceSimBy(0.2);
  }, [
    genome.id,
    genome.material,
    genome.poreDiameterNm,
    genome.porosity,
    genome.taperRatio,
    genome.surfaceHydrophilicityDeg,
    advanceSimBy,
  ]);

  const handleSimParamsChange = useCallback(
    (patch: Partial<MachineSimParams>) => {
      setSimParams((prev) => {
        const next = { ...prev, ...patch };
        latestInputsRef.current.simParams = next;
        return next;
      });
      if (
        patch.feedTempC !== undefined ||
        patch.pollutionLoadFactor !== undefined ||
        patch.coagulantDoseMgL !== undefined ||
        patch.activeFault !== undefined
      ) {
        window.setTimeout(() => advanceSimBy(0.2), 0);
      }
    },
    [advanceSimBy]
  );

  const handleInjectFault = useCallback(
    (fault: MachineFaultType) => {
      const spec =
        MACHINE_FAULT_CATALOG.find((f) => f.id === fault) ?? MACHINE_FAULT_CATALOG[0];
      setSimParams((prev) => {
        const next: MachineSimParams = { ...prev, activeFault: fault };
        latestInputsRef.current.simParams = next;
        return next;
      });
      appendLog(
        'PLC',
        fault === 'none'
          ? 'Saha arızası giderildi — Sensör ve hidrolik sistem normale döndü.'
          : `SAHA ARIZASI ENJEKTE EDİLDİ: ${spec.label} — ${spec.description}`,
        fault === 'none' ? 'info' : spec.severity === 'critical' ? 'alarm' : 'warn'
      );
      advanceSimBy(0.2);
    },
    [appendLog, advanceSimBy]
  );

  const handleStepForward30Min = useCallback(() => {
    // Advance in 3 sub-steps of 10 min so autonomous BW/CIP transitions trigger accurately
    for (let i = 0; i < 3; i++) {
      advanceSimBy(10);
    }
  }, [advanceSimBy]);

  const handleResetSim = useCallback(() => {
    const resetParams: MachineSimParams = {
      ...DEFAULT_MACHINE_SIM_PARAMS,
      feedTempC: feed.temperatureC,
    };
    const freshPlc = createInitialPlcState();
    setSimParams(resetParams);
    setPlcState(freshPlc);
    lastLoggedCycleMinRef.current = -1;
    const freshBase = evaluateMachinePlc(
      freshPlc,
      specs.nominalFlowM3Hr,
      specs.motorPowerKw,
      lowFi,
      feed,
      true
    );
    setSimState(createMachineSimState(genome, lowFi, feed, resetParams, freshPlc, freshBase));
    setIsPlaying(true);
    appendLog('PLC', 'Membran simülasyonu sıfırlandı — Temiz kartuş (%100 geçirgenlik) devrede.', 'info');
  }, [appendLog, feed, genome, lowFi, specs.motorPowerKw, specs.nominalFlowM3Hr]);

  // Merged dynamic telemetry driving 3D HMI, 3D analog gauges, rotameter, stack lights, and KPI cards
  const plcTelemetry = useMemo(
    () => mergeDynamicTelemetry(basePlcTelemetry, simState, plcState, specs.nominalFlowM3Hr),
    [basePlcTelemetry, simState, plcState, specs.nominalFlowM3Hr]
  );

  // Unified PLC mutation handlers (shared by 3D cabinet clicks, dock, and HMI console)
  const handleTogglePower = useCallback(
    (source: '3D-Pano' | 'HMI' = 'HMI') => {
      setPlcState((prev) => {
        const nextPower = !prev.powerOn;
        appendLog(
          source,
          nextPower
            ? 'Ana şalter AÇIK (ON) konumuna alındı — Pano enerjilendi.'
            : 'Ana şalter KAPALI (OFF) — Pano, VFD ve vanalar enerjisiz.',
          nextPower ? 'info' : 'warn'
        );
        return { ...prev, powerOn: nextPower };
      });
    },
    [appendLog]
  );

  const handleToggleEStop = useCallback(
    (source: '3D-Pano' | 'HMI' = 'HMI') => {
      setPlcState((prev) => {
        const nextStop = !prev.eStopActive;
        appendLog(
          source,
          nextStop
            ? 'ACİL DURDURMA (E-Stop) basıldı — VFD 0 RPM, tüm vanalar güvenli kapalı.'
            : 'E-Stop kilidi serbest bırakıldı — Sistem normal çalışmaya hazır.',
          nextStop ? 'alarm' : 'info'
        );
        return { ...prev, eStopActive: nextStop };
      });
    },
    [appendLog]
  );

  const handleModeChange = useCallback(
    (mode: MachineOperatingMode, source: 'HMI' | 'PLC' = 'HMI') => {
      setPlcState((prev) => {
        if (prev.operatingMode === mode) return prev;
        appendLog(source, `Çevrim modu değiştirildi: ${MODE_META[mode].label}.`, 'info');
        return {
          ...prev,
          operatingMode: mode,
          manualValves: prev.valveControlMode === 'auto' ? getAutoValveMap(mode) : prev.manualValves,
        };
      });
      setSimState((prev) => ({
        ...prev,
        activeAutoMode: mode,
        phaseRemainingMin:
          mode === 'backwash'
            ? latestInputsRef.current.simParams.autoBackwashDurationMin
            : mode === 'cip'
              ? 15
              : 0,
      }));
    },
    [appendLog]
  );

  const handleVfdFreqChange = useCallback((hz: number) => {
    setPlcState((prev) => ({ ...prev, vfdFreqHz: hz }));
  }, []);

  const handleValveModeChange = useCallback(
    (mode: 'auto' | 'manual') => {
      setPlcState((prev) => {
        appendLog(
          'HMI',
          mode === 'auto'
            ? 'Vana kontrolü Otomatik (PLC) sekansına döndürüldü.'
            : 'Vana kontrolü Manuel Test moduna alındı.',
          mode === 'manual' ? 'warn' : 'info'
        );
        return {
          ...prev,
          valveControlMode: mode,
          manualValves: mode === 'auto' ? getAutoValveMap(prev.operatingMode) : prev.manualValves,
        };
      });
    },
    [appendLog]
  );

  const handleToggleManualValve = useCallback(
    (role: ValveRole) => {
      setPlcState((prev) => {
        const baseMap =
          prev.valveControlMode === 'auto'
            ? getAutoValveMap(prev.operatingMode)
            : prev.manualValves;
        const nextVal = !baseMap[role];
        const meta = VALVE_CATALOG.find((v) => v.role === role);
        appendLog(
          'HMI',
          `${meta?.code ?? role} (${meta?.label ?? ''}) manuel olarak ${nextVal ? 'AÇILDI' : 'KAPATILDI'}.`,
          nextVal ? 'info' : 'warn'
        );
        return {
          ...prev,
          valveControlMode: 'manual',
          manualValves: {
            ...baseMap,
            [role]: nextVal,
          },
        };
      });
    },
    [appendLog]
  );

  // Direct 3D Cabinet Raycast Callback (Hybrid Interaction)
  const handleCabinetInteract = useCallback(
    (action: CabinetInteractAction) => {
      if (action === 'hmi') {
        setHmiConsoleOpen(true);
        handleCameraPreset('plc');
        appendLog('3D-Pano', '12" HMI ekranına tıklandı — Operatör konsolu açıldı.', 'info');
      } else if (action === 'estop') {
        handleToggleEStop('3D-Pano');
      } else if (action === 'disconnect') {
        handleTogglePower('3D-Pano');
      }
    },
    [appendLog, handleCameraPreset, handleToggleEStop, handleTogglePower]
  );

  const handleExportStl = () => {
    const stl = viewportRef.current?.exportStl();
    if (!stl) return;
    const filename = `hidrolab-uf-makine-skid-${genome.id.toLowerCase()}.stl`;
    downloadFile(filename, stl, 'application/sla');
    setExportNotice(`1:1 Üretim Makinesi CAD STL dışa aktarıldı (${filename})`);
    window.setTimeout(() => setExportNotice(null), 4000);
  };

  const handleExportBom = () => {
    const csv = exportMachineBomCsv(specs);
    const filename = `hidrolab-uf-makine-bom-${genome.id.toLowerCase()}.csv`;
    downloadFile(filename, csv, 'text/csv;charset=utf-8');
    setExportNotice(`Üretim Malzeme Listesi (BOM) dışa aktarıldı (${filename})`);
    window.setTimeout(() => setExportNotice(null), 4000);
  };

  const modeMeta = MODE_META[plcState.operatingMode];
  const hasCriticalAlarm = plcTelemetry.alarms.some((a) => a.severity === 'critical');

  return (
    <div className="space-y-4" data-testid="machine-cad-studio">
      {/* Top Industrial Production CAD Header */}
      <section className="bg-white border border-slate-200 p-4">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-200">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-base font-semibold text-slate-900">
                Canlı 3D Filtrasyon Makinesi Simülasyonu &amp; 1:1 Üretim CAD
              </h1>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span
                data-testid="machine-champion-status"
                className={`text-xs font-mono font-medium ${
                  isChampion ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {isChampion
                  ? `Kazanan Şampiyon (#1 · Nesil ${generation})`
                  : `Seçili Membran (${genome.id})`}
              </span>
              {!isChampion && (
                <button
                  type="button"
                  onClick={onSelectChampion}
                  className="text-xs font-medium text-sky-700 hover:text-sky-900 underline whitespace-nowrap"
                >
                  Şampiyona Dön ({championId})
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              Model: <strong className="text-slate-800">{specs.machineModelCode}</strong> ·
              Yerleşik Membran: {genome.id} ({matSpec.shortLabel}, d_p={genome.poreDiameterNm.toFixed(1)} nm, J₂₄=
              {lowFi.flux24hLmh.toFixed(1)} LMH) · {specs.dimensionsMm.length}×
              {specs.dimensionsMm.width}×{specs.dimensionsMm.height} mm
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onJumpToMembraneCad}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 transition-colors"
            >
              Gözenek CAD
            </button>
            <button
              type="button"
              onClick={onJumpToPlantTwin}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 transition-colors"
            >
              Tesis İkizi
            </button>
            <button
              type="button"
              onClick={handleExportBom}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Üretim BOM (.csv)
            </button>
            <button
              type="button"
              onClick={handleExportStl}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Makine CAD (.stl)
            </button>
          </div>
        </div>

        {exportNotice && (
          <div className="mt-3 px-3 py-2 bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-mono">
            {exportNotice}
          </div>
        )}

        {simParams.activeFault !== 'none' && (
          <div
            data-testid="machine-active-fault-banner"
            className="mt-3 px-3 py-2 bg-rose-50 border border-rose-300 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-900"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
              <span>
                <strong>Aktif Saha Arıza Simülasyonu:</strong>{' '}
                {MACHINE_FAULT_CATALOG.find((f) => f.id === simParams.activeFault)?.label} ·{' '}
                <span className="font-mono">
                  {plcTelemetry.alarms.map((a) => a.code).join(', ') || plcTelemetry.statusLabel}
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleInjectFault('none')}
              className="px-2.5 py-1 text-[11px] font-medium bg-white border border-rose-300 text-rose-800 hover:bg-rose-100 rounded whitespace-nowrap shrink-0"
            >
              Arızayı Gider
            </button>
          </div>
        )}

        {/* Side-by-Side 12-Col Live Machine Cockpit (3D Machine Left + Live Simulation & Parameters Right) */}
        <div className="mt-3 grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
          {/* Left 7 Cols: Unobstructed 3D Live Machine + Playback & CAD Controls */}
          <div className="xl:col-span-7 space-y-2.5">
            <MachineCadViewport3D
              ref={viewportRef}
              genome={genome}
              lowFi={lowFi}
              feed={feed}
              plcState={plcState}
              plcTelemetry={plcTelemetry}
              foulingIndexPct={simState.foulingIndexPct}
              cipTankLevelPct={simState.cipTankLevelPct}
              permeabilityPct={simState.permeabilityPct}
              cumulativePermeateM3={simState.cumulativePermeateM3}
              vesselCutaway={vesselCutaway}
              wireframe={wireframe}
              explodeFactor={explodeFactor}
              isPlaying={isPlaying}
              onCabinetInteract={handleCabinetInteract}
              onSpecsComputed={handleSpecsComputed}
            />

            {/* Collapsible Bottom Control Dock (Zero Viewport Occlusion) */}
            <div className="bg-slate-50 border border-slate-200">
              <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsPlaying((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                      isPlaying
                        ? 'bg-slate-900 text-white hover:bg-slate-800'
                        : 'bg-sky-700 text-white hover:bg-sky-800'
                    }`}
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        Duraklat
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        Başlat
                      </>
                    )}
                  </button>

                  {/* Operating Mode Switcher */}
                  <div className="flex items-center gap-0.5 p-0.5 bg-slate-200/80 rounded">
                    {(
                      [
                        { id: 'filtration', label: 'Süzme' },
                        { id: 'backwash', label: 'Geri Yıkama' },
                        { id: 'cip', label: 'CIP' },
                      ] as Array<{ id: MachineOperatingMode; label: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        data-testid={`machine-mode-${m.id}`}
                        onClick={() => handleModeChange(m.id, 'HMI')}
                        className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                          plcState.operatingMode === m.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  {/* Hybrid PLC / HMI Operator Console Trigger */}
                  <button
                    type="button"
                    data-testid="machine-plc-console-toggle"
                    onClick={() => {
                      const nextOpen = !hmiConsoleOpen;
                      setHmiConsoleOpen(nextOpen);
                      if (nextOpen) handleCameraPreset('plc');
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border rounded whitespace-nowrap shrink-0 transition-colors ${
                      hasCriticalAlarm
                        ? 'border-rose-600 bg-rose-50 text-rose-800 hover:bg-rose-100'
                        : hmiConsoleOpen
                          ? 'border-sky-700 bg-sky-700 text-white hover:bg-sky-800'
                          : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    PLC / HMI
                    {hasCriticalAlarm && (
                      <span className="font-mono font-semibold text-rose-700">(!)</span>
                    )}
                  </button>

                  <span
                    className={`text-xs font-medium ml-1 ${
                      !plcState.powerOn
                        ? 'text-slate-500'
                        : hasCriticalAlarm
                          ? 'text-rose-700 font-semibold'
                          : modeMeta.tone
                    }`}
                  >
                    {!plcState.powerOn
                      ? '○ Enerji Kesik'
                      : hasCriticalAlarm
                        ? `✖ ${plcTelemetry.statusLabel}`
                        : modeMeta.label}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setDockCollapsed((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
                >
                  {dockCollapsed ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      CAD Araçları
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      Gizle
                    </>
                  )}
                </button>
              </div>

              {!dockCollapsed && (
                <div className="px-3 py-2.5 space-y-2">
                  {/* Camera Presets */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 mr-1">
                        <Camera className="w-3 h-3 text-slate-500" />
                        Kamera:
                      </span>
                      {(
                        [
                          { id: 'isometric', label: 'İzometrik' },
                          { id: 'vessel', label: 'Membran Kesiti' },
                          { id: 'pump', label: 'VFD Pompa' },
                          { id: 'plc', label: 'PLC / HMI' },
                          { id: 'top', label: 'Üst Plan' },
                        ] as Array<{ id: MachineCameraPreset; label: string }>
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleCameraPreset(p.id)}
                          className="px-2 py-0.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded whitespace-nowrap shrink-0 transition-colors"
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <span className="text-[10.5px] font-mono text-slate-500 hidden sm:inline">
                      3D Pano: HMI / E-Stop / Şalter Tıklanabilir
                    </span>
                  </div>

                  {/* Assembly Inspection Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1.5 border-t border-slate-200/80">
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-700">
                      <Layers className="w-3.5 h-3.5 text-slate-500" />
                      <span className="whitespace-nowrap">Patlatılmış Montaj</span>
                      <input
                        id="machine-explode-slider"
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={explodeFactor}
                        onChange={(e) => setExplodeFactor(Number(e.target.value))}
                        className="w-20 accent-sky-700"
                      />
                      <span className="font-mono tabular-nums w-8 text-right">
                        {Math.round(explodeFactor * 100)}%
                      </span>
                    </label>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="machine-cutaway-toggle"
                        onClick={() => setVesselCutaway((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border rounded whitespace-nowrap shrink-0 transition-colors ${
                          vesselCutaway
                            ? 'border-sky-700 bg-sky-50 text-sky-900'
                            : 'border-slate-300 bg-white text-slate-600'
                        }`}
                      >
                        <Scissors className="w-3 h-3" />
                        V-01 Kesit
                      </button>

                      <button
                        type="button"
                        onClick={() => setWireframe((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border rounded whitespace-nowrap shrink-0 transition-colors ${
                          wireframe
                            ? 'border-sky-700 bg-sky-50 text-sky-900'
                            : 'border-slate-300 bg-white text-slate-600'
                        }`}
                      >
                        <Eye className="w-3 h-3" />
                        Tel Kafes
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setExplodeFactor(0);
                          setVesselCutaway(true);
                          setWireframe(false);
                          handleResetSim();
                          handleCameraPreset('isometric');
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Sıfırla
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Live Process Flow Legend Strip */}
            <div className="bg-white border border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
              <div className="truncate">
                <strong className="text-slate-900">{modeMeta.label}:</strong> {modeMeta.desc}
              </div>
              <div className="flex items-center gap-2.5 font-mono text-[10.5px] whitespace-nowrap shrink-0">
                <span className="text-amber-700">● Ham</span>
                <span className="text-emerald-700">● Permeat</span>
                <span className="text-sky-700">● BW</span>
                <span className="text-rose-700">● Konsantre</span>
              </div>
            </div>
          </div>

          {/* Right 5 Cols: Live Membrane-Coupled Simulation Telemetry & In-Machine Parameter Interface */}
          <div className="xl:col-span-5">
            <MachineSimControlPanel
              genome={genome}
              lowFi={lowFi}
              feed={feed}
              isChampion={isChampion}
              championId={championId}
              plcState={plcState}
              telemetry={plcTelemetry}
              simParams={simParams}
              simState={simState}
              onSimParamsChange={handleSimParamsChange}
              onVfdFreqChange={handleVfdFreqChange}
              onStepForward30Min={handleStepForward30Min}
              onResetSim={handleResetSim}
              onInjectFault={handleInjectFault}
              onManualGenomeChange={onManualGenomeChange}
              onSelectChampion={onSelectChampion}
            />
          </div>
        </div>

        {/* Interactive Hybrid PLC / HMI Operator Console (cleanly below cockpit when opened) */}
        {hmiConsoleOpen && (
          <div className="mt-3.5">
            <MachinePlcHmiConsole
              plcState={plcState}
              telemetry={plcTelemetry}
              genome={genome}
              eventLog={eventLog}
              onTogglePower={() => handleTogglePower('HMI')}
              onToggleEStop={() => handleToggleEStop('HMI')}
              onModeChange={(mode) => handleModeChange(mode, 'HMI')}
              onVfdFreqChange={handleVfdFreqChange}
              onValveModeChange={handleValveModeChange}
              onToggleManualValve={handleToggleManualValve}
              onClose={() => setHmiConsoleOpen(false)}
            />
          </div>
        )}
      </section>

      {/* 4-Column Live Machine Telemetry Strip (Synchronized with Live PLC/VFD/Interlocks) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 p-3.5">
          <div className="text-[11px] font-medium text-slate-500">
            Skid Anlık Akış Debisi (4 Kazan)
          </div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="machine-flow"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              {plcTelemetry.flowM3Hr.toFixed(1)}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1.5">m³/sa</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
            Günlük ~{Math.round(plcTelemetry.flowM3Hr * 23)} m³/gün · Akı{' '}
            {plcTelemetry.fluxLmh.toFixed(1)} LMH
          </div>
        </div>

        <div className="bg-white border border-slate-200 p-3.5">
          <div className="text-[11px] font-medium text-slate-500">
            Transmembran Basınç (TMP) &amp; Sınıf
          </div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="machine-tmp"
              className={`text-2xl font-mono font-semibold tabular-nums ${
                plcTelemetry.tmpBar >= 3.8 ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {plcTelemetry.tmpBar.toFixed(2)}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1.5">bar</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
            PI-101 {plcTelemetry.inletPressureBar.toFixed(1)} bar · Test{' '}
            {specs.hydroTestPressureBar.toFixed(0)} bar
          </div>
        </div>

        <div className="bg-white border border-slate-200 p-3.5">
          <div className="text-[11px] font-medium text-slate-500">
            VFD Besleme Pompası ({plcState.vfdFreqHz.toFixed(1)} Hz)
          </div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="machine-rpm"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              {plcTelemetry.pumpRpm}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1.5">RPM</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
            Mil Gücü {plcTelemetry.powerKw.toFixed(1)} kW · SEC {lowFi.specificEnergyKwhM3.toFixed(2)} kWh/m³
          </div>
        </div>

        <div className="bg-white border border-slate-200 p-3.5">
          <div className="text-[11px] font-medium text-slate-500">
            1:1 CAD Ağ &amp; Toplam Skid Kütlesi
          </div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="machine-weight"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              {specs.dryWeightKg.toLocaleString('tr-TR')}
            </span>
            <span className="text-xs font-mono text-slate-400 ml-1.5">kg boş</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500" data-testid="machine-tri-count">
            İşletme {specs.operatingWeightKg.toLocaleString('tr-TR')} kg ·{' '}
            {specs.triangleCount.toLocaleString('tr-TR')} üçgen
          </div>
        </div>
      </div>

      {/* Bottom 12-Column Production Engineering Specs & Bill of Materials (BOM) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 5 cols: 1:1 Manufacturing Technical Datasheet */}
        <section className="lg:col-span-5 bg-white border border-slate-200 p-4">
          <div className="flex items-baseline justify-between pb-2.5 mb-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              1:1 Üretim Teknik Veri Föyü
            </h2>
            <span className="text-[11px] font-mono text-slate-500">ASME Sec VIII / EN 1092-1</span>
          </div>

          <table className="w-full text-xs">
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-slate-800">
              <tr>
                <td className="py-2 font-sans text-slate-600">Makine Model Kodu</td>
                <td className="py-2 text-right font-semibold">{specs.machineModelCode}</td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-600">Dış Boyutlar (U × G × Y)</td>
                <td className="py-2 text-right">
                  {specs.dimensionsMm.length} × {specs.dimensionsMm.width} ×{' '}
                  {specs.dimensionsMm.height} mm
                </td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-600">Boş / İşletme Ağırlığı</td>
                <td className="py-2 text-right">
                  {specs.dryWeightKg.toLocaleString('tr-TR')} /{' '}
                  {specs.operatingWeightKg.toLocaleString('tr-TR')} kg
                </td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-600">Besleme / Permeat Flanşları</td>
                <td className="py-2 text-right">DN100 / DN80 PN16</td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-600">Tasarım / Hidrostatik Test Basıncı</td>
                <td className="py-2 text-right">
                  {specs.designPressureBar.toFixed(1)} / {specs.hydroTestPressureBar.toFixed(1)} bar
                </td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-600">Yerleşik Membran Kartuşu</td>
                <td className="py-2 text-right font-semibold text-sky-800">
                  {genome.id} · {matSpec.shortLabel}
                </td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-600">Gözenek Çapı / Aktif Deri</td>
                <td className="py-2 text-right">
                  d₅₀={lowFi.industrialAudit.meanFlowPoreNm} nm · δ_deri=
                  {genome.skinThicknessUm.toFixed(2)} µm
                </td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-600">Skid İçi Kazan / Otomasyon</td>
                <td className="py-2 text-right">
                  {specs.vesselCountOnSkid}× 8&quot; UF · IP65 PLC + 5× Pnömatik Vana
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        {/* Right 7 cols: Production Bill of Materials (BOM) */}
        <section className="lg:col-span-7 bg-white border border-slate-200 p-4">
          <div className="flex items-baseline justify-between pb-2.5 mb-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              Üretim Malzeme Listesi (BOM — Bill of Materials)
            </h2>
            <span className="text-[11px] font-mono text-slate-500">
              {specs.bom.length} Alt Montaj · Toplam {specs.dryWeightKg.toLocaleString('tr-TR')} kg
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-1.5 font-medium">Kod</th>
                  <th className="py-1.5 font-medium">Alt Montaj / Bileşen</th>
                  <th className="py-1.5 font-medium">Malzeme</th>
                  <th className="py-1.5 font-medium text-right">Adet</th>
                  <th className="py-1.5 font-medium text-right">Kütle (kg)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {specs.bom.map((item) => (
                  <tr key={item.code}>
                    <td className="py-1.5 font-mono text-[11px] font-semibold text-sky-800 whitespace-nowrap pr-2">
                      {item.code}
                    </td>
                    <td className="py-1.5 pr-2">
                      <div className="font-medium text-slate-800">{item.name}</div>
                      <div className="text-[10.5px] font-mono text-slate-500">{item.spec}</div>
                    </td>
                    <td className="py-1.5 font-mono text-[11px] text-slate-700 whitespace-nowrap pr-2">
                      {item.material}
                    </td>
                    <td className="py-1.5 font-mono tabular-nums text-right text-slate-700 pr-2">
                      {item.qty}
                    </td>
                    <td className="py-1.5 font-mono tabular-nums text-right font-medium text-slate-900">
                      {item.totalMassKg.toLocaleString('tr-TR')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
