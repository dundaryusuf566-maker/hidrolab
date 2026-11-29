import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_MATERIALS,
  candidateMembraneCostPerM3,
  computePlantSizing,
  getMaterialCostUsdM2,
  isCeramicMaterial,
  MATERIAL_SPECS,
  setMaterialCostOverrides,
  computeStreamRejectionPct,
  estimateWaterViscosityMPaS,
  REJECTION_CEILING_PCT,
  softTargetScore,
  evaluateLowFidelity,
  FEED_PROFILES,
  ferryStericRejection,
  GENOME_BOUNDS,
  sanitizeCustomFeed,
} from './lowFidelity';
import {
  assignParetoRanks,
  computePopulationMetrics,
  environmentalSelection,
  evolveOneGeneration,
  initializePopulation,
} from './geneticAgent';
import {
  computeCfdCsvStats,
  computeFineRelaxationTau,
  computeTrtRelaxationRates,
  createLbmSolver,
  exportCfdFieldCsv,
  exportCfdParticlesAndFoulingCsv,
  extractCfdValidation,
  regridAmrPatches,
  stepLbmSolver,
  TRT_MAGIC_LAMBDA,
} from './cfdSolver';
import * as THREE from 'three';
import {
  buildMembranePatchCad,
  buildSinglePoreCad,
  computeCadMetrics,
  disposeCadGroup,
  exportGroupToAsciiStl,
} from '../cad/membraneCad';
import {
  buildFiltrationMachineCad,
  computeMachineCadSpecs,
  exportMachineBomCsv,
} from '../cad/filtrationMachineCad';
import {
  buildPrintableMembraneModuleCad,
  computePrintabilityAudit,
  exportGroupToBinaryStl,
  exportManufacturingSpecSheet,
} from '../cad/printableMembraneCad';
import {
  applyMicrostructureOverlayToCadGroup,
  buildMicrostructureHeightfield,
  computeMicrostructureDescriptor,
} from '../cad/microstructureLayer';
import {
  parseProjectSession,
  PROJECT_SCHEMA_VERSION,
  serializeProjectSession,
} from '../utils/projectSession';
import {
  analyzeMaterialManufacturabilityAndStress,
  computeMaterialClassComparison,
  inferMaterialClass,
} from './materialStressAnalysis';
import { computeFinancialProjection, fatigueLifetimeYears } from './financialProjection';
import { createInitialPlcState, evaluateMachinePlc } from './machinePlc';
import {
  computeWaterViscosityMPaS,
  createMachineSimState,
  DEFAULT_MACHINE_SIM_PARAMS,
  mergeDynamicTelemetry,
  stepMachineSimulation,
} from './machineSim';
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
} from './plantTwin';
import type { MembraneGenome, OptimizationWeights } from './types';

const DEFAULT_WEIGHTS: OptimizationWeights = {
  flux: 0.3,
  rejection: 0.35,
  antiFouling: 0.2,
  efficiency: 0.15,
};

const BASE_GENOME: MembraneGenome = {
  id: 'M-TEST-01',
  generation: 1,
  poreDiameterNm: 38,
  porosity: 0.44,
  thicknessUm: 75,
  skinThicknessUm: 1.4,
  tortuosity: 1.45,
  taperRatio: 1.25,
  poreSizeSigma: 0.16,
  surfaceHydrophilicityDeg: 42,
  zetaPotentialMv: -34,
  material: 'PES',
  seed: 12345,
};

test('Ferry steric rejection is monotonic in particle-to-pore ratio', () => {
  assert.equal(ferryStericRejection(0), 0);
  assert.equal(ferryStericRejection(1.0), 1);
  assert.equal(ferryStericRejection(1.5), 1);
  const rSmall = ferryStericRejection(0.2);
  const rMid = ferryStericRejection(0.5);
  const rLarge = ferryStericRejection(0.85);
  assert.ok(rSmall < rMid && rMid < rLarge, 'Steric rejection must strictly increase with lambda');
});

test('Low-fidelity physics obeys Darcy permeability, steric rejection, and mechanical scaling', () => {
  const feed = FEED_PROFILES.textile;
  const base = evaluateLowFidelity(BASE_GENOME, feed, DEFAULT_WEIGHTS);

  const widerPore = evaluateLowFidelity(
    { ...BASE_GENOME, poreDiameterNm: 72 },
    feed,
    DEFAULT_WEIGHTS
  );
  assert.ok(widerPore.cleanFluxLmh > base.cleanFluxLmh, 'Wider pores must yield higher clean flux');
  assert.ok(widerPore.rejectionPct < base.rejectionPct, 'Wider pores must reduce steric rejection');

  const highPorosity = evaluateLowFidelity(
    { ...BASE_GENOME, porosity: 0.68 },
    feed,
    DEFAULT_WEIGHTS
  );
  assert.ok(
    highPorosity.mechanicalSafetyFactor < base.mechanicalSafetyFactor,
    'Higher porosity must reduce porous matrix mechanical safety factor'
  );

  const hydrophobic = evaluateLowFidelity(
    { ...BASE_GENOME, surfaceHydrophilicityDeg: 86 },
    feed,
    DEFAULT_WEIGHTS
  );
  assert.ok(
    hydrophobic.foulingRetentionPct < base.foulingRetentionPct,
    'More hydrophobic contact angle must accelerate fouling decline'
  );
});

test('Genetic algorithm evolves deterministically within physical bounds and preserves elitism', () => {
  const feed = FEED_PROFILES.oily;
  const init = initializePopulation(24, feed, DEFAULT_WEIGHTS, 9988);
  assert.equal(init.population.length, 24);
  const initialBest = init.population[0].lowFi.fitness;

  let pop = init.population;
  let seed = init.nextSeed;
  for (let g = 2; g <= 10; g++) {
    const next = evolveOneGeneration(pop, g, feed, DEFAULT_WEIGHTS, 0.25, seed);
    pop = next.population;
    seed = next.nextSeed;
    for (const c of pop) {
      assert.ok(
        c.genome.poreDiameterNm >= GENOME_BOUNDS.poreDiameterNm.min &&
          c.genome.poreDiameterNm <= GENOME_BOUNDS.poreDiameterNm.max
      );
      assert.ok(
        c.genome.porosity >= GENOME_BOUNDS.porosity.min &&
          c.genome.porosity <= GENOME_BOUNDS.porosity.max
      );
      assert.ok(!Number.isNaN(c.lowFi.fitness));
    }
  }

  const finalBest = pop[0].lowFi.fitness;
  assert.ok(
    finalBest >= initialBest,
    `Elitism must guarantee non-decreasing best fitness (${finalBest} >= ${initialBest})`
  );
});

test('High-fidelity 2D D2Q9 LBM CFD solver converges stably with positive axial pressure drop', () => {
  const feed = FEED_PROFILES.textile;
  const lowFi = evaluateLowFidelity(BASE_GENOME, feed, DEFAULT_WEIGHTS);
  const solver = createLbmSolver(BASE_GENOME, feed, lowFi, 96, 48);

  stepLbmSolver(solver, 90);
  const validation = extractCfdValidation(solver);

  assert.equal(validation.iterations, 90);
  assert.ok(!Number.isNaN(validation.residual), 'CFD residual must be a valid number');
  assert.ok(validation.cfdFluxLmh > 0, 'CFD permeate flux must be positive');
  assert.ok(validation.cfdRejectionPct > 50 && validation.cfdRejectionPct <= 100);
  assert.ok(
    validation.axialPressureProfile[0] >
      validation.axialPressureProfile[validation.axialPressureProfile.length - 1],
    'Axial pressure must drop from feed inlet to permeate outlet'
  );
  assert.notEqual(validation.status, 'diverged', 'LBM solver should remain numerically stable');
});

test('Adaptive Mesh Refinement preserves acoustic viscosity scaling, targets pore throats, and yields speedup', () => {
  // Exact Dupuis-Chopard acoustic scaling: tau_f = 0.5 + 2 * (tau_c - 0.5)
  assert.equal(Number(computeFineRelaxationTau(0.75).toFixed(4)), 1.0);
  assert.equal(Number(computeFineRelaxationTau(0.8).toFixed(4)), 1.1);

  const feed = FEED_PROFILES.textile;
  const lowFi = evaluateLowFidelity(BASE_GENOME, feed, DEFAULT_WEIGHTS);
  const solver = createLbmSolver(BASE_GENOME, feed, lowFi, 104, 56, {
    enabled: true,
    sensitivity: 'balanced',
  });

  stepLbmSolver(solver, 65);
  const result = extractCfdValidation(solver);

  assert.equal(result.amr.enabled, true);
  assert.ok(result.amr.activeBlocks > 0, 'AMR must refine critical pore-throat blocks');
  assert.ok(
    result.amr.refinedAreaPct > 5 && result.amr.refinedAreaPct < 60,
    `AMR should localize refinement around pore throats (${result.amr.refinedAreaPct}%)`
  );
  assert.ok(
    result.amr.speedupFactor > 1.5,
    `AMR must deliver real compute speedup vs uniform 2x fine mesh (${result.amr.speedupFactor}x)`
  );
  assert.ok(result.amr.computeSavingPct > 30, 'AMR must save >30% FLOPs vs uniform 2x fine grid');
  assert.ok(result.amr.throatMaxVelocityFineMmS > 0, 'Fine throat velocity must be resolved');

  // Verify sensitivity re-gridding changes active patch count cleanly
  solver.amrSensitivity = 'low';
  regridAmrPatches(solver);
  const lowBlocks = solver.amrPatches.length;
  solver.amrSensitivity = 'high';
  regridAmrPatches(solver);
  const highBlocks = solver.amrPatches.length;
  assert.ok(highBlocks >= lowBlocks, `High sensitivity (${highBlocks}) must refine >= low (${lowBlocks})`);
});

test('Industrial plant sizing scales cleanly with target design flow', () => {
  const feed = FEED_PROFILES.municipal_mbr;
  const lowFi = evaluateLowFidelity(BASE_GENOME, feed, DEFAULT_WEIGHTS);
  const smallPlant = computePlantSizing(BASE_GENOME, lowFi, feed, 1000);
  const largePlant = computePlantSizing(BASE_GENOME, lowFi, feed, 4000);

  assert.ok(largePlant.requiredAreaM2 > smallPlant.requiredAreaM2 * 3.5);
  assert.ok(largePlant.moduleCount >= smallPlant.moduleCount * 3);
  assert.ok(largePlant.pumpPowerKw > smallPlant.pumpPowerKw);
  assert.ok(smallPlant.cipIntervalDays >= 3 && smallPlant.cipIntervalDays <= 45);
});

test('Industrial D2Q9-TRT CFD solver satisfies magic parameter Lambda=3/16, Mach<0.1, Darcy K, residual history, and CSV export', () => {
  const tauPlus = 0.82;
  const { omegaPlus, omegaMinus, tauMinus } = computeTrtRelaxationRates(tauPlus);
  const lambdaCheck = (1 / omegaPlus - 0.5) * (1 / omegaMinus - 0.5);
  assert.ok(
    Math.abs(lambdaCheck - TRT_MAGIC_LAMBDA) < 1e-9,
    `TRT relaxation rates must satisfy exact Lambda=3/16 (got ${lambdaCheck})`
  );
  assert.ok(tauMinus > 0.5);

  const feed = FEED_PROFILES.textile;
  const lowFi = evaluateLowFidelity(BASE_GENOME, feed, DEFAULT_WEIGHTS);
  const solver = createLbmSolver(BASE_GENOME, feed, lowFi, 104, 56, {
    enabled: true,
    sensitivity: 'balanced',
    collisionScheme: 'TRT',
  });
  stepLbmSolver(solver, 100);
  const result = extractCfdValidation(solver);
  const audit = result.industrialAudit;

  assert.equal(audit.collisionScheme, 'TRT');
  assert.equal(audit.magicLambda, TRT_MAGIC_LAMBDA);
  assert.equal(audit.incompressibleValid, true, `Mach max (${audit.machMax}) must remain < 0.1`);
  assert.ok(audit.continuityErrorPct < 10, `Mass continuity error should be bounded (got ${audit.continuityErrorPct}%)`);
  assert.ok(audit.reynoldsPore > 0 && audit.reynoldsPore < 1, 'Pore flow must be laminar Stokes/Darcy');
  assert.ok(audit.darcyPermeabilityM2 > 0, 'Intrinsic Darcy permeability K must be positive');
  assert.ok(audit.wallShearMaxPa >= audit.wallShearMeanPa && audit.wallShearMeanPa >= audit.wallShearMinPa);
  assert.ok(audit.residualHistory.length >= 40, 'Convergence history must be recorded');
  assert.ok(
    audit.residualHistory[audit.residualHistory.length - 1].residual < audit.residualHistory[0].residual,
    'L2 velocity residual must decay across iterations'
  );

  const csv = exportCfdFieldCsv(solver);
  assert.ok(csv.includes('D2Q9-TRT') && csv.includes('x,y,solid,rho_lat'));
});

test('Parametric 3D CAD engine builds Membrane Patch & Single Pore models with valid ASCII STL export', () => {
  const feed = FEED_PROFILES.textile;
  const patchGroup = buildMembranePatchCad(BASE_GENOME, {
    cutawayRatio: 0.42,
    wireframe: false,
    showFlowGuide: true,
  });
  const patchMetrics = computeCadMetrics(BASE_GENOME, feed, patchGroup);
  const patchStl = exportGroupToAsciiStl(patchGroup, 'TestPatch');

  assert.ok(patchMetrics.triangleCount > 500, `Patch CAD must have rich composite geometry (${patchMetrics.triangleCount} tris)`);
  assert.ok(patchStl.startsWith('solid TestPatch'), 'STL must begin with solid header');
  assert.ok(patchStl.includes('facet normal') && patchStl.includes('vertex '));
  assert.ok(patchStl.trim().endsWith('endsolid TestPatch'), 'STL must close cleanly');

  const poreGroup = buildSinglePoreCad(BASE_GENOME, feed, {
    cutawayRatio: 0.45,
    wireframe: false,
    showFlowGuide: true,
  });
  const poreMetrics = computeCadMetrics(BASE_GENOME, feed, poreGroup);
  const poreStl = exportGroupToAsciiStl(poreGroup, 'TestPore');

  assert.ok(poreMetrics.triangleCount > 500, `Single pore CAD must be detailed lofted mesh (${poreMetrics.triangleCount} tris)`);
  assert.ok(poreMetrics.inletDiameterNm > poreMetrics.throatDiameterNm, 'taperRatio > 1 must narrow from inlet to throat');
  assert.ok(poreStl.startsWith('solid TestPore') && poreStl.trim().endsWith('endsolid TestPore'));

  // Monotonic scaling check with wider pore diameter
  const widerMetrics = computeCadMetrics({ ...BASE_GENOME, poreDiameterNm: 80 }, feed);
  assert.ok(widerMetrics.throatDiameterNm > poreMetrics.throatDiameterNm);

  disposeCadGroup(patchGroup);
  disposeCadGroup(poreGroup);
});

test('Surface-sieving pore architecture outperforms deep-tortuous pores on heavy-wastewater backwash recovery', () => {
  const heavyFeed = FEED_PROFILES.heavy_metal;
  assert.ok(heavyFeed.dissolvedHeavyMetalsMgL >= 50, 'Heavy metal feed must carry high dissolved metal load');

  const surfaceSievingGenome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-SURF-01',
    taperRatio: 0.78,
    tortuosity: 1.25,
    surfaceHydrophilicityDeg: 32,
  };
  const deepTortuousGenome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-DEEP-01',
    taperRatio: 1.55,
    tortuosity: 2.35,
    surfaceHydrophilicityDeg: 68,
  };

  const surf = evaluateLowFidelity(surfaceSievingGenome, heavyFeed, DEFAULT_WEIGHTS);
  const deep = evaluateLowFidelity(deepTortuousGenome, heavyFeed, DEFAULT_WEIGHTS);

  assert.equal(surf.poreArchitectureClass, 'surface_sieving');
  assert.equal(deep.poreArchitectureClass, 'deep_tortuous');
  assert.ok(
    surf.backwashRecoveryPct > deep.backwashRecoveryPct + 12,
    `Surface-sieving backwash recovery (${surf.backwashRecoveryPct}%) must far exceed deep-tortuous (${deep.backwashRecoveryPct}%)`
  );
  assert.ok(
    surf.internalPluggingRiskPct < deep.internalPluggingRiskPct,
    'Surface-sieving must reduce irreversible internal pore plugging risk'
  );

  // CAD throat geometry consistency for surface-sieving (taper < 1)
  const surfCad = computeCadMetrics(surfaceSievingGenome, heavyFeed);
  assert.equal(
    surfCad.throatDiameterNm,
    surfCad.inletDiameterNm,
    'Surface-sieving CAD throat must sit at the top feed skin inlet'
  );
  assert.ok(surfCad.outletDiameterNm > surfCad.inletDiameterNm, 'Surface-sieving pore must expand toward permeate support');
});

