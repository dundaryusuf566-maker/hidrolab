import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, CheckCircle2, Download, Eye, FileText, Layers, Printer, RotateCcw, Scissors, Sparkles, XCircle } from 'lucide-react';
import {
  computeCadMetrics,
  type CadMetrics,
  type CadViewMode,
} from '../cad/membraneCad';
import {
  computePrintabilityAudit,
  exportManufacturingSpecSheet,
  type PrintableModuleFormat,
} from '../cad/printableMembraneCad';
import { GENOME_BOUNDS, isCeramicMaterial, MATERIAL_SPECS } from '../physics/lowFidelity';
import { inferMaterialClass, type MaterialClassId } from '../physics/materialStressAnalysis';
import type { EvaluatedCandidate, FeedProfile, MembraneGenome } from '../physics/types';
import { CadMaterialStressCard } from './CadMaterialStressCard';
import { CadViewport3D, type CadCameraPreset, type CadViewportHandle } from './CadViewport3D';

interface CadStudioViewProps {
  candidate: EvaluatedCandidate;
  championId: string;
  generation: number;
  feed: FeedProfile;
  onManualGenomeChange: (patch: Partial<MembraneGenome>) => void;
  onSelectChampion: () => void;
  onJumpToCfd: () => void;
  onJumpToMachineCad?: () => void;
}

