import React, { useMemo, useState } from 'react';
import { Check, Download, FileSpreadsheet, Play, RotateCcw, StepForward } from 'lucide-react';
import {
  computeCfdCsvStats,
  exportCfdFieldCsv,
  exportCfdParticlesAndFoulingCsv,
  type LbmSolverState,
} from '../physics/cfdSolver';
import { getParticleDistributionCurve, MATERIAL_SPECS } from '../physics/lowFidelity';
import type {
  AmrSensitivity,
  CfdFieldMode,
  CfdValidationResult,
  CollisionScheme,
  EvaluatedCandidate,
  FeedProfile,
} from '../physics/types';
import { CfdCanvas } from './CfdCanvas';
import { PollutantAccumulationChart } from './PollutantAccumulationChart';

interface CfdValidationViewProps {
  candidate: EvaluatedCandidate;
  feed: FeedProfile;
  solver: LbmSolverState;
  cfdResult: CfdValidationResult | null;
  isSolving: boolean;
  renderTick: number;
  fieldMode: CfdFieldMode;
  onFieldModeChange: (mode: CfdFieldMode) => void;
  amrEnabled: boolean;
  onAmrEnabledChange: (enabled: boolean) => void;
  amrSensitivity: AmrSensitivity;
  onAmrSensitivityChange: (sens: AmrSensitivity) => void;
  showAmrGrid: boolean;
  onShowAmrGridChange: (show: boolean) => void;
  collisionScheme: CollisionScheme;
  onCollisionSchemeChange: (scheme: CollisionScheme) => void;
  onRunFullCfd: () => void;
  onStepCfd: () => void;
  onResetCfd: () => void;
}