test('Industrial Plant Digital Twin models coagulation, NF/RO heavy-metal polishing, backwash, and CIP recovery', () => {
  const heavyFeed = FEED_PROFILES.heavy_metal;
  const genome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-TWIN-01',
    taperRatio: 0.82,
    tortuosity: 1.3,
    surfaceHydrophilicityDeg: 34,
  };
  const lowFi = evaluateLowFidelity(genome, heavyFeed, DEFAULT_WEIGHTS);

  // Coagulation effect monotonicity
  const noCoag = computeCoagulationEffect(0);
  const optCoag = computeCoagulationEffect(60);
  assert.equal(noCoag.metalPrecipPct, 0);
  assert.ok(optCoag.metalPrecipPct > 65, '60 mg/L PAC/FeCl3 must precipitate >65% of dissolved heavy metals');

  // Bare UF without polishing vs RO polishing on heavy-metal wastewater
  const bareUf = createPlantTwinState(genome, lowFi, heavyFeed, {
    ...DEFAULT_PLANT_CONFIG,
    coagulantDoseMgL: 10,
    polishingStage: 'bypass',
  });
  const roPolished = createPlantTwinState(genome, lowFi, heavyFeed, {
    ...DEFAULT_PLANT_CONFIG,
    coagulantDoseMgL: 65,
    polishingStage: 'ro',
  });

  assert.equal(bareUf.dischargeCompliant, false, 'Bare UF with low coagulant cannot meet 2.0 mg/L heavy metal discharge limit');
  assert.ok(roPolished.finalMetalMgL < bareUf.finalMetalMgL * 0.05, 'Coag + UF + RO must remove >95% of dissolved heavy metals');
  assert.equal(roPolished.reuseCompliant, true, 'Coag + UF + RO must achieve industrial process reuse compliance');
  assert.ok(roPolished.history.length >= 12, 'Plant twin warm-up must populate SCADA telemetry history');

  // Advance plant under shock load to induce fouling, then verify backwash and CIP recovery
  const shockCfg = { ...DEFAULT_PLANT_CONFIG, shockLoadFactor: 2.0, backwashIntervalHours: 8 };
  let fouled = createPlantTwinState(genome, lowFi, heavyFeed, shockCfg);
  for (let i = 0; i < 6; i++) {
    fouled = stepPlantTwin(fouled, 1.0, genome, lowFi, heavyFeed, shockCfg);
  }
  const permBeforeBw = fouled.avgPermeabilityPct;
  const afterBw = triggerPlantBackwash(fouled, genome, lowFi, heavyFeed, shockCfg);
  assert.ok(
    afterBw.avgPermeabilityPct >= permBeforeBw,
    `Backwash must recover permeability (${afterBw.avgPermeabilityPct}% >= ${permBeforeBw}%)`
  );
  assert.equal(afterBw.backwashCount, fouled.backwashCount + 1);

  const afterCip = triggerPlantCip(afterBw, genome, lowFi, heavyFeed, shockCfg);
  assert.ok(
    afterCip.avgPermeabilityPct > 95,
    `Chemical CIP must restore permeability above 95% (got ${afterCip.avgPermeabilityPct}%)`
  );
  assert.equal(afterCip.cipCount, afterBw.cipCount + 1);
});

test('Industrial ASTM F316 pore uniformity, EPA LRV, Loeb-Sourirajan skin resistance, and Class-A certification behave physically', () => {
  const heavyFeed = FEED_PROFILES.heavy_metal;
  const classAGenome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-ASTM-A',
    poreDiameterNm: 26,
    porosity: 0.48,
    thicknessUm: 110,
    skinThicknessUm: 0.7,
    tortuosity: 1.22,
    taperRatio: 0.78,
    poreSizeSigma: 0.11,
    surfaceHydrophilicityDeg: 28,
    zetaPotentialMv: -46,
    material: 'Ceramic_Al2O3',
  };
  const broadDefectGenome: MembraneGenome = {
    ...classAGenome,
    id: 'M-BROAD-SIGMA',
    skinThicknessUm: 3.4,
    poreSizeSigma: 0.32,
    zetaPotentialMv: -8,
  };

  const resA = evaluateLowFidelity(classAGenome, heavyFeed, DEFAULT_WEIGHTS);
  const resBroad = evaluateLowFidelity(broadDefectGenome, heavyFeed, DEFAULT_WEIGHTS);

  assert.equal(
    resA.industrialAudit.grade,
    'ISO_ASTM_A',
    `Calibrated Loeb-Sourirajan pore must pass all 5 ISO/ASTM Class-A gates (passed ${resA.industrialAudit.passedCount}/5)`
  );
  assert.ok(resA.industrialAudit.lrv100Nm >= 4.0, `Class-A pore must achieve EPA LRV >= 4.0 (got ${resA.industrialAudit.lrv100Nm})`);
  assert.ok(
    resA.industrialAudit.bubblePointPressureBar > resBroad.industrialAudit.bubblePointPressureBar,
    'Tighter ASTM F316 pore-size dispersion must yield higher bubble-point integrity pressure'
  );
  assert.ok(
    resA.industrialAudit.lrv100Nm > resBroad.industrialAudit.lrv100Nm,
    'Tighter pore-size dispersion must yield strictly higher EPA LRV than broad defective distribution'
  );
  assert.ok(
    resA.cleanFluxLmh > resBroad.cleanFluxLmh,
    'Ultra-thin Loeb-Sourirajan active skin (0.7 um) must deliver strictly higher permeability than thick 3.4 um skin'
  );
  assert.equal(
    resA.mechanicalSafetyFactor,
    resBroad.mechanicalSafetyFactor,
    'Support mechanical safety factor must remain intact when thinning only the Loeb-Sourirajan active skin'
  );

  const cadA = computeCadMetrics(classAGenome, heavyFeed);
  assert.equal(cadA.activeSkinUm, 0.7);
  assert.ok(cadA.poreUniformityRatio <= 1.3);
});

test('Plant Digital Twin CapEx/OpEx economics engine computes module sizing, escalating energy projection, and amortization accurately', () => {
  const feed = FEED_PROFILES.heavy_metal;
  const highFluxMembrane: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-ECON-HIGH',
    poreDiameterNm: 38,
    porosity: 0.54,
    skinThicknessUm: 0.75,
    tortuosity: 1.25,
    taperRatio: 0.8,
    surfaceHydrophilicityDeg: 30,
    material: 'PVDF',
  };
  const lowFluxMembrane: MembraneGenome = {
    ...highFluxMembrane,
    id: 'M-ECON-LOW',
    poreDiameterNm: 18,
    porosity: 0.34,
    skinThicknessUm: 3.2,
    tortuosity: 2.1,
  };
  const ceramicMembrane: MembraneGenome = {
    ...highFluxMembrane,
    id: 'M-ECON-CER',
    material: 'Ceramic_Al2O3',
  };
  const pesMembrane: MembraneGenome = {
    ...highFluxMembrane,
    id: 'M-ECON-PES',
    material: 'PES',
  };

  const highLowFi = evaluateLowFidelity(highFluxMembrane, feed, DEFAULT_WEIGHTS);
  const lowLowFi = evaluateLowFidelity(lowFluxMembrane, feed, DEFAULT_WEIGHTS);
  const cerLowFi = evaluateLowFidelity(ceramicMembrane, feed, DEFAULT_WEIGHTS);
  const pesLowFi = evaluateLowFidelity(pesMembrane, feed, DEFAULT_WEIGHTS);

  const roConfig = {
    ...DEFAULT_PLANT_CONFIG,
    designFlowM3Day: 2500,
    coagulantDoseMgL: 65,
    polishingStage: 'ro' as const,
  };

  const highState = createPlantTwinState(highFluxMembrane, highLowFi, feed, roConfig);
  const lowState = createPlantTwinState(lowFluxMembrane, lowLowFi, feed, roConfig);
  const cerState = createPlantTwinState(ceramicMembrane, cerLowFi, feed, roConfig);
  const pesState = createPlantTwinState(pesMembrane, pesLowFi, feed, roConfig);

  const econHigh = computePlantEconomics(highFluxMembrane, highLowFi, feed, roConfig, highState, DEFAULT_ECONOMICS_INPUTS);
  const econLow = computePlantEconomics(lowFluxMembrane, lowLowFi, feed, roConfig, lowState, DEFAULT_ECONOMICS_INPUTS);

  // Higher predicted flux must require strictly fewer UF modules and lower UF membrane CapEx
  assert.ok(
    econHigh.ufModuleCount < econLow.ufModuleCount,
    `Higher-flux membrane (${econHigh.ufModuleCount} modules) must require fewer UF modules than lower-flux (${econLow.ufModuleCount})`
  );
  assert.ok(econHigh.capex.ufMembraneUsd < econLow.capex.ufMembraneUsd);

  // RO polishing adds spiral-wound elements and polishing CapEx, and unlocks finite amortization
  assert.ok(econHigh.polishingElementCount > 0, 'RO polishing must add spiral-wound elements');
  assert.equal(econHigh.totalModuleCount, econHigh.ufModuleCount + econHigh.polishingElementCount);
  assert.ok(econHigh.capex.polishingStageUsd > 0);
  assert.equal(econHigh.yearlyProjection[0].cumulativeNetCashFlowUsd, -econHigh.capex.totalCapexUsd);
  assert.ok(
    econHigh.yearlyProjection[5].annualEnergyUsd > econHigh.yearlyProjection[1].annualEnergyUsd,
    'Annual energy cost projection must escalate across horizon years'
  );
  assert.ok(
    econHigh.simplePaybackYears !== null && econHigh.simplePaybackYears > 0 && econHigh.simplePaybackYears < 15,
    `RO reuse plant should achieve realistic amortization period (got ${econHigh.simplePaybackYears} yr)`
  );

  // Higher electricity tariff must strictly increase annual energy OpEx and lengthen payback
  const econLowTariff = computePlantEconomics(highFluxMembrane, highLowFi, feed, roConfig, highState, {
    ...DEFAULT_ECONOMICS_INPUTS,
    electricityTariffUsdKwh: 0.08,
  });
  const econHighTariff = computePlantEconomics(highFluxMembrane, highLowFi, feed, roConfig, highState, {
    ...DEFAULT_ECONOMICS_INPUTS,
    electricityTariffUsdKwh: 0.22,
  });
  assert.ok(econHighTariff.opex.energyUsdYr > econLowTariff.opex.energyUsdYr * 2.5);
  assert.ok(econHighTariff.opex.totalAnnualOpexUsdYr > econLowTariff.opex.totalAnnualOpexUsdYr);
  assert.ok(
    econHighTariff.simplePaybackYears !== null &&
      econLowTariff.simplePaybackYears !== null &&
      econHighTariff.simplePaybackYears > econLowTariff.simplePaybackYears,
    'Higher electricity tariff must lengthen amortization payback period'
  );

  // Ceramic material lifetime must strictly exceed PES
  const econCer = computePlantEconomics(ceramicMembrane, cerLowFi, feed, roConfig, cerState, DEFAULT_ECONOMICS_INPUTS);
  const econPes = computePlantEconomics(pesMembrane, pesLowFi, feed, roConfig, pesState, DEFAULT_ECONOMICS_INPUTS);
  assert.ok(
    econCer.membraneLifetimeYears > econPes.membraneLifetimeYears,
    `Ceramic lifetime (${econCer.membraneLifetimeYears}y) must exceed PES (${econPes.membraneLifetimeYears}y)`
  );
});

test('Production 1:1 3D Filtration Machine CAD builds grounded multi-assembly skid, cutaway active membrane cartridge, BOM CSV, and valid STL', () => {
  const feed = FEED_PROFILES.heavy_metal;
  const genome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-SKID-01',
    poreDiameterNm: 28,
    material: 'Ceramic_Al2O3',
  };
  const lowFi = evaluateLowFidelity(genome, feed, DEFAULT_WEIGHTS);

  const rig = buildFiltrationMachineCad(genome, lowFi, feed, {
    vesselCutaway: true,
    wireframe: false,
    operatingMode: 'filtration',
  });
  const specs = computeMachineCadSpecs(genome, lowFi, feed, rig.root);

  // Verify composite production geometry richness and real metric footprint
  assert.ok(specs.triangleCount > 3500, `1:1 machine CAD must have detailed multi-part mesh (got ${specs.triangleCount} tris)`);
  assert.equal(specs.vesselCountOnSkid, 4);
  assert.equal(specs.dimensionsMm.length, 3400);
  assert.ok(specs.operatingWeightKg > specs.dryWeightKg, 'Operating weight with water holdup must exceed dry weight');
  assert.ok(rig.explodableParts.length >= 6, 'Exploded view must separate all major sub-assemblies');
  assert.equal(rig.valveActuatorIndicators.length, 5, 'Skid must include 5 animated pneumatic valves');
  assert.ok(rig.pumpShaft !== null && rig.rotameterFloat !== null, 'Live animation rig must expose rotating pump shaft and rotameter float');

  // Verify grounding: bottom of skid leveling pads must sit flush at y = 0 (not floating or sinking)
  rig.root.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(rig.root);
  assert.ok(
    bbox.min.y >= -0.02 && bbox.min.y <= 0.02,
    `Machine skid must rest flush on y=0 floor (got min.y = ${bbox.min.y.toFixed(4)})`
  );

  // Verify BOM CSV & ASCII STL exports
  const csv = exportMachineBomCsv(specs);
  assert.ok(csv.includes('SKD-01') && csv.includes('UFV-02') && csv.includes('PLC-09') && csv.includes('M-SKID-01'));

  const stl = exportGroupToAsciiStl(rig.root, 'HidroLab_Skid_Test');
  assert.ok(stl.startsWith('solid HidroLab_Skid_Test') && stl.includes('facet normal') && stl.trim().endsWith('endsolid HidroLab_Skid_Test'));

  disposeCadGroup(rig.root);
});

