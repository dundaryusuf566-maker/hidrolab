import {
  ALL_MATERIALS,
  candidateMembraneCostPerM3,
  clamp,
  evaluateLowFidelity,
  GENOME_BOUNDS,
  MATERIAL_SPECS,
  sanitizeAllowedMaterials,
} from './lowFidelity';
import type {
  AgentDiagnostics,
  CfdAgentFeedback,
  EvaluatedCandidate,
  FeedProfile,
  GenerationSummary,
  MembraneGenome,
  OptimizationWeights,
  PolymerMaterial,
} from './types';


export interface EvolveGenerationOptions {
  cfdFeedback?: CfdAgentFeedback | null;
  prevStagnationCount?: number;
  /** Materials the agent may explore (mutation, immigrants). Defaults to the full catalogue. */
  allowedMaterials?: readonly PolymerMaterial[];
}

/**
 * Fast, deterministic Mulberry32 PRNG for reproducible evolutionary runs and unit tests.
 */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randBetween(rng: () => number, min: number, max: number): number {
  return min + rng() * (max - min);
}

function gaussian(rng: () => number): number {
  const u1 = Math.max(rng(), 1e-7);
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function shuffleInPlace<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Generates stratified Latin Hypercube Sampling (LHS) values in [min, max]
 * so Generation 1 guarantees full coverage across the 9D membrane design space.
 */
function generateLhsColumn(
  count: number,
  min: number,
  max: number,
  rng: () => number
): number[] {
  const bins = Array.from({ length: count }, (_, i) => {
    const u = (i + rng()) / count;
    return min + u * (max - min);
  });
  return shuffleInPlace(bins, rng);
}

export function createRandomGenome(
  rng: () => number,
  generation: number,
  index: number,
  allowedMaterials: readonly PolymerMaterial[] = ALL_MATERIALS
): MembraneGenome {
  const pool = allowedMaterials.length > 0 ? allowedMaterials : ALL_MATERIALS;
  const material = pool[Math.floor(rng() * pool.length)];
  const baseAngle = MATERIAL_SPECS[material].baseContactAngleDeg;
  const angle = clamp(
    baseAngle + randBetween(rng, -28, 10),
    GENOME_BOUNDS.surfaceHydrophilicityDeg.min,
    GENOME_BOUNDS.surfaceHydrophilicityDeg.max
  );

  const baseSigma = MATERIAL_SPECS[material].baseSigma;
  const poreSizeSigma = clamp(
    baseSigma + randBetween(rng, -0.06, 0.1),
    GENOME_BOUNDS.poreSizeSigma.min,
    GENOME_BOUNDS.poreSizeSigma.max
  );

  return {
    id: `M-G${String(generation).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}`,
    generation,
    poreDiameterNm: Number(
      randBetween(rng, GENOME_BOUNDS.poreDiameterNm.min, GENOME_BOUNDS.poreDiameterNm.max).toFixed(1)
    ),
    porosity: Number(
      randBetween(rng, GENOME_BOUNDS.porosity.min, GENOME_BOUNDS.porosity.max).toFixed(3)
    ),
    thicknessUm: Number(
      randBetween(rng, GENOME_BOUNDS.thicknessUm.min, GENOME_BOUNDS.thicknessUm.max).toFixed(1)
    ),
    skinThicknessUm: Number(
      randBetween(rng, GENOME_BOUNDS.skinThicknessUm.min, GENOME_BOUNDS.skinThicknessUm.max).toFixed(2)
    ),
    tortuosity: Number(
      randBetween(rng, GENOME_BOUNDS.tortuosity.min, GENOME_BOUNDS.tortuosity.max).toFixed(2)
    ),
    taperRatio: Number(
      randBetween(rng, GENOME_BOUNDS.taperRatio.min, GENOME_BOUNDS.taperRatio.max).toFixed(2)
    ),
    poreSizeSigma: Number(poreSizeSigma.toFixed(3)),
    surfaceHydrophilicityDeg: Number(angle.toFixed(1)),
    zetaPotentialMv: Number(
      randBetween(rng, GENOME_BOUNDS.zetaPotentialMv.min, GENOME_BOUNDS.zetaPotentialMv.max).toFixed(1)
    ),
    material,
    seed: Math.floor(rng() * 1_000_000),
  };
}

/**
 * Deb (2000) constraint-domination for NSGA-II over 5 objectives
 * (max flux24h, max rejection, max fouling retention, min SEC, min lifecycle membrane $/m³):
 *  - a feasible design always dominates an infeasible one,
 *  - two infeasible designs are compared by objectives only (no free pass),
 *  - two feasible designs use standard Pareto dominance.
 * The same objective set is used for crowding distance, so ranking and diversity agree.
 */
function dominatesConstrained(ca: EvaluatedCandidate, cb: EvaluatedCandidate): boolean {
  const a = ca.lowFi;
  const b = cb.lowFi;
  if (a.feasible && !b.feasible) return true;
  if (!a.feasible && b.feasible) return false;
  // Cost objective = lifecycle membrane $/m³ (cost amortized over service life at sustained flux).
  // Without it, cheap polymer designs would be Pareto-dominated by high-flux ceramics and pruned by
  // mu+lambda survival even when the user's efficiency weight favors them.
  const costA = candidateMembraneCostPerM3(ca.genome, a);
  const costB = candidateMembraneCostPerM3(cb.genome, b);
  const betterOrEqualAll =
    a.flux24hLmh >= b.flux24hLmh &&
    a.rejectionPct >= b.rejectionPct &&
    a.foulingRetentionPct >= b.foulingRetentionPct &&
    a.specificEnergyKwhM3 <= b.specificEnergyKwhM3 &&
    costA <= costB;
  const strictlyBetterOne =
    a.flux24hLmh > b.flux24hLmh ||
    a.rejectionPct > b.rejectionPct ||
    a.foulingRetentionPct > b.foulingRetentionPct ||
    a.specificEnergyKwhM3 < b.specificEnergyKwhM3 ||
    costA < costB;
  return betterOrEqualAll && strictlyBetterOne;
}

/**
 * Orders candidates feasibility-first, then by scalar fitness, so the reported champion
 * (population[0]) is never an infeasible design while any feasible one exists.
 */
export function compareCandidatesFeasibleFirst(a: EvaluatedCandidate, b: EvaluatedCandidate): number {
  if (a.lowFi.feasible !== b.lowFi.feasible) return a.lowFi.feasible ? -1 : 1;
  return b.lowFi.fitness - a.lowFi.fitness;
}

/**
 * Assigns Pareto non-dominated fronts AND NSGA-II crowding distances across
 * (flux24hLmh, rejectionPct, foulingRetentionPct, -specificEnergyKwhM3, -lifecycle membrane $/m³).
 */
export function assignParetoRanks(candidates: EvaluatedCandidate[]): EvaluatedCandidate[] {
  const n = candidates.length;
  const remaining = candidates.map((_, idx) => idx);
  const ranks = new Array<number>(n).fill(1);
  const crowding = new Array<number>(n).fill(0);
  let currentRank = 1;

  while (remaining.length > 0) {
    const front: number[] = [];
    for (const i of remaining) {
      let dominated = false;
      for (const j of remaining) {
        if (i === j) continue;
        if (dominatesConstrained(candidates[j], candidates[i])) {
          dominated = true;
          break;
        }
      }
      if (!dominated) {
        front.push(i);
      }
    }

    for (const idx of front) {
      ranks[idx] = currentRank;
    }

    // Compute exact NSGA-II crowding distance inside this Pareto front
    if (front.length <= 2) {
      for (const idx of front) {
        crowding[idx] = Infinity;
      }
    } else {
      const objectives: Array<(c: EvaluatedCandidate) => number> = [
        (c) => c.lowFi.flux24hLmh,
        (c) => c.lowFi.rejectionPct,
        (c) => c.lowFi.foulingRetentionPct,
        (c) => -c.lowFi.specificEnergyKwhM3,
        (c) => -candidateMembraneCostPerM3(c.genome, c.lowFi),
      ];
      for (const idx of front) crowding[idx] = 0;

      for (const getObj of objectives) {
        const sortedFront = [...front].sort(
          (a, b) => getObj(candidates[a]) - getObj(candidates[b])
        );
        const minVal = getObj(candidates[sortedFront[0]]);
        const maxVal = getObj(candidates[sortedFront[sortedFront.length - 1]]);
        const span = Math.max(maxVal - minVal, 1e-6);

        crowding[sortedFront[0]] = Infinity;
        crowding[sortedFront[sortedFront.length - 1]] = Infinity;

        for (let k = 1; k < sortedFront.length - 1; k++) {
          const prevVal = getObj(candidates[sortedFront[k - 1]]);
          const nextVal = getObj(candidates[sortedFront[k + 1]]);
          if (Number.isFinite(crowding[sortedFront[k]])) {
            crowding[sortedFront[k]] += (nextVal - prevVal) / span;
          }
        }
      }
    }

    const frontSet = new Set(front);
    for (let k = remaining.length - 1; k >= 0; k--) {
      if (frontSet.has(remaining[k])) {
        remaining.splice(k, 1);
      }
    }
    currentRank++;
    if (front.length === 0) break;
  }

  return candidates.map((c, idx) => ({
    ...c,
    paretoRank: ranks[idx],
    crowdingDistance: Number.isFinite(crowding[idx])
      ? Number(crowding[idx].toFixed(3))
      : Infinity,
  }));
}

export function evaluatePopulation(
  genomes: MembraneGenome[],
  feed: FeedProfile,
  weights: OptimizationWeights
): EvaluatedCandidate[] {
  const evaluated: EvaluatedCandidate[] = genomes.map((genome) => ({
    genome,
    lowFi: evaluateLowFidelity(genome, feed, weights),
    paretoRank: 1,
    crowdingDistance: 0,
  }));
  const ranked = assignParetoRanks(evaluated);
  ranked.sort(compareCandidatesFeasibleFirst);
  return ranked;
}

/**
 * Computes normalized 9D design-space diversity (0-100%) and 2D (Flux x Rejection)
 * Pareto hypervolume proxy (0-100) for real-time agent intelligence monitoring.
 */
export function computePopulationMetrics(population: EvaluatedCandidate[]): {
  diversityPct: number;
  hypervolumeScore: number;
  paretoFrontSize: number;
  classACount: number;
} {
  const n = Math.max(population.length, 1);
  const dims: Array<(g: MembraneGenome) => number> = [
    (g) =>
      (g.poreDiameterNm - GENOME_BOUNDS.poreDiameterNm.min) /
      (GENOME_BOUNDS.poreDiameterNm.max - GENOME_BOUNDS.poreDiameterNm.min),
    (g) =>
      (g.porosity - GENOME_BOUNDS.porosity.min) /
      (GENOME_BOUNDS.porosity.max - GENOME_BOUNDS.porosity.min),
    (g) =>
      (g.thicknessUm - GENOME_BOUNDS.thicknessUm.min) /
      (GENOME_BOUNDS.thicknessUm.max - GENOME_BOUNDS.thicknessUm.min),
    (g) =>
      (g.skinThicknessUm - GENOME_BOUNDS.skinThicknessUm.min) /
      (GENOME_BOUNDS.skinThicknessUm.max - GENOME_BOUNDS.skinThicknessUm.min),
    (g) =>
      (g.tortuosity - GENOME_BOUNDS.tortuosity.min) /
      (GENOME_BOUNDS.tortuosity.max - GENOME_BOUNDS.tortuosity.min),
    (g) =>
      (g.taperRatio - GENOME_BOUNDS.taperRatio.min) /
      (GENOME_BOUNDS.taperRatio.max - GENOME_BOUNDS.taperRatio.min),
    (g) =>
      (g.poreSizeSigma - GENOME_BOUNDS.poreSizeSigma.min) /
      (GENOME_BOUNDS.poreSizeSigma.max - GENOME_BOUNDS.poreSizeSigma.min),
    (g) =>
      (g.surfaceHydrophilicityDeg - GENOME_BOUNDS.surfaceHydrophilicityDeg.min) /
      (GENOME_BOUNDS.surfaceHydrophilicityDeg.max - GENOME_BOUNDS.surfaceHydrophilicityDeg.min),
    (g) =>
      (g.zetaPotentialMv - GENOME_BOUNDS.zetaPotentialMv.min) /
      (GENOME_BOUNDS.zetaPotentialMv.max - GENOME_BOUNDS.zetaPotentialMv.min),
  ];

  // Average standard deviation across normalized 9D gene space (uniform distribution std ~ 0.289)
  let totalStd = 0;
  for (const getter of dims) {
    const vals = population.map((c) => getter(c.genome));
    const mean = vals.reduce((a, b) => a + b, 0) / n;
    const variance = vals.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / n;
    totalStd += Math.sqrt(variance);
  }
  const avgStd = totalStd / dims.length;
  const diversityPct = Number(clamp((avgStd / 0.29) * 100, 2, 100).toFixed(1));

  // Exact upper-envelope 2D Pareto hypervolume (Flux x Rejection, weighted by fouling retention)
  // Descending-flux sweep ensures 3D Rank-1 points dominated in the 2D projection never under-count area
  const front1 = population
    .filter((c) => c.paretoRank === 1 && c.lowFi.feasible)
    .sort((a, b) => b.lowFi.flux24hLmh - a.lowFi.flux24hLmh);

  let hvArea = 0;
  let maxWeightedHeight = 0;
  for (const cand of front1) {
    const fNorm = clamp(cand.lowFi.flux24hLmh / 160, 0, 1);
    const rNorm = clamp((cand.lowFi.rejectionPct - 50) / 50, 0, 1);
    const foulBonus = clamp(cand.lowFi.foulingRetentionPct / 100, 0.2, 1);
    const weightedHeight = rNorm * (0.65 + 0.35 * foulBonus);
    if (weightedHeight > maxWeightedHeight && fNorm > 0) {
      hvArea += fNorm * (weightedHeight - maxWeightedHeight);
      maxWeightedHeight = weightedHeight;
    }
  }
  const hypervolumeScore = Number(clamp(hvArea * 100, 0, 100).toFixed(1));
  const classACount = population.filter(
    (c) => c.lowFi.industrialAudit.grade === 'ISO_ASTM_A'
  ).length;

  return {
    diversityPct,
    hypervolumeScore,
    paretoFrontSize: front1.length,
    classACount,
  };
}

/**
 * Initializes Generation 1 using Stratified Latin Hypercube Sampling (LHS)
 * across all 9 physical genes and balanced across all 4 polymer/ceramic materials.
 */
export function initializePopulation(
  populationSize: number,
  feed: FeedProfile,
  weights: OptimizationWeights,
  seed = 202604,
  allowedMaterials: readonly PolymerMaterial[] = ALL_MATERIALS
): { population: EvaluatedCandidate[]; summary: GenerationSummary; nextSeed: number } {
  const rng = createRng(seed);
  const materialPool = sanitizeAllowedMaterials(allowedMaterials);
  const n = Math.max(populationSize, 4);

  const colPore = generateLhsColumn(
    n,
    GENOME_BOUNDS.poreDiameterNm.min,
    GENOME_BOUNDS.poreDiameterNm.max,
    rng
  );
  const colPorosity = generateLhsColumn(
    n,
    GENOME_BOUNDS.porosity.min,
    GENOME_BOUNDS.porosity.max,
    rng
  );
  const colThickness = generateLhsColumn(
    n,
    GENOME_BOUNDS.thicknessUm.min,
    GENOME_BOUNDS.thicknessUm.max,
    rng
  );
  const colSkin = generateLhsColumn(
    n,
    GENOME_BOUNDS.skinThicknessUm.min,
    GENOME_BOUNDS.skinThicknessUm.max,
    rng
  );
  const colTort = generateLhsColumn(
    n,
    GENOME_BOUNDS.tortuosity.min,
    GENOME_BOUNDS.tortuosity.max,
    rng
  );
  const colTaper = generateLhsColumn(
    n,
    GENOME_BOUNDS.taperRatio.min,
    GENOME_BOUNDS.taperRatio.max,
    rng
  );
  const colSigma = generateLhsColumn(
    n,
    GENOME_BOUNDS.poreSizeSigma.min,
    GENOME_BOUNDS.poreSizeSigma.max,
    rng
  );
  const colZeta = generateLhsColumn(
    n,
    GENOME_BOUNDS.zetaPotentialMv.min,
    GENOME_BOUNDS.zetaPotentialMv.max,
    rng
  );

  // Balanced material deck: every allowed material appears floor(n/k) or ceil(n/k) times
  const materialsDeck = shuffleInPlace(
    Array.from({ length: n }, (_, i) => materialPool[i % materialPool.length]),
    rng
  );

  const genomes: MembraneGenome[] = [];
  for (let i = 0; i < n; i++) {
    const material = materialsDeck[i];
    const baseAngle = MATERIAL_SPECS[material].baseContactAngleDeg;
    const angle = clamp(
      baseAngle + randBetween(rng, -28, 10),
      GENOME_BOUNDS.surfaceHydrophilicityDeg.min,
      GENOME_BOUNDS.surfaceHydrophilicityDeg.max
    );

    genomes.push({
      id: `M-G01-${String(i + 1).padStart(2, '0')}`,
      generation: 1,
      poreDiameterNm: Number(colPore[i].toFixed(1)),
      porosity: Number(colPorosity[i].toFixed(3)),
      thicknessUm: Number(colThickness[i].toFixed(1)),
      skinThicknessUm: Number(colSkin[i].toFixed(2)),
      tortuosity: Number(colTort[i].toFixed(2)),
      taperRatio: Number(colTaper[i].toFixed(2)),
      poreSizeSigma: Number(colSigma[i].toFixed(3)),
      surfaceHydrophilicityDeg: Number(angle.toFixed(1)),
      zetaPotentialMv: Number(colZeta[i].toFixed(1)),
      material,
      seed: Math.floor(rng() * 1_000_000),
    });
  }

  const population = evaluatePopulation(genomes, feed, weights);
  const metrics = computePopulationMetrics(population);
  const initDiagnostics: AgentDiagnostics = {
    algorithmLabel: 'Memetic NSGA-II + LHS',
    diversityPct: metrics.diversityPct,
    hypervolumeScore: metrics.hypervolumeScore,
    stagnationCount: 0,
    adaptiveSigma: 0.15,
    memeticGain: 0,
    memeticAcceptedMoves: 0,
    paretoFrontSize: metrics.paretoFrontSize,
    classACount: metrics.classACount,
    cfdGuidedActive: false,
    strategyNote:
      `Stratified Latin Hypercube (LHS) sampled the 9-D pore design space evenly across ${materialPool.length} materials.`,
  };
  const summary = buildGenerationSummary(1, population, initDiagnostics);
  return {
    population,
    summary,
    nextSeed: Math.floor(rng() * 1_000_000) + 17,
  };
}

/**
 * NSGA-II crowded tournament (k-way):
 * 1) lower Pareto rank wins (Deb constraint-domination already pushes infeasible designs back),
 * 2) within the same rank, a clearly higher weighted fitness (> 1.2 pts) wins, so the user's
 *    objective weights steer where on the front the search concentrates,
 * 3) otherwise the larger crowding distance wins (diversity along the front).
 */
function tournamentSelect(
  population: EvaluatedCandidate[],
  rng: () => number,
  k = 3
): EvaluatedCandidate {
  let best = population[Math.floor(rng() * population.length)];
  for (let i = 1; i < k; i++) {
    const challenger = population[Math.floor(rng() * population.length)];
    if (challenger.paretoRank !== best.paretoRank) {
      if (challenger.paretoRank < best.paretoRank) best = challenger;
      continue;
    }
    const fitDiff = challenger.lowFi.fitness - best.lowFi.fitness;
    if (fitDiff > 1.2) {
      best = challenger;
    } else if (Math.abs(fitDiff) <= 1.2) {
      const cCrowd = challenger.crowdingDistance ?? 0;
      const bCrowd = best.crowdingDistance ?? 0;
      if (cCrowd > bCrowd) best = challenger;
    }
  }
  return best;
}

function genomeKey(g: MembraneGenome): string {
  return [
    g.material,
    g.poreDiameterNm,
    g.porosity,
    g.thicknessUm,
    g.skinThicknessUm,
    g.tortuosity,
    g.taperRatio,
    g.poreSizeSigma,
    g.surfaceHydrophilicityDeg,
    g.zetaPotentialMv,
  ].join('|');
}

/**
 * NSGA-II (mu + lambda) environmental selection.
 * Parents and offspring compete in one merged pool: survivors are filled front by front
 * (Deb constraint-domination ranks), the critical front is truncated by crowding distance.
 * The top `preferenceElites` designs by feasible-first weighted fitness are always kept so the
 * user-weighted champion can never be lost, and the best design of each material is kept as a
 * niche (up to `materialNicheShare` of the population). Survivors are re-ranked afterwards.
 */
export function environmentalSelection(
  merged: EvaluatedCandidate[],
  popSize: number,
  preferenceElites = 2,
  materialNicheShare = 1 / 3
): EvaluatedCandidate[] {
  // Drop exact genome duplicates (keep the first occurrence = parent, which may carry CFD)
  const seen = new Set<string>();
  const unique = merged.filter((c) => {
    const key = genomeKey(c.genome);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const ranked = assignParetoRanks(unique);
  const survivors: EvaluatedCandidate[] = [];
  const taken = new Set<string>();
  const take = (c: EvaluatedCandidate) => {
    survivors.push(c);
    taken.add(c.genome.id);
  };

  const byPreference = [...ranked].sort(compareCandidatesFeasibleFirst);
  for (const elite of byPreference.slice(0, preferenceElites)) {
    if (survivors.length < popSize) take(elite);
  }

  // Material niche preservation: keep the best design of each material present in the pool (up to
  // a third of the population) so alternative materials stay visible and comparable in the Pareto
  // archive instead of the whole population collapsing onto one material.
  const nicheCap = Math.max(0, Math.floor(popSize * materialNicheShare));
  const seenMaterials = new Set(survivors.map((c) => c.genome.material));
  let nicheTaken = 0;
  for (const cand of byPreference) {
    if (nicheTaken >= nicheCap || survivors.length >= popSize) break;
    if (seenMaterials.has(cand.genome.material) || taken.has(cand.genome.id)) continue;
    seenMaterials.add(cand.genome.material);
    take(cand);
    nicheTaken++;
  }

  const maxRank = ranked.reduce((m, c) => Math.max(m, c.paretoRank), 1);
  for (let rank = 1; rank <= maxRank && survivors.length < popSize; rank++) {
    const front = ranked
      .filter((c) => c.paretoRank === rank && !taken.has(c.genome.id))
      .sort((a, b) => {
        const ca = a.crowdingDistance ?? 0;
        const cb = b.crowdingDistance ?? 0;
        if (cb !== ca) return cb - ca;
        return b.lowFi.fitness - a.lowFi.fitness;
      });
    for (const c of front) {
      if (survivors.length >= popSize) break;
      take(c);
    }
  }

  return assignParetoRanks(survivors).sort(compareCandidatesFeasibleFirst);
}

/**
 * Simulated Binary Crossover (SBX) with distribution index eta_c.
 * Produces sharper, physics-consistent children around strong parent manifolds than uniform BLX.
 */
function sbxCrossover(
  a: number,
  b: number,
  min: number,
  max: number,
  rng: () => number,
  etaC = 12
): number {
  if (Math.abs(a - b) < 1e-7) return a;
  const u = clamp(rng(), 1e-6, 1 - 1e-6);
  const beta =
    u <= 0.5
      ? Math.pow(2 * u, 1 / (etaC + 1))
      : Math.pow(1 / (2 * (1 - u)), 1 / (etaC + 1));
  const child =
    rng() < 0.5 ? 0.5 * ((1 + beta) * a + (1 - beta) * b) : 0.5 * ((1 - beta) * a + (1 + beta) * b);
  return clamp(child, min, max);
}

function mutateValue(
  value: number,
  min: number,
  max: number,
  mutationRate: number,
  sigmaFrac: number,
  rng: () => number
): number {
  if (rng() > mutationRate) return value;
  const step = gaussian(rng) * (max - min) * sigmaFrac;
  return clamp(value + step, min, max);
}

/**
 * Memetic Coordinate Local Search:
 * Performs deterministic micro-polishing around the current champion across key physical
 * membrane dimensions to climb local optima and satisfy ASTM F316 / ISO Class-A gates.
 */
function polishChampionMemetic(
  champion: EvaluatedCandidate,
  generation: number,
  feed: FeedProfile,
  weights: OptimizationWeights,
  stepScale: number
): { candidate: EvaluatedCandidate; gain: number; acceptedMoves: number } {
  let bestGenome: MembraneGenome = { ...champion.genome };
  let bestLowFi = champion.lowFi;
  const initialFitness = champion.lowFi.fitness;
  let acceptedMoves = 0;

  const probes: Array<{
    key: keyof Pick<
      MembraneGenome,
      | 'poreDiameterNm'
      | 'skinThicknessUm'
      | 'taperRatio'
      | 'poreSizeSigma'
      | 'surfaceHydrophilicityDeg'
      | 'zetaPotentialMv'
      | 'porosity'
      | 'tortuosity'
    >;
    delta: number;
    decimals: number;
  }> = [
    { key: 'poreDiameterNm', delta: 2.2 * stepScale, decimals: 1 },
    { key: 'skinThicknessUm', delta: 0.24 * stepScale, decimals: 2 },
    { key: 'taperRatio', delta: 0.08 * stepScale, decimals: 2 },
    { key: 'poreSizeSigma', delta: 0.024 * stepScale, decimals: 3 },
    { key: 'surfaceHydrophilicityDeg', delta: 4.0 * stepScale, decimals: 1 },
    { key: 'zetaPotentialMv', delta: 3.5 * stepScale, decimals: 1 },
    { key: 'porosity', delta: 0.03 * stepScale, decimals: 3 },
    { key: 'tortuosity', delta: 0.1 * stepScale, decimals: 2 },
  ];

  for (const probe of probes) {
    const bounds = GENOME_BOUNDS[probe.key];
    for (const dir of [-1, 1] as const) {
      const nextVal = Number(
        clamp(bestGenome[probe.key] + dir * probe.delta, bounds.min, bounds.max).toFixed(
          probe.decimals
        )
      );
      if (nextVal === bestGenome[probe.key]) continue;

      const trialGenome: MembraneGenome = {
        ...bestGenome,
        [probe.key]: nextVal,
      };
      const trialLowFi = evaluateLowFidelity(trialGenome, feed, weights);

      if (
        trialLowFi.feasible &&
        trialLowFi.fitness > bestLowFi.fitness + 0.04
      ) {
        bestGenome = trialGenome;
        bestLowFi = trialLowFi;
        acceptedMoves++;
        break; // Accept first improving direction on this coordinate
      }
    }
  }

  const gain = Number(Math.max(0, bestLowFi.fitness - initialFitness).toFixed(2));
  if (acceptedMoves > 0) {
    bestGenome = {
      ...bestGenome,
      id: `M-G${String(generation).padStart(2, '0')}-M1`,
      generation,
    };
  }

  return {
    candidate: {
      genome: bestGenome,
      lowFi: bestLowFi,
      paretoRank: 1,
      crowdingDistance: champion.crowdingDistance,
    },
    gain,
    acceptedMoves,
  };
}

/**
 * Evaluates closed-loop CFD feedback and decides physics-guided steering directives
 * for the next generation's search operator.
 */
function analyzeCfdSteering(
  cfdFeedback: CfdAgentFeedback | null | undefined,
  feed: FeedProfile
): {
  active: boolean;
  preferSurfaceSieving: boolean;
  boostPermeability: boolean;
  tightenPores: boolean;
  note: string;
} {
  if (!cfdFeedback) {
    return {
      active: false,
      preferSurfaceSieving: false,
      boostPermeability: false,
      tightenPores: false,
      note: 'NSGA-II crowding distance + SBX + memetic local polishing active.',
    };
  }

  const internalDominant =
    cfdFeedback.internalFouledCount > cfdFeedback.surfaceFouledCount ||
    cfdFeedback.poreCloggingPct >= 26;
  const fluxDeficit = cfdFeedback.fluxDeltaPct <= -7;
  const rejectionShortfall = cfdFeedback.cfdRejectionPct < feed.targetRejectionPct - 1.5;

  const directives: string[] = [];
  if (internalDominant) {
    directives.push('high internal fouling → surface sieving (taper <0.9) & stronger -ζ');
  }
  if (fluxDeficit) {
    directives.push('CFD flux deficit → thinner active skin (δ_skin) & higher porosity');
  }
  if (rejectionShortfall) {
    directives.push('rejection below target → d_p and ASTM σ_p narrowed');
  }

  if (directives.length === 0) {
    return {
      active: true,
      preferSurfaceSieving: false,
      boostPermeability: false,
      tightenPores: false,
      note: 'CFD validation consistent → fine memetic optimization continues around the champion.',
    };
  }

  return {
    active: true,
    preferSurfaceSieving: internalDominant,
    boostPermeability: fluxDeficit,
    tightenPores: rejectionShortfall,
    note: `CFD Feedback: ${directives.join(' · ')}.`,
  };
}

export function evolveOneGeneration(
  currentPopulation: EvaluatedCandidate[],
  generation: number,
  feed: FeedProfile,
  weights: OptimizationWeights,
  mutationRate: number,
  seed: number,
  options?: EvolveGenerationOptions
): { population: EvaluatedCandidate[]; summary: GenerationSummary; nextSeed: number } {
  const rng = createRng(seed);
  const popSize = currentPopulation.length;
  const sorted = [...currentPopulation].sort(compareCandidatesFeasibleFirst);
  const prevBestFitness = sorted[0]?.lowFi.fitness ?? 0;
  const prevMetrics = computePopulationMetrics(sorted);
  const prevStagnation = options?.prevStagnationCount ?? 0;

  // Detect low diversity or fitness plateau -> boost adaptive exploration sigma & inject immigrants
  const lowDiversity = prevMetrics.diversityPct < 20;
  const stagnationBoost = prevStagnation >= 2 || lowDiversity ? 1.55 : 1.0;
  const baseSigma = Math.max(0.055, 0.16 * Math.exp(-generation * 0.038));
  const sigmaFrac = Number(clamp(baseSigma * stagnationBoost, 0.055, 0.24).toFixed(3));
  const effectiveMutRate = clamp(
    mutationRate * (prevStagnation >= 2 ? 1.35 : 1.0),
    0.05,
    0.75
  );

  const steering = analyzeCfdSteering(options?.cfdFeedback, feed);
  const materialPool = sanitizeAllowedMaterials(options?.allowedMaterials);
  const nextGenomes: MembraneGenome[] = [];

  // 1. (mu + lambda): parents are NOT copied into the offspring pool; they compete with the
  //    offspring in environmentalSelection(), which also guarantees preference elitism.

  // 2. Memetic Local Search Polishing on the Champion
  // Polish the best champion whose material is still allowed (the allowed set may have just changed)
  const memeticSeed = sorted.find((c) => materialPool.includes(c.genome.material));
  const memeticResult = memeticSeed
    ? polishChampionMemetic(
        memeticSeed,
        generation,
        feed,
        weights,
        prevStagnation >= 2 ? 1.35 : 0.85
      )
    : null;
  if (memeticResult && memeticResult.acceptedMoves > 0 && nextGenomes.length < popSize) {
    nextGenomes.push(memeticResult.candidate.genome);
  }

  // 3. Stagnation / Low-Diversity Immigrant Injection (maintains global exploration)
  const immigrantSlots = prevStagnation >= 3 || lowDiversity ? Math.max(2, Math.floor(popSize * 0.1)) : 0;
  const offspringLimit = Math.max(nextGenomes.length, popSize - immigrantSlots); // lambda = mu

  // 4. SBX Crossover + Adaptive Mutation + Optional CFD-Guided Physics Steering
  for (let idx = nextGenomes.length; idx < offspringLimit; idx++) {
    const p1 = tournamentSelect(sorted, rng).genome;
    const p2 = tournamentSelect(sorted, rng).genome;

    let poreDiameterNm = sbxCrossover(
      p1.poreDiameterNm,
      p2.poreDiameterNm,
      GENOME_BOUNDS.poreDiameterNm.min,
      GENOME_BOUNDS.poreDiameterNm.max,
      rng
    );
    let porosity = sbxCrossover(
      p1.porosity,
      p2.porosity,
      GENOME_BOUNDS.porosity.min,
      GENOME_BOUNDS.porosity.max,
      rng
    );
    let thicknessUm = sbxCrossover(
      p1.thicknessUm,
      p2.thicknessUm,
      GENOME_BOUNDS.thicknessUm.min,
      GENOME_BOUNDS.thicknessUm.max,
      rng
    );
    let skinThicknessUm = sbxCrossover(
      p1.skinThicknessUm,
      p2.skinThicknessUm,
      GENOME_BOUNDS.skinThicknessUm.min,
      GENOME_BOUNDS.skinThicknessUm.max,
      rng
    );
    let tortuosity = sbxCrossover(
      p1.tortuosity,
      p2.tortuosity,
      GENOME_BOUNDS.tortuosity.min,
      GENOME_BOUNDS.tortuosity.max,
      rng
    );
    let taperRatio = sbxCrossover(
      p1.taperRatio,
      p2.taperRatio,
      GENOME_BOUNDS.taperRatio.min,
      GENOME_BOUNDS.taperRatio.max,
      rng
    );
    let poreSizeSigma = sbxCrossover(
      p1.poreSizeSigma,
      p2.poreSizeSigma,
      GENOME_BOUNDS.poreSizeSigma.min,
      GENOME_BOUNDS.poreSizeSigma.max,
      rng
    );
    let surfaceHydrophilicityDeg = sbxCrossover(
      p1.surfaceHydrophilicityDeg,
      p2.surfaceHydrophilicityDeg,
      GENOME_BOUNDS.surfaceHydrophilicityDeg.min,
      GENOME_BOUNDS.surfaceHydrophilicityDeg.max,
      rng
    );
    let zetaPotentialMv = sbxCrossover(
      p1.zetaPotentialMv,
      p2.zetaPotentialMv,
      GENOME_BOUNDS.zetaPotentialMv.min,
      GENOME_BOUNDS.zetaPotentialMv.max,
      rng
    );

    let material: PolymerMaterial = rng() < 0.5 ? p1.material : p2.material;
    if (rng() < effectiveMutRate * 0.45 || !materialPool.includes(material)) {
      material = materialPool[Math.floor(rng() * materialPool.length)];
    }

    poreDiameterNm = mutateValue(
      poreDiameterNm,
      GENOME_BOUNDS.poreDiameterNm.min,
      GENOME_BOUNDS.poreDiameterNm.max,
      effectiveMutRate,
      sigmaFrac,
      rng
    );
    porosity = mutateValue(
      porosity,
      GENOME_BOUNDS.porosity.min,
      GENOME_BOUNDS.porosity.max,
      effectiveMutRate,
      sigmaFrac,
      rng
    );
    thicknessUm = mutateValue(
      thicknessUm,
      GENOME_BOUNDS.thicknessUm.min,
      GENOME_BOUNDS.thicknessUm.max,
      effectiveMutRate,
      sigmaFrac,
      rng
    );
    skinThicknessUm = mutateValue(
      skinThicknessUm,
      GENOME_BOUNDS.skinThicknessUm.min,
      GENOME_BOUNDS.skinThicknessUm.max,
      effectiveMutRate,
      sigmaFrac,
      rng
    );
    tortuosity = mutateValue(
      tortuosity,
      GENOME_BOUNDS.tortuosity.min,
      GENOME_BOUNDS.tortuosity.max,
      effectiveMutRate,
      sigmaFrac,
      rng
    );
    taperRatio = mutateValue(
      taperRatio,
      GENOME_BOUNDS.taperRatio.min,
      GENOME_BOUNDS.taperRatio.max,
      effectiveMutRate,
      sigmaFrac,
      rng
    );
    poreSizeSigma = mutateValue(
      poreSizeSigma,
      GENOME_BOUNDS.poreSizeSigma.min,
      GENOME_BOUNDS.poreSizeSigma.max,
      effectiveMutRate,
      sigmaFrac,
      rng
    );
    surfaceHydrophilicityDeg = mutateValue(
      surfaceHydrophilicityDeg,
      GENOME_BOUNDS.surfaceHydrophilicityDeg.min,
      GENOME_BOUNDS.surfaceHydrophilicityDeg.max,
      effectiveMutRate,
      sigmaFrac,
      rng
    );
    zetaPotentialMv = mutateValue(
      zetaPotentialMv,
      GENOME_BOUNDS.zetaPotentialMv.min,
      GENOME_BOUNDS.zetaPotentialMv.max,
      effectiveMutRate,
      sigmaFrac,
      rng
    );

    // Apply CFD-Guided Physics Steering to 35% of offspring when feedback signals a bottleneck
    if (steering.active && rng() < 0.35) {
      if (steering.preferSurfaceSieving) {
        taperRatio = clamp(
          taperRatio - randBetween(rng, 0.12, 0.28),
          GENOME_BOUNDS.taperRatio.min,
          0.92
        );
        tortuosity = clamp(
          tortuosity - randBetween(rng, 0.08, 0.24),
          GENOME_BOUNDS.tortuosity.min,
          GENOME_BOUNDS.tortuosity.max
        );
        surfaceHydrophilicityDeg = clamp(
          surfaceHydrophilicityDeg - randBetween(rng, 5, 14),
          GENOME_BOUNDS.surfaceHydrophilicityDeg.min,
          GENOME_BOUNDS.surfaceHydrophilicityDeg.max
        );
        zetaPotentialMv = clamp(
          zetaPotentialMv - randBetween(rng, 5, 12),
          GENOME_BOUNDS.zetaPotentialMv.min,
          GENOME_BOUNDS.zetaPotentialMv.max
        );
      }
      if (steering.boostPermeability) {
        skinThicknessUm = clamp(
          skinThicknessUm - randBetween(rng, 0.2, 0.55),
          GENOME_BOUNDS.skinThicknessUm.min,
          GENOME_BOUNDS.skinThicknessUm.max
        );
        porosity = clamp(
          porosity + randBetween(rng, 0.02, 0.07),
          GENOME_BOUNDS.porosity.min,
          GENOME_BOUNDS.porosity.max
        );
      }
      if (steering.tightenPores) {
        poreDiameterNm = clamp(
          poreDiameterNm - randBetween(rng, 2.5, 8.0),
          GENOME_BOUNDS.poreDiameterNm.min,
          GENOME_BOUNDS.poreDiameterNm.max
        );
        poreSizeSigma = clamp(
          poreSizeSigma - randBetween(rng, 0.015, 0.045),
          GENOME_BOUNDS.poreSizeSigma.min,
          GENOME_BOUNDS.poreSizeSigma.max
        );
      }
    }

    nextGenomes.push({
      id: `M-G${String(generation).padStart(2, '0')}-${String(idx + 1).padStart(2, '0')}`,
      generation,
      poreDiameterNm: Number(poreDiameterNm.toFixed(1)),
      porosity: Number(porosity.toFixed(3)),
      thicknessUm: Number(thicknessUm.toFixed(1)),
      skinThicknessUm: Number(skinThicknessUm.toFixed(2)),
      tortuosity: Number(tortuosity.toFixed(2)),
      taperRatio: Number(taperRatio.toFixed(2)),
      poreSizeSigma: Number(poreSizeSigma.toFixed(3)),
      surfaceHydrophilicityDeg: Number(surfaceHydrophilicityDeg.toFixed(1)),
      zetaPotentialMv: Number(zetaPotentialMv.toFixed(1)),
      material,
      seed: Math.floor(rng() * 1_000_000),
    });
  }

  // Fill any stagnation immigrant slots with fresh globally sampled genomes
  while (nextGenomes.length < popSize) {
    nextGenomes.push(createRandomGenome(rng, generation, nextGenomes.length, materialPool));
  }

  const offspring = evaluatePopulation(nextGenomes, feed, weights);

  // 5. NSGA-II (mu + lambda) survival over parents + offspring. Parents keep their CFD results.
  // Parents whose material was excluded from the allowed set no longer compete for survival
  const eligibleParents = currentPopulation.filter((c) => materialPool.includes(c.genome.material));
  const population = environmentalSelection([...eligibleParents, ...offspring], popSize);
  const survivedOffspring = population.filter((c) => c.genome.generation === generation).length;

  const newBestFitness = population[0]?.lowFi.fitness ?? 0;
  const nextStagnation = newBestFitness > prevBestFitness + 0.08 ? 0 : prevStagnation + 1;
  const nextMetrics = computePopulationMetrics(population);

  const baseStrategyNote =
    immigrantSlots > 0
      ? `Plateau/low diversity detected → σ widened to ${sigmaFrac.toFixed(2)}, ${immigrantSlots} new immigrant candidates injected.`
      : memeticResult && memeticResult.gain > 0.05 && !steering.active
        ? `Memetic local search improved the champion by +${memeticResult.gain.toFixed(2)} points (${memeticResult.acceptedMoves} moves).`
        : steering.note;
  const strategyNote = `${baseStrategyNote} · μ+λ selection: ${survivedOffspring}/${popSize} new candidates survived.`;

  const diagnostics: AgentDiagnostics = {
    algorithmLabel: steering.active ? 'CFD-Guided Memetic NSGA-II' : 'Memetic NSGA-II + SBX',
    diversityPct: nextMetrics.diversityPct,
    hypervolumeScore: nextMetrics.hypervolumeScore,
    stagnationCount: nextStagnation,
    adaptiveSigma: sigmaFrac,
    memeticGain: memeticResult?.gain ?? 0,
    memeticAcceptedMoves: memeticResult?.acceptedMoves ?? 0,
    paretoFrontSize: nextMetrics.paretoFrontSize,
    classACount: nextMetrics.classACount,
    cfdGuidedActive: steering.active,
    strategyNote,
  };

  const summary = buildGenerationSummary(generation, population, diagnostics);
  return {
    population,
    summary,
    nextSeed: Math.floor(rng() * 1_000_000) + 31,
  };
}

export function buildGenerationSummary(
  generation: number,
  population: EvaluatedCandidate[],
  agentDiagnostics?: AgentDiagnostics
): GenerationSummary {
  const best = population[0];
  const meanFitness =
    population.reduce((acc, c) => acc + c.lowFi.fitness, 0) / Math.max(population.length, 1);

  return {
    generation,
    bestFitness: Number(best.lowFi.fitness.toFixed(2)),
    meanFitness: Number(meanFitness.toFixed(2)),
    bestFluxLmh: Number(best.lowFi.flux24hLmh.toFixed(1)),
    bestRejectionPct: Number(best.lowFi.rejectionPct.toFixed(2)),
    bestCandidateId: best.genome.id,
    cfdValidatedFitness: best.cfd ? Number(best.lowFi.fitness.toFixed(2)) : undefined,
    agentDiagnostics,
  };
}
