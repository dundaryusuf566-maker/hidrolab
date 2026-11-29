import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, FlaskConical, Pause, Play } from 'lucide-react';
import { CadStudioView } from './components/CadStudioView';
import { CfdCanvas } from './components/CfdCanvas';
import { CfdValidationView } from './components/CfdValidationView';
import { EvolutionCharts } from './components/EvolutionCharts';
import { LabControlPanel } from './components/LabControlPanel';
import { MachineCadStudioView } from './components/MachineCadStudioView';
import { ParetoArchiveView } from './components/ParetoArchiveView';
import { PlantDigitalTwinView } from './components/PlantDigitalTwinView';
import {
  createLbmSolver,
  extractCfdValidation,
  regridAmrPatches,
  stepLbmSolver,
  type LbmSolverState,
} from './physics/cfdSolver';
import {
  compareCandidatesFeasibleFirst,
  evolveOneGeneration,
  initializePopulation,
} from './physics/geneticAgent';
import {
  ALL_MATERIALS,
  evaluateLowFidelity,
  FEED_PROFILES,
  getMaterialCostOverrides,
  MATERIAL_SPECS,
  sanitizeAllowedMaterials,
  setMaterialCostOverrides,
} from './physics/lowFidelity';
import type {
  AmrSensitivity,
  CfdFieldMode,
  CfdValidationResult,
  CollisionScheme,
  EvaluatedCandidate,
  FeedProfile,
  FeedScenarioId,
  GenerationSummary,
  MaterialCostOverrides,
  MembraneGenome,
  OptimizationWeights,
  PolymerMaterial,
} from './physics/types';
import {
  loadSessionFromStorage,
  parseProjectSession,
  saveSessionToStorage,
  serializeProjectSession,
} from './utils/projectSession';

type ActiveTab = 'lab' | 'cad' | 'machine' | 'cfd' | 'pareto' | 'plant';

const INITIAL_WEIGHTS: OptimizationWeights = {
  flux: 0.3,
  rejection: 0.35,
  antiFouling: 0.2,
  efficiency: 0.15,
};

function createInitialLabState(
  feed: FeedProfile,
  popSize: number,
  weights: OptimizationWeights,
  seed = 202604,
  allowedMaterials: readonly PolymerMaterial[] = ALL_MATERIALS
) {
  const init = initializePopulation(popSize, feed, weights, seed, allowedMaterials);
  const champion = init.population[0];
  const solver = createLbmSolver(champion.genome, feed, champion.lowFi, 104, 56);
  // Warm up 64 LBM iterations synchronously so first frame displays developed flow streamlines
  stepLbmSolver(solver, 64);
  const cfd = extractCfdValidation(solver);
  const populationWithCfd = init.population.map((c, idx) =>
    idx === 0 ? { ...c, cfd } : c
  );
  const summaryWithCfd: GenerationSummary = {
    ...init.summary,
    cfdValidatedFitness: Number(champion.lowFi.fitness.toFixed(2)),
  };

  return {
    population: populationWithCfd,
    history: [summaryWithCfd],
    generation: 1,
    nextSeed: init.nextSeed,
    selectedId: champion.genome.id,
    solver,
    cfdResult: cfd,
  };
}