test('CFD solver records monotonic pollutant accumulation, surface vs internal fouling split, and hydrophobic clogging sensitivity', () => {
  const feed = FEED_PROFILES.oily;
  const hydrophilicGenome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-FOUL-HYDRO',
    surfaceHydrophilicityDeg: 26,
    taperRatio: 0.8,
    zetaPotentialMv: -46,
  };
  const hydrophobicGenome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-FOUL-PHOBIC',
    surfaceHydrophilicityDeg: 86,
    taperRatio: 1.55,
    zetaPotentialMv: -10,
  };

  const hydroLowFi = evaluateLowFidelity(hydrophilicGenome, feed, DEFAULT_WEIGHTS);
  const phobicLowFi = evaluateLowFidelity(hydrophobicGenome, feed, DEFAULT_WEIGHTS);

  const hydroSolver = createLbmSolver(hydrophilicGenome, feed, hydroLowFi, 104, 56);
  const phobicSolver = createLbmSolver(hydrophobicGenome, feed, phobicLowFi, 104, 56);

  // Initial clean baseline at iter=0
  assert.equal(hydroSolver.foulingHistory.length, 1);
  assert.equal(hydroSolver.foulingHistory[0].totalAccumulatedParticles, 0);
  assert.equal(hydroSolver.foulingHistory[0].cloggingRatioPct, 0);

  stepLbmSolver(hydroSolver, 120);
  stepLbmSolver(phobicSolver, 120);

  const hydroRes = extractCfdValidation(hydroSolver);
  const phobicRes = extractCfdValidation(phobicSolver);

  assert.ok(hydroRes.foulingHistory.length >= 50, 'CFD solver must record fine-grained fouling history over 120 iterations');
  assert.ok(phobicRes.foulingHistory.length >= 50);

  // Verify monotonic non-decreasing accumulated particles and clogging ratio over filtration time
  for (let i = 1; i < phobicRes.foulingHistory.length; i++) {
    const prev = phobicRes.foulingHistory[i - 1];
    const curr = phobicRes.foulingHistory[i];
    assert.ok(curr.elapsedMin > prev.elapsedMin, 'Simulated filtration time must strictly advance');
    assert.ok(
      curr.totalAccumulatedParticles >= prev.totalAccumulatedParticles,
      `Accumulated particle count must be monotonically non-decreasing (${curr.totalAccumulatedParticles} >= ${prev.totalAccumulatedParticles})`
    );
    assert.ok(
      curr.cloggingRatioPct >= prev.cloggingRatioPct,
      `Pore clogging ratio must be monotonically non-decreasing (${curr.cloggingRatioPct}% >= ${prev.cloggingRatioPct}%)`
    );
    assert.equal(
      curr.totalAccumulatedParticles,
      curr.surfaceCakeParticles + curr.internalPluggedParticles,
      'Total accumulated particles must equal surface cake + internal plugged particles'
    );
  }

  // Final metrics consistency
  assert.equal(phobicRes.particlesFouled, phobicRes.surfaceFouledCount + phobicRes.internalFouledCount);
  assert.ok(phobicRes.poreCloggingPct > 0 && phobicRes.poreCloggingPct <= 98.5);
  assert.ok(phobicRes.accumulatedMassMgM2 > 0, 'Specific foulant mass load (mg/m^2) must be positive');

  // Physical validation: hydrophobic converging-funnel membrane must clog strictly more than hydrophilic surface-sieving membrane
  assert.ok(
    phobicRes.poreCloggingPct > hydroRes.poreCloggingPct,
    `Hydrophobic converging membrane clogging (${phobicRes.poreCloggingPct}%) must exceed hydrophilic surface-sieving (${hydroRes.poreCloggingPct}%)`
  );
  assert.ok(
    phobicRes.particlesFouled > hydroRes.particlesFouled,
    `Hydrophobic membrane must accumulate more fouled particles (${phobicRes.particlesFouled} > ${hydroRes.particlesFouled})`
  );
});

test('Hybrid 3D PLC/HMI controller enforces VFD affinity laws, manual valve interlocks, E-Stop, and Main Disconnect safety', () => {
  const feed = FEED_PROFILES.heavy_metal;
  const genome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-PLC-01',
    poreDiameterNm: 28,
    material: 'Ceramic_Al2O3',
  };
  const lowFi = evaluateLowFidelity(genome, feed, DEFAULT_WEIGHTS);
  const rig = buildFiltrationMachineCad(genome, lowFi, feed, {
    vesselCutaway: true,
    wireframe: false,
    operatingMode: 'filtration',
  });
  const specs = computeMachineCadSpecs(genome, lowFi, feed, rig.root);

  // Verify 3D cabinet exposes all 3 raycastable interactive controls and 4-tier alarm stack lights
  assert.equal(rig.interactiveControls.length, 3, '3D cabinet must expose HMI screen, E-Stop, and Main Disconnect controls');
  const actions = new Set(rig.interactiveControls.map((c) => c.action));
  assert.ok(actions.has('hmi') && actions.has('estop') && actions.has('disconnect'));
  assert.ok(rig.estopButtonMesh !== null && rig.disconnectHandleGroup !== null);
  assert.ok(rig.stackLights.red !== undefined, '4-tier stack tower must include red critical alarm light');

  // 1. Nominal filtration at 44 Hz
  const basePlc = createInitialPlcState();
  const baseTel = evaluateMachinePlc(basePlc, specs.nominalFlowM3Hr, specs.motorPowerKw, lowFi, feed, true);
  assert.equal(baseTel.pumpRunning, true);
  assert.equal(baseTel.effectiveValves.feed, true);
  assert.equal(baseTel.effectiveValves.permeate, true);
  assert.equal(baseTel.effectiveValves.reject, false);
  assert.equal(baseTel.stackLightState, 'filtration');
  assert.equal(baseTel.alarms.length, 0);

  // 2. VFD Affinity Law monotonicity (30 Hz vs 50 Hz)
  const lowHzTel = evaluateMachinePlc(
    { ...basePlc, vfdFreqHz: 30 },
    specs.nominalFlowM3Hr,
    specs.motorPowerKw,
    lowFi,
    feed,
    true
  );
  const highHzTel = evaluateMachinePlc(
    { ...basePlc, vfdFreqHz: 50 },
    specs.nominalFlowM3Hr,
    specs.motorPowerKw,
    lowFi,
    feed,
    true
  );
  assert.ok(highHzTel.pumpRpm > lowHzTel.pumpRpm, 'Higher VFD Hz must increase pump RPM');
  assert.ok(highHzTel.flowM3Hr > lowHzTel.flowM3Hr, 'Higher VFD Hz must increase skid flow rate');
  assert.ok(highHzTel.tmpBar > lowHzTel.tmpBar, 'Higher VFD Hz must increase TMP per affinity laws');
  assert.ok(highHzTel.powerKw > lowHzTel.powerKw, 'Higher VFD Hz must increase shaft power');

  // 3. Manual valve dead-head overpressure interlock (closing XV-102 while XV-101 open)
  const deadHeadTel = evaluateMachinePlc(
    {
      ...basePlc,
      valveControlMode: 'manual',
      manualValves: { feed: true, permeate: false, reject: false, backwash: false, cip: false },
    },
    specs.nominalFlowM3Hr,
    specs.motorPowerKw,
    lowFi,
    feed,
    true
  );
  assert.equal(deadHeadTel.deadHeadBlocked, true);
  assert.equal(deadHeadTel.flowM3Hr, 0, 'Dead-head closed discharge must drop throughput to 0 m3/h');
  assert.ok(deadHeadTel.tmpBar >= 3.6, `Dead-head must spike TMP pressure (got ${deadHeadTel.tmpBar} bar)`);
  assert.equal(deadHeadTel.stackLightState, 'alarm_critical');
  assert.ok(deadHeadTel.alarms.some((a) => a.code === 'ALM-HH-TMP'));

  // 4. E-Stop fail-safe cut
  const eStopTel = evaluateMachinePlc(
    { ...basePlc, eStopActive: true },
    specs.nominalFlowM3Hr,
    specs.motorPowerKw,
    lowFi,
    feed,
    true
  );
  assert.equal(eStopTel.pumpRunning, false);
  assert.equal(eStopTel.pumpRpm, 0);
  assert.equal(eStopTel.flowM3Hr, 0);
  assert.equal(eStopTel.effectiveValves.feed, false);
  assert.equal(eStopTel.effectiveValves.permeate, false);
  assert.equal(eStopTel.stackLightState, 'alarm_critical');
  assert.ok(eStopTel.alarms.some((a) => a.code === 'ALM-ESTP'));

  // 5. Main Disconnect OFF -> full energy isolation
  const powerOffTel = evaluateMachinePlc(
    { ...basePlc, powerOn: false },
    specs.nominalFlowM3Hr,
    specs.motorPowerKw,
    lowFi,
    feed,
    true
  );
  assert.equal(powerOffTel.pumpRunning, false);
  assert.equal(powerOffTel.pumpRpm, 0);
  assert.equal(powerOffTel.tmpBar, 0);
  assert.equal(powerOffTel.powerKw, 0);
  assert.equal(powerOffTel.stackLightState, 'off');

  disposeCadGroup(rig.root);
});

test('Memetic NSGA-II + Stratified LHS + Closed-Loop CFD-Guided Agent improves fitness, preserves diversity, and reacts to internal fouling', () => {
  const feed = FEED_PROFILES.heavy_metal;
  const init = initializePopulation(32, feed, DEFAULT_WEIGHTS, 202607);

  // 1. Stratified LHS must cover every catalogue material (polymer + ceramic) evenly
  const materials = new Set(init.population.map((c) => c.genome.material));
  assert.equal(
    materials.size,
    ALL_MATERIALS.length,
    `LHS initialization must cover all ${ALL_MATERIALS.length} catalogue materials (got ${materials.size})`
  );
  assert.ok(init.summary.agentDiagnostics !== undefined, 'Generation summary must include agentDiagnostics');
  assert.ok(
    init.population.every((c) => typeof c.crowdingDistance === 'number' && !Number.isNaN(c.crowdingDistance)),
    'Every candidate must receive a valid NSGA-II crowdingDistance'
  );

  // 2. Run 8 generations of Memetic NSGA-II and verify strict champion fitness & hypervolume progression
  const gen1Best = init.summary.bestFitness;
  let pop = init.population;
  let seed = init.nextSeed;
  let stagnation = 0;
  let lastSummary = init.summary;

  for (let g = 2; g <= 9; g++) {
    const step = evolveOneGeneration(pop, g, feed, DEFAULT_WEIGHTS, 0.25, seed, {
      prevStagnationCount: stagnation,
      cfdFeedback: null,
    });
    pop = step.population;
    seed = step.nextSeed;
    lastSummary = step.summary;
    stagnation = step.summary.agentDiagnostics?.stagnationCount ?? 0;
  }

  assert.ok(
    lastSummary.bestFitness > gen1Best,
    `Memetic NSGA-II must strictly improve champion fitness over 8 gens (${lastSummary.bestFitness} > ${gen1Best})`
  );
  assert.ok((lastSummary.agentDiagnostics?.hypervolumeScore ?? 0) > 0, 'Hypervolume score must be positive');
  assert.ok((lastSummary.agentDiagnostics?.diversityPct ?? 0) > 0, 'Population diversity must remain > 0%');
  assert.ok((lastSummary.agentDiagnostics?.memeticGain ?? -1) >= 0, 'Memetic coordinate polishing must never regress fitness');

  // 3. Closed-loop CFD feedback with severe internal fouling must activate steering & bias taperRatio lower (surface-sieving)
  const neutralStep = evolveOneGeneration(init.population, 2, feed, DEFAULT_WEIGHTS, 0.25, init.nextSeed, {
    prevStagnationCount: 0,
    cfdFeedback: null,
  });
  const cfdGuidedStep = evolveOneGeneration(init.population, 2, feed, DEFAULT_WEIGHTS, 0.25, init.nextSeed, {
    prevStagnationCount: 0,
    cfdFeedback: {
      fluxDeltaPct: -18,
      poreCloggingPct: 44,
      surfaceFouledCount: 4,
      internalFouledCount: 30,
      cfdRejectionPct: 91,
    },
  });

  assert.equal(cfdGuidedStep.summary.agentDiagnostics?.cfdGuidedActive, true);
  assert.ok(
    (cfdGuidedStep.summary.agentDiagnostics?.strategyNote ?? '').length > 10,
    'CFD-guided strategy note must be populated'
  );
  const meanTaperNeutral =
    neutralStep.population.reduce((acc, c) => acc + c.genome.taperRatio, 0) / neutralStep.population.length;
  const meanTaperGuided =
    cfdGuidedStep.population.reduce((acc, c) => acc + c.genome.taperRatio, 0) / cfdGuidedStep.population.length;
  assert.ok(
    meanTaperGuided < meanTaperNeutral,
    `Severe internal CFD fouling feedback must steer mean taperRatio lower (${meanTaperGuided.toFixed(3)} < ${meanTaperNeutral.toFixed(3)})`
  );
});

test('Upgraded 3D CAD models emit EPDM O-ring, macrovoids, vertex-shaded single pore + EDL halo, and crane-ready IP65 skid hardware', () => {
  const feed = FEED_PROFILES.heavy_metal;
  const genome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-UPG-CAD',
    poreDiameterNm: 26,
    taperRatio: 0.82,
    zetaPotentialMv: -44,
    material: 'Ceramic_Al2O3',
  };
  const lowFi = evaluateLowFidelity(genome, feed, DEFAULT_WEIGHTS);

  // 1. Upgraded Membrane Patch CAD
  const patch = buildMembranePatchCad(genome, { cutawayRatio: 0.42, wireframe: false, showFlowGuide: true });
  assert.ok(patch.getObjectByName('EPDM_Sealing_ORing') !== undefined, 'Patch CAD must include EPDM_Sealing_ORing');
  assert.ok(
    patch.getObjectByName('PhaseInversion_Macrovoid_Cavities') !== undefined,
    'Patch CAD must include PhaseInversion_Macrovoid_Cavities'
  );
  assert.ok(
    patch.getObjectByName('NonWoven_Support_Filaments') !== undefined,
    'Patch CAD must include NonWoven_Support_Filaments'
  );
  assert.ok(
    patch.getObjectByName('Surface_Pore_ChamferRims') !== undefined,
    'Patch CAD must include Surface_Pore_ChamferRims'
  );
  const patchStl = exportGroupToAsciiStl(patch, 'UpgradedPatch');
  assert.ok(patchStl.startsWith('solid UpgradedPatch') && patchStl.trim().endsWith('endsolid UpgradedPatch'));
  disposeCadGroup(patch);

  // 2. Upgraded Single-Pore CAD (vertex-colored Loeb-Sourirajan cutaway + EDL + colloid cluster)
  const pore = buildSinglePoreCad(genome, feed, { cutawayRatio: 0.45, wireframe: false, showFlowGuide: true });
  const poreSolid = pore.getObjectByName('Pore_Solid_Matrix_Cutaway') as THREE.Mesh | undefined;
  assert.ok(poreSolid !== undefined, 'Single pore CAD must include Pore_Solid_Matrix_Cutaway');
  assert.ok(
    poreSolid.geometry.getAttribute('color') !== undefined,
    'Pore_Solid_Matrix_Cutaway must emit vertex colors for Loeb-Sourirajan depth & AO shading'
  );
  assert.ok(
    poreSolid.geometry.getAttribute('uv') !== undefined,
    'Pore_Solid_Matrix_Cutaway must emit UV coordinates for procedural SEM micro-porous maps'
  );
  assert.ok(pore.getObjectByName('EDL_Zeta_Layer') !== undefined, 'Single pore CAD must include EDL_Zeta_Layer');
  assert.ok(
    pore.getObjectByName('Reference_Colloid_Cluster') !== undefined,
    'Single pore CAD must include composite Reference_Colloid_Cluster'
  );
  const poreStl = exportGroupToAsciiStl(pore, 'UpgradedPore');
  assert.ok(poreStl.startsWith('solid UpgradedPore') && poreStl.trim().endsWith('endsolid UpgradedPore'));
  disposeCadGroup(pore);

  // 3. Upgraded 1:1 Production Machine CAD (crane lifting eyebolts + IP65 cable glands + flush grounding)
  const rig = buildFiltrationMachineCad(genome, lowFi, feed, {
    vesselCutaway: true,
    wireframe: false,
    operatingMode: 'filtration',
  });
  assert.ok(
    rig.root.getObjectByName('Skid_Lifting_Eyebolts') !== undefined,
    '1:1 Machine CAD must include Skid_Lifting_Eyebolts'
  );
  assert.ok(
    rig.root.getObjectByName('PLC_CableGland_Row') !== undefined,
    '1:1 Machine CAD must include PLC_CableGland_Row'
  );
  rig.root.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(rig.root);
  assert.ok(
    bbox.min.y >= -0.02 && bbox.min.y <= 0.02,
    `Upgraded machine skid must remain grounded flush at y=0 (got ${bbox.min.y.toFixed(4)})`
  );
  const machineStl = exportGroupToAsciiStl(rig.root, 'UpgradedMachine');
  assert.ok(machineStl.startsWith('solid UpgradedMachine') && machineStl.trim().endsWith('endsolid UpgradedMachine'));
  disposeCadGroup(rig.root);
});