export const CfdValidationView: React.FC<CfdValidationViewProps> = ({
  candidate,
  feed,
  solver,
  cfdResult,
  isSolving,
  renderTick,
  fieldMode,
  onFieldModeChange,
  amrEnabled,
  onAmrEnabledChange,
  amrSensitivity,
  onAmrSensitivityChange,
  showAmrGrid,
  onShowAmrGridChange,
  collisionScheme,
  onCollisionSchemeChange,
  onRunFullCfd,
  onStepCfd,
  onResetCfd,
}) => {
  const { genome, lowFi } = candidate;
  const distCurve = getParticleDistributionCurve(genome, feed);
  const pressureProfile = cfdResult?.axialPressureProfile ?? [];
  const audit = cfdResult?.industrialAudit;
  const residualHistory = audit?.residualHistory ?? [];

  const [csvIncludeAmrFine, setCsvIncludeAmrFine] = useState(true);
  const [csvDelimiter, setCsvDelimiter] = useState<',' | ';'>(',');
  const [csvIncludeHeader, setCsvIncludeHeader] = useState(true);
  const [lastExportInfo, setLastExportInfo] = useState<{
    filename: string;
    rows: number;
    sizeKb: number;
  } | null>(null);

  const csvStats = useMemo(
    () => computeCfdCsvStats(solver, csvIncludeAmrFine),
    [solver, csvIncludeAmrFine, renderTick, amrEnabled, amrSensitivity]
  );

  const triggerCsvDownload = (csvContent: string, filename: string, rowCount: number) => {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setLastExportInfo({
      filename,
      rows: rowCount,
      sizeKb: Math.max(1, Math.round(blob.size / 1024)),
    });
  };

  const handleExportFullFlowCsv = () => {
    const csv = exportCfdFieldCsv(solver, {
      includeAmrFine: csvIncludeAmrFine,
      includeMetadataHeader: csvIncludeHeader,
      delimiter: csvDelimiter,
      includeBom: csvDelimiter === ';',
      cfdResult,
    });
    const scopeTag = csvIncludeAmrFine && solver.amrEnabled ? 'l0-amr2x' : 'l0';
    const filename = `hidrolab-cfd-akis-alani-${genome.id.toLowerCase()}-${collisionScheme.toLowerCase()}-${scopeTag}.csv`;
    triggerCsvDownload(csv, filename, csvStats.totalRows);
  };

  const handleExportParticlesCsv = () => {
    const csv = exportCfdParticlesAndFoulingCsv(solver, csvDelimiter, csvDelimiter === ';');
    const filename = `hidrolab-cfd-partikul-tikanma-${genome.id.toLowerCase()}.csv`;
    triggerCsvDownload(csv, filename, solver.particles.length + solver.foulingHistory.length);
  };

  // Shared SVG chart geometry
  const pW = 420;
  const pH = 185;
  const padL = 46;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const innerW = pW - padL - padR;
  const innerH = pH - padT - padB;

  const pMax = Math.max(feed.operatingTmpBar, 0.5);
  const pressurePath = pressureProfile
    .map((p, idx) => {
      const x = padL + (idx / Math.max(pressureProfile.length - 1, 1)) * innerW;
      const y = padT + innerH - (p / pMax) * innerH;
      return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  // Particle distribution vs steric rejection SVG
  const densityPath = distCurve
    .map((pt, i) => {
      const x = padL + ((pt.diameterNm - 5) / 155) * innerW;
      const y = padT + innerH - (pt.particleDensity / 100) * innerH;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
  const rejPath = distCurve
    .map((pt, i) => {
      const x = padL + ((pt.diameterNm - 5) / 155) * innerW;
      const y = padT + innerH - (pt.rejectionPct / 100) * innerH;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
  const poreLineX = padL + ((genome.poreDiameterNm - 5) / 155) * innerW;

  // Log10 L2 Residual Convergence SVG (y-range: 10^-4 to 10^0)
  const logMin = -4;
  const logMax = 0;
  const maxIter = Math.max(residualHistory[residualHistory.length - 1]?.iter ?? 120, 40);
  const residualPath = residualHistory
    .map((pt, i) => {
      const x = padL + (pt.iter / maxIter) * innerW;
      const logVal = Math.max(logMin, Math.min(logMax, Math.log10(Math.max(pt.residual, 1e-6))));
      const frac = (logVal - logMin) / (logMax - logMin);
      const y = padT + innerH - frac * innerH;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  const statusText = !cfdResult
    ? 'Bekliyor'
    : cfdResult.status === 'validated'
      ? 'Doğrulandı'
      : cfdResult.status === 'warning'
        ? 'Model Sapması'
        : 'Iraksadı';
  const statusColor = !cfdResult
    ? 'text-slate-500'
    : cfdResult.status === 'validated'
      ? 'text-emerald-700'
      : cfdResult.status === 'warning'
        ? 'text-amber-700'
        : 'text-rose-700';

  const continuityGood = (audit?.continuityErrorPct ?? 0) <= 3.0;

  return (
    <div className="space-y-5">
      {/* Header & Controls Row */}
      <div className="bg-white border border-slate-200 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Endüstriyel 2D Lattice-Boltzmann (D2Q9-{collisionScheme}) CFD Doğrulama Tezgahı
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Aktif Aday: <span className="font-mono text-slate-800">{genome.id}</span> ·{' '}
              {MATERIAL_SPECS[genome.material].label} · Gözenek {genome.poreDiameterNm.toFixed(1)} nm ·{' '}
              Besleme: {feed.name}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              {(['velocity', 'pressure', 'vorticity'] as CfdFieldMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onFieldModeChange(mode)}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    fieldMode === mode
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {mode === 'velocity' ? 'Hız Alanı |u|' : mode === 'pressure' ? 'Basınç ΔP' : 'Girdap / Kayma'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onRunFullCfd}
              disabled={isSolving}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded whitespace-nowrap shrink-0 transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              {isSolving ? 'Çözülüyor...' : 'Tam CFD Çöz (120 İterasyon)'}
            </button>

            <button
              type="button"
              onClick={onStepCfd}
              disabled={isSolving}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 transition-colors"
            >
              <StepForward className="w-3.5 h-3.5" />
              +20 Adım
            </button>

            <button
              type="button"
              onClick={onResetCfd}
              disabled={isSolving}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 transition-colors"
              aria-label="CFD çözücüyü sıfırla"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Sıfırla
            </button>

            <button
              type="button"
              data-testid="cfd-export-csv-btn"
              onClick={handleExportFullFlowCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-300 hover:bg-sky-100 rounded whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Akış Alanı (.csv)
            </button>
          </div>
        </div>

        {/* Solver Operator + Adaptive Mesh Refinement (AMR) Control & Telemetry Strip */}
        <div className="mt-4 bg-slate-50 border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <label htmlFor="cfd-operator-select" className="text-xs text-slate-600 whitespace-nowrap">
                Çarpışma Operatörü:
              </label>
              <select
                id="cfd-operator-select"
                data-testid="cfd-operator-select"
                value={collisionScheme}
                disabled={isSolving}
                onChange={(e) => onCollisionSchemeChange(e.target.value as CollisionScheme)}
                className="px-2.5 py-1 text-xs font-mono bg-white border border-slate-300 rounded disabled:opacity-50"
              >
                <option value="TRT">D2Q9-TRT (Λ=3/16 · Duvar Doğru)</option>
                <option value="BGK">D2Q9-BGK (Tek Gevşeme)</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => onAmrEnabledChange(!amrEnabled)}
              className={`px-3 py-1.5 text-xs font-medium border rounded whitespace-nowrap shrink-0 transition-colors ${
                amrEnabled
                  ? 'bg-amber-600 text-white border-amber-600 hover:bg-amber-700'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {amrEnabled ? 'AMR 2× Aktif (Gözenek Boğazı)' : 'AMR Kapalı (Tekdüze L0)'}
            </button>

            <div className="flex items-center gap-1.5">
              <label htmlFor="amr-sensitivity-select" className="text-xs text-slate-600 whitespace-nowrap">
                İnceltme Eşiği:
              </label>
              <select
                id="amr-sensitivity-select"
                value={amrSensitivity}
                disabled={!amrEnabled}
                onChange={(e) => onAmrSensitivityChange(e.target.value as AmrSensitivity)}
                className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded disabled:opacity-50"
              >
                <option value="low">Düşük (Yalnızca Dar Boğazlar)</option>
                <option value="balanced">Dengeli (Boğaz + Yüksek Kayma)</option>
                <option value="high">Yüksek (Geniş Membran Bandı)</option>
              </select>
            </div>

            <button
              type="button"
              disabled={!amrEnabled}
              onClick={() => onShowAmrGridChange(!showAmrGrid)}
              className={`px-2.5 py-1.5 text-xs font-medium border rounded whitespace-nowrap shrink-0 disabled:opacity-40 transition-colors ${
                showAmrGrid && amrEnabled
                  ? 'border-amber-600 bg-amber-50 text-amber-900'
                  : 'border-slate-300 bg-white text-slate-600'
              }`}
            >
              AMR Kafes
            </button>
          </div>

          {cfdResult && (
            <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-slate-700">
              <div>
                <span className="font-sans text-slate-500 mr-1.5">L1 Blok:</span>
                <strong>
                  {cfdResult.amr.activeBlocks}/{cfdResult.amr.totalBlocks}
                </strong>{' '}
                <span className="text-slate-500">(%{cfdResult.amr.refinedAreaPct})</span>
              </div>
              <div>
                <span className="font-sans text-slate-500 mr-1.5">AMR Hızlanma:</span>
                <strong className="text-emerald-700" data-testid="amr-speedup">
                  {cfdResult.amr.speedupFactor.toFixed(2)}×
                </strong>{' '}
                <span className="text-slate-500">(%{cfdResult.amr.computeSavingPct} tasarruf)</span>
              </div>
              <div>
                <span className="font-sans text-slate-500 mr-1.5">Akustik τ:</span>
                <span>
                  {cfdResult.amr.tauCoarse.toFixed(2)} → {cfdResult.amr.tauFine.toFixed(2)}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Industrial CFD Verification & Conservation Audit Strip (V&V) */}
        {audit && (
          <div
            data-testid="industrial-cfd-audit"
            className="mt-3 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5"
          >
            <div className="border border-slate-200 bg-white px-3 py-2.5">
              <div className="text-[11px] text-slate-500">Kütle Korunum Hatası</div>
              <div
                className={`mt-0.5 text-sm font-mono font-semibold tabular-nums ${
                  continuityGood ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                %{audit.continuityErrorPct.toFixed(2)}
              </div>
              <div className="text-[10px] font-mono text-slate-400">
                |Q_in - Q_out| / Q_in
              </div>
            </div>

            <div className="border border-slate-200 bg-white px-3 py-2.5">
              <div className="text-[11px] text-slate-500">Sıkıştırılamazlık (Ma)</div>
              <div
                className={`mt-0.5 text-sm font-mono font-semibold tabular-nums ${
                  audit.incompressibleValid ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {audit.machMax.toFixed(4)}
              </div>
              <div className="text-[10px] font-mono text-slate-400">
                {audit.incompressibleValid ? 'Geçerli (Ma < 0.10)' : 'Limit Aşıldı'}
              </div>
            </div>

            <div className="border border-slate-200 bg-white px-3 py-2.5">
              <div className="text-[11px] text-slate-500">Gözenek Reynolds (Re_p)</div>
              <div className="mt-0.5 text-sm font-mono font-semibold tabular-nums text-slate-900">
                {audit.reynoldsPore.toExponential(2)}
              </div>
              <div className="text-[10px] font-mono text-slate-400">
                Stokes / Darcy Laminer
              </div>
            </div>

            <div className="border border-slate-200 bg-white px-3 py-2.5">
              <div className="text-[11px] text-slate-500">Darcy Geçirgenliği (K)</div>
              <div className="mt-0.5 text-sm font-mono font-semibold tabular-nums text-slate-900">
                {audit.darcyPermeabilityM2.toExponential(2)}
              </div>
              <div className="text-[10px] font-mono text-slate-400">
                m² (İçsel Matris K)
              </div>
            </div>

            <div className="border border-slate-200 bg-white px-3 py-2.5">
              <div className="text-[11px] text-slate-500">Peclet Sayısı (Pe)</div>
              <div className="mt-0.5 text-sm font-mono font-semibold tabular-nums text-slate-900">
                {audit.pecletNumber.toFixed(3)}
              </div>
              <div className="text-[10px] font-mono text-slate-400">
                Taşınım / Difüzyon
              </div>
            </div>

            <div className="border border-slate-200 bg-white px-3 py-2.5">
              <div className="text-[11px] text-slate-500">Duvar Kayma (τ_w)</div>
              <div className="mt-0.5 text-sm font-mono font-semibold tabular-nums text-slate-900">
                {audit.wallShearMeanPa.toFixed(1)} Pa
              </div>
              <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                Maks: {audit.wallShearMaxPa.toFixed(1)} Pa · Λ={audit.magicLambda.toFixed(4)}
              </div>
            </div>
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-8">
            <CfdCanvas
              solver={solver}
              renderTick={renderTick}
              fieldMode={fieldMode}
              showParticles={true}
              showVectors={true}
              showAmrGrid={showAmrGrid}
            />
          </div>

          {/* Side-by-side Low-Fi vs High-Fi Audit Table */}
          <div className="xl:col-span-4 border border-slate-200 bg-slate-50 p-4 space-y-4">
            <div className="flex items-baseline justify-between border-b border-slate-200 pb-2.5">
              <span className="text-xs font-semibold text-slate-900">Çift-Fidelite Doğrulama Özeti</span>
              <span className={`font-mono text-xs font-semibold ${statusColor}`}>{statusText}</span>
            </div>

            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200">
                  <th className="py-1.5 font-medium">Metrik</th>
                  <th className="py-1.5 text-right font-medium">Low-Fi</th>
                  <th className="py-1.5 text-right font-medium">High-Fi CFD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-mono tabular-nums text-slate-800">
                <tr>
                  <td className="py-2 font-sans text-slate-600">24s Akı (LMH)</td>
                  <td className="py-2 text-right">{lowFi.flux24hLmh.toFixed(1)}</td>
                  <td className="py-2 text-right font-semibold">
                    {cfdResult ? cfdResult.cfdFluxLmh.toFixed(1) : '—'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 font-sans text-slate-600">Giderim (%)</td>
                  <td className="py-2 text-right">{lowFi.rejectionPct.toFixed(2)}</td>
                  <td className="py-2 text-right font-semibold">
                    {cfdResult ? cfdResult.cfdRejectionPct.toFixed(2) : '—'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 font-sans text-slate-600">Gözeneklilik (ε)</td>
                  <td className="py-2 text-right">{(genome.porosity * 100).toFixed(1)}%</td>
                  <td className="py-2 text-right">
                    {cfdResult ? `${(cfdResult.effectivePorosity * 100).toFixed(1)}%` : '—'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 font-sans text-slate-600">Akı Sapması (ΔJ)</td>
                  <td className="py-2 text-right text-slate-400">Ref.</td>
                  <td className="py-2 text-right">
                    {cfdResult
                      ? `${cfdResult.fluxDeltaPct > 0 ? '+' : ''}${cfdResult.fluxDeltaPct.toFixed(1)}%`
                      : '—'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 font-sans text-slate-600">Maks. Gözenek Hızı</td>
                  <td className="py-2 text-right text-slate-400">—</td>
                  <td className="py-2 text-right">
                    {cfdResult ? `${cfdResult.maxVelocityMmS.toFixed(2)} mm/s` : '—'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 font-sans text-slate-600">Gevşeme (ω⁺ / ω⁻)</td>
                  <td className="py-2 text-right text-slate-400">{collisionScheme}</td>
                  <td className="py-2 text-right">
                    {audit ? `${audit.omegaPlus.toFixed(2)} / ${audit.omegaMinus.toFixed(2)}` : '—'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 font-sans text-slate-600">Gözenek Tıkanma</td>
                  <td className="py-2 text-right text-slate-400">—</td>
                  <td className="py-2 text-right font-semibold text-amber-700">
                    {cfdResult ? `%${cfdResult.poreCloggingPct.toFixed(1)}` : '—'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 font-sans text-slate-600">İterasyon / L₂ Artık</td>
                  <td className="py-2 text-right text-slate-400">—</td>
                  <td className="py-2 text-right">
                    {solver.iteration} / {solver.residual.toExponential(1)}
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Particle fate summary */}
            {cfdResult && (
              <div className="pt-2 border-t border-slate-200">
                <div className="text-xs font-medium text-slate-700 mb-2">
                  Lagrangian Partikül Takibi ({cfdResult.particlesTotal} kolloid)
                </div>
                <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums">
                  <div className="bg-white border border-slate-200 py-2">
                    <div className="text-sm font-semibold text-amber-700">{cfdResult.particlesRejected}</div>
                    <div className="text-[11px] font-sans text-slate-500">Tutulan</div>
                  </div>
                  <div className="bg-white border border-slate-200 py-2">
                    <div className="text-sm font-semibold text-rose-700">{cfdResult.particlesFouled}</div>
                    <div className="text-[11px] font-sans text-slate-500">Tıkanan</div>
                  </div>
                  <div className="bg-white border border-slate-200 py-2">
                    <div className="text-sm font-semibold text-emerald-700">{cfdResult.particlesPermeated}</div>
                    <div className="text-[11px] font-sans text-slate-500">Geçen</div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
        {/* Dedicated Full CFD Flow Field CSV Export Bar */}
        <div
          data-testid="cfd-csv-export-panel"
          className="mt-4 border border-slate-200 bg-slate-50 px-4 py-3 flex flex-col gap-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-sky-700 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  Akış Alanı Veri Dışa Aktarımı (CSV · ParaView / MATLAB / Python / Excel)
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  Sütunlar ({csvStats.columnCount}): x, y, x_um, y_um, grid_level, zone, solid, rho_lat, ux/uy (lat & mm/s), |u|, girdap, P (bar), τ_w (Pa)
                </div>
              </div>
            </div>

            <div
              data-testid="cfd-csv-stats"
              className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums text-slate-700"
            >
              <span>
                L0: <strong>{csvStats.l0CellCount.toLocaleString('tr-TR')}</strong>
              </span>
              <span>
                AMR L1: <strong className="text-amber-700">{csvStats.amrFineCellCount.toLocaleString('tr-TR')}</strong>
              </span>
              <span>
                Toplam: <strong className="text-sky-800">{csvStats.totalRows.toLocaleString('tr-TR')} satır</strong> (~{csvStats.estimatedSizeKb} KB)
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <label htmlFor="cfd-csv-scope-select" className="text-xs text-slate-600 whitespace-nowrap">
                  Kapsam:
                </label>
                <select
                  id="cfd-csv-scope-select"
                  data-testid="cfd-csv-scope-select"
                  value={csvIncludeAmrFine ? 'l0_amr' : 'l0_only'}
                  onChange={(e) => setCsvIncludeAmrFine(e.target.value === 'l0_amr')}
                  className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded"
                >
                  <option value="l0_amr">Tüm Alan (L0 + AMR 2× İnce Hücreler)</option>
                  <option value="l0_only">Yalnızca L0 Ana Kafes</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <label htmlFor="cfd-csv-delimiter-select" className="text-xs text-slate-600 whitespace-nowrap">
                  Ayırıcı:
                </label>
                <select
                  id="cfd-csv-delimiter-select"
                  data-testid="cfd-csv-delimiter-select"
                  value={csvDelimiter}
                  onChange={(e) => setCsvDelimiter(e.target.value as ',' | ';')}
                  className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded"
                >
                  <option value=",">Virgül (,) · ParaView / Python</option>
                  <option value=";">Noktalı Virgül (;) · TR Excel</option>
                </select>
              </div>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  data-testid="cfd-csv-header-toggle"
                  checked={csvIncludeHeader}
                  onChange={(e) => setCsvIncludeHeader(e.target.checked)}
                  className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                />
                V&V Meta Başlık (#)
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {lastExportInfo && (
                <span
                  data-testid="cfd-export-status"
                  className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-700"
                >
                  <Check className="w-3.5 h-3.5" />
                  {lastExportInfo.rows.toLocaleString('tr-TR')} satır ({lastExportInfo.sizeKb} KB) indirildi
                </span>
              )}

              <button
                type="button"
                data-testid="cfd-export-particles-btn"
                onClick={handleExportParticlesCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded whitespace-nowrap shrink-0 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Partikül & Tıkanma (.csv)
              </button>

              <button
                type="button"
                data-testid="cfd-export-full-field-btn"
                onClick={handleExportFullFlowCsv}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded whitespace-nowrap shrink-0 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Tüm Akış Alanını İndir (.csv)
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Pollutant Accumulation & Pore Clogging Time-Series Chart */}
      <PollutantAccumulationChart
        history={cfdResult?.foulingHistory ?? solver.foulingHistory}
        genome={genome}
        feed={feed}
        isSolving={isSolving}
      />

      {/* Diagnostic Sub-Charts (3-Column Industrial V&V Row) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Log-Scale Residual Convergence Curve */}
        <div className="bg-white border border-slate-200 p-4">
          <div className="flex items-baseline justify-between mb-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">L₂ Artık Yakınsama (Log₁₀)</h3>
              <p className="text-xs text-slate-500">
                İterasyon başına hız alanı göreli artığı
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-600">
              {solver.residual.toExponential(1)}
            </span>
          </div>

          <svg viewBox={`0 0 ${pW} ${pH}`} className="w-full h-44" role="img" aria-label="Logaritmik artık yakınsama grafiği">
            {[0, -1, -2, -3, -4].map((exp) => {
              const frac = (exp - logMin) / (logMax - logMin);
              const y = padT + innerH - frac * innerH;
              return (
                <g key={exp}>
                  <line x1={padL} y1={y} x2={pW - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                  <text
                    x={padL - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    className="fill-slate-400 text-[10px] font-mono"
                  >
                    1e{exp}
                  </text>
                </g>
              );
            })}
            <line x1={padL} y1={padT} x2={padL} y2={pH - padB} stroke="#cbd5e1" strokeWidth="1" />
            <line x1={padL} y1={pH - padB} x2={pW - padR} y2={pH - padB} stroke="#cbd5e1" strokeWidth="1" />

            {/* Target convergence line at 1e-2 */}
            <line
              x1={padL}
              y1={padT + innerH - ((-2 - logMin) / (logMax - logMin)) * innerH}
              x2={pW - padR}
              y2={padT + innerH - ((-2 - logMin) / (logMax - logMin)) * innerH}
              stroke="#059669"
              strokeWidth="1"
              strokeDasharray="4 3"
            />

            {residualPath && (
              <path d={residualPath} fill="none" stroke="#0f766e" strokeWidth="2.2" />
            )}

            <text
              x={padL + innerW / 2}
              y={pH - 6}
              textAnchor="middle"
              className="fill-slate-500 text-[10px] font-mono"
            >
              LBM İterasyon (0 → {maxIter})
            </text>
          </svg>
        </div>

        {/* Axial Pressure Drop Profile */}
        <div className="bg-white border border-slate-200 p-4">
          <div className="flex items-baseline justify-between mb-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Eksenel Basınç Düşümü P(x)</h3>
              <p className="text-xs text-slate-500">
                Besleme → membran matrisi → permeat
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-600">
              ΔP = {feed.operatingTmpBar.toFixed(2)} bar
            </span>
          </div>

          <svg viewBox={`0 0 ${pW} ${pH}`} className="w-full h-44" role="img" aria-label="Eksenel basınç profili">
            <rect
              x={padL + (solver.membraneStartX / solver.nx) * innerW}
              y={padT}
              width={((solver.membraneEndX - solver.membraneStartX) / solver.nx) * innerW}
              height={innerH}
              fill="#f1f5f9"
            />
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const y = padT + innerH - frac * innerH;
              return (
                <g key={frac}>
                  <line x1={padL} y1={y} x2={pW - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                  <text
                    x={padL - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    className="fill-slate-400 text-[10px] font-mono"
                  >
                    {(frac * pMax).toFixed(1)}
                  </text>
                </g>
              );
            })}
            <line x1={padL} y1={padT} x2={padL} y2={pH - padB} stroke="#cbd5e1" strokeWidth="1" />
            <line x1={padL} y1={pH - padB} x2={pW - padR} y2={pH - padB} stroke="#cbd5e1" strokeWidth="1" />
            {pressurePath && (
              <path d={pressurePath} fill="none" stroke="#0284c7" strokeWidth="2.2" />
            )}
            <text
              x={padL + innerW / 2}
              y={pH - 6}
              textAnchor="middle"
              className="fill-slate-500 text-[10px] font-mono"
            >
              Eksenel Konum (x)
            </text>
          </svg>
        </div>

        {/* Steric Sieving vs Particle Size Distribution */}
        <div className="bg-white border border-slate-200 p-4">
          <div className="flex items-baseline justify-between mb-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Partikül Boyut & Sterik Giderim</h3>
              <p className="text-xs text-slate-500">
                Yoğunluk (gri) · Ferry giderim (mavi) · d_p
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-600">
              d_p = {genome.poreDiameterNm.toFixed(1)} nm
            </span>
          </div>

          <svg viewBox={`0 0 ${pW} ${pH}`} className="w-full h-44" role="img" aria-label="Partikül boyut ve sterik giderim grafiği">
            {[0, 25, 50, 75, 100].map((tick) => {
              const y = padT + innerH - (tick / 100) * innerH;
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
            <line x1={padL} y1={padT} x2={padL} y2={pH - padB} stroke="#cbd5e1" strokeWidth="1" />
            <line x1={padL} y1={pH - padB} x2={pW - padR} y2={pH - padB} stroke="#cbd5e1" strokeWidth="1" />

            <line
              x1={poreLineX}
              y1={padT}
              x2={poreLineX}
              y2={pH - padB}
              stroke="#d97706"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
            <path d={densityPath} fill="none" stroke="#64748b" strokeWidth="1.8" strokeDasharray="3 3" />
            <path d={rejPath} fill="none" stroke="#0284c7" strokeWidth="2.2" />

            {[10, 40, 80, 120, 160].map((nm) => {
              const x = padL + ((nm - 5) / 155) * innerW;
              return (
                <text
                  key={nm}
                  x={x}
                  y={pH - 12}
                  textAnchor="middle"
                  className="fill-slate-400 text-[10px] font-mono"
                >
                  {nm} nm
                </text>
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
};
