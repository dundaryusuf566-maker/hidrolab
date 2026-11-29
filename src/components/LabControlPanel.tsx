import React, { useEffect, useRef, useState } from 'react';
import { Download, FlaskConical, RotateCcw, SkipForward, Upload } from 'lucide-react';
import {
  ALL_MATERIALS,
  estimateWaterViscosityMPaS,
  FEED_PROFILES,
  GENOME_BOUNDS,
  getMaterialCostUsdM2,
  MATERIAL_COST_BOUNDS,
  MATERIAL_SPECS,
  sanitizeCustomFeed,
} from '../physics/lowFidelity';
import type {
  FeedProfile,
  FeedScenarioId,
  MaterialCostOverrides,
  MembraneGenome,
  OptimizationWeights,
  PolymerMaterial,
} from '../physics/types';

interface LabControlPanelProps {
  feedId: FeedScenarioId;
  activeFeed: FeedProfile;
  customFeed: FeedProfile;
  onFeedChange: (id: FeedScenarioId) => void;
  onApplyCustomFeed: (custom: FeedProfile) => void;
  onExportProjectJson: () => void;
  onImportProjectJson: (raw: string) => void;
  sessionNotice: string | null;
  weights: OptimizationWeights;
  onWeightsChange: (weights: OptimizationWeights) => void;
  populationSize: number;
  onPopulationSizeChange: (size: number) => void;
  mutationRate: number;
  onMutationRateChange: (rate: number) => void;
  autoCfdEvery: number;
  onAutoCfdEveryChange: (val: number) => void;
  isEvolving: boolean;
  generation: number;
  onStepGeneration: () => void;
  onResetLab: () => void;
  activeGenome: MembraneGenome;
  onManualGenomeChange: (patch: Partial<MembraneGenome>) => void;
  /** User-specified $/m² prices; materials not listed use the catalogue default. */
  materialCosts: MaterialCostOverrides;
  onMaterialCostsChange: (next: MaterialCostOverrides) => void;
  /** Materials the GA agent explores. */
  allowedMaterials: PolymerMaterial[];
  onAllowedMaterialsChange: (next: PolymerMaterial[]) => void;
}

const POLYMER_MATERIALS = ALL_MATERIALS.filter((m) => MATERIAL_SPECS[m].family === 'polymer');
const CERAMIC_MATERIALS = ALL_MATERIALS.filter((m) => MATERIAL_SPECS[m].family === 'ceramic');