test('Full CFD flow field CSV export includes all L0 + AMR 2x fine cells, physical units, delimiters, V&V metadata, and particle/fouling dataset', () => {
  const feed = FEED_PROFILES.textile;
  const lowFi = evaluateLowFidelity(BASE_GENOME, feed, DEFAULT_WEIGHTS);
  const solver = createLbmSolver(BASE_GENOME, feed, lowFi, 84, 44, {
    enabled: true,
    sensitivity: 'balanced',
    collisionScheme: 'TRT',
  });
  stepLbmSolver(solver, 40);
  const cfdResult = extractCfdValidation(solver);

  const statsFull = computeCfdCsvStats(solver, true);
  const statsL0 = computeCfdCsvStats(solver, false);

  assert.equal(statsL0.l0CellCount, 84 * 44);
  assert.equal(statsL0.amrFineCellCount, 0);
  assert.ok(statsFull.amrFineCellCount > 0, 'Active AMR patches must contribute L1 2x fine cells to full export');
  assert.equal(statsFull.totalRows, statsFull.l0CellCount + statsFull.amrFineCellCount);
  assert.equal(statsFull.columnCount, 17);

  // Full L0 + AMR L1 CSV with V&V metadata
  const fullCsv = exportCfdFieldCsv(solver, {
    includeAmrFine: true,
    includeMetadataHeader: true,
    delimiter: ',',
    cfdResult,
  });
  const fullLines = fullCsv.split('\n');
  const dataLines = fullLines.filter((l) => !l.startsWith('#'));
  assert.equal(dataLines.length, statsFull.totalRows + 1, 'CSV must emit header row + exact L0 and AMR L1 cell rows');
  assert.ok(fullCsv.includes('# V&V: Flux_LMH='), 'Metadata header must embed V&V audit summary');
  assert.ok(dataLines[0].includes('x,y,solid,rho_lat,ux_lat,uy_lat,speed_mm_s,vorticity_lat,pressure_bar,grid_level,x_um,y_um,zone,amr_refined,ux_mm_s,uy_mm_s,wall_shear_pa'));
  assert.ok(dataLines.some((l) => l.includes(',L0,') && l.includes(',feed,')));
  assert.ok(dataLines.some((l) => l.includes(',L1_AMR2X,')));

  // Turkish Excel semicolon + UTF-8 BOM + L0-only mode without comments
  const excelCsv = exportCfdFieldCsv(solver, {
    includeAmrFine: false,
    includeMetadataHeader: false,
    delimiter: ';',
    includeBom: true,
  });
  assert.ok(excelCsv.startsWith('\uFEFFx;y;solid;rho_lat;'), 'Excel export must start with UTF-8 BOM and semicolon header');
  assert.equal(excelCsv.split('\n').length, statsL0.l0CellCount + 1);

  // Particle & Fouling series companion CSV
  const pfCsv = exportCfdParticlesAndFoulingCsv(solver, ',', false);
  assert.ok(pfCsv.includes('PARTICLE,') && pfCsv.includes('FOULING_SERIES,'));
});

test('Non-linear capacity scaling curve obeys Six-Tenths economy-of-scale for both CapEx and OpEx across 500..10000 m3/day', () => {
  const feed = FEED_PROFILES.heavy_metal;
  const genome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-SCALE-01',
    poreDiameterNm: 30,
    porosity: 0.48,
    skinThicknessUm: 0.85,
    taperRatio: 0.82,
    material: 'PVDF',
  };
  const lowFi = evaluateLowFidelity(genome, feed, DEFAULT_WEIGHTS);
  const cfg = { ...DEFAULT_PLANT_CONFIG, designFlowM3Day: 5000, polishingStage: 'ro' as const };
  const twin = createPlantTwinState(genome, lowFi, feed, cfg);

  const curve = computeCapacityScalingCurve(genome, lowFi, feed, cfg, twin, DEFAULT_ECONOMICS_INPUTS);

  assert.equal(curve.points.length, 20, 'Curve must sample 20 capacity points from 500 to 10,000 m3/day');
  assert.equal(curve.activePoint.capacityM3Day, 5000);

  const small = curve.points[0]; // 500 m3/day
  const large = curve.points[curve.points.length - 1]; // 10,000 m3/day

  // Total CapEx and OpEx must grow strictly with capacity, yet strictly sub-linearly (economy of scale)
  assert.ok(large.totalCapexUsd > small.totalCapexUsd * 5, '20x capacity must increase total CapEx substantially');
  assert.ok(
    large.totalCapexUsd < small.totalCapexUsd * 16,
    `Six-tenths economy of scale must keep 20x CapEx strictly below linear 20x (${large.totalCapexUsd} < ${small.totalCapexUsd * 16})`
  );
  assert.ok(large.totalAnnualOpexUsdYr > small.totalAnnualOpexUsdYr * 6);
  assert.ok(large.totalAnnualOpexUsdYr < small.totalAnnualOpexUsdYr * 18);

  // Empirical power-law exponents must be sub-linear (< 1.0)
  assert.ok(
    curve.capexScaleExponent > 0.55 && curve.capexScaleExponent < 0.92,
    `CapEx scale exponent must reflect sub-linear economy of scale (got ${curve.capexScaleExponent})`
  );
  assert.ok(
    curve.opexScaleExponent > 0.65 && curve.opexScaleExponent < 0.96,
    `OpEx scale exponent must reflect sub-linear economy of scale (got ${curve.opexScaleExponent})`
  );

  // Unit costs must strictly decrease at large scale compared to 500 m3/day pilot scale
  assert.ok(
    large.unitCapexPerM3Day < small.unitCapexPerM3Day * 0.72,
    `Unit CapEx at 10,000 m3/d (${large.unitCapexPerM3Day}) must drop sharply vs 500 m3/d (${small.unitCapexPerM3Day})`
  );
  assert.ok(
    large.unitOpexUsdM3 < small.unitOpexUsdM3 * 0.85,
    `Unit OpEx at 10,000 m3/d (${large.unitOpexUsdM3}) must drop vs 500 m3/d (${small.unitOpexUsdM3})`
  );
  assert.ok(curve.capexScaleSavingsPct > 15, `At 5,000 m3/day CapEx scale savings must exceed 15% (got ${curve.capexScaleSavingsPct}%)`);
});

test('Pore Fatigue Analysis computes expected membrane lifetime in days with realistic sensitivity to pore geometry, polymer, coagulant, and pollution load', () => {
  const oilyFeed = FEED_PROFILES.oily;
  const mildFeed = FEED_PROFILES.municipal_mbr;

  const durableCeramic: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-FATIGUE-CER',
    poreDiameterNm: 26,
    porosity: 0.44,
    thicknessUm: 120,
    skinThicknessUm: 0.9,
    tortuosity: 1.18,
    taperRatio: 0.76,
    poreSizeSigma: 0.11,
    surfaceHydrophilicityDeg: 28,
    zetaPotentialMv: -46,
    material: 'Ceramic_Al2O3',
  };

  const fragilePesFunnel: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-FATIGUE-PES',
    poreDiameterNm: 42,
    porosity: 0.62,
    thicknessUm: 65,
    skinThicknessUm: 0.5,
    tortuosity: 2.25,
    taperRatio: 1.55,
    poreSizeSigma: 0.28,
    surfaceHydrophilicityDeg: 82,
    zetaPotentialMv: -10,
    material: 'PES',
  };

  const cerLowFi = evaluateLowFidelity(durableCeramic, oilyFeed, DEFAULT_WEIGHTS);
  const pesLowFi = evaluateLowFidelity(fragilePesFunnel, oilyFeed, DEFAULT_WEIGHTS);
  const cerMildLowFi = evaluateLowFidelity(durableCeramic, mildFeed, DEFAULT_WEIGHTS);

  const normalCfg = { ...DEFAULT_PLANT_CONFIG, coagulantDoseMgL: 55, shockLoadFactor: 1.0 };
  const shockCfg = { ...DEFAULT_PLANT_CONFIG, coagulantDoseMgL: 55, shockLoadFactor: 2.2 };
  const noCoagCfg = { ...DEFAULT_PLANT_CONFIG, coagulantDoseMgL: 0, shockLoadFactor: 1.0 };

  const cerState = createPlantTwinState(durableCeramic, cerLowFi, oilyFeed, normalCfg);
  const cerShockState = createPlantTwinState(durableCeramic, cerLowFi, oilyFeed, shockCfg);
  const cerNoCoagState = createPlantTwinState(durableCeramic, cerLowFi, oilyFeed, noCoagCfg);
  const pesState = createPlantTwinState(fragilePesFunnel, pesLowFi, oilyFeed, normalCfg);
  const cerMildState = createPlantTwinState(durableCeramic, cerMildLowFi, mildFeed, normalCfg);

  const fatigueCer = computePoreFatigueAnalysis(durableCeramic, cerLowFi, oilyFeed, normalCfg, cerState);
  const fatigueCerShock = computePoreFatigueAnalysis(durableCeramic, cerLowFi, oilyFeed, shockCfg, cerShockState);
  const fatigueCerNoCoag = computePoreFatigueAnalysis(durableCeramic, cerLowFi, oilyFeed, noCoagCfg, cerNoCoagState);
  const fatiguePes = computePoreFatigueAnalysis(fragilePesFunnel, pesLowFi, oilyFeed, normalCfg, pesState);
  const fatigueMild = computePoreFatigueAnalysis(durableCeramic, cerMildLowFi, mildFeed, normalCfg, cerMildState);

  // 1. Structural validity & Palmgren-Miner share sum
  assert.ok(fatigueCer.expectedLifetimeDays >= 90 && fatigueCer.expectedLifetimeDays <= 5475);
  const shareSum = fatigueCer.foulingSharePct + fatigueCer.chemicalSharePct + fatigueCer.mechanicalSharePct;
  assert.ok(Math.abs(shareSum - 100) <= 0.3, `Mechanism shares must sum to ~100% (got ${shareSum})`);
  assert.equal(fatigueCer.loadScenarios.length, 3, 'Must provide 3 pollution load scenarios');
  assert.equal(fatigueCer.degradationCurve.length, 13, 'Must emit 13 degradation curve points');
  assert.equal(fatigueCer.degradationCurve[0].day, 0);
  assert.equal(fatigueCer.degradationCurve[0].residualIntegrityPct, 100);
  assert.equal(
    fatigueCer.degradationCurve[fatigueCer.degradationCurve.length - 1].day,
    fatigueCer.expectedLifetimeDays
  );
  assert.equal(
    fatigueCer.degradationCurve[fatigueCer.degradationCurve.length - 1].residualIntegrityPct,
    fatigueCer.eolIntegrityThresholdPct
  );

  // Monotonic decay of integrity and monotonic growth of occlusion
  for (let i = 1; i < fatigueCer.degradationCurve.length; i++) {
    const prev = fatigueCer.degradationCurve[i - 1];
    const curr = fatigueCer.degradationCurve[i];
    assert.ok(curr.residualIntegrityPct <= prev.residualIntegrityPct, 'Integrity must monotonically decrease');
    assert.ok(curr.cumulativeOcclusionPct >= prev.cumulativeOcclusionPct, 'Occlusion must monotonically increase');
  }

  // 2. Durable Ceramic surface-sieving membrane must outlast fragile PES converging-funnel membrane
  assert.ok(
    fatigueCer.expectedLifetimeDays > fatiguePes.expectedLifetimeDays * 1.8,
    `Ceramic surface-sieving (${fatigueCer.expectedLifetimeDays} d) must far outlast fragile PES funnel (${fatiguePes.expectedLifetimeDays} d)`
  );

  // 3. Heavy shock load (2.2x) must strictly shorten expected lifetime in days vs typical (1.0x)
  assert.ok(
    fatigueCerShock.expectedLifetimeDays < fatigueCer.expectedLifetimeDays,
    `2.2x shock load (${fatigueCerShock.expectedLifetimeDays} d) must shorten lifetime vs 1.0x (${fatigueCer.expectedLifetimeDays} d)`
  );
  assert.ok(
    fatigueCerShock.lifetimeDeltaVsTypicalPct < -15,
    `2.2x shock load must report substantial negative delta vs typical load (got ${fatigueCerShock.lifetimeDeltaVsTypicalPct}%)`
  );

  // 4. Coagulant pretreatment must strictly extend expected pore lifetime in days
  assert.ok(
    fatigueCer.expectedLifetimeDays > fatigueCerNoCoag.expectedLifetimeDays,
    `55 mg/L coagulant (${fatigueCer.expectedLifetimeDays} d) must extend pore lifetime vs 0 mg/L (${fatigueCerNoCoag.expectedLifetimeDays} d)`
  );

  // 5. Mild municipal wastewater must yield longer expected pore lifetime than severe oily wastewater
  assert.ok(
    fatigueMild.expectedLifetimeDays > fatigueCer.expectedLifetimeDays,
    `Mild municipal MBR (${fatigueMild.expectedLifetimeDays} d) must yield longer pore life than oily emulsion (${fatigueCer.expectedLifetimeDays} d)`
  );
});

test('Membrane-coupled dynamic machine simulation models VFT viscosity, Hermia fouling, autonomous PLC BW cycling, and 3D fouling sleeve rig', () => {
  const feed = FEED_PROFILES.oily;
  const genome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-SIM-01',
    poreDiameterNm: 32,
    porosity: 0.48,
    taperRatio: 1.15,
    surfaceHydrophilicityDeg: 68,
    material: 'PVDF',
  };
  const lowFi = evaluateLowFidelity(genome, feed, DEFAULT_WEIGHTS);
  const plc = createInitialPlcState();
  const rig = buildFiltrationMachineCad(genome, lowFi, feed, {
    vesselCutaway: true,
    wireframe: false,
    operatingMode: 'filtration',
  });
  const specs = computeMachineCadSpecs(genome, lowFi, feed, rig.root);
  const baseTel = evaluateMachinePlc(plc, specs.nominalFlowM3Hr, specs.motorPowerKw, lowFi, feed, true);

  // 1. 3D CAD rig must expose dynamic fouling sleeve & fiber material for live cartridge feedback
  assert.ok(rig.membraneFiberMat !== null, 'Machine CAD rig must expose membraneFiberMat');
  assert.ok(rig.membraneCakeMat !== null, 'Cutaway machine CAD rig must expose membraneCakeMat');
  assert.ok(
    rig.root.getObjectByName('ActiveMembrane_FoulingCakeSleeve') !== undefined,
    'Cutaway hero vessel must include ActiveMembrane_FoulingCakeSleeve mesh'
  );

  // 2. VFT temperature viscosity law: cold water (10 C) has strictly higher viscosity than warm water (40 C)
  const muCold = computeWaterViscosityMPaS(10, feed);
  const muWarm = computeWaterViscosityMPaS(40, feed);
  assert.ok(muCold > muWarm * 1.6, `Cold water viscosity (${muCold} mPa.s) must substantially exceed warm (${muWarm} mPa.s)`);

  // 3. Monotonic filtration accumulation & pollution load sensitivity (auto-cycle disabled to compare pure fouling)
  const normalParams = { ...DEFAULT_MACHINE_SIM_PARAMS, autoCycleEnabled: false, pollutionLoadFactor: 1.0 };
  const shockParams = { ...DEFAULT_MACHINE_SIM_PARAMS, autoCycleEnabled: false, pollutionLoadFactor: 2.2 };

  let simNormal = createMachineSimState(genome, lowFi, feed, normalParams, plc, baseTel);
  let simShock = createMachineSimState(genome, lowFi, feed, shockParams, plc, baseTel);
  const startWater = simNormal.cumulativePermeateM3;
  const startPerm = simNormal.permeabilityPct;
  const startTmp = simNormal.effectiveTmpBar;

  for (let i = 0; i < 12; i++) {
    simNormal = stepMachineSimulation(simNormal, 15, genome, lowFi, feed, normalParams, plc, baseTel);
    simShock = stepMachineSimulation(simShock, 15, genome, lowFi, feed, shockParams, plc, baseTel);
  }

  assert.ok(
    simNormal.cumulativePermeateM3 > startWater + 2.5,
    `Filtration must accumulate treated clean water (got ${simNormal.cumulativePermeateM3} vs start ${startWater} m3)`
  );
  assert.ok(simNormal.cumulativeEnergyKwh > 0.5, 'Filtration must accumulate pump energy consumption (kWh)');
  assert.ok(simNormal.permeabilityPct < startPerm, 'Continuous filtration without BW must decay permeability');
  assert.ok(simNormal.effectiveTmpBar > startTmp, 'Continuous filtration without BW must elevate TMP');
  assert.ok(
    simShock.foulingIndexPct > simNormal.foulingIndexPct,
    `2.2x pollution load fouling (${simShock.foulingIndexPct}%) must exceed 1.0x (${simNormal.foulingIndexPct}%)`
  );

  // 4. Autonomous PLC cycling triggers Backwash at low TMP threshold and recovers permeability
  const autoParams = {
    ...DEFAULT_MACHINE_SIM_PARAMS,
    autoCycleEnabled: true,
    pollutionLoadFactor: 2.0,
    autoBackwashTmpBar: 1.9,
    autoBackwashDurationMin: 4,
  };
  let simAuto = createMachineSimState(genome, lowFi, feed, autoParams, plc, baseTel);
  let sawBackwash = false;
  let permBeforeBw = 100;
  let permAfterBw = 0;

  for (let i = 0; i < 40; i++) {
    const prevMode = simAuto.activeAutoMode;
    const prevPerm = simAuto.permeabilityPct;
    simAuto = stepMachineSimulation(simAuto, 6, genome, lowFi, feed, autoParams, plc, baseTel);
    if (prevMode === 'filtration' && simAuto.activeAutoMode === 'backwash') {
      sawBackwash = true;
      permBeforeBw = prevPerm;
    }
    if (prevMode === 'backwash' && simAuto.activeAutoMode === 'filtration') {
      permAfterBw = simAuto.permeabilityPct;
      break;
    }
  }

  assert.equal(sawBackwash, true, 'Autonomous PLC must automatically trigger Backwash when TMP crosses threshold');
  assert.ok(simAuto.backwashCount >= 1, 'Backwash counter must increment on autonomous cycle');
  assert.ok(
    permAfterBw > permBeforeBw,
    `Autonomous Backwash must recover permeability (${permAfterBw}% > ${permBeforeBw}%)`
  );

  // 5. Dynamic telemetry merger propagates live fouled TMP & alarms into PLC telemetry
  const merged = mergeDynamicTelemetry(baseTel, simShock, plc, specs.nominalFlowM3Hr);
  assert.equal(merged.tmpBar, simShock.effectiveTmpBar);
  assert.equal(merged.flowM3Hr, simShock.effectiveFlowM3Hr);

  disposeCadGroup(rig.root);
});