function downloadTextFile(filename: string, content: string, mime = 'model/stl') {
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

function downloadBinaryFile(filename: string, buffer: ArrayBuffer, mime = 'application/sla') {
  const blob = new Blob([buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const CadStudioView: React.FC<CadStudioViewProps> = ({
  candidate,
  championId,
  generation,
  feed,
  onManualGenomeChange,
  onSelectChampion,
  onJumpToCfd,
  onJumpToMachineCad,
}) => {
  const { genome, lowFi } = candidate;
  const isChampion = genome.id === championId;
  const audit = lowFi.industrialAudit;
  const viewportRef = useRef<CadViewportHandle | null>(null);

  const [cadMode, setCadMode] = useState<CadViewMode>('printable');
  const [printableFormat, setPrintableFormat] = useState<PrintableModuleFormat>('cassette_47mm');
  const [cutawayRatio, setCutawayRatio] = useState<number>(0);
  const [wireframe, setWireframe] = useState<boolean>(false);
  const [showFlowGuide, setShowFlowGuide] = useState<boolean>(true);
  const [showMicrostructure, setShowMicrostructure] = useState<boolean>(true);
  const [selectedMaterialClass, setSelectedMaterialClass] = useState<MaterialClassId>(() =>
    inferMaterialClass(genome.material)
  );
  const [metrics, setMetrics] = useState<CadMetrics>(() => computeCadMetrics(genome, feed));
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Sync material class whenever the underlying genome.material changes externally
  useEffect(() => {
    setSelectedMaterialClass(inferMaterialClass(genome.material));
  }, [genome.material]);

  const handleSelectMaterialClass = useCallback(
    (nextClass: MaterialClassId) => {
      setSelectedMaterialClass(nextClass);
      if (nextClass === 'ceramic' && !isCeramicMaterial(genome.material)) {
        onManualGenomeChange({ material: 'Ceramic_Al2O3' });
      } else if (nextClass === 'polymer' && isCeramicMaterial(genome.material)) {
        onManualGenomeChange({ material: 'PVDF' });
      }
    },
    [genome.material, onManualGenomeChange]
  );

  const printAudit = useMemo(
    () => computePrintabilityAudit(genome, printableFormat),
    [genome, printableFormat]
  );

  const handleMetricsComputed = useCallback((m: CadMetrics) => {
    setMetrics(m);
  }, []);

  const handlePreset = (preset: CadCameraPreset) => {
    viewportRef.current?.applyCameraPreset(preset);
  };

  const handleExportStl = (target: CadViewMode) => {
    if (target === 'printable') {
      const bin = viewportRef.current?.exportBinaryStl(printableFormat);
      if (!bin) return;
      const fmtTag = printableFormat === 'cassette_47mm' ? '47mm-cassette' : '2510-cartridge';
      const filename = `hidrolab-1to1mm-${fmtTag}-${genome.id.toLowerCase()}.stl`;
      downloadBinaryFile(filename, bin, 'application/sla');
      setExportNotice(
        `1:1 mm print-ready binary STL downloaded (${filename} · ${printAudit.boundingBoxMm.x}×${printAudit.boundingBoxMm.z}×${printAudit.boundingBoxMm.y} mm · Z-up)`
      );
      window.setTimeout(() => setExportNotice(null), 5000);
      return;
    }
    const stl = viewportRef.current?.exportStl(target);
    if (!stl) return;
    const filename =
      target === 'patch'
        ? `hidrolab-membrane-patch-${genome.id.toLowerCase()}.stl`
        : `hidrolab-pore-cad-${genome.id.toLowerCase()}.stl`;
    downloadTextFile(filename, stl, 'application/sla');
    setExportNotice(
      target === 'patch'
        ? `Membrane micro-patch STL exported (${filename})`
        : `Single-pore CAD STL exported (${filename})`
    );
    window.setTimeout(() => setExportNotice(null), 4000);
  };

  const handleExportSpecSheet = () => {
    const txt = exportManufacturingSpecSheet(genome, lowFi, feed, printAudit);
    const fmtTag = printableFormat === 'cassette_47mm' ? '47mm-cassette' : '2510-cartridge';
    const filename = `hidrolab-manufacturing-spec-${fmtTag}-${genome.id.toLowerCase()}.txt`;
    downloadTextFile(filename, txt, 'text/plain;charset=utf-8');
    setExportNotice(`1:1 manufacturing & slicer spec sheet downloaded (${filename})`);
    window.setTimeout(() => setExportNotice(null), 4000);
  };

  const matSpec = MATERIAL_SPECS[genome.material];

  return (
    <div className="space-y-5">
      {/* Top CAD Header & Mode Bar */}
      <div className="bg-white border border-slate-200 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg font-semibold text-slate-900">
                3D Parametric Membrane &amp; Pore CAD Studio
              </h2>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span
                data-testid="cad-champion-status"
                className={`text-xs font-mono font-medium ${
                  isChampion ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {isChampion
                  ? `Winning Champion (#1 · Generation ${generation})`
                  : `Selected Candidate (${genome.id})`}
              </span>
              {!isChampion && (
                <button
                  type="button"
                  onClick={onSelectChampion}
                  className="text-xs font-medium text-sky-700 hover:text-sky-900 underline whitespace-nowrap"
                >
                  Back to Winning Champion ({championId})
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              Active Genome: <span className="text-slate-900 font-medium">{genome.id}</span> ·{' '}
              {matSpec.label} · d₅₀={audit.meanFlowPoreNm} nm · σ_p={genome.poreSizeSigma.toFixed(2)} ·
              δ_deri={genome.skinThicknessUm.toFixed(2)} µm · ζ={genome.zetaPotentialMv.toFixed(0)} mV
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Primary CAD Model Mode Switcher */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              <button
                type="button"
                data-testid="cad-mode-printable"
                onClick={() => {
                  setCadMode('printable');
                  setCutawayRatio(0);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  cadMode === 'printable'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Printer className="w-3.5 h-3.5 text-emerald-700" />
                1:1 Print-Ready Cartridge (mm)
              </button>
              <button
                type="button"
                data-testid="cad-mode-patch"
                onClick={() => {
                  setCadMode('patch');
                  setCutawayRatio(0.42);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  cadMode === 'patch'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Micro-Patch
              </button>
              <button
                type="button"
                data-testid="cad-mode-pore"
                onClick={() => {
                  setCadMode('pore');
                  setCutawayRatio(0.42);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  cadMode === 'pore'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Box className="w-3.5 h-3.5" />
                Single Pore
              </button>
            </div>

            <button
              type="button"
              data-testid="cad-export-spec"
              onClick={handleExportSpecSheet}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 transition-colors"
            >
              <FileText className="w-3.5 h-3.5" />
              Spec Sheet (.txt)
            </button>

            <button
              type="button"
              data-testid="cad-export-1to1-stl"
              onClick={() => handleExportStl('printable')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              1:1 Print STL (.stl)
            </button>

            {cadMode !== 'printable' && (
              <button
                type="button"
                onClick={() => handleExportStl(cadMode)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded whitespace-nowrap shrink-0 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                {cadMode === 'patch' ? 'Patch STL' : 'Pore STL'}
              </button>
            )}
          </div>
        </div>

        {/* Printable Format Selector Bar when in 1:1 Print-Ready Mode */}
        {cadMode === 'printable' && (
          <div className="mt-3 px-3.5 py-2.5 bg-emerald-50/60 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-emerald-950">
                1:1 Industrial Housing Standard:
              </span>
              <div className="flex items-center gap-1 p-0.5 bg-white border border-emerald-200 rounded">
                <button
                  type="button"
                  data-testid="cad-format-cassette47"
                  onClick={() => setPrintableFormat('cassette_47mm')}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                    printableFormat === 'cassette_47mm'
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Ø47 mm ASTM Test Cassette
                </button>
                <button
                  type="button"
                  data-testid="cad-format-cartridge2510"
                  onClick={() => setPrintableFormat('cartridge_2510')}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                    printableFormat === 'cartridge_2510'
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  2.5&quot; × 10&quot; Industrial Cartridge (2510)
                </button>
              </div>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-emerald-900">
              {printAudit.boundingBoxMm.x} × {printAudit.boundingBoxMm.z} × {printAudit.boundingBoxMm.y} mm ·{' '}
              {printAudit.estimatedMassGrams} g ({matSpec.shortLabel}) · Watertight 360° STL (Z-up)
            </div>
          </div>
        )}

        {exportNotice && (
          <div className="mt-3 px-3 py-2 bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-mono">
            {exportNotice}
          </div>
        )}

        {/* Main 8/4 Split: Interactive 3D Viewport + Engineering Metrology & Live Parametric Controls */}
        <div className="mt-4 grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left 8 Columns: 3D CAD Stage + Bottom Dock Controls */}
          <div className="xl:col-span-8 space-y-3">
            <CadViewport3D
              ref={viewportRef}
              mode={cadMode}
              printableFormat={printableFormat}
              genome={genome}
              feed={feed}
              materialClass={selectedMaterialClass}
              showMicrostructure={showMicrostructure}
              cutawayRatio={cutawayRatio}
              wireframe={wireframe}
              showFlowGuide={showFlowGuide}
              onMetricsComputed={handleMetricsComputed}
            />

            {/* Clean Non-Occluding Dock Below the WebGL Canvas */}
            <div className="bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-slate-600 mr-0.5">Camera:</span>
                {(
                  [
                    { id: 'isometric', label: 'Isometric' },
                    { id: 'section', label: 'Cut-away' },
                    { id: 'top', label: 'Top' },
                    { id: 'throat', label: cadMode === 'patch' ? 'Close-up' : 'Throat Focus' },
                  ] as Array<{ id: CadCameraPreset; label: string }>
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handlePreset(p.id)}
                    className="px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded whitespace-nowrap shrink-0 transition-colors"
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <label className="flex items-center gap-1.5 text-xs text-slate-700">
                  <Scissors className="w-3.5 h-3.5 text-slate-500" />
                  <span className="whitespace-nowrap">Cut-away</span>
                  <input
                    type="range"
                    min={0}
                    max={0.85}
                    step={0.05}
                    value={cutawayRatio}
                    onChange={(e) => setCutawayRatio(Number(e.target.value))}
                    aria-label="CAD cut-away ratio"
                    className="w-20 accent-sky-700"
                  />
                  <span className="font-mono tabular-nums w-8 text-right">
                    {Math.round((cutawayRatio / 0.85) * 100)}%
                  </span>
                </label>

                <button
                  type="button"
                  data-testid="cad-microstructure-toggle"
                  onClick={() => setShowMicrostructure((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium border rounded whitespace-nowrap shrink-0 transition-colors ${
                    showMicrostructure
                      ? 'border-teal-700 bg-teal-50 text-teal-900'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Microstructure Texture
                </button>

                {showMicrostructure && (
                  <div
                    className="flex items-center gap-0.5 p-0.5 bg-white border border-slate-300 rounded"
                    aria-label="3D microstructure material texture"
                  >
                    {(
                      [
                        { id: 'polymer', label: 'Polymer' },
                        { id: 'ceramic', label: 'Ceramic' },
                        { id: 'composite', label: 'Composite' },
                      ] as Array<{ id: MaterialClassId; label: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        data-testid={`cad-micro-class-${m.id}`}
                        onClick={() => handleSelectMaterialClass(m.id)}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap transition-colors ${
                          selectedMaterialClass === m.id
                            ? m.id === 'ceramic'
                              ? 'bg-amber-700 text-white'
                              : m.id === 'composite'
                                ? 'bg-teal-700 text-white'
                                : 'bg-sky-700 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setWireframe((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium border rounded whitespace-nowrap shrink-0 transition-colors ${
                    wireframe
                      ? 'border-sky-700 bg-sky-50 text-sky-900'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  Wireframe
                </button>

                <button
                  type="button"
                  onClick={() => setShowFlowGuide((v) => !v)}
                  className={`px-2.5 py-1 text-xs font-medium border rounded whitespace-nowrap shrink-0 transition-colors ${
                    showFlowGuide
                      ? 'border-sky-700 bg-sky-50 text-sky-900'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  {cadMode === 'patch' ? 'Flow Direction' : 'Center Axis'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setCutawayRatio(cadMode === 'printable' ? 0 : 0.42);
                    setWireframe(false);
                    setShowMicrostructure(true);
                    handlePreset('isometric');
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
                  title="Reset view"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
              </div>
            </div>

            {/* Technical Structural Legend Strip */}
            <div className="bg-white border border-slate-200 px-4 py-3 text-xs text-slate-600">
              {cadMode === 'printable' ? (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-slate-900">
                      {printAudit.formatLabel} — Geometry Ready for Direct Manufacturing &amp; 3D Printing:
                    </strong>
                    <span className="font-mono text-emerald-800 font-medium whitespace-nowrap">
                      {printAudit.oRingStandard} · Min. Wall {printAudit.minWallThicknessMm} mm
                    </span>
                  </div>
                  <p>
                    <span className="text-slate-800 font-medium">Housing Fit:</span>{' '}
                    {printAudit.housingCompatibility}. The exported binary STL is at true 1:1 millimetre
                    scale, uncut (fully closed 360°) and oriented Z-up for the print bed;
                    it can be printed straight from PrusaSlicer, Bambu Studio, Cura or SolidWorks without rescaling
                    and fitted to the plant.
                  </p>
                </div>
              ) : cadMode === 'patch' ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <strong className="text-slate-900">Membrane Micro-Patch Structure (2.0 × 2.0 µm):</strong>{' '}
                    Selective active skin on top ({metrics.activeSkinUm} µm), an asymmetric phase-inversion sponge layer in the middle, a mechanical support layer at the bottom ({metrics.supportLayerUm} µm) and a stainless AISI 316L lab test clamp.
                  </div>
                  <span className="font-mono text-slate-500 whitespace-nowrap">
                    Rotate: Left Click · Zoom: Wheel
                  </span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <strong className="text-slate-900">Agent Pore Geometry:</strong>{' '}
                    A tortuous (τ={genome.tortuosity.toFixed(2)}) and narrowing (taper={genome.taperRatio.toFixed(2)}) channel inside a half-cut solid block, a copper critical-throat ring (d={metrics.throatDiameterNm} nm), a droplet with θ={metrics.contactAngleDeg}° contact angle on the top edge and a feed colloid ({feed.particleMeanNm} nm).
                  </div>
                  <span className="font-mono text-slate-500 whitespace-nowrap">
                    λ = {metrics.stericRatioLambda} ({metrics.stericRatioLambda >= 0.92 ? 'Steric Retention' : 'Partial Pass'})
                  </span>
                </div>
              )}
            </div>

            {/* Material-Class Manufacturability & Mechanical Stress Resistance Analysis */}
            <CadMaterialStressCard
              genome={genome}
              lowFi={lowFi}
              feed={feed}
              selectedClass={selectedMaterialClass}
              onSelectClass={handleSelectMaterialClass}
            />
          </div>

          {/* Right 4 Columns: 1:1 DFM Printability Audit + CAD Metrology + Live Parametric Genome Tuning */}
          <div className="xl:col-span-4 space-y-4">
            {/* 1:1 DFM & Printability Audit Card (Always Visible in Printable Mode) */}
            {cadMode === 'printable' && (
              <div
                data-testid="cad-dfm-audit-card"
                className="border border-emerald-200 bg-emerald-50/40 p-4"
              >
                <div className="flex items-baseline justify-between border-b border-emerald-200 pb-2 mb-2.5">
                  <span className="text-xs font-semibold text-emerald-950">
                    1:1 Manufacturing &amp; 3D Print (DFM) Audit
                  </span>
                  <span className="text-[11px] font-mono font-semibold text-emerald-700">
                    {printAudit.watertightReady ? 'PRINT READY ✓' : 'KONTROL'}
                  </span>
                </div>
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-emerald-100 font-mono tabular-nums text-slate-800">
                    <tr>
                      <td className="py-1.5 font-sans text-slate-600">1:1 Outer Size (X×Y×Z)</td>
                      <td className="py-1.5 text-right font-semibold">
                        {printAudit.boundingBoxMm.x} × {printAudit.boundingBoxMm.z} ×{' '}
                        {printAudit.boundingBoxMm.y} mm
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-slate-600">Solid Volume · Est. Mass</td>
                      <td className="py-1.5 text-right">
                        {printAudit.volumeCm3} cm³ · <strong>{printAudit.estimatedMassGrams} g</strong>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-slate-600">Min. Wall · Active Area</td>
                      <td className="py-1.5 text-right">
                        {printAudit.minWallThicknessMm} mm · {printAudit.activeFiltrationAreaCm2} cm²
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-slate-600">Channel / Fin Count</td>
                      <td className="py-1.5 text-right">
                        {printAudit.channelCount} channels · {printAudit.pleatOrRibCount} supports
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-slate-600">Sealing O-Ring</td>
                      <td className="py-1.5 text-right">{printAudit.oRingStandard}</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-slate-600">Suggested Layer / STL</td>
                      <td className="py-1.5 text-right">
                        {printAudit.recommendedLayerHeightMm.toFixed(2)} mm ·{' '}
                        {printAudit.triangleCount.toLocaleString('en-US')} triangles
                      </td>
                    </tr>
                  </tbody>
                </table>
                <div className="mt-2.5 pt-2 border-t border-emerald-200 text-[11px] text-slate-700 leading-relaxed">
                  <strong className="text-slate-900">Manufacturing Route:</strong>{' '}
                  {printAudit.recommendedProcess}
                </div>
              </div>
            )}

            {/* CAD Metrology Readout Table */}
            <div className="border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-baseline justify-between border-b border-slate-200 pb-2.5 mb-3">
                <span className="text-xs font-semibold text-slate-900">
                  CAD Geometric Metrology
                </span>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums" data-testid="cad-tri-count">
                  {metrics.triangleCount.toLocaleString('en-US')} triangles
                </span>
              </div>

              <table className="w-full text-xs">
                <tbody className="divide-y divide-slate-200 font-mono tabular-nums text-slate-800">
                  <tr>
                    <td className="py-1.5 font-sans text-slate-600">Inlet / Throat / Outlet Diameter</td>
                    <td className="py-1.5 text-right font-semibold">
                      {metrics.inletDiameterNm} /{' '}
                      <span className="text-amber-700">{metrics.throatDiameterNm}</span> /{' '}
                      {metrics.outletDiameterNm} nm
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-sans text-slate-600">Effective Channel Length (δ · τ)</td>
                    <td className="py-1.5 text-right">{metrics.poreChannelLengthUm} µm</td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-sans text-slate-600">Surface Pore Density</td>
                    <td className="py-1.5 text-right">
                      {metrics.surfacePoreDensityPerUm2.toLocaleString('en-US')} /µm²
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-sans text-slate-600">Specific Internal Surface Area (Sᵥ)</td>
                    <td className="py-1.5 text-right">{metrics.specificSurfaceAreaM2PerCm3} m²/cm³</td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-sans text-slate-600">Steric Ratio (d_part / d_throat)</td>
                    <td className="py-1.5 text-right">
                      λ = {metrics.stericRatioLambda} ({metrics.stericRejectionPct}%)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-sans text-slate-600">Contact Angle (Meniscus θ)</td>
                    <td className="py-1.5 text-right">{metrics.contactAngleDeg}°</td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-sans text-slate-600">ASTM F316 d₅₀ / dₘₐₓ (Bubble Point)</td>
                    <td className="py-1.5 text-right font-semibold">
                      {audit.meanFlowPoreNm} / {audit.maxPoreBubblePointNm} nm ({audit.poreUniformityRatio}×)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-sans text-slate-600">Bubble Point P_BP · MWCO</td>
                    <td className="py-1.5 text-right">
                      {audit.bubblePointPressureBar} bar · {audit.mwcoKda} kDa
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-sans text-slate-600">EPA LRV (60 nm) · Zeta (ζ)</td>
                    <td className="py-1.5 text-right">
                      LRV {audit.lrv100Nm.toFixed(2)} · {metrics.zetaPotentialMv} mV
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-sans text-slate-600">Loeb-Sourirajan Skin / Support</td>
                    <td className="py-1.5 text-right">
                      {metrics.activeSkinUm} / {metrics.supportLayerUm} µm
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-sans text-slate-600">Analytical 24 h Flux &amp; Rejection</td>
                    <td className="py-1.5 text-right">
                      {lowFi.flux24hLmh.toFixed(1)} LMH · {lowFi.rejectionPct.toFixed(1)}%
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* ASTM F316 / EPA / ISO Industrial Pore Standard Compliance Card */}
            <div className="border border-slate-200 bg-white p-4">
              <div className="flex items-baseline justify-between border-b border-slate-200 pb-2 mb-2.5">
                <span className="text-xs font-semibold text-slate-900">
                  Industrial Pore Standards Audit (proxy)
                </span>
                <span
                  data-testid="cad-industrial-grade"
                  className={`text-[11px] font-mono font-semibold ${
                    audit.grade === 'ISO_ASTM_A'
                      ? 'text-emerald-700'
                      : audit.grade === 'COMMERCIAL_B'
                        ? 'text-sky-700'
                        : 'text-amber-700'
                  }`}
                >
                  {audit.grade === 'ISO_ASTM_A'
                    ? 'ISO/ASTM Class A'
                    : audit.grade === 'COMMERCIAL_B'
                      ? 'Commercial Class B'
                      : 'R&amp;D Prototype'}{' '}
                  ({audit.passedCount}/{audit.totalGates})
                </span>
              </div>

              <div className="divide-y divide-slate-100 text-[11px]">
                {audit.gates.map((gate) => (
                  <div key={gate.id} className="py-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {gate.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                      )}
                      <span className="text-slate-700 truncate">
                        <strong className="font-mono text-slate-900">{gate.code}</strong> · {gate.label}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-right shrink-0 text-slate-800">
                      {gate.measured}{' '}
                      <span className="text-slate-400">({gate.requirement})</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Live Parametric Genome Sliders (instantly updates 3D CAD + CFD) */}
            <div className="border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <span className="text-xs font-semibold text-slate-900">
                  Live Parametric Geometry Tuning
                </span>
                <span className="text-[11px] text-slate-500">CAD + CFD in Sync</span>
              </div>

              <div className="space-y-2.5 text-xs">
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600">Pore Diameter (d_p)</span>
                    <span className="font-mono tabular-nums font-medium">
                      {genome.poreDiameterNm.toFixed(1)} nm
                    </span>
                  </div>
                  <input
                    type="range"
                    min={GENOME_BOUNDS.poreDiameterNm.min}
                    max={GENOME_BOUNDS.poreDiameterNm.max}
                    step={1}
                    value={genome.poreDiameterNm}
                    onChange={(e) =>
                      onManualGenomeChange({ poreDiameterNm: Number(e.target.value) })
                    }
                    className="w-full accent-sky-700"
                  />
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600">Porosity (ε)</span>
                    <span className="font-mono tabular-nums font-medium">
                      {(genome.porosity * 100).toFixed(1)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={GENOME_BOUNDS.porosity.min}
                    max={GENOME_BOUNDS.porosity.max}
                    step={0.01}
                    value={genome.porosity}
                    onChange={(e) => onManualGenomeChange({ porosity: Number(e.target.value) })}
                    className="w-full accent-sky-700"
                  />
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600">Membrane Thickness (δ)</span>
                    <span className="font-mono tabular-nums font-medium">
                      {genome.thicknessUm.toFixed(0)} µm
                    </span>
                  </div>
                  <input
                    type="range"
                    min={GENOME_BOUNDS.thicknessUm.min}
                    max={GENOME_BOUNDS.thicknessUm.max}
                    step={5}
                    value={genome.thicknessUm}
                    onChange={(e) => onManualGenomeChange({ thicknessUm: Number(e.target.value) })}
                    className="w-full accent-sky-700"
                  />
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600">Tortuosity (τ)</span>
                    <span className="font-mono tabular-nums font-medium">
                      {genome.tortuosity.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={GENOME_BOUNDS.tortuosity.min}
                    max={GENOME_BOUNDS.tortuosity.max}
                    step={0.05}
                    value={genome.tortuosity}
                    onChange={(e) => onManualGenomeChange({ tortuosity: Number(e.target.value) })}
                    className="w-full accent-sky-700"
                  />
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600">Throat Taper (Taper Ratio)</span>
                    <span className="font-mono tabular-nums font-medium">
                      {genome.taperRatio.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={GENOME_BOUNDS.taperRatio.min}
                    max={GENOME_BOUNDS.taperRatio.max}
                    step={0.05}
                    value={genome.taperRatio}
                    onChange={(e) => onManualGenomeChange({ taperRatio: Number(e.target.value) })}
                    className="w-full accent-sky-700"
                  />
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600">Active Selective Skin (δ_skin)</span>
                    <span className="font-mono tabular-nums font-medium">
                      {genome.skinThicknessUm.toFixed(2)} µm
                    </span>
                  </div>
                  <input
                    type="range"
                    min={GENOME_BOUNDS.skinThicknessUm.min}
                    max={GENOME_BOUNDS.skinThicknessUm.max}
                    step={0.1}
                    value={genome.skinThicknessUm}
                    onChange={(e) =>
                      onManualGenomeChange({ skinThicknessUm: Number(e.target.value) })
                    }
                    className="w-full accent-sky-700"
                  />
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600">Pore Size Spread (σ_p · ASTM F316)</span>
                    <span className="font-mono tabular-nums font-medium">
                      {genome.poreSizeSigma.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={GENOME_BOUNDS.poreSizeSigma.min}
                    max={GENOME_BOUNDS.poreSizeSigma.max}
                    step={0.01}
                    value={genome.poreSizeSigma}
                    onChange={(e) =>
                      onManualGenomeChange({ poreSizeSigma: Number(e.target.value) })
                    }
                    className="w-full accent-sky-700"
                  />
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600">Surface Contact Angle (θ)</span>
                    <span className="font-mono tabular-nums font-medium">
                      {genome.surfaceHydrophilicityDeg.toFixed(0)}°
                    </span>
                  </div>
                  <input
                    type="range"
                    min={GENOME_BOUNDS.surfaceHydrophilicityDeg.min}
                    max={GENOME_BOUNDS.surfaceHydrophilicityDeg.max}
                    step={1}
                    value={genome.surfaceHydrophilicityDeg}
                    onChange={(e) =>
                      onManualGenomeChange({ surfaceHydrophilicityDeg: Number(e.target.value) })
                    }
                    className="w-full accent-sky-700"
                  />
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600">Surface Zeta Potential (ζ)</span>
                    <span className="font-mono tabular-nums font-medium">
                      {genome.zetaPotentialMv.toFixed(0)} mV
                    </span>
                  </div>
                  <input
                    type="range"
                    min={GENOME_BOUNDS.zetaPotentialMv.min}
                    max={GENOME_BOUNDS.zetaPotentialMv.max}
                    step={1}
                    value={genome.zetaPotentialMv}
                    onChange={(e) =>
                      onManualGenomeChange({ zetaPotentialMv: Number(e.target.value) })
                    }
                    className="w-full accent-sky-700"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                {onJumpToMachineCad && (
                  <button
                    type="button"
                    onClick={onJumpToMachineCad}
                    className="px-3 py-1.5 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded whitespace-nowrap shrink-0 transition-colors"
                  >
                    Run in Machine Simulation →
                  </button>
                )}
                <button
                  type="button"
                  onClick={onJumpToCfd}
                  className="px-3 py-1.5 text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded whitespace-nowrap shrink-0 transition-colors ml-auto"
                >
                  Go to CFD Validation →
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