export default function App() {
  const initialBundle = useMemo(() => {
    const saved = loadSessionFromStorage();
    // Material prices must be active before any evaluation / solver warm-up below
    setMaterialCostOverrides(saved?.materialCostOverrides ?? {});
    if (saved) {
      const restoredFeed =
        saved.feedId === 'custom' ? saved.customFeed : FEED_PROFILES[saved.feedId];
      const chosen =
        saved.population.find((c) => c.genome.id === saved.selectedId) ?? saved.population[0];
      const solver = createLbmSolver(chosen.genome, restoredFeed, chosen.lowFi, 104, 56, {
        enabled: saved.amrEnabled,
        sensitivity: saved.amrSensitivity,
        collisionScheme: saved.collisionScheme,
      });
      stepLbmSolver(solver, 48);
      const cfdResult = chosen.cfd ?? extractCfdValidation(solver);
      return {
        feedId: saved.feedId,
        customFeed: saved.customFeed,
        weights: saved.weights,
        populationSize: saved.populationSize,
        mutationRate: saved.mutationRate,
        autoCfdEvery: saved.autoCfdEvery,
        amrEnabled: saved.amrEnabled,
        amrSensitivity: saved.amrSensitivity,
        collisionScheme: saved.collisionScheme,
        population: saved.population,
        history: saved.history,
        materialCostOverrides: getMaterialCostOverrides(),
        allowedMaterials: sanitizeAllowedMaterials(saved.allowedMaterials),
        generation: saved.generation,
        nextSeed: saved.nextSeed,
        selectedId: chosen.genome.id,
        solver,
        cfdResult,
      };
    }

    const fresh = createInitialLabState(FEED_PROFILES.textile, 32, INITIAL_WEIGHTS, 202604);
    return {
      feedId: 'textile' as FeedScenarioId,
      customFeed: FEED_PROFILES.custom,
      weights: INITIAL_WEIGHTS,
      populationSize: 32,
      mutationRate: 0.25,
      autoCfdEvery: 3,
      amrEnabled: true,
      amrSensitivity: 'balanced' as AmrSensitivity,
      collisionScheme: 'TRT' as CollisionScheme,
      materialCostOverrides: {} as MaterialCostOverrides,
      allowedMaterials: [...ALL_MATERIALS],
      ...fresh,
    };
  }, []);

  const [activeTab, setActiveTab] = useState<ActiveTab>('lab');
  const [feedId, setFeedId] = useState<FeedScenarioId>(initialBundle.feedId);
  const [customFeed, setCustomFeed] = useState<FeedProfile>(initialBundle.customFeed);
  const [weights, setWeights] = useState<OptimizationWeights>(initialBundle.weights);
  const [populationSize, setPopulationSize] = useState<number>(initialBundle.populationSize);
  const [mutationRate, setMutationRate] = useState<number>(initialBundle.mutationRate);
  const [autoCfdEvery, setAutoCfdEvery] = useState<number>(initialBundle.autoCfdEvery);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [materialCosts, setMaterialCosts] = useState<MaterialCostOverrides>(
    initialBundle.materialCostOverrides
  );
  const [allowedMaterials, setAllowedMaterials] = useState<PolymerMaterial[]>(
    initialBundle.allowedMaterials
  );

  const [population, setPopulation] = useState<EvaluatedCandidate[]>(initialBundle.population);
  const populationRef = useRef<EvaluatedCandidate[]>(initialBundle.population);
  populationRef.current = population;
  const [history, setHistory] = useState<GenerationSummary[]>(initialBundle.history);
  const [generation, setGeneration] = useState<number>(initialBundle.generation);
  const generationRef = useRef<number>(initialBundle.generation);
  const nextSeedRef = useRef<number>(initialBundle.nextSeed);
  const stagnationRef = useRef<number>(0);
  const cfdResultRef = useRef<CfdValidationResult | null>(initialBundle.cfdResult);
  const [selectedId, setSelectedId] = useState<string>(initialBundle.selectedId);

  const solverRef = useRef<LbmSolverState>(initialBundle.solver);
  const [cfdResult, setCfdResult] = useState<CfdValidationResult | null>(initialBundle.cfdResult);
  cfdResultRef.current = cfdResult;
  const [renderTick, setRenderTick] = useState<number>(1);
  const [isSolvingCfd, setIsSolvingCfd] = useState<boolean>(false);
  const [isEvolving, setIsEvolving] = useState<boolean>(false);

  const [fieldMode, setFieldMode] = useState<CfdFieldMode>('velocity');
  const [showParticles, setShowParticles] = useState<boolean>(true);
  const [showVectors, setShowVectors] = useState<boolean>(true);
  const [amrEnabled, setAmrEnabled] = useState<boolean>(initialBundle.amrEnabled);
  const [amrSensitivity, setAmrSensitivity] = useState<AmrSensitivity>(initialBundle.amrSensitivity);
  const [showAmrGrid, setShowAmrGrid] = useState<boolean>(true);
  const [collisionScheme, setCollisionScheme] = useState<CollisionScheme>(
    initialBundle.collisionScheme
  );

  const feed = feedId === 'custom' ? customFeed : FEED_PROFILES[feedId];

  // Auto-persist active R&D workspace cleanly to localStorage
  useEffect(() => {
    saveSessionToStorage({
      feedId,
      customFeed,
      weights,
      populationSize,
      mutationRate,
      autoCfdEvery,
      generation,
      nextSeed: nextSeedRef.current,
      selectedId,
      amrEnabled,
      amrSensitivity,
      collisionScheme,
      population,
      history,
      materialCostOverrides: materialCosts,
      allowedMaterials,
    });
  }, [
    feedId,
    customFeed,
    weights,
    populationSize,
    mutationRate,
    autoCfdEvery,
    generation,
    selectedId,
    amrEnabled,
    amrSensitivity,
    collisionScheme,
    population,
    history,
    materialCosts,
    allowedMaterials,
  ]);

  const handleAmrEnabledChange = useCallback((enabled: boolean) => {
    setAmrEnabled(enabled);
    const solver = solverRef.current;
    solver.amrEnabled = enabled;
    regridAmrPatches(solver);
    if (enabled) {
      stepLbmSolver(solver, 6);
    }
    setCfdResult(extractCfdValidation(solver));
    setRenderTick((t) => t + 1);
  }, []);

  const handleAmrSensitivityChange = useCallback((sens: AmrSensitivity) => {
    setAmrSensitivity(sens);
    const solver = solverRef.current;
    solver.amrSensitivity = sens;
    regridAmrPatches(solver);
    if (solver.amrEnabled) {
      stepLbmSolver(solver, 6);
    }
    setCfdResult(extractCfdValidation(solver));
    setRenderTick((t) => t + 1);
  }, []);

  const selectedCandidate = useMemo(() => {
    return population.find((c) => c.genome.id === selectedId) ?? population[0];
  }, [population, selectedId]);

  const handleCollisionSchemeChange = useCallback(
    (scheme: CollisionScheme) => {
      setCollisionScheme(scheme);
      const fresh = createLbmSolver(
        selectedCandidate.genome,
        feed,
        selectedCandidate.lowFi,
        104,
        56,
        { enabled: amrEnabled, sensitivity: amrSensitivity, collisionScheme: scheme }
      );
      stepLbmSolver(fresh, 64);
      solverRef.current = fresh;
      const snapshot = extractCfdValidation(fresh);
      setCfdResult(snapshot);
      setRenderTick((t) => t + 1);
    },
    [selectedCandidate, feed, amrEnabled, amrSensitivity]
  );

  // Helper to attach CFD result back to candidate in population & history
  const commitCfdToPopulation = useCallback(
    (genomeId: string, result: CfdValidationResult) => {
      setPopulation((prev) =>
        prev.map((c) => (c.genome.id === genomeId ? { ...c, cfd: result } : c))
      );
      setHistory((prev) =>
        prev.map((h, idx) =>
          idx === prev.length - 1 && h.bestCandidateId === genomeId
            ? { ...h, cfdValidatedFitness: h.bestFitness }
            : h
        )
      );
    },
    []
  );

  // Run 120-iteration High-Fidelity CFD asynchronously in visual chunks
  const runCfdValidation = useCallback(
    (candidate: EvaluatedCandidate, currentFeed = feed) => {
      const freshSolver = createLbmSolver(candidate.genome, currentFeed, candidate.lowFi, 104, 56, {
        enabled: amrEnabled,
        sensitivity: amrSensitivity,
        collisionScheme,
      });
      solverRef.current = freshSolver;
      setIsSolvingCfd(true);
      setCfdResult(null);
      setRenderTick((t) => t + 1);

      let remaining = 120;
      const chunk = 20;

      const tick = () => {
        stepLbmSolver(freshSolver, chunk);
        remaining -= chunk;
        const snapshot = extractCfdValidation(freshSolver);
        setCfdResult(snapshot);
        setRenderTick((t) => t + 1);

        if (remaining > 0) {
          window.requestAnimationFrame(tick);
        } else {
          setIsSolvingCfd(false);
          commitCfdToPopulation(candidate.genome.id, snapshot);
        }
      };

      window.requestAnimationFrame(tick);
    },
    [feed, amrEnabled, amrSensitivity, collisionScheme, commitCfdToPopulation]
  );

  const handleStepCfd = useCallback(() => {
    if (isSolvingCfd) return;
    stepLbmSolver(solverRef.current, 20);
    const snapshot = extractCfdValidation(solverRef.current);
    setCfdResult(snapshot);
    setRenderTick((t) => t + 1);
    commitCfdToPopulation(solverRef.current.genome.id, snapshot);
  }, [isSolvingCfd, commitCfdToPopulation]);

  const handleResetCfd = useCallback(() => {
    if (isSolvingCfd) return;
    const fresh = createLbmSolver(
      selectedCandidate.genome,
      feed,
      selectedCandidate.lowFi,
      104,
      56,
      { enabled: amrEnabled, sensitivity: amrSensitivity, collisionScheme }
    );
    stepLbmSolver(fresh, 40);
    solverRef.current = fresh;
    const snapshot = extractCfdValidation(fresh);
    setCfdResult(snapshot);
    setRenderTick((t) => t + 1);
  }, [isSolvingCfd, selectedCandidate, feed, amrEnabled, amrSensitivity, collisionScheme]);

  const loadCandidateIntoSolver = useCallback(
    (candidate: EvaluatedCandidate, currentFeed = feed) => {
      setSelectedId(candidate.genome.id);
      const fresh = createLbmSolver(candidate.genome, currentFeed, candidate.lowFi, 104, 56, {
        enabled: amrEnabled,
        sensitivity: amrSensitivity,
        collisionScheme,
      });
      stepLbmSolver(fresh, 60);
      solverRef.current = fresh;
      const snapshot = candidate.cfd ?? extractCfdValidation(fresh);
      setCfdResult(snapshot);
      setRenderTick((t) => t + 1);
      if (!candidate.cfd) {
        commitCfdToPopulation(candidate.genome.id, snapshot);
      }
    },
    [feed, amrEnabled, amrSensitivity, collisionScheme, commitCfdToPopulation]
  );

  // NOTE: Evolution is computed OUTSIDE of any React state updater. Updater functions must be pure
  // (React may invoke them more than once, e.g. under <StrictMode> or concurrent re-rendering);
  // the previous version advanced refs, ran CFD and queued other setState calls from inside
  // setPopulation(prev => ...), which could double-advance generations and duplicate history rows.
  const advanceOneGeneration = useCallback(() => {
    const prevPop = populationRef.current;
    const nextGen = generationRef.current + 1;
    generationRef.current = nextGen;
    const latestCfd = cfdResultRef.current;
    const evolved = evolveOneGeneration(
      prevPop,
      nextGen,
      feed,
      weights,
      mutationRate,
      nextSeedRef.current,
      {
        prevStagnationCount: stagnationRef.current,
        allowedMaterials,
        cfdFeedback: latestCfd
          ? {
              fluxDeltaPct: latestCfd.fluxDeltaPct,
              poreCloggingPct: latestCfd.poreCloggingPct,
              surfaceFouledCount: latestCfd.surfaceFouledCount,
              internalFouledCount: latestCfd.internalFouledCount,
              cfdRejectionPct: latestCfd.cfdRejectionPct,
            }
          : null,
      }
    );
    nextSeedRef.current = evolved.nextSeed;
    stagnationRef.current = evolved.summary.agentDiagnostics?.stagnationCount ?? 0;
    const best = evolved.population[0];

    const shouldAutoCfd = autoCfdEvery > 0 && nextGen % autoCfdEvery === 0;
    const fresh = createLbmSolver(best.genome, feed, best.lowFi, 104, 56, {
      enabled: amrEnabled,
      sensitivity: amrSensitivity,
      collisionScheme,
    });
    let nextCfd: CfdValidationResult;
    if (shouldAutoCfd) {
      stepLbmSolver(fresh, 70);
      nextCfd = extractCfdValidation(fresh);
      evolved.population[0] = { ...best, cfd: nextCfd };
      evolved.summary.cfdValidatedFitness = Number(best.lowFi.fitness.toFixed(2));
    } else {
      // Keep CFD preview synced to new champion geometry quickly
      stepLbmSolver(fresh, 32);
      nextCfd = best.cfd ?? extractCfdValidation(fresh);
    }
    solverRef.current = fresh;

    // Keep the ref in sync immediately so a rapid second call never re-evolves the same population
    populationRef.current = evolved.population;
    setPopulation(evolved.population);
    setGeneration(nextGen);
    setSelectedId(best.genome.id);
    setCfdResult(nextCfd);
    setRenderTick((t) => t + 1);
    setHistory((prevHist) => [...prevHist.slice(-49), evolved.summary]);
  }, [feed, weights, mutationRate, autoCfdEvery, amrEnabled, amrSensitivity, collisionScheme, allowedMaterials]);

  // Live GA loop while `isEvolving` is active
  useEffect(() => {
    if (!isEvolving) return;
    const timer = window.setTimeout(() => {
      advanceOneGeneration();
    }, 360);
    return () => window.clearTimeout(timer);
  }, [isEvolving, generation, advanceOneGeneration]);

  // Re-initialize lab when feed scenario or population size changes
  const resetLab = useCallback(
    (
      nextFeed: FeedProfile = feed,
      nextPopSize: number = populationSize,
      nextWeights: OptimizationWeights = weights,
      nextAllowed: readonly PolymerMaterial[] = allowedMaterials
    ) => {
      setIsEvolving(false);
      const bundle = createInitialLabState(
        nextFeed,
        nextPopSize,
        nextWeights,
        202604 + Math.floor(Math.random() * 1000),
        nextAllowed
      );
      setPopulation(bundle.population);
      setHistory(bundle.history);
      generationRef.current = bundle.generation;
      setGeneration(bundle.generation);
      nextSeedRef.current = bundle.nextSeed;
      stagnationRef.current = 0;
      setSelectedId(bundle.selectedId);
      solverRef.current = bundle.solver;
      setCfdResult(bundle.cfdResult);
      setRenderTick((t) => t + 1);
    },
    [feed, populationSize, weights, allowedMaterials]
  );

  const showSessionNotice = useCallback((msg: string) => {
    setSessionNotice(msg);
    window.setTimeout(() => setSessionNotice(null), 4500);
  }, []);

  const handleFeedChange = (newFeedId: FeedScenarioId) => {
    setFeedId(newFeedId);
    const nextFeed = newFeedId === 'custom' ? customFeed : FEED_PROFILES[newFeedId];
    resetLab(nextFeed, populationSize, weights);
  };

  const handleApplyCustomFeed = (nextCustom: FeedProfile) => {
    setCustomFeed(nextCustom);
    setFeedId('custom');
    resetLab(nextCustom, populationSize, weights);
    showSessionNotice(`Özel atık su profili uygulandı (${nextCustom.tssMgL} mg/L TSS · ${nextCustom.codMgL} mg/L KOİ)`);
  };

  const handleExportProjectJson = () => {
    const json = serializeProjectSession({
      feedId,
      customFeed,
      weights,
      populationSize,
      mutationRate,
      autoCfdEvery,
      generation,
      nextSeed: nextSeedRef.current,
      selectedId,
      amrEnabled,
      amrSensitivity,
      collisionScheme,
      population,
      history,
      materialCostOverrides: materialCosts,
      allowedMaterials,
    });
    const filename = `hidrolab-proje-g${generation}-${feedId}.json`;
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showSessionNotice(`Proje kaydedildi: ${filename}`);
  };

  const handleImportProjectJson = (raw: string) => {
    const restored = parseProjectSession(raw);
    if (!restored) {
      showSessionNotice('Geçersiz proje dosyası (hidrolab-project-v1 JSON bekleniyor).');
      return;
    }
    setIsEvolving(false);
    // Activate the file's material prices before any solver / evaluation work below
    setMaterialCostOverrides(restored.materialCostOverrides ?? {});
    setMaterialCosts(getMaterialCostOverrides());
    setAllowedMaterials(sanitizeAllowedMaterials(restored.allowedMaterials));
    setFeedId(restored.feedId);
    setCustomFeed(restored.customFeed);
    setWeights(restored.weights);
    setPopulationSize(restored.populationSize);
    setMutationRate(restored.mutationRate);
    setAutoCfdEvery(restored.autoCfdEvery);
    setAmrEnabled(restored.amrEnabled);
    setAmrSensitivity(restored.amrSensitivity);
    setCollisionScheme(restored.collisionScheme);
    setPopulation(restored.population);
    setHistory(restored.history);
    generationRef.current = restored.generation;
    setGeneration(restored.generation);
    nextSeedRef.current = restored.nextSeed;
    stagnationRef.current = 0;
    setSelectedId(restored.selectedId);

    const restoredFeed =
      restored.feedId === 'custom' ? restored.customFeed : FEED_PROFILES[restored.feedId];
    const chosen =
      restored.population.find((c) => c.genome.id === restored.selectedId) ?? restored.population[0];
    const freshSolver = createLbmSolver(chosen.genome, restoredFeed, chosen.lowFi, 104, 56, {
      enabled: restored.amrEnabled,
      sensitivity: restored.amrSensitivity,
      collisionScheme: restored.collisionScheme,
    });
    stepLbmSolver(freshSolver, 48);
    solverRef.current = freshSolver;
    setCfdResult(chosen.cfd ?? extractCfdValidation(freshSolver));
    setRenderTick((t) => t + 1);
    showSessionNotice(`Proje yüklendi: Nesil #${restored.generation} · ${chosen.genome.id}`);
  };

  const handlePopulationSizeChange = (newSize: number) => {
    setPopulationSize(newSize);
    resetLab(feed, newSize, weights);
  };

  const handleWeightsChange = (newWeights: OptimizationWeights) => {
    setWeights(newWeights);
    // Immediately re-evaluate current population with new objective weights
    setPopulation((prev) => {
      const updated = prev
        .map((c) => ({
          ...c,
          lowFi: evaluateLowFidelity(c.genome, feed, newWeights),
        }))
        .sort(compareCandidatesFeasibleFirst);
      return updated;
    });
  };

  // User-specified material prices: re-evaluate the current population in place (no reset),
  // exactly like an objective-weight change, so costs flow into fitness, CAPEX and plant economics.
  const handleMaterialCostsChange = (next: MaterialCostOverrides) => {
    setMaterialCostOverrides(next);
    const applied = getMaterialCostOverrides();
    setMaterialCosts(applied);
    setPopulation((prev) =>
      prev
        .map((c) => ({ ...c, lowFi: evaluateLowFidelity(c.genome, feed, weights) }))
        .sort(compareCandidatesFeasibleFirst)
    );
    const changed = Object.keys(applied).length;
    showSessionNotice(
      changed > 0
        ? `Malzeme maliyetleri güncellendi (${changed} malzemede özel fiyat) · popülasyon yeniden değerlendirildi`
        : 'Malzeme maliyetleri katalog varsayılanlarına döndü'
    );
  };

  // Changing which materials the agent may explore restarts the run with a balanced LHS deck
  const handleAllowedMaterialsChange = (next: PolymerMaterial[]) => {
    const sanitized = sanitizeAllowedMaterials(next);
    setAllowedMaterials(sanitized);
    resetLab(feed, populationSize, weights, sanitized);
    showSessionNotice(`Evrim ajanı ${sanitized.length} malzemeyi tarayacak · laboratuvar yeniden başlatıldı`);
  };

  // Manual genome slider adjustment creates an edited candidate immediately evaluated in Low-Fi + CFD
  const handleManualGenomeChange = (patch: Partial<MembraneGenome>) => {
    setIsEvolving(false);
    const updatedGenome: MembraneGenome = {
      ...selectedCandidate.genome,
      ...patch,
    };
    const updatedLowFi = evaluateLowFidelity(updatedGenome, feed, weights);
    const freshSolver = createLbmSolver(updatedGenome, feed, updatedLowFi, 104, 56, {
      enabled: amrEnabled,
      sensitivity: amrSensitivity,
      collisionScheme,
    });
    stepLbmSolver(freshSolver, 48);
    solverRef.current = freshSolver;
    const updatedCfd = extractCfdValidation(freshSolver);
    setCfdResult(updatedCfd);
    setRenderTick((t) => t + 1);

    setPopulation((prev) =>
      prev.map((c) =>
        c.genome.id === selectedCandidate.genome.id
          ? { ...c, genome: updatedGenome, lowFi: updatedLowFi, cfd: updatedCfd }
          : c
      )
    );
  };

  const cfdStatusLabel = !cfdResult
    ? 'CFD Bekliyor'
    : cfdResult.status === 'validated'
      ? 'CFD Doğrulandı'
      : cfdResult.status === 'warning'
        ? 'Model Sapması'
        : 'Iraksadı';

  const cfdStatusTone = !cfdResult
    ? 'text-slate-500'
    : cfdResult.status === 'validated'
      ? 'text-emerald-700'
      : cfdResult.status === 'warning'
        ? 'text-amber-700'
        : 'text-rose-700';

  return (
    <div
      className="min-h-screen flex flex-col bg-slate-50 text-slate-900"
      data-state={isEvolving ? 'evolving' : 'idle'}
    >
      {/* Top Bar Contract: strictly 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-6 h-14 flex items-center justify-between gap-8">
        <a
          href="#lab"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('lab');
          }}
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          HidroLab
        </a>

        <nav
          aria-label="Ana laboratuvar bölümleri"
          className="flex items-center gap-6 overflow-x-auto text-sm font-medium"
        >
          {[
            { id: 'lab' as const, label: 'Evrim Motoru' },
            { id: 'cad' as const, label: 'CAD Modeli' },
            { id: 'machine' as const, label: 'Makine Simülasyonu' },
            { id: 'cfd' as const, label: 'CFD Doğrulama' },
            { id: 'pareto' as const, label: 'Pareto Arşivi' },
            { id: 'plant' as const, label: 'Tesis İkizi' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-current={activeTab === tab.id ? 'page' : undefined}
              className={`h-14 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'border-sky-700 text-slate-900 font-semibold'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setIsEvolving((v) => !v)}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
              isEvolving
                ? 'bg-slate-900 text-white hover:bg-slate-800'
                : 'bg-sky-700 text-white hover:bg-sky-800'
            }`}
          >
            {isEvolving ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                Evrimi Durdur
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                Evrimi Başlat
              </>
            )}
          </button>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-5 py-5">
        {activeTab === 'lab' && (
          <div className="flex flex-col lg:flex-row gap-5 items-start">
            {/* Left Fixed Parameter & Genome Control Column */}
            <LabControlPanel
              feedId={feedId}
              activeFeed={feed}
              customFeed={customFeed}
              onFeedChange={handleFeedChange}
              onApplyCustomFeed={handleApplyCustomFeed}
              onExportProjectJson={handleExportProjectJson}
              onImportProjectJson={handleImportProjectJson}
              sessionNotice={sessionNotice}
              weights={weights}
              onWeightsChange={handleWeightsChange}
              populationSize={populationSize}
              onPopulationSizeChange={handlePopulationSizeChange}
              mutationRate={mutationRate}
              onMutationRateChange={setMutationRate}
              autoCfdEvery={autoCfdEvery}
              onAutoCfdEveryChange={setAutoCfdEvery}
              isEvolving={isEvolving}
              generation={generation}
              onStepGeneration={advanceOneGeneration}
              onResetLab={() => resetLab()}
              activeGenome={selectedCandidate.genome}
              onManualGenomeChange={handleManualGenomeChange}
              materialCosts={materialCosts}
              onMaterialCostsChange={handleMaterialCostsChange}
              allowedMaterials={allowedMaterials}
              onAllowedMaterialsChange={handleAllowedMaterialsChange}
            />

            {/* Main Scientific Viewport Stage */}
            <div className="flex-1 min-w-0 space-y-4">
              {/* 4-Column Quantitative KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
                <div className="bg-white border border-slate-200 p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">
                    24s İşletme Akısı (J)
                  </div>
                  <div className="mt-1 flex items-baseline">
                    <span
                      data-testid="kpi-flux"
                      className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
                    >
                      {selectedCandidate.lowFi.flux24hLmh.toFixed(1)}
                    </span>
                    <span className="text-xs font-mono text-slate-400 ml-1.5">LMH</span>
                  </div>
                  <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
                    CFD:{' '}
                    {cfdResult
                      ? `${cfdResult.cfdFluxLmh.toFixed(1)} LMH (${cfdResult.fluxDeltaPct > 0 ? '+' : ''}${cfdResult.fluxDeltaPct.toFixed(1)}%)`
                      : '—'}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">
                    Kirletici Giderimi (R)
                  </div>
                  <div className="mt-1 flex items-baseline">
                    <span
                      data-testid="kpi-rejection"
                      className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
                    >
                      {selectedCandidate.lowFi.rejectionPct.toFixed(2)}
                    </span>
                    <span className="text-xs font-mono text-slate-400 ml-1">%</span>
                  </div>
                  <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
                    LRV {selectedCandidate.lowFi.industrialAudit.lrv100Nm.toFixed(2)} · MWCO{' '}
                    {selectedCandidate.lowFi.industrialAudit.mwcoKda} kDa · Hedef %
                    {feed.targetRejectionPct.toFixed(0)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">
                    Tıkanma Direnci (J₂₄/J₀)
                  </div>
                  <div className="mt-1 flex items-baseline">
                    <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                      {selectedCandidate.lowFi.foulingRetentionPct.toFixed(1)}
                    </span>
                    <span className="text-xs font-mono text-slate-400 ml-1">%</span>
                  </div>
                  <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
                    Geri Yıkama %{selectedCandidate.lowFi.backwashRecoveryPct.toFixed(0)} ·{' '}
                    {selectedCandidate.lowFi.poreArchitectureClass === 'surface_sieving'
                      ? 'Yüzey Eleme'
                      : selectedCandidate.lowFi.poreArchitectureClass === 'balanced'
                        ? 'Dengeli'
                        : 'Derin Kıvrımlı'}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">
                    Emniyet (SF) & Enerji (SEC)
                  </div>
                  <div className="mt-1 flex items-baseline">
                    <span
                      className={`text-2xl font-mono font-semibold tabular-nums ${
                        selectedCandidate.lowFi.feasible ? 'text-slate-900' : 'text-rose-700'
                      }`}
                    >
                      {selectedCandidate.lowFi.mechanicalSafetyFactor.toFixed(2)}×
                    </span>
                    <span className="text-xs font-mono text-slate-400 ml-1.5">
                      {selectedCandidate.lowFi.specificEnergyKwhM3.toFixed(2)} kWh/m³
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 flex items-center justify-between gap-2">
                    <span>
                      Uygunluk: <strong className="text-sky-800">{selectedCandidate.lowFi.fitness.toFixed(1)}</strong>
                    </span>
                    <span
                      className={
                        selectedCandidate.lowFi.industrialAudit.grade === 'ISO_ASTM_A'
                          ? 'text-emerald-700 font-semibold'
                          : selectedCandidate.lowFi.industrialAudit.grade === 'COMMERCIAL_B'
                            ? 'text-sky-700 font-medium'
                            : 'text-amber-700 font-medium'
                      }
                    >
                      {selectedCandidate.lowFi.industrialAudit.grade === 'ISO_ASTM_A'
                        ? 'ISO/ASTM Sınıf A'
                        : selectedCandidate.lowFi.industrialAudit.grade === 'COMMERCIAL_B'
                          ? 'Sınıf B'
                          : 'Prototip'}{' '}
                      ({selectedCandidate.lowFi.industrialAudit.passedCount}/5)
                    </span>
                  </div>
                </div>
              </div>

              {/* Main CFD & Porous Microstructure Stage */}
              <section className="bg-white border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-3 border-b border-slate-200">
                  <div>
                    <div className="flex items-center gap-2.5 text-sm font-semibold text-slate-900">
                      <span>2D Gözenek Akışkanlar Mekaniği (D2Q9-{collisionScheme} CFD)</span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className={`text-xs font-mono font-medium ${cfdStatusTone}`}>
                        {cfdStatusLabel}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                      {selectedCandidate.genome.id} · {MATERIAL_SPECS[selectedCandidate.genome.material].shortLabel} · d_p={selectedCandidate.genome.poreDiameterNm.toFixed(1)} nm · ε={(selectedCandidate.genome.porosity * 100).toFixed(1)}% · İterasyon #{solverRef.current.iteration}
                      {cfdResult?.amr.enabled && (
                        <span>
                          {' '}· AMR 2×: {cfdResult.amr.activeBlocks} blok ({cfdResult.amr.speedupFactor.toFixed(1)}×)
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                      {(['velocity', 'pressure', 'vorticity'] as CfdFieldMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setFieldMode(mode)}
                          className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                            fieldMode === mode
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {mode === 'velocity' ? 'Hız |u|' : mode === 'pressure' ? 'Basınç ΔP' : 'Girdap'}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleAmrEnabledChange(!amrEnabled)}
                      className={`px-2.5 py-1.5 text-xs font-medium border rounded whitespace-nowrap shrink-0 transition-colors ${
                        amrEnabled
                          ? 'border-amber-600 bg-amber-50 text-amber-900'
                          : 'border-slate-200 bg-white text-slate-500'
                      }`}
                    >
                      AMR 2×
                    </button>

                    <button
                      type="button"
                      disabled={!amrEnabled}
                      onClick={() => setShowAmrGrid((v) => !v)}
                      className={`px-2.5 py-1.5 text-xs font-medium border rounded whitespace-nowrap shrink-0 disabled:opacity-40 transition-colors ${
                        showAmrGrid && amrEnabled
                          ? 'border-slate-400 bg-slate-100 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-500'
                      }`}
                    >
                      AMR Ağı
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowVectors((v) => !v)}
                      className={`px-2.5 py-1.5 text-xs font-medium border rounded whitespace-nowrap shrink-0 transition-colors ${
                        showVectors
                          ? 'border-slate-400 bg-slate-100 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-500'
                      }`}
                    >
                      Vektörler
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowParticles((v) => !v)}
                      className={`px-2.5 py-1.5 text-xs font-medium border rounded whitespace-nowrap shrink-0 transition-colors ${
                        showParticles
                          ? 'border-slate-400 bg-slate-100 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-500'
                      }`}
                    >
                      Kolloidler
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('cad')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Box className="w-3.5 h-3.5" />
                      3D CAD
                    </button>

                    <button
                      type="button"
                      onClick={() => runCfdValidation(selectedCandidate)}
                      disabled={isSolvingCfd}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded whitespace-nowrap shrink-0 transition-colors"
                    >
                      <FlaskConical className="w-3.5 h-3.5" />
                      {isSolvingCfd ? 'CFD Çözülüyor...' : 'CFD Doğrula'}
                    </button>
                  </div>
                </div>

                {!selectedCandidate.lowFi.feasible && selectedCandidate.lowFi.failureReason && (
                  <div className="mb-3 px-3 py-2 bg-rose-50 border border-rose-200 text-xs text-rose-800">
                    Endüstriyel Kısıt Uyarısı: {selectedCandidate.lowFi.failureReason}
                  </div>
                )}

                <CfdCanvas
                  solver={solverRef.current}
                  renderTick={renderTick}
                  fieldMode={fieldMode}
                  showParticles={showParticles}
                  showVectors={showVectors}
                  showAmrGrid={showAmrGrid}
                />
              </section>

              {/* Bottom Telemetry & Evolution Tray */}
              <EvolutionCharts
                history={history}
                population={population}
                selectedId={selectedCandidate.genome.id}
                onSelectCandidate={(cand) => loadCandidateIntoSolver(cand)}
              />
            </div>
          </div>
        )}

        {activeTab === 'cad' && (
          <CadStudioView
            candidate={selectedCandidate}
            championId={population[0].genome.id}
            generation={generation}
            feed={feed}
            onManualGenomeChange={handleManualGenomeChange}
            onSelectChampion={() => loadCandidateIntoSolver(population[0])}
            onJumpToCfd={() => setActiveTab('cfd')}
            onJumpToMachineCad={() => setActiveTab('machine')}
          />
        )}

        {activeTab === 'machine' && (
          <MachineCadStudioView
            candidate={selectedCandidate}
            championId={population[0].genome.id}
            generation={generation}
            feed={feed}
            onManualGenomeChange={handleManualGenomeChange}
            onSelectChampion={() => loadCandidateIntoSolver(population[0])}
            onJumpToMembraneCad={() => setActiveTab('cad')}
            onJumpToPlantTwin={() => setActiveTab('plant')}
          />
        )}

        {activeTab === 'cfd' && (
          <CfdValidationView
            candidate={selectedCandidate}
            feed={feed}
            solver={solverRef.current}
            cfdResult={cfdResult}
            isSolving={isSolvingCfd}
            renderTick={renderTick}
            fieldMode={fieldMode}
            onFieldModeChange={setFieldMode}
            amrEnabled={amrEnabled}
            onAmrEnabledChange={handleAmrEnabledChange}
            amrSensitivity={amrSensitivity}
            onAmrSensitivityChange={handleAmrSensitivityChange}
            showAmrGrid={showAmrGrid}
            onShowAmrGridChange={setShowAmrGrid}
            collisionScheme={collisionScheme}
            onCollisionSchemeChange={handleCollisionSchemeChange}
            onRunFullCfd={() => runCfdValidation(selectedCandidate)}
            onStepCfd={handleStepCfd}
            onResetCfd={handleResetCfd}
          />
        )}

        {activeTab === 'pareto' && (
          <ParetoArchiveView
            population={population}
            feed={feed}
            selectedId={selectedCandidate.genome.id}
            onSelectAndValidate={(cand) => {
              setSelectedId(cand.genome.id);
              setActiveTab('cfd');
              runCfdValidation(cand);
            }}
          />
        )}

        {activeTab === 'plant' && (
          <PlantDigitalTwinView
            candidate={selectedCandidate}
            feed={feed}
            cfdResult={cfdResult}
          />
        )}
      </main>
    </div>
  );
}