test('Mathematical & Dimensional Verification Audit: closed-form identities, NIST VFT viscosity, Young-Laplace, TRT/AMR viscosity invariance, TMP gauge balance, NPV/LWC, Palmgren-Miner, and 2D Hypervolume', () => {
  // 1. Ferry-Faxen analytical steric rejection boundary & midpoint check: R(lambda) = 1 - (1-lambda)^2*(2-(1-lambda)^2)*exp(-0.7146*lambda^2)
  assert.equal(ferryStericRejection(0), 0);
  assert.equal(ferryStericRejection(1), 1);
  const exactHalf = 1 - Math.pow(0.5, 2) * (2 - Math.pow(0.5, 2)) * Math.exp(-0.7146 * 0.25);
  assert.ok(
    Math.abs(ferryStericRejection(0.5) - exactHalf) < 1e-12,
    `Ferry-Faxen R(0.5) must match closed-form analytical value (${ferryStericRejection(0.5)} vs ${exactHalf})`
  );

  // 2. ASTM F316 Young-Laplace Bubble Point: P_BP = (4 * gamma_IPA / d_max) * 1e-5 bar, d_max = d_50 * exp(1.96 * sigma_p)
  const feed = FEED_PROFILES.oily;
  const genome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-MATH-AUDIT',
    poreDiameterNm: 30,
    porosity: 0.46,
    thicknessUm: 110,
    skinThicknessUm: 0.8,
    tortuosity: 1.35,
    taperRatio: 0.85,
    poreSizeSigma: 0.14,
    surfaceHydrophilicityDeg: 38,
    zetaPotentialMv: -36,
    material: 'PVDF',
  };
  const lowFi = evaluateLowFidelity(genome, feed, DEFAULT_WEIGHTS);
  const expectedDMaxNm = lowFi.industrialAudit.meanFlowPoreNm * Math.exp(1.96 * genome.poreSizeSigma);
  assert.ok(
    Math.abs(lowFi.industrialAudit.maxPoreBubblePointNm - expectedDMaxNm) < 0.15,
    `ASTM F316 d_max (${lowFi.industrialAudit.maxPoreBubblePointNm} nm) must match d_50*exp(1.96*sigma) (${expectedDMaxNm.toFixed(2)} nm)`
  );
  const expectedBubbleBar = ((4 * 0.0217) / (lowFi.industrialAudit.maxPoreBubblePointNm * 1e-9)) * 1e-5;
  assert.ok(
    Math.abs(lowFi.industrialAudit.bubblePointPressureBar - expectedBubbleBar) < 0.06,
    `ASTM F316 bubble point (${lowFi.industrialAudit.bubblePointPressureBar} bar) must match Young-Laplace (${expectedBubbleBar.toFixed(2)} bar)`
  );
  // Permeability identity: L_p = J_clean / TMP
  assert.ok(
    Math.abs(lowFi.permeabilityLmhBar - lowFi.cleanFluxLmh / feed.operatingTmpBar) < 0.05,
    'Clean permeability must satisfy L_p = J_clean / TMP'
  );

  // 3. D2Q9-TRT Magic Parameter Lambda = 3/16 & Acoustic AMR Kinematic Viscosity Invariance (nu_f === nu_c)
  for (const tauC of [0.62, 0.78, 0.95, 1.25]) {
    const { omegaPlus, omegaMinus, tauMinus } = computeTrtRelaxationRates(tauC);
    const lambdaCheck = (1 / omegaPlus - 0.5) * (1 / omegaMinus - 0.5);
    assert.ok(
      Math.abs(lambdaCheck - TRT_MAGIC_LAMBDA) < 1e-12,
      `TRT magic parameter must equal 3/16 identically (got ${lambdaCheck} for tauC=${tauC})`
    );
    assert.ok(Math.abs(tauMinus - 1 / omegaMinus) < 1e-12);

    const tauF = computeFineRelaxationTau(tauC);
    // Acoustic scaling: dx_f = dx_c / 2, dt_f = dt_c / 2 => nu = c_s^2 * (tau - 0.5) * dx^2 / dt
    const nuCoarse = (1 / 3) * (tauC - 0.5) * (1 * 1) / 1;
    const nuFine = (1 / 3) * (tauF - 0.5) * (0.5 * 0.5) / 0.5;
    assert.ok(
      Math.abs(nuFine - nuCoarse) < 1e-12,
      `AMR acoustic scaling must preserve exact kinematic viscosity nu_f === nu_c (${nuFine} vs ${nuCoarse})`
    );
  }

  // 4. CFD Darcy Permeability K = (J * mu * delta) / DeltaP & Mach Incompressibility Identity
  const solver = createLbmSolver(genome, feed, lowFi, 76, 40, {
    enabled: true,
    sensitivity: 'balanced',
    collisionScheme: 'TRT',
  });
  stepLbmSolver(solver, 60);
  const cfd = extractCfdValidation(solver);
  const expectedK =
    ((cfd.cfdFluxLmh / 3.6e6) * (feed.viscosityMPaS * 1e-3) * (genome.thicknessUm * 1e-6)) /
    (feed.operatingTmpBar * 1e5);
  assert.ok(
    Math.abs(cfd.industrialAudit.darcyPermeabilityM2 - expectedK) / expectedK < 0.02,
    `CFD Darcy K (${cfd.industrialAudit.darcyPermeabilityM2}) must match (J*mu*delta)/dP (${expectedK.toExponential(2)})`
  );
  assert.equal(cfd.industrialAudit.incompressibleValid, cfd.industrialAudit.machMax < 0.1);

  // 5. VFT Pure Water Viscosity vs NIST Reference Standards (20 C = 1.0016 mPa.s, 25 C = 0.890 mPa.s)
  const pureWaterRefFeed = { ...feed, temperatureC: 20, viscosityMPaS: 1.002 };
  const mu20 = computeWaterViscosityMPaS(20, pureWaterRefFeed);
  const mu25 = computeWaterViscosityMPaS(25, pureWaterRefFeed);
  const muAnchor = computeWaterViscosityMPaS(feed.temperatureC, feed);
  assert.ok(Math.abs(mu20 - 1.002) < 0.002, `VFT at 20 C must match NIST 1.002 mPa.s (got ${mu20})`);
  assert.ok(Math.abs(mu25 - 0.890) < 0.008, `VFT at 25 C must match NIST 0.890 mPa.s (got ${mu25})`);
  assert.ok(
    Math.abs(muAnchor - feed.viscosityMPaS) < 0.005,
    `VFT anchored at feed.temperatureC must reproduce feed.viscosityMPaS (${muAnchor} vs ${feed.viscosityMPaS})`
  );

  // 6. Crossflow TMP Gauge Pressure Identity: P_in - P_perm > TMP across all VFD frequencies & live fouling
  const specs = computeMachineCadSpecs(genome, lowFi, feed);
  // Check hydraulic pump power formula P_kW = Q_m3h * dP_bar / (36 * 0.76)
  const expectedMotorKw = Number(
    Math.min(22, Math.max(2.2, (specs.nominalFlowM3Hr * (feed.operatingTmpBar + 0.8)) / (36 * 0.76))).toFixed(1)
  );
  assert.equal(specs.motorPowerKw, expectedMotorKw, 'Motor shaft kW must satisfy Q*dP / (36*eta)');

  const plcBase = createInitialPlcState();
  for (const freqHz of [25, 36, 44, 50]) {
    const tel = evaluateMachinePlc(
      { ...plcBase, vfdFreqHz: freqHz },
      specs.nominalFlowM3Hr,
      specs.motorPowerKw,
      lowFi,
      feed,
      true
    );
    const gaugeDiff = tel.inletPressureBar - tel.permeatePressureBar;
    assert.ok(
      gaugeDiff > tel.tmpBar,
      `At ${freqHz} Hz, P_in - P_perm (${gaugeDiff.toFixed(2)} bar) must strictly exceed TMP (${tel.tmpBar} bar)`
    );
  }
  const sim = createMachineSimState(
    genome,
    lowFi,
    feed,
    { ...DEFAULT_MACHINE_SIM_PARAMS, autoCycleEnabled: false },
    plcBase,
    evaluateMachinePlc(plcBase, specs.nominalFlowM3Hr, specs.motorPowerKw, lowFi, feed, true)
  );
  const telNominal = evaluateMachinePlc(plcBase, specs.nominalFlowM3Hr, specs.motorPowerKw, lowFi, feed, true);
  const mergedTel = mergeDynamicTelemetry(telNominal, sim, plcBase, specs.nominalFlowM3Hr);
  assert.ok(
    mergedTel.inletPressureBar - mergedTel.permeatePressureBar > mergedTel.tmpBar,
    `Merged dynamic telemetry must preserve P_in - P_perm > TMP (${mergedTel.inletPressureBar} - ${mergedTel.permeatePressureBar} > ${mergedTel.tmpBar})`
  );

  // 7. Palmgren-Miner Harmonic Lifetime & Synergy Bound
  const plantCfg = { ...DEFAULT_PLANT_CONFIG, designFlowM3Day: 2500 };
  const twinState = createPlantTwinState(genome, lowFi, feed, plantCfg);
  const fatigue = computePoreFatigueAnalysis(genome, lowFi, feed, plantCfg, twinState);
  const rawHarmonicDays =
    1 / (1 / fatigue.foulingLimitDays + 1 / fatigue.chemicalLimitDays + 1 / fatigue.mechanicalLimitDays);
  assert.ok(
    fatigue.expectedLifetimeDays <= Math.ceil(rawHarmonicDays),
    `Palmgren-Miner lifetime with synergy (${fatigue.expectedLifetimeDays} d) must be <= raw harmonic bound (${rawHarmonicDays.toFixed(1)} d)`
  );

  // 8. Independent DCF / NPV, Levelized Water Cost, and Six-Tenths Exponent Identity
  const econ = computePlantEconomics(genome, lowFi, feed, plantCfg, twinState, DEFAULT_ECONOMICS_INPUTS);
  const r = DEFAULT_ECONOMICS_INPUTS.discountRatePct / 100;
  let recomputedNpv = -econ.capex.totalCapexUsd;
  for (let yr = 1; yr <= DEFAULT_ECONOMICS_INPUTS.horizonYears; yr++) {
    const row = econ.yearlyProjection[yr];
    recomputedNpv += (row.annualBenefitUsd - row.annualOpexUsd) / Math.pow(1 + r, yr);
  }
  assert.ok(
    Math.abs(econ.npvUsd - Math.round(recomputedNpv)) <= 2,
    `Computed NPV (${econ.npvUsd}) must identically match independent DCF summation (${Math.round(recomputedNpv)})`
  );
  const lastRow = econ.yearlyProjection[econ.yearlyProjection.length - 1];
  const recomputedLwc =
    (econ.capex.totalCapexUsd + lastRow.cumulativeOpexUsd) /
    (econ.annualNetWaterM3 * DEFAULT_ECONOMICS_INPUTS.horizonYears);
  assert.ok(
    Math.abs(econ.levelizedWaterCostUsdM3 - recomputedLwc) < 0.002,
    `Levelized Water Cost (${econ.levelizedWaterCostUsdM3}) must match (CapEx + cumOpex)/(Q_yr * H) (${recomputedLwc.toFixed(4)})`
  );

  const scaling = computeCapacityScalingCurve(genome, lowFi, feed, plantCfg, twinState, DEFAULT_ECONOMICS_INPUTS);
  const pFirst = scaling.points[0];
  const pLast = scaling.points[scaling.points.length - 1];
  const expectedCapexExp =
    Math.log(pLast.totalCapexUsd / pFirst.totalCapexUsd) /
    Math.log(pLast.capacityM3Day / pFirst.capacityM3Day);
  assert.ok(
    Math.abs(scaling.capexScaleExponent - expectedCapexExp) < 0.011,
    `Six-Tenths CapEx log-log slope (${scaling.capexScaleExponent}) must match ln(C2/C1)/ln(Q2/Q1) (${expectedCapexExp.toFixed(4)})`
  );

  // 9. Exact 2D Upper-Envelope Hypervolume Monotonicity (dominated 2D projection point must not corrupt area)
  const makeCand = (id: string, flux: number, rej: number, foul: number) => ({
    genome: { ...genome, id },
    lowFi: { ...lowFi, flux24hLmh: flux, rejectionPct: rej, foulingRetentionPct: foul, feasible: true },
    paretoRank: 1,
    crowdingDistance: 1,
  });
  const baseFront = [makeCand('A', 40, 98, 90), makeCand('B', 120, 80, 90)];
  const with3dPoint = [...baseFront, makeCand('C', 80, 65, 99)]; // Rank-1 in 3D via foul=99, dominated in 2D
  const hvBase = computePopulationMetrics(baseFront).hypervolumeScore;
  const hvWith3d = computePopulationMetrics(with3dPoint).hypervolumeScore;
  assert.ok(
    hvWith3d >= hvBase,
    `Adding a 3D Rank-1 point must never decrease 2D upper-envelope hypervolume (${hvWith3d} >= ${hvBase})`
  );
});