export const LabControlPanel: React.FC<LabControlPanelProps> = ({
  feedId,
  activeFeed,
  customFeed,
  onFeedChange,
  onApplyCustomFeed,
  onExportProjectJson,
  onImportProjectJson,
  sessionNotice,
  weights,
  onWeightsChange,
  populationSize,
  onPopulationSizeChange,
  mutationRate,
  onMutationRateChange,
  autoCfdEvery,
  onAutoCfdEveryChange,
  isEvolving,
  generation,
  onStepGeneration,
  onResetLab,
  activeGenome,
  onManualGenomeChange,
  materialCosts,
  onMaterialCostsChange,
  allowedMaterials,
  onAllowedMaterialsChange,
}) => {
  const feed = activeFeed;
  const [customEditorOpen, setCustomEditorOpen] = useState<boolean>(feedId === 'custom');
  const [draftFeed, setDraftFeed] = useState<FeedProfile>(customFeed);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [materialPanelOpen, setMaterialPanelOpen] = useState<boolean>(false);
  // Draft text per material so typing "165" does not re-evaluate the population at "1" and "16"
  const [costDrafts, setCostDrafts] = useState<Partial<Record<PolymerMaterial, string>>>({});

  const commitCost = (mat: PolymerMaterial) => {
    const raw = costDrafts[mat];
    if (raw === undefined) return;
    const next: MaterialCostOverrides = { ...materialCosts };
    const value = Number(raw.replace(',', '.'));
    if (raw.trim() === '' || !Number.isFinite(value) || value === MATERIAL_SPECS[mat].costPerM2Usd) {
      delete next[mat];
    } else {
      next[mat] = value;
    }
    setCostDrafts((d) => {
      const copy = { ...d };
      delete copy[mat];
      return copy;
    });
    onMaterialCostsChange(next);
  };

  const toggleAllowed = (mat: PolymerMaterial) => {
    const isOn = allowedMaterials.includes(mat);
    if (isOn && allowedMaterials.length === 1) return; // at least one material must stay
    const next = isOn
      ? allowedMaterials.filter((m) => m !== mat)
      : ALL_MATERIALS.filter((m) => m === mat || allowedMaterials.includes(m));
    onAllowedMaterialsChange(next);
  };

  const customCostCount = Object.keys(materialCosts).length;

  useEffect(() => {
    setDraftFeed(customFeed);
  }, [customFeed]);

  useEffect(() => {
    if (feedId === 'custom') {
      setCustomEditorOpen(true);
    }
  }, [feedId]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportProjectJson(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleApplyDraft = (e: React.FormEvent) => {
    e.preventDefault();
    const { viscosityMPaS: _staleVisc, ...rest } = draftFeed;
    const cleaned = sanitizeCustomFeed(rest, customFeed);
    onApplyCustomFeed(cleaned);
    setCustomEditorOpen(false);
  };

  return (
    <aside className="w-full lg:w-[332px] shrink-0 bg-white border border-slate-200 divide-y divide-slate-200 self-start">
      {/* Compact Persistent Workspace & Project JSON Bar */}
      <div className="px-4 py-2.5 bg-slate-50/80 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-700">Project Session</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="project-export-btn"
              onClick={onExportProjectJson}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded whitespace-nowrap transition-colors"
            >
              <Download className="w-3 h-3" />
              Save (.json)
            </button>
            <button
              type="button"
              data-testid="project-import-btn"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded whitespace-nowrap transition-colors"
            >
              <Upload className="w-3 h-3" />
              Load
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="hidden"
              data-testid="project-import-input"
            />
          </div>
        </div>
        {sessionNotice && (
          <div
            data-testid="project-session-notice"
            className="text-[10.5px] font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-1"
          >
            {sessionNotice}
          </div>
        )}
      </div>
      {/* Section 1: Wastewater Feed Scenario */}
      <div className="p-4 space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-xs font-semibold text-slate-900">01. Wastewater Feed Profile</h2>
          <span className="font-mono text-[11px] tabular-nums text-slate-500">
            TMP {feed.operatingTmpBar.toFixed(1)} bar
          </span>
        </div>

        <div className="space-y-2">
          <label htmlFor="feed-select" className="sr-only">
            Wastewater scenario
          </label>
          <select
            id="feed-select"
            value={feedId}
            onChange={(e) => onFeedChange(e.target.value as FeedScenarioId)}
            className="w-full px-2.5 py-2 text-xs font-medium text-slate-900 bg-slate-50 border border-slate-300 rounded focus:outline-none focus:border-sky-600"
          >
            {Object.values(FEED_PROFILES).map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.id === 'custom' ? customFeed.name : profile.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            data-testid="toggle-custom-feed-btn"
            onClick={() => setCustomEditorOpen((v) => !v)}
            className={`w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium border rounded transition-colors ${
              customEditorOpen || feedId === 'custom'
                ? 'border-sky-700 bg-sky-50 text-sky-900'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5" />
            {customEditorOpen ? 'Hide Custom Lab Form' : 'Enter Custom Lab Data (TSS / COD / TMP)'}
          </button>
        </div>

        {customEditorOpen && (
          <form
            onSubmit={handleApplyDraft}
            data-testid="custom-feed-form"
            className="p-2.5 bg-slate-50 border border-slate-200 space-y-2 text-[11px]"
          >
            <div className="flex items-baseline justify-between">
              <span className="font-semibold text-slate-800">Lab Sample Input</span>
              <span className="font-mono text-[10px] text-sky-700">
                μ≈{estimateWaterViscosityMPaS(draftFeed.temperatureC).toFixed(2)} mPa·s
              </span>
            </div>

            <div>
              <label htmlFor="custom-feed-name" className="block text-[10px] text-slate-600 mb-0.5">
                Plant / Sample Name
              </label>
              <input
                id="custom-feed-name"
                type="text"
                value={draftFeed.name}
                onChange={(e) => setDraftFeed((d) => ({ ...d, name: e.target.value }))}
                className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="custom-tss" className="block text-[10px] text-slate-600 mb-0.5">
                  TSS (mg/L)
                </label>
                <input
                  id="custom-tss"
                  type="number"
                  min={5}
                  max={5000}
                  step={5}
                  value={draftFeed.tssMgL}
                  onChange={(e) => setDraftFeed((d) => ({ ...d, tssMgL: Number(e.target.value) }))}
                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                />
              </div>
              <div>
                <label htmlFor="custom-cod" className="block text-[10px] text-slate-600 mb-0.5">
                  COD (mg/L)
                </label>
                <input
                  id="custom-cod"
                  type="number"
                  min={10}
                  max={15000}
                  step={10}
                  value={draftFeed.codMgL}
                  onChange={(e) => setDraftFeed((d) => ({ ...d, codMgL: Number(e.target.value) }))}
                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                />
              </div>
              <div>
                <label htmlFor="custom-metals" className="block text-[10px] text-slate-600 mb-0.5">
                  Heavy Metals (mg/L)
                </label>
                <input
                  id="custom-metals"
                  type="number"
                  min={0}
                  max={500}
                  step={0.5}
                  value={draftFeed.dissolvedHeavyMetalsMgL}
                  onChange={(e) =>
                    setDraftFeed((d) => ({ ...d, dissolvedHeavyMetalsMgL: Number(e.target.value) }))
                  }
                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                />
              </div>
              <div>
                <label htmlFor="custom-tds" className="block text-[10px] text-slate-600 mb-0.5">
                  Total Dissolved Solids TDS (mg/L)
                </label>
                <input
                  id="custom-tds"
                  type="number"
                  min={50}
                  max={35000}
                  step={50}
                  value={draftFeed.tdsMgL}
                  onChange={(e) => setDraftFeed((d) => ({ ...d, tdsMgL: Number(e.target.value) }))}
                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                />
              </div>
              <div>
                <label htmlFor="custom-particle" className="block text-[10px] text-slate-600 mb-0.5">
                  Mean Particle (nm)
                </label>
                <input
                  id="custom-particle"
                  type="number"
                  min={12}
                  max={450}
                  step={1}
                  value={draftFeed.particleMeanNm}
                  onChange={(e) =>
                    setDraftFeed((d) => ({ ...d, particleMeanNm: Number(e.target.value) }))
                  }
                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                />
              </div>
              <div>
                <label htmlFor="custom-temp" className="block text-[10px] text-slate-600 mb-0.5">
                  Temperature (°C)
                </label>
                <input
                  id="custom-temp"
                  type="number"
                  min={8}
                  max={55}
                  step={1}
                  value={draftFeed.temperatureC}
                  onChange={(e) =>
                    setDraftFeed((d) => ({ ...d, temperatureC: Number(e.target.value) }))
                  }
                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                />
              </div>
              <div>
                <label htmlFor="custom-tmp" className="block text-[10px] text-slate-600 mb-0.5">
                  Operating TMP (bar)
                </label>
                <input
                  id="custom-tmp"
                  type="number"
                  min={0.5}
                  max={6.0}
                  step={0.1}
                  value={draftFeed.operatingTmpBar}
                  onChange={(e) =>
                    setDraftFeed((d) => ({ ...d, operatingTmpBar: Number(e.target.value) }))
                  }
                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                />
              </div>
              <div>
                <label htmlFor="custom-target" className="block text-[10px] text-slate-600 mb-0.5">
                  Target Rejection (%)
                </label>
                <input
                  id="custom-target"
                  type="number"
                  min={70}
                  max={99.5}
                  step={0.5}
                  value={draftFeed.targetRejectionPct}
                  onChange={(e) =>
                    setDraftFeed((d) => ({ ...d, targetRejectionPct: Number(e.target.value) }))
                  }
                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                />
              </div>
            </div>

            <div>
              <div className="flex justify-between text-[10px] text-slate-600 mb-0.5">
                <label htmlFor="custom-fouling">Fouling Tendency (Adsorption)</label>
                <span className="font-mono text-slate-800">{draftFeed.foulingAffinity.toFixed(2)}</span>
              </div>
              <input
                id="custom-fouling"
                type="range"
                min={0.4}
                max={2.0}
                step={0.05}
                value={draftFeed.foulingAffinity}
                onChange={(e) =>
                  setDraftFeed((d) => ({ ...d, foulingAffinity: Number(e.target.value) }))
                }
                className="w-full h-1.5"
              />
            </div>

            <button
              type="submit"
              data-testid="apply-custom-feed-btn"
              className="w-full py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded transition-colors"
            >
              Apply Custom Profile & Restart Evolution
            </button>
          </form>
        )}

        <p className="text-[11px] leading-relaxed text-slate-500">{feed.description}</p>

        <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] font-mono tabular-nums">
          <div className="bg-slate-50 border border-slate-200 px-2 py-1.5">
            <div className="text-slate-400 font-sans text-[10px]">Mean Particle · Temperature</div>
            <div className="text-slate-800 font-medium">
              {feed.particleMeanNm} nm · {feed.temperatureC} °C
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 px-2 py-1.5">
            <div className="text-slate-400 font-sans text-[10px]">TSS / COD (mg/L)</div>
            <div className="text-slate-800 font-medium" data-testid="feed-tss-cod">
              {feed.tssMgL} / {feed.codMgL}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 px-2 py-1.5">
            <div className="text-slate-400 font-sans text-[10px]">Dissolved Heavy Metals</div>
            <div className="text-slate-800 font-medium">
              {feed.dissolvedHeavyMetalsMgL.toFixed(1)} mg/L
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 px-2 py-1.5">
            <div className="text-slate-400 font-sans text-[10px]">Total Dissolved Solids (TDS)</div>
            <div className="text-slate-800 font-medium">{feed.tdsMgL} mg/L</div>
          </div>
        </div>
      </div>

      {/* Section 2: Genetic Algorithm Objectives & Controls */}
      <div className="p-4 space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-xs font-semibold text-slate-900">02. Genetic Algorithm Agent</h2>
          <span className="font-mono text-[11px] tabular-nums text-sky-700 font-medium">
            Generation #{generation}
          </span>
        </div>

        <div className="space-y-2.5">
          {[
            { key: 'flux' as const, label: 'Permeate Flux (LMH)' },
            { key: 'rejection' as const, label: 'Contaminant Rejection (%)' },
            { key: 'antiFouling' as const, label: 'Fouling Resistance (24 h)' },
            { key: 'efficiency' as const, label: 'Energy & CAPEX Efficiency' },
          ].map((item) => (
            <div key={item.key} className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor={`weight-${item.key}`} className="text-slate-600">
                  {item.label}
                </label>
                <span className="font-mono tabular-nums text-slate-800">
                  {Math.round(weights[item.key] * 100)}%
                </span>
              </div>
              <input
                id={`weight-${item.key}`}
                type="range"
                min={0.05}
                max={0.6}
                step={0.05}
                value={weights[item.key]}
                onChange={(e) =>
                  onWeightsChange({ ...weights, [item.key]: Number(e.target.value) })
                }
                className="w-full h-1.5"
              />
            </div>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <div>
            <label htmlFor="pop-size-select" className="block text-[11px] text-slate-600 mb-1">
              Population
            </label>
            <select
              id="pop-size-select"
              value={populationSize}
              onChange={(e) => onPopulationSizeChange(Number(e.target.value))}
              className="w-full px-2 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded"
            >
              <option value={20}>20 individuals</option>
              <option value={32}>32 individuals</option>
              <option value={48}>48 individuals</option>
            </select>
          </div>

          <div>
            <label htmlFor="mutation-select" className="block text-[11px] text-slate-600 mb-1">
              Mutation Rate
            </label>
            <select
              id="mutation-select"
              value={mutationRate}
              onChange={(e) => onMutationRateChange(Number(e.target.value))}
              className="w-full px-2 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded"
            >
              <option value={0.15}>15% (Fine)</option>
              <option value={0.25}>25% (Balanced)</option>
              <option value={0.4}>40% (Exploratory)</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="auto-cfd-select" className="block text-[11px] text-slate-600 mb-1">
            Automatic High-Fi CFD Validation
          </label>
          <select
            id="auto-cfd-select"
            value={autoCfdEvery}
            onChange={(e) => onAutoCfdEveryChange(Number(e.target.value))}
            className="w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded"
          >
            <option value={0}>Manual Trigger Only</option>
            <option value={3}>Validate Champion Every 3 Generations</option>
            <option value={5}>Validate Champion Every 5 Generations</option>
          </select>
        </div>

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={onStepGeneration}
            disabled={isEvolving}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded whitespace-nowrap transition-colors"
          >
            <SkipForward className="w-3.5 h-3.5" />
            +1 Generation
          </button>
          <button
            type="button"
            onClick={onResetLab}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap transition-colors"
            aria-label="Reset lab"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Section 2b: Material Catalogue — GA search set & user-specified costs */}
      <div className="p-4 space-y-2.5">
        <button
          type="button"
          onClick={() => setMaterialPanelOpen((o) => !o)}
          aria-expanded={materialPanelOpen}
          className="w-full flex items-baseline justify-between text-left"
        >
          <h2 className="text-xs font-semibold text-slate-900">Material Catalogue & Cost</h2>
          <span className="font-mono text-[11px] tabular-nums text-slate-600">
            {allowedMaterials.length}/{ALL_MATERIALS.length} active
            {customCostCount > 0 ? ` · ${customCostCount} custom prices` : ''} {materialPanelOpen ? '▴' : '▾'}
          </span>
        </button>

        {materialPanelOpen && (
          <div className="space-y-3">
            <p className="text-[11px] leading-snug text-slate-500">
              Checked materials are explored by the evolution agent (changing the set restarts the lab).
              Prices are module cost in $/m²; an empty field uses the catalogue default. Defaults
              are indicative.
            </p>
            {[
              { title: 'Polymer', items: POLYMER_MATERIALS },
              { title: 'Ceramic', items: CERAMIC_MATERIALS },
            ].map((group) => (
              <div key={group.title} className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  {group.title}
                </div>
                {group.items.map((mat) => {
                  const spec = MATERIAL_SPECS[mat];
                  const isAllowed = allowedMaterials.includes(mat);
                  const hasOverride = materialCosts[mat] !== undefined;
                  const draft = costDrafts[mat];
                  const shown = draft ?? (hasOverride ? String(materialCosts[mat]) : '');
                  return (
                    <div key={mat} className="flex items-center gap-2 text-[11px]">
                      <input
                        id={`mat-allow-${mat}`}
                        type="checkbox"
                        checked={isAllowed}
                        disabled={isAllowed && allowedMaterials.length === 1}
                        onChange={() => toggleAllowed(mat)}
                        className="h-3.5 w-3.5 shrink-0"
                      />
                      <label
                        htmlFor={`mat-allow-${mat}`}
                        className={`flex-1 min-w-0 truncate ${isAllowed ? 'text-slate-800' : 'text-slate-400'}`}
                        title={`${spec.label} · ${spec.cipResistance} · max. ${spec.maxTmpBar} bar / ${spec.maxOperatingTempC} °C`}
                      >
                        {spec.shortLabel}
                      </label>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-slate-400">$</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min={MATERIAL_COST_BOUNDS.min}
                          max={MATERIAL_COST_BOUNDS.max}
                          step={1}
                          aria-label={`${spec.shortLabel} cost ($/m²)`}
                          placeholder={String(spec.costPerM2Usd)}
                          value={shown}
                          onChange={(e) => setCostDrafts((d) => ({ ...d, [mat]: e.target.value }))}
                          onBlur={() => commitCost(mat)}
                          onKeyDown={(e: { key: string }) => {
                            if (e.key === 'Enter') commitCost(mat);
                          }}
                          className={`w-16 px-1.5 py-0.5 text-right font-mono tabular-nums border rounded ${
                            hasOverride ? 'border-sky-500 bg-sky-50' : 'border-slate-300 bg-slate-50'
                          }`}
                        />
                        <span className="text-slate-400">/m²</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
            <div className="flex gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => onAllowedMaterialsChange([...ALL_MATERIALS])}
                disabled={allowedMaterials.length === ALL_MATERIALS.length}
                className="flex-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => {
                  setCostDrafts({});
                  onMaterialCostsChange({});
                }}
                disabled={customCostCount === 0}
                className="flex-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded"
              >
                Reset Prices
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Section 3: Active Membrane Genome Inspector / Manual Tuning */}
      <div className="p-4 space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-xs font-semibold text-slate-900">03. Active Membrane Genome</h2>
          <span className="font-mono text-[11px] text-slate-600">{activeGenome.id}</span>
        </div>

        <div>
          <label htmlFor="material-select" className="block text-[11px] text-slate-600 mb-1">
            Membrane Matrix Material
          </label>
          <select
            id="material-select"
            value={activeGenome.material}
            onChange={(e) =>
              onManualGenomeChange({ material: e.target.value as PolymerMaterial })
            }
            className="w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded"
          >
            {[
              { title: 'Polymer', items: POLYMER_MATERIALS },
              { title: 'Ceramic', items: CERAMIC_MATERIALS },
            ].map((group) => (
              <optgroup key={group.title} label={group.title}>
                {group.items.map((mat) => (
                  <option key={mat} value={mat}>
                    {MATERIAL_SPECS[mat].label} (${getMaterialCostUsdM2(mat)}/m²)
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="space-y-2">
          <div>
            <div className="flex justify-between text-[11px]">
              <label htmlFor="gene-pore" className="text-slate-600">
                Pore Diameter (d_p)
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {activeGenome.poreDiameterNm.toFixed(1)} nm
              </span>
            </div>
            <input
              id="gene-pore"
              type="range"
              min={GENOME_BOUNDS.poreDiameterNm.min}
              max={GENOME_BOUNDS.poreDiameterNm.max}
              step={1}
              value={activeGenome.poreDiameterNm}
              onChange={(e) => onManualGenomeChange({ poreDiameterNm: Number(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px]">
              <label htmlFor="gene-porosity" className="text-slate-600">
                Porosity (ε)
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {(activeGenome.porosity * 100).toFixed(1)} %
              </span>
            </div>
            <input
              id="gene-porosity"
              type="range"
              min={GENOME_BOUNDS.porosity.min}
              max={GENOME_BOUNDS.porosity.max}
              step={0.01}
              value={activeGenome.porosity}
              onChange={(e) => onManualGenomeChange({ porosity: Number(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px]">
              <label htmlFor="gene-thickness" className="text-slate-600">
                Active Thickness (δ)
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {activeGenome.thicknessUm.toFixed(0)} µm
              </span>
            </div>
            <input
              id="gene-thickness"
              type="range"
              min={GENOME_BOUNDS.thicknessUm.min}
              max={GENOME_BOUNDS.thicknessUm.max}
              step={5}
              value={activeGenome.thicknessUm}
              onChange={(e) => onManualGenomeChange({ thicknessUm: Number(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px]">
              <label htmlFor="gene-tortuosity" className="text-slate-600">
                Tortuosity (τ)
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {activeGenome.tortuosity.toFixed(2)}
              </span>
            </div>
            <input
              id="gene-tortuosity"
              type="range"
              min={GENOME_BOUNDS.tortuosity.min}
              max={GENOME_BOUNDS.tortuosity.max}
              step={0.05}
              value={activeGenome.tortuosity}
              onChange={(e) => onManualGenomeChange({ tortuosity: Number(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px]">
              <label htmlFor="gene-taper" className="text-slate-600">
                Taper Asymmetry Ratio
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {activeGenome.taperRatio.toFixed(2)}×
              </span>
            </div>
            <input
              id="gene-taper"
              type="range"
              min={GENOME_BOUNDS.taperRatio.min}
              max={GENOME_BOUNDS.taperRatio.max}
              step={0.05}
              value={activeGenome.taperRatio}
              onChange={(e) => onManualGenomeChange({ taperRatio: Number(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px]">
              <label htmlFor="gene-skin" className="text-slate-600">
                Active Skin Thickness (δ_skin)
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {activeGenome.skinThicknessUm.toFixed(2)} µm
              </span>
            </div>
            <input
              id="gene-skin"
              type="range"
              min={GENOME_BOUNDS.skinThicknessUm.min}
              max={GENOME_BOUNDS.skinThicknessUm.max}
              step={0.1}
              value={activeGenome.skinThicknessUm}
              onChange={(e) => onManualGenomeChange({ skinThicknessUm: Number(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px]">
              <label htmlFor="gene-sigma" className="text-slate-600">
                Pore Size Spread (σ_p · ASTM)
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {activeGenome.poreSizeSigma.toFixed(2)}
              </span>
            </div>
            <input
              id="gene-sigma"
              type="range"
              min={GENOME_BOUNDS.poreSizeSigma.min}
              max={GENOME_BOUNDS.poreSizeSigma.max}
              step={0.01}
              value={activeGenome.poreSizeSigma}
              onChange={(e) => onManualGenomeChange({ poreSizeSigma: Number(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px]">
              <label htmlFor="gene-angle" className="text-slate-600">
                Water Contact Angle (Hydrophilicity)
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {activeGenome.surfaceHydrophilicityDeg.toFixed(0)}°
              </span>
            </div>
            <input
              id="gene-angle"
              type="range"
              min={GENOME_BOUNDS.surfaceHydrophilicityDeg.min}
              max={GENOME_BOUNDS.surfaceHydrophilicityDeg.max}
              step={1}
              value={activeGenome.surfaceHydrophilicityDeg}
              onChange={(e) =>
                onManualGenomeChange({ surfaceHydrophilicityDeg: Number(e.target.value) })
              }
              className="w-full h-1.5"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px]">
              <label htmlFor="gene-zeta" className="text-slate-600">
                Surface Zeta Potential (ζ)
              </label>
              <span className="font-mono tabular-nums text-slate-900">
                {activeGenome.zetaPotentialMv.toFixed(0)} mV
              </span>
            </div>
            <input
              id="gene-zeta"
              type="range"
              min={GENOME_BOUNDS.zetaPotentialMv.min}
              max={GENOME_BOUNDS.zetaPotentialMv.max}
              step={1}
              value={activeGenome.zetaPotentialMv}
              onChange={(e) => onManualGenomeChange({ zetaPotentialMv: Number(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>
        </div>
      </div>
    </aside>
  );
};