test('1:1 Print-Ready Membrane Cartridge CAD (47mm & 2510), Z-Up Binary STL, Custom Lab Feed, Field Fault Injection, and Project JSON Session', () => {
  // 1. Custom Lab Feed sanitization, VFT viscosity, and low-fidelity evaluation
  const customFeed = sanitizeCustomFeed({
    name: 'Industrial Zone Tannery Wastewater',
    tssMgL: 480,
    codMgL: 2450,
    dissolvedHeavyMetalsMgL: 18.5,
    tdsMgL: 6200,
    particleMeanNm: 68,
    temperatureC: 32,
    operatingTmpBar: 2.6,
    foulingAffinity: 0.78,
    targetRejectionPct: 95,
  });
  assert.equal(customFeed.id, 'custom');
  assert.equal(customFeed.tssMgL, 480);
  assert.equal(customFeed.codMgL, 2450);
  assert.ok(
    Math.abs(customFeed.viscosityMPaS - estimateWaterViscosityMPaS(32)) < 0.01,
    'Custom feed viscosity must auto-update from VFT law'
  );
  const customLowFi = evaluateLowFidelity(BASE_GENOME, customFeed, DEFAULT_WEIGHTS);
  assert.ok(customLowFi.flux24hLmh > 0 && customLowFi.rejectionPct > 40);

  // 2. 1:1 Millimeter Print-Ready CAD — Ø47 mm ASTM Test Cassette
  const cassette = buildPrintableMembraneModuleCad(BASE_GENOME, {
    format: 'cassette_47mm',
    cutawayRatio: 0,
    wireframe: false,
    showFlowGuide: false,
    forStlExport: true,
  });
  const cassetteAudit = computePrintabilityAudit(BASE_GENOME, 'cassette_47mm');
  assert.equal(cassetteAudit.watertightReady, true);
  assert.ok(
    cassetteAudit.boundingBoxMm.x >= 46.5 && cassetteAudit.boundingBoxMm.x <= 53.5,
    `47mm cassette outer X with indexing tabs must be ~47-53 mm (got ${cassetteAudit.boundingBoxMm.x} mm)`
  );
  assert.ok(
    Math.abs(cassetteAudit.boundingBoxMm.y - 12.0) <= 0.6,
    `47mm cassette height must be exact 12.0 mm (got ${cassetteAudit.boundingBoxMm.y} mm)`
  );
  assert.ok(cassetteAudit.volumeCm3 > 5 && cassetteAudit.estimatedMassGrams > 8);
  assert.ok(cassetteAudit.minWallThicknessMm >= 0.8);

  // Verify Z-Up Binary STL byte layout (84 byte header + 50 bytes per triangle)
  const stlBuf = exportGroupToBinaryStl(cassette, 'HidroLab-47mm-Test');
  const dv = new DataView(stlBuf);
  const triCount = dv.getUint32(80, true);
  assert.ok(triCount > 500, `Printable cassette Binary STL must have substantial mesh density (got ${triCount} tris)`);
  assert.equal(
    stlBuf.byteLength,
    84 + triCount * 50,
    'Binary STL byteLength must strictly match 84 + 50 * triangleCount'
  );
  // Check Z-up grounding: scan vertex Z coordinates (every triangle has 3 vertices starting at offset 84+12)
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let t = 0; t < triCount; t++) {
    const base = 84 + t * 50 + 12;
    for (let v = 0; v < 3; v++) {
      const z = dv.getFloat32(base + v * 12 + 8, true);
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }
  assert.ok(
    Math.abs(minZ) < 0.2 && Math.abs(maxZ - 12.0) < 0.6,
    `Z-Up Binary STL must sit cleanly from Z=0 to Z=12 mm (got ${minZ.toFixed(2)}..${maxZ.toFixed(2)} mm)`
  );

  // Verify Fabrication Spec Sheet
  const specTxt = exportManufacturingSpecSheet(BASE_GENOME, customLowFi, customFeed, cassetteAudit);
  assert.ok(specTxt.includes('AS568-030') && specTxt.includes('1:1') && specTxt.includes(BASE_GENOME.id));
  disposeCadGroup(cassette);

  // 3. 1:1 Millimeter Print-Ready CAD — 2.5" x 10" (2510) Industrial Cartridge
  const cart2510 = buildPrintableMembraneModuleCad(BASE_GENOME, {
    format: 'cartridge_2510',
    cutawayRatio: 0,
    wireframe: false,
    showFlowGuide: false,
    forStlExport: true,
  });
  const cartAudit = computePrintabilityAudit(BASE_GENOME, 'cartridge_2510');
  assert.equal(cartAudit.watertightReady, true);
  assert.ok(
    Math.abs(cartAudit.boundingBoxMm.x - 61.0) <= 0.6 &&
      Math.abs(cartAudit.boundingBoxMm.y - 254.0) <= 0.8,
    `2510 cartridge must be exact Ø61 x 254 mm (got ${cartAudit.boundingBoxMm.x} x ${cartAudit.boundingBoxMm.y} mm)`
  );
  assert.ok(cartAudit.volumeCm3 > 100 && cartAudit.estimatedMassGrams > 150);
  disposeCadGroup(cart2510);

  // 4. Field Fault Injection Physics & SCADA Protection Alarms
  const plc = createInitialPlcState();
  const machineSpecs = computeMachineCadSpecs(BASE_GENOME, customLowFi, customFeed);
  const baseTel = evaluateMachinePlc(
    plc,
    machineSpecs.nominalFlowM3Hr,
    machineSpecs.motorPowerKw,
    customLowFi,
    customFeed,
    true
  );

  const normalParams = { ...DEFAULT_MACHINE_SIM_PARAMS, autoCycleEnabled: false, activeFault: 'none' as const };
  const normalSim = createMachineSimState(BASE_GENOME, customLowFi, customFeed, normalParams, plc, baseTel);
  const normalMerged = mergeDynamicTelemetry(baseTel, normalSim, plc, machineSpecs.nominalFlowM3Hr);

  // Fiber Break -> rejection collapses, turbidity spikes >= 1.5 NTU, ALM-FBR-BRK critical alarm triggers
  const fiberParams = { ...normalParams, activeFault: 'fiber_break' as const };
  const fiberSim = stepMachineSimulation(normalSim, 0.5, BASE_GENOME, customLowFi, customFeed, fiberParams, plc, baseTel);
  const fiberMerged = mergeDynamicTelemetry(baseTel, fiberSim, plc, machineSpecs.nominalFlowM3Hr);
  assert.ok(
    fiberSim.effectiveRejectionPct < normalSim.effectiveRejectionPct - 15,
    `Fiber break must sharply drop rejection (${fiberSim.effectiveRejectionPct}% vs ${normalSim.effectiveRejectionPct}%)`
  );
  assert.ok(
    fiberSim.effluentTurbidityNtu > normalSim.effluentTurbidityNtu + 2,
    `Fiber break must spike effluent turbidity NTU (${fiberSim.effluentTurbidityNtu} vs ${normalSim.effluentTurbidityNtu})`
  );
  assert.ok(fiberMerged.alarms.some((a) => a.code === 'ALM-FBR-BRK'));
  assert.equal(fiberMerged.stackLightState, 'alarm_critical');

  // Strainer Clog / Cavitation -> flow collapses ~38%, ALM-PMP-CAV critical alarm triggers
  const cavParams = { ...normalParams, activeFault: 'strainer_clog' as const };
  const cavSim = stepMachineSimulation(normalSim, 0.5, BASE_GENOME, customLowFi, customFeed, cavParams, plc, baseTel);
  const cavMerged = mergeDynamicTelemetry(baseTel, cavSim, plc, machineSpecs.nominalFlowM3Hr);
  assert.ok(
    cavSim.effectiveFlowM3Hr < normalSim.effectiveFlowM3Hr * 0.72,
    `Strainer clog must drop flow sharply (${cavSim.effectiveFlowM3Hr} vs ${normalSim.effectiveFlowM3Hr})`
  );
  assert.ok(cavMerged.alarms.some((a) => a.code === 'ALM-PMP-CAV'));

  // Feed Shock -> inlet TSS & COD surge 2.4x, WRN-FEED-SHK triggers
  const shockParams = { ...normalParams, activeFault: 'feed_shock' as const };
  const shockSim = stepMachineSimulation(normalSim, 0.5, BASE_GENOME, customLowFi, customFeed, shockParams, plc, baseTel);
  const shockMerged = mergeDynamicTelemetry(baseTel, shockSim, plc, machineSpecs.nominalFlowM3Hr);
  assert.ok(shockSim.inletTssMgL > normalSim.inletTssMgL * 2.1);
  assert.ok(shockMerged.alarms.some((a) => a.code === 'WRN-FEED-SHK'));

  // Sensor Drift -> TMP spikes +0.72 bar, WRN-SNS-DRF triggers
  const driftParams = { ...normalParams, activeFault: 'sensor_drift' as const };
  const driftSim = stepMachineSimulation(normalSim, 0.5, BASE_GENOME, customLowFi, customFeed, driftParams, plc, baseTel);
  const driftMerged = mergeDynamicTelemetry(baseTel, driftSim, plc, machineSpecs.nominalFlowM3Hr);
  assert.ok(
    driftSim.effectiveTmpBar > normalSim.effectiveTmpBar + 0.65,
    `Sensor drift must add +0.72 bar offset (${driftSim.effectiveTmpBar} vs ${normalSim.effectiveTmpBar})`
  );
  assert.ok(driftMerged.alarms.some((a) => a.code === 'WRN-SNS-DRF'));
  assert.equal(normalMerged.alarms.length, 0);

  // 5. Project JSON Session Serialization & Strict Validation
  const initPop = initializePopulation(16, customFeed, DEFAULT_WEIGHTS, 202699);
  const serialized = serializeProjectSession({
    feedId: 'custom',
    customFeed,
    weights: DEFAULT_WEIGHTS,
    populationSize: 16,
    mutationRate: 0.25,
    autoCfdEvery: 3,
    generation: 4,
    nextSeed: initPop.nextSeed,
    selectedId: initPop.population[0].genome.id,
    amrEnabled: true,
    amrSensitivity: 'balanced',
    collisionScheme: 'TRT',
    population: initPop.population,
    history: [initPop.summary],
  });
  const parsed = parseProjectSession(serialized);
  assert.ok(parsed !== null, 'Valid serialized project JSON must parse cleanly');
  assert.equal(parsed?.schemaVersion, PROJECT_SCHEMA_VERSION);
  assert.equal(parsed?.feedId, 'custom');
  assert.equal(parsed?.customFeed.tssMgL, 480);
  assert.equal(parsed?.generation, 4);
  assert.equal(parsed?.population.length, 16);
  assert.equal(parseProjectSession('{"schemaVersion":"bad"}'), null, 'Malformed/wrong schema must be rejected');
  assert.equal(parseProjectSession('not-json'), null, 'Invalid JSON must return null cleanly');
});

test('Material-class manufacturability & mechanical stress analysis obeys Gibson-Ashby (Polymer), Rice-Duckworth (Ceramic), and Halpin-Tsai (Composite) mechanics', () => {
  const feed = FEED_PROFILES.heavy_metal;
  const thickGenome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-STRESS-01',
    poreDiameterNm: 28,
    porosity: 0.36,
    thicknessUm: 110,
    skinThicknessUm: 0.9,
    taperRatio: 0.9,
    poreSizeSigma: 0.12,
    material: 'PVDF',
  };
  const lowFiThick = evaluateLowFidelity(thickGenome, feed, DEFAULT_WEIGHTS);

  // 1. Default material class inference
  assert.equal(inferMaterialClass('PVDF'), 'polymer');
  assert.equal(inferMaterialClass('PES'), 'polymer');
  assert.equal(inferMaterialClass('PTFE'), 'polymer');
  assert.equal(inferMaterialClass('Ceramic_Al2O3'), 'ceramic');

  // 2. Compare all 3 classes on identical thick geometry
  const suite = computeMaterialClassComparison(thickGenome, lowFiThick, feed);
  const poly = suite.byClass.polymer;
  const cer = suite.byClass.ceramic;
  const comp = suite.byClass.composite;

  assert.equal(poly.gates.length, 5);
  assert.equal(cer.gates.length, 5);
  assert.equal(comp.gates.length, 5);
  assert.equal(poly.stressEnvelope.length, 3);

  // Ceramic modulus (Rice-Duckworth) >> Composite (Halpin-Tsai) > Polymer (Gibson-Ashby)
  assert.ok(
    cer.effectiveModulusMPa > comp.effectiveModulusMPa * 10,
    `Ceramic modulus (${cer.effectiveModulusMPa} MPa) must greatly exceed composite (${comp.effectiveModulusMPa} MPa)`
  );
  assert.ok(
    comp.effectiveModulusMPa > poly.effectiveModulusMPa * 1.4,
    `Nano-reinforced composite modulus (${comp.effectiveModulusMPa} MPa) must exceed polymer (${poly.effectiveModulusMPa} MPa)`
  );
  // Composite & Ceramic burst pressures must exceed unreinforced polymer
  assert.ok(
    comp.burstPressureBar > poly.burstPressureBar,
    `Composite burst pressure (${comp.burstPressureBar} bar) must exceed polymer (${poly.burstPressureBar} bar)`
  );
  assert.ok(
    cer.burstPressureBar > poly.burstPressureBar,
    `Ceramic burst pressure (${cer.burstPressureBar} bar) must exceed polymer (${poly.burstPressureBar} bar)`
  );
  // Ceramic compaction strain must be tiny compared to polymer
  assert.ok(
    cer.compactionStrainPct < poly.compactionStrainPct * 0.1,
    `Ceramic compaction (${cer.compactionStrainPct}%) must be negligible vs polymer (${poly.compactionStrainPct}%)`
  );

  // 3. Higher porosity (0.68 vs 0.36) must strictly reduce effective strength & increase von Mises stress
  const highPoroGenome: MembraneGenome = { ...thickGenome, porosity: 0.68 };
  const lowFiHighPoro = evaluateLowFidelity(highPoroGenome, feed, DEFAULT_WEIGHTS);
  for (const cls of ['polymer', 'ceramic', 'composite'] as const) {
    const dense = analyzeMaterialManufacturabilityAndStress(thickGenome, lowFiThick, feed, cls);
    const porous = analyzeMaterialManufacturabilityAndStress(highPoroGenome, lowFiHighPoro, feed, cls);
    assert.ok(
      porous.effectiveStrengthMPa < dense.effectiveStrengthMPa,
      `${cls}: high porosity must reduce effective strength (${porous.effectiveStrengthMPa} < ${dense.effectiveStrengthMPa})`
    );
    assert.ok(
      porous.operatingVonMisesMPa > dense.operatingVonMisesMPa,
      `${cls}: high porosity must increase local von Mises stress (${porous.operatingVonMisesMPa} > ${dense.operatingVonMisesMPa})`
    );
    assert.ok(
      porous.structuralSafetyFactor < dense.structuralSafetyFactor,
      `${cls}: high porosity must lower structural safety factor`
    );
  }

  // 4. Thin wall + wide pore dispersion (sigma_p=0.30) must penalize Ceramic manufacturability & raise stress
  const thinFlawedGenome: MembraneGenome = {
    ...thickGenome,
    thicknessUm: 35,
    poreSizeSigma: 0.3,
    taperRatio: 1.6,
  };
  const lowFiFlawed = evaluateLowFidelity(thinFlawedGenome, feed, DEFAULT_WEIGHTS);
  const cerFlawed = analyzeMaterialManufacturabilityAndStress(thinFlawedGenome, lowFiFlawed, feed, 'ceramic');
  assert.ok(
    cerFlawed.manufacturabilityScore < cer.manufacturabilityScore - 15,
    `Thin flawed ceramic (${cerFlawed.manufacturabilityScore}) must score substantially below thick uniform ceramic (${cer.manufacturabilityScore})`
  );
  assert.ok(
    cerFlawed.operatingVonMisesMPa > cer.operatingVonMisesMPa * 3,
    'Thin 35um wall must sharply elevate plate bending von Mises stress'
  );

  // 5. Higher operating TMP must increase von Mises stress and reduce SF monotonically
  const highTmpFeed = { ...feed, operatingTmpBar: feed.operatingTmpBar * 1.8 };
  const compHighTmp = analyzeMaterialManufacturabilityAndStress(
    thickGenome,
    evaluateLowFidelity(thickGenome, highTmpFeed, DEFAULT_WEIGHTS),
    highTmpFeed,
    'composite'
  );
  assert.ok(compHighTmp.operatingVonMisesMPa > comp.operatingVonMisesMPa * 1.7);
  assert.ok(compHighTmp.structuralSafetyFactor < comp.structuralSafetyFactor);

  // 6. Switching genome.material between PVDF and Ceramic_Al2O3 must not leak Ceramic tensile strength into Composite class
  const ceramicGenome: MembraneGenome = { ...thickGenome, material: 'Ceramic_Al2O3' };
  const lowFiCeramic = evaluateLowFidelity(ceramicGenome, feed, DEFAULT_WEIGHTS);
  const compFromCeramic = analyzeMaterialManufacturabilityAndStress(ceramicGenome, lowFiCeramic, feed, 'composite');
  assert.equal(
    compFromCeramic.effectiveStrengthMPa,
    comp.effectiveStrengthMPa,
    'Composite host polymer strength must remain invariant when genome.material is Ceramic_Al2O3'
  );
  assert.equal(compFromCeramic.burstPressureBar, comp.burstPressureBar);
});

test('3D Microstructure highlight layer computes Polymer/Ceramic/Composite roughness Ra, pore density, distinct heightfields, and preserves STL purity across all CAD modes', () => {
  const denseGenome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-MICRO-01',
    poreDiameterNm: 26,
    porosity: 0.35,
    thicknessUm: 95,
    poreSizeSigma: 0.14,
    material: 'PVDF',
  };
  const porousGenome: MembraneGenome = {
    ...denseGenome,
    id: 'M-MICRO-02',
    porosity: 0.65,
  };

  // 1. Roughness ordering: Sintered Ceramic Ra > Nano-Reinforced Composite Ra > NIPS Polymer Ra
  const descPoly = computeMicrostructureDescriptor(denseGenome, 'polymer');
  const descComp = computeMicrostructureDescriptor(denseGenome, 'composite');
  const descCer = computeMicrostructureDescriptor(denseGenome, 'ceramic');

  assert.ok(
    descCer.surfaceRoughnessRaNm > descComp.surfaceRoughnessRaNm &&
      descComp.surfaceRoughnessRaNm > descPoly.surfaceRoughnessRaNm,
    `Expected Ceramic Ra (${descCer.surfaceRoughnessRaNm}) > Composite Ra (${descComp.surfaceRoughnessRaNm}) > Polymer Ra (${descPoly.surfaceRoughnessRaNm})`
  );
  assert.ok(descCer.rmsRoughnessRqNm > descCer.surfaceRoughnessRaNm);
  assert.ok(descCer.bumpScale > descComp.bumpScale && descComp.bumpScale > descPoly.bumpScale);

  // 2. Porosity strictly increases surface pore density & heightfield pore-cavity coverage
  const descPorous = computeMicrostructureDescriptor(porousGenome, 'polymer');
  assert.ok(
    descPorous.poreDensityPerUm2 > descPoly.poreDensityPerUm2 * 1.7,
    `High porosity pore density (${descPorous.poreDensityPerUm2}) must scale linearly with porosity vs (${descPoly.poreDensityPerUm2})`
  );

  const hfDense = buildMicrostructureHeightfield(denseGenome, 'polymer', 64);
  const hfPorous = buildMicrostructureHeightfield(porousGenome, 'polymer', 64);
  const hfCer = buildMicrostructureHeightfield(denseGenome, 'ceramic', 64);
  const hfComp = buildMicrostructureHeightfield(denseGenome, 'composite', 64);

  const sumArr = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
  assert.ok(
    sumArr(hfPorous.poreMask) > sumArr(hfDense.poreMask) * 1.2,
    'Porous heightfield must contain strictly more pore cavity area than dense heightfield'
  );
  assert.ok(
    hfCer.meanRaNorm > hfDense.meanRaNorm,
    `Ceramic polycrystalline heightfield Ra (${hfCer.meanRaNorm}) must exceed smooth Polymer (${hfDense.meanRaNorm})`
  );
  assert.ok(sumArr(hfComp.accentMask) > 0, 'Composite heightfield must emit woven/nano-Al2O3 accent features');

  // 3. Overlay attaches cleanly across Printable, Patch, and Single-Pore CAD modes while leaving STL export 100% unchanged
  const feed = FEED_PROFILES.textile;
  const patchPlain = buildMembranePatchCad(denseGenome, {
    cutawayRatio: 0.42,
    wireframe: false,
    showFlowGuide: false,
  });
  const plainPatchCount = computeCadMetrics(denseGenome, feed, patchPlain).triangleCount;
  applyMicrostructureOverlayToCadGroup(patchPlain, denseGenome, 'composite', 'patch', {
    cutawayRatio: 0.42,
    wireframe: false,
  });
  assert.ok(
    patchPlain.getObjectByName('Microstructure_Highlight_Layer') !== undefined,
    'Patch CAD must attach Microstructure_Highlight_Layer'
  );
  assert.ok(
    patchPlain.getObjectByName('Microstructure_SurfaceRoughness_Features') !== undefined,
    'Patch CAD microstructure layer must emit instanced surface roughness features'
  );
  assert.equal(
    computeCadMetrics(denseGenome, feed, patchPlain).triangleCount,
    plainPatchCount,
    'Microstructure overlay must be flagged excludeFromStl so structural STL triangle count is unchanged'
  );
  disposeCadGroup(patchPlain);

  const poreGroup = buildSinglePoreCad(denseGenome, feed, {
    cutawayRatio: 0.42,
    wireframe: false,
    showFlowGuide: false,
  });
  applyMicrostructureOverlayToCadGroup(poreGroup, denseGenome, 'ceramic', 'pore', {
    cutawayRatio: 0.42,
    wireframe: false,
  });
  assert.ok(poreGroup.getObjectByName('Microstructure_PoreCollar_Roughness') !== undefined);
  disposeCadGroup(poreGroup);

  const cassetteGroup = buildPrintableMembraneModuleCad(denseGenome, {
    format: 'cassette_47mm',
    cutawayRatio: 0,
    wireframe: false,
    showFlowGuide: false,
    forStlExport: false,
  });
  const stlBefore = exportGroupToBinaryStl(cassetteGroup, 'Before');
  applyMicrostructureOverlayToCadGroup(cassetteGroup, denseGenome, 'ceramic', 'printable', {
    cutawayRatio: 0,
    wireframe: false,
    printableFormat: 'cassette_47mm',
  });
  assert.ok(cassetteGroup.getObjectByName('Microstructure_Cassette_SurfaceRelief') !== undefined);
  const stlAfter = exportGroupToBinaryStl(cassetteGroup, 'After');
  assert.equal(
    stlAfter.byteLength,
    stlBefore.byteLength,
    'Printable Binary STL byteLength must be 100% invariant when visual microstructure overlay is enabled'
  );
  disposeCadGroup(cassetteGroup);
});

test('Financial Projection couples membrane expected lifetime and live energy consumption into exact 1-year OPEX and ROI payback', () => {
  const feed = FEED_PROFILES.oily;
  const genome: MembraneGenome = {
    ...BASE_GENOME,
    id: 'M-FIN-01',
    poreDiameterNm: 28,
    porosity: 0.48,
    thicknessUm: 105,
    skinThicknessUm: 0.85,
    tortuosity: 1.25,
    taperRatio: 0.8,
    poreSizeSigma: 0.13,
    surfaceHydrophilicityDeg: 42,
    zetaPotentialMv: -38,
    material: 'PVDF',
  };
  const lowFi = evaluateLowFidelity(genome, feed, DEFAULT_WEIGHTS);
  const cfgBase = { ...DEFAULT_PLANT_CONFIG, designFlowM3Day: 2500, polishingStage: 'nf' as const, shockLoadFactor: 1.0 };
  const twinBase = createPlantTwinState(genome, lowFi, feed, cfgBase);
  const fatigueBase = computePoreFatigueAnalysis(genome, lowFi, feed, cfgBase, twinBase);
  const econBase = computePlantEconomics(genome, lowFi, feed, cfgBase, twinBase, DEFAULT_ECONOMICS_INPUTS);

  const projBase = computeFinancialProjection(
    genome,
    cfgBase,
    twinBase,
    fatigueBase,
    econBase,
    DEFAULT_ECONOMICS_INPUTS
  );

  // 1. Exact 1-year OPEX component summation & breakdown share sum
  const componentSum =
    projBase.annualEnergyCostUsd +
    projBase.annualMembraneReplacementUsd +
    projBase.annualChemicalCostUsd +
    projBase.annualMaintenanceLaborUsd +
    projBase.annualSludgeDisposalUsd;
  assert.equal(componentSum, projBase.annualOpex1YrUsd, '1-year OPEX must equal exact sum of all 5 cost lines');
  const breakdownSum = projBase.opexBreakdown.reduce((s, item) => s + item.annualUsd, 0);
  assert.equal(breakdownSum, projBase.annualOpex1YrUsd);
  const shareSum = projBase.opexBreakdown.reduce((s, item) => s + item.sharePct, 0);
  assert.ok(Math.abs(shareSum - 100) <= 0.25, `OPEX shares must sum to ~100% (got ${shareSum})`);

  // 2. 12-month schedule monotonicity and Month-12 exact accounting identity
  assert.equal(projBase.monthlySchedule.length, 12);
  for (let i = 1; i < 12; i++) {
    assert.ok(
      projBase.monthlySchedule[i].cumulativeOpexUsd >= projBase.monthlySchedule[i - 1].cumulativeOpexUsd,
      'Cumulative monthly OPEX must monotonically increase'
    );
    assert.ok(
      projBase.monthlySchedule[i].cumulativeBenefitUsd >= projBase.monthlySchedule[i - 1].cumulativeBenefitUsd,
      'Cumulative monthly benefit must monotonically increase'
    );
  }
  const month12 = projBase.monthlySchedule[11];
  assert.equal(month12.cumulativeOpexUsd, projBase.annualOpex1YrUsd);
  assert.equal(month12.cumulativeEnergyUsd, projBase.annualEnergyCostUsd);
  assert.equal(month12.cumulativeMembraneReserveUsd, projBase.annualMembraneReplacementUsd);
  assert.equal(month12.cumulativeBenefitUsd, projBase.annualGrossBenefitUsd);
  assert.equal(month12.cumulativeNetSavingsUsd, projBase.annualNetSavingsUsd);

  // 3. Higher electricity tariff strictly increases 1-year OPEX and lengthens estimated ROI payback
  const highTariffInputs = { ...DEFAULT_ECONOMICS_INPUTS, electricityTariffUsdKwh: 0.22 };
  const econHighTariff = computePlantEconomics(genome, lowFi, feed, cfgBase, twinBase, highTariffInputs);
  const projHighTariff = computeFinancialProjection(
    genome,
    cfgBase,
    twinBase,
    fatigueBase,
    econHighTariff,
    highTariffInputs
  );
  assert.ok(
    projHighTariff.annualEnergyCostUsd > projBase.annualEnergyCostUsd * 1.9,
    'Doubling electricity tariff must approximately double annual energy cost'
  );
  assert.ok(projHighTariff.annualOpex1YrUsd > projBase.annualOpex1YrUsd);
  assert.ok(projHighTariff.firstYearRoiPct < projBase.firstYearRoiPct);
  if (projBase.estimatedPaybackYears !== null && projHighTariff.estimatedPaybackYears !== null) {
    assert.ok(
      projHighTariff.estimatedPaybackYears > projBase.estimatedPaybackYears,
      `Higher energy tariff payback (${projHighTariff.estimatedPaybackYears} yr) must exceed baseline (${projBase.estimatedPaybackYears} yr)`
    );
  }

  // 4. Shorter expected membrane lifetime (2.2x pollution shock) strictly increases membrane replacement reserve & OPEX
  const cfgShock = { ...cfgBase, shockLoadFactor: 2.2 };
  const twinShock = createPlantTwinState(genome, lowFi, feed, cfgShock);
  const fatigueShock = computePoreFatigueAnalysis(genome, lowFi, feed, cfgShock, twinShock);
  const econShock = computePlantEconomics(genome, lowFi, feed, cfgShock, twinShock, DEFAULT_ECONOMICS_INPUTS);
  const projShock = computeFinancialProjection(
    genome,
    cfgShock,
    twinShock,
    fatigueShock,
    econShock,
    DEFAULT_ECONOMICS_INPUTS
  );
  assert.ok(
    projShock.membraneLifetimeDays < projBase.membraneLifetimeDays,
    'Shock load must shorten expected membrane lifetime'
  );
  assert.ok(
    projShock.annualMembraneReplacementUsd > projBase.annualMembraneReplacementUsd,
    `Shorter membrane life (${projShock.membraneLifetimeDays} d) must increase annual replacement reserve ($${projShock.annualMembraneReplacementUsd} > $${projBase.annualMembraneReplacementUsd})`
  );
  assert.ok(projShock.annualOpex1YrUsd > projBase.annualOpex1YrUsd);

  // 5. Higher-pressure RO polishing strictly raises energy consumption compared to Bypass (UF-only)
  const cfgBypass = { ...cfgBase, polishingStage: 'bypass' as const };
  const cfgRo = { ...cfgBase, polishingStage: 'ro' as const };
  const twinBypass = createPlantTwinState(genome, lowFi, feed, cfgBypass);
  const twinRo = createPlantTwinState(genome, lowFi, feed, cfgRo);
  const projBypass = computeFinancialProjection(
    genome,
    cfgBypass,
    twinBypass,
    computePoreFatigueAnalysis(genome, lowFi, feed, cfgBypass, twinBypass),
    computePlantEconomics(genome, lowFi, feed, cfgBypass, twinBypass, DEFAULT_ECONOMICS_INPUTS),
    DEFAULT_ECONOMICS_INPUTS
  );
  const projRo = computeFinancialProjection(
    genome,
    cfgRo,
    twinRo,
    computePoreFatigueAnalysis(genome, lowFi, feed, cfgRo, twinRo),
    computePlantEconomics(genome, lowFi, feed, cfgRo, twinRo, DEFAULT_ECONOMICS_INPUTS),
    DEFAULT_ECONOMICS_INPUTS
  );
  assert.ok(
    projRo.specificEnergyKwhM3 > projBypass.specificEnergyKwhM3 * 1.45,
    `RO specific energy (${projRo.specificEnergyKwhM3} kWh/m3) must substantially exceed UF-only bypass (${projBypass.specificEnergyKwhM3} kWh/m3)`
  );
  assert.ok(
    projRo.annualEnergyCostUsd > projBypass.annualEnergyCostUsd * 1.2,
    `RO polishing annual energy cost ($${projRo.annualEnergyCostUsd}) must exceed UF-only bypass ($${projBypass.annualEnergyCostUsd}) even at 78% RO permeate recovery`
  );

  // 6. Sensitivity scenarios always emit 3 well-formed stress rows with exact baseline identity (including Ceramic)
  assert.equal(projBase.sensitivityScenarios.length, 3);
  assert.equal(projBase.sensitivityScenarios[0].annualOpex1YrUsd, projBase.annualOpex1YrUsd);
  assert.ok(projBase.sensitivityScenarios[1].annualOpex1YrUsd > projBase.annualOpex1YrUsd);
  assert.ok(projBase.sensitivityScenarios[2].annualOpex1YrUsd > projBase.annualOpex1YrUsd);

  const ceramicGenome: MembraneGenome = { ...genome, id: 'M-FIN-CER', material: 'Ceramic_Al2O3' };
  const cerLowFi = evaluateLowFidelity(ceramicGenome, feed, DEFAULT_WEIGHTS);
  const cerTwin = createPlantTwinState(ceramicGenome, cerLowFi, feed, cfgBase);
  const cerProj = computeFinancialProjection(
    ceramicGenome,
    cfgBase,
    cerTwin,
    computePoreFatigueAnalysis(ceramicGenome, cerLowFi, feed, cfgBase, cerTwin),
    computePlantEconomics(ceramicGenome, cerLowFi, feed, cfgBase, cerTwin, DEFAULT_ECONOMICS_INPUTS),
    DEFAULT_ECONOMICS_INPUTS
  );
  assert.equal(
    cerProj.sensitivityScenarios[0].annualOpex1YrUsd,
    cerProj.annualOpex1YrUsd,
    'Sensitivity baseline row must equal primary 1-year OPEX to the exact dollar'
  );
});

test('Deb constraint-domination keeps infeasible designs out of the champion slot and off Rank-1 when feasible designs exist', () => {
  // Custom lab feed at 4.5 bar exceeds PTFE (4.0 bar) rating -> every PTFE design is infeasible
  const highTmpFeed = sanitizeCustomFeed({ operatingTmpBar: 4.5 });
  const ptfe: MembraneGenome = { ...BASE_GENOME, id: 'M-PTFE', material: 'PTFE', taperRatio: 0.8 };
  const pes: MembraneGenome = { ...BASE_GENOME, id: 'M-PES', material: 'PES', taperRatio: 0.8 };
  const ptfeLowFi = evaluateLowFidelity(ptfe, highTmpFeed, DEFAULT_WEIGHTS);
  const pesLowFi = evaluateLowFidelity(pes, highTmpFeed, DEFAULT_WEIGHTS);
  assert.equal(ptfeLowFi.feasible, false);
  assert.equal(pesLowFi.feasible, true);
  // Over-pressure must be penalized in the scalar fitness, not just flagged
  assert.ok(ptfeLowFi.fitness < pesLowFi.fitness * 0.8);

  // A feasible design dominates an infeasible one even if the infeasible one has higher flux
  const boostedInfeasible = {
    ...ptfeLowFi,
    flux24hLmh: pesLowFi.flux24hLmh * 2,
    rejectionPct: Math.min(99.95, pesLowFi.rejectionPct + 0.5),
  };
  const ranked = assignParetoRanks([
    { genome: ptfe, lowFi: boostedInfeasible, paretoRank: 1, crowdingDistance: 0 },
    { genome: pes, lowFi: pesLowFi, paretoRank: 1, crowdingDistance: 0 },
  ]);
  assert.equal(ranked.find((c) => c.genome.id === 'M-PES')!.paretoRank, 1);
  assert.equal(ranked.find((c) => c.genome.id === 'M-PTFE')!.paretoRank, 2);

  // Full evolutionary run: champion is always feasible and Rank-1 contains no infeasible design
  let { population, nextSeed } = initializePopulation(24, highTmpFeed, DEFAULT_WEIGHTS, 777);
  let stagnation = 0;
  for (let gen = 2; gen <= 12; gen++) {
    const evolved = evolveOneGeneration(population, gen, highTmpFeed, DEFAULT_WEIGHTS, 0.3, nextSeed, {
      prevStagnationCount: stagnation,
    });
    population = evolved.population;
    nextSeed = evolved.nextSeed;
    stagnation = evolved.summary.agentDiagnostics?.stagnationCount ?? 0;
    assert.equal(population[0].lowFi.feasible, true, `gen ${gen}: champion must be feasible`);
    assert.ok(
      population.filter((c) => c.paretoRank === 1).every((c) => c.lowFi.feasible),
      `gen ${gen}: Rank-1 front must be feasible-only`
    );
  }
});

test('Plant economics, Pareto benchmark and Financial Projection share one fatigue-derived membrane lifetime', () => {
  const feed = FEED_PROFILES.heavy_metal;
  const genome: MembraneGenome = { ...BASE_GENOME, material: 'Ceramic_Al2O3', taperRatio: 0.85 };
  const lowFi = evaluateLowFidelity(genome, feed, DEFAULT_WEIGHTS);
  const cfg = { ...DEFAULT_PLANT_CONFIG };
  const twin = createPlantTwinState(genome, lowFi, feed, cfg);
  const fatigue = computePoreFatigueAnalysis(genome, lowFi, feed, cfg, twin);
  const lifeYears = fatigueLifetimeYears(fatigue.expectedLifetimeDays);

  // Without override the material heuristic is kept (backwards compatible)
  const econLegacy = computePlantEconomics(genome, lowFi, feed, cfg, twin, DEFAULT_ECONOMICS_INPUTS);
  assert.ok(econLegacy.membraneLifetimeYears >= 9, 'ceramic heuristic life stays ~12 y');

  const linkedInputs = { ...DEFAULT_ECONOMICS_INPUTS, membraneLifetimeYearsOverride: lifeYears };
  const econ = computePlantEconomics(genome, lowFi, feed, cfg, twin, linkedInputs);
  const fin = computeFinancialProjection(genome, cfg, twin, fatigue, econ, DEFAULT_ECONOMICS_INPUTS);

  assert.ok(Math.abs(econ.membraneLifetimeYears - lifeYears) < 0.01);
  assert.ok(Math.abs(econ.opex.membraneReplacementUsdYr - fin.annualMembraneReplacementUsd) <= 2);
  assert.ok(Math.abs(econ.unitTreatmentCostUsdM3 - fin.unitOpexUsdM3) <= 0.002);
  if (econ.simplePaybackYears !== null && fin.estimatedPaybackYears !== null) {
    assert.ok(Math.abs(econ.simplePaybackYears - fin.estimatedPaybackYears) <= 0.02);
  }
  // Shorter (fatigue) life must raise replacement cost vs. the optimistic heuristic
  assert.ok(econ.opex.membraneReplacementUsdYr >= econLegacy.opex.membraneReplacementUsdYr);
});

test('Calibrated scoring: soft-saturating objectives, multiplicative surface exclusion and no artificial 100-point ties', () => {
  // Soft target score: 85 at target, monotonic, strictly below 100
  assert.ok(Math.abs(softTargetScore(1) - 85) < 0.05);
  assert.ok(softTargetScore(2) > softTargetScore(1.5) && softTargetScore(1.5) > softTargetScore(1));
  assert.ok(softTargetScore(10) < 100);

  // Surface exclusion acts on passage: same chemistry upgrade removes the same FRACTION of passage
  const feed = FEED_PROFILES.textile;
  const neutral = { surfaceHydrophilicityDeg: 65, zetaPotentialMv: -15 };
  const boosted = { surfaceHydrophilicityDeg: 30, zetaPotentialMv: -50 };
  const passage = (g: MembraneGenome) => 100 - computeStreamRejectionPct(g, feed);
  const loose = { ...BASE_GENOME, poreDiameterNm: 90 };
  const tight = { ...BASE_GENOME, poreDiameterNm: 45 };
  const ratioLoose = passage({ ...loose, ...boosted }) / passage({ ...loose, ...neutral });
  const ratioTight = passage({ ...tight, ...boosted }) / passage({ ...tight, ...neutral });
  assert.ok(ratioLoose < 1 && ratioTight < 1);
  assert.ok(Math.abs(ratioLoose - ratioTight) < 0.02, `passage factor must be pore-independent (${ratioLoose} vs ${ratioTight})`);
  assert.ok(computeStreamRejectionPct({ ...BASE_GENOME, poreDiameterNm: 12, ...boosted }, feed) <= REJECTION_CEILING_PCT);

  // Evolved population: fitness stays below 100 and distinct designs do not tie at the ceiling
  let { population, nextSeed } = initializePopulation(24, feed, DEFAULT_WEIGHTS, 4242);
  for (let gen = 2; gen <= 15; gen++) {
    const evolved = evolveOneGeneration(population, gen, feed, DEFAULT_WEIGHTS, 0.25, nextSeed);
    population = evolved.population;
    nextSeed = evolved.nextSeed;
  }
  assert.ok(population.every((c) => c.lowFi.fitness < 100));
  assert.ok(population.filter((c) => c.lowFi.fitness >= 99.9).length <= 1);
});

test('NSGA-II (mu + lambda) survival: size, uniqueness, CFD carry-over, monotone champion and weight-steered cost trade-off', () => {
  const feed = FEED_PROFILES.municipal_mbr;
  let { population, nextSeed } = initializePopulation(24, feed, DEFAULT_WEIGHTS, 5151);
  // Attach a fake CFD marker to a parent: if it survives, the result must be carried over
  const cfdHolderId = population[0].genome.id;
  population = population.map((c, i) => (i === 0 ? { ...c, cfd: { marker: true } as never } : c));

  let bestSoFar = population[0].lowFi.fitness;
  let stagnation = 0;
  for (let gen = 2; gen <= 14; gen++) {
    const evolved = evolveOneGeneration(population, gen, feed, DEFAULT_WEIGHTS, 0.25, nextSeed, {
      prevStagnationCount: stagnation,
    });
    population = evolved.population;
    nextSeed = evolved.nextSeed;
    stagnation = evolved.summary.agentDiagnostics?.stagnationCount ?? 0;
    assert.equal(population.length, 24);
    const keys = new Set(population.map((c) => JSON.stringify({ ...c.genome, id: '', generation: 0, seed: 0 })));
    assert.equal(keys.size, 24, `gen ${gen}: survivors must be unique genomes`);
    assert.ok(population[0].lowFi.fitness >= bestSoFar - 1e-9, `gen ${gen}: champion fitness must not regress`);
    bestSoFar = population[0].lowFi.fitness;
    const holder = population.find((c) => c.genome.id === cfdHolderId);
    if (holder) assert.ok(holder.cfd, 'surviving parent must keep its CFD result');
  }

  // Direct environmental selection on a merged pool truncates to mu and keeps the preference elite
  const merged = [...population, ...initializePopulation(24, feed, DEFAULT_WEIGHTS, 99).population];
  const survivors = environmentalSelection(merged, 24);
  assert.equal(survivors.length, 24);
  const bestMergedFeasible = Math.max(...merged.filter((c) => c.lowFi.feasible).map((c) => c.lowFi.fitness));
  assert.equal(survivors[0].lowFi.fitness, bestMergedFeasible);

  // Raising the efficiency weight must steer the champion to a lower CAPEX intensity ($/m2 per LMH)
  const runChampion = (weights: OptimizationWeights) => {
    let st = initializePopulation(32, feed, weights, 202604);
    let pop = st.population;
    let seed = st.nextSeed;
    for (let gen = 2; gen <= 30; gen++) {
      const ev = evolveOneGeneration(pop, gen, feed, weights, 0.25, seed);
      pop = ev.population;
      seed = ev.nextSeed;
    }
    return pop[0].lowFi;
  };
  const perfChamp = runChampion(DEFAULT_WEIGHTS);
  const costChamp = runChampion({ flux: 0.2, rejection: 0.25, antiFouling: 0.1, efficiency: 0.45 });
  const intensity = (l: typeof perfChamp) => l.moduleCostUsdM2 / l.flux24hLmh;
  assert.ok(
    intensity(costChamp) < intensity(perfChamp),
    `efficiency-weighted champion must be cheaper per unit flux (${intensity(costChamp).toFixed(3)} < ${intensity(perfChamp).toFixed(3)})`
  );
});

test('11-material catalogue: complete physical specs, temperature gate, user cost overrides and GA material subsets', () => {
  // 1. Catalogue completeness & sanity (7 polymers + 4 ceramics)
  assert.equal(ALL_MATERIALS.length, 11);
  assert.equal(ALL_MATERIALS.filter((m) => isCeramicMaterial(m)).length, 4);
  for (const m of ALL_MATERIALS) {
    const spec = MATERIAL_SPECS[m];
    assert.equal(spec.id, m);
    for (const key of ['tensileStrengthMPa', 'costPerM2Usd', 'maxTmpBar', 'maxOperatingTempC', 'moduleAreaM2', 'baseLifeYears', 'chlorineBudgetPpmHr', 'cyclicEnduranceDays', 'elasticModulusMPa', 'flexuralStrengthMPa', 'fractureToughnessMPaSqrtM'] as const) {
      assert.ok(Number.isFinite(spec[key]) && spec[key] > 0, `${m}.${key} must be positive`);
    }
    // Ceramics are stiffer and longer-lived than every polymer
    if (spec.family === 'ceramic') {
      assert.ok(spec.elasticModulusMPa > 100_000 && spec.baseLifeYears >= 10);
    } else {
      assert.ok(spec.elasticModulusMPa < 5_000 && spec.baseLifeYears < 10);
    }
  }

  // 2. Max operating temperature gate: CA (35 °C) is infeasible on a 50 °C lab feed, PES is not
  const hotFeed = sanitizeCustomFeed({ temperatureC: 50 });
  const ca = evaluateLowFidelity({ ...BASE_GENOME, material: 'CA' }, hotFeed, DEFAULT_WEIGHTS);
  const pesHot = evaluateLowFidelity({ ...BASE_GENOME, material: 'PES' }, hotFeed, DEFAULT_WEIGHTS);
  assert.equal(ca.feasible, false);
  assert.match(ca.failureReason ?? '', /temperature/);
  assert.equal(pesHot.feasible, true);

  // 3. User cost overrides flow into module cost, lifecycle $/m³ and fitness; reset restores defaults
  const feed = FEED_PROFILES.textile;
  const genome: MembraneGenome = { ...BASE_GENOME, material: 'Ceramic_SiC', taperRatio: 0.85 };
  const base = evaluateLowFidelity(genome, feed, DEFAULT_WEIGHTS);
  try {
    setMaterialCostOverrides({ Ceramic_SiC: 1500, PES: Number.NaN as number });
    assert.equal(getMaterialCostUsdM2('Ceramic_SiC'), 1500);
    assert.equal(getMaterialCostUsdM2('PES'), MATERIAL_SPECS.PES.costPerM2Usd, 'invalid override ignored');
    const pricey = evaluateLowFidelity(genome, feed, DEFAULT_WEIGHTS);
    assert.ok(pricey.moduleCostUsdM2 > base.moduleCostUsdM2 * 2.5);
    assert.ok(candidateMembraneCostPerM3(genome, pricey) > candidateMembraneCostPerM3(genome, base) * 2.5);
    assert.ok(pricey.fitness < base.fitness);
  } finally {
    setMaterialCostOverrides({});
  }
  assert.equal(evaluateLowFidelity(genome, feed, DEFAULT_WEIGHTS).moduleCostUsdM2, base.moduleCostUsdM2);

  // 4. GA respects an allowed-material subset, even when parents contain excluded materials
  const polymers = ALL_MATERIALS.filter((m) => !isCeramicMaterial(m));
  const init = initializePopulation(24, feed, DEFAULT_WEIGHTS, 3131, polymers);
  assert.ok(init.population.every((c) => !isCeramicMaterial(c.genome.material)));
  assert.equal(new Set(init.population.map((c) => c.genome.material)).size, polymers.length);
  const mixed = initializePopulation(24, feed, DEFAULT_WEIGHTS, 3131);
  let pop = mixed.population;
  let seed = mixed.nextSeed;
  for (let gen = 2; gen <= 6; gen++) {
    const ev = evolveOneGeneration(pop, gen, feed, DEFAULT_WEIGHTS, 0.3, seed, { allowedMaterials: ['PES', 'PVDF'] });
    pop = ev.population;
    seed = ev.nextSeed;
    assert.ok(pop.every((c) => c.genome.material === 'PES' || c.genome.material === 'PVDF'), `gen ${gen}: only allowed materials survive`);
  }

  // 5. Material niche preservation keeps every allowed material represented after a long run
  let full = initializePopulation(32, feed, DEFAULT_WEIGHTS, 202604);
  let fpop = full.population;
  let fseed = full.nextSeed;
  for (let gen = 2; gen <= 30; gen++) {
    const ev = evolveOneGeneration(fpop, gen, feed, DEFAULT_WEIGHTS, 0.25, fseed);
    fpop = ev.population;
    fseed = ev.nextSeed;
  }
  assert.equal(new Set(fpop.map((c) => c.genome.material)).size, ALL_MATERIALS.length);
});

test('Project session round-trips material costs & GA material set and rejects unknown materials', () => {
  const feed = FEED_PROFILES.textile;
  const init = initializePopulation(16, feed, DEFAULT_WEIGHTS, 4040, ['PES', 'Ceramic_TiO2']);
  const json = serializeProjectSession({
    feedId: 'textile',
    customFeed: FEED_PROFILES.custom,
    weights: DEFAULT_WEIGHTS,
    populationSize: 16,
    mutationRate: 0.25,
    autoCfdEvery: 3,
    generation: 1,
    nextSeed: init.nextSeed,
    selectedId: init.population[0].genome.id,
    amrEnabled: true,
    amrSensitivity: 'balanced',
    collisionScheme: 'TRT',
    population: init.population,
    history: [init.summary],
    materialCostOverrides: { Ceramic_TiO2: 700, PES: -5 },
    allowedMaterials: ['PES', 'Ceramic_TiO2'],
  });
  const restored = parseProjectSession(json);
  assert.ok(restored);
  assert.equal(restored.materialCostOverrides?.Ceramic_TiO2, 700);
  assert.equal(restored.materialCostOverrides?.PES, 1, 'out-of-range cost is clamped to the lower bound');
  assert.deepEqual(restored.allowedMaterials, ['PES', 'Ceramic_TiO2']);

  // Older files without the new fields still load with defaults
  const legacy = JSON.parse(json);
  delete legacy.materialCostOverrides;
  delete legacy.allowedMaterials;
  const restoredLegacy = parseProjectSession(JSON.stringify(legacy));
  assert.ok(restoredLegacy);
  assert.deepEqual(restoredLegacy.materialCostOverrides, {});
  assert.equal(restoredLegacy.allowedMaterials?.length, ALL_MATERIALS.length);

  // A file referencing a material unknown to this build is rejected instead of crashing lookups
  const bogus = JSON.parse(json);
  bogus.population[1].genome.material = 'Graphene_Unobtainium';
  assert.equal(parseProjectSession(JSON.stringify(bogus)), null);
});

