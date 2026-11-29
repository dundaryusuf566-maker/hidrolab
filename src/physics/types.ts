export type PolymerMaterial =
  | 'PVDF'
  | 'PES'
  | 'PSf'
  | 'PAN'
  | 'CA'
  | 'PP'
  | 'PTFE'
  | 'Ceramic_Al2O3'
  | 'Ceramic_TiO2'
  | 'Ceramic_ZrO2'
  | 'Ceramic_SiC';

export type MaterialFamily = 'polymer' | 'ceramic';

/** Per-material default cost overrides ($/m²) entered by the user. */
export type MaterialCostOverrides = Partial<Record<PolymerMaterial, number>>;

export type FeedScenarioId =
  | 'textile'
  | 'oily'
  | 'municipal_mbr'
  | 'pharma'
  | 'heavy_metal'
  | 'custom';

export type CfdFieldMode = 'velocity' | 'pressure' | 'vorticity';

export type AmrSensitivity = 'low' | 'balanced' | 'high';

export type CollisionScheme = 'TRT' | 'BGK';

export interface ResidualPoint {
  iter: number;
  residual: number;
  massErrorPct: number;
}

export interface IndustrialCfdAudit {
  collisionScheme: CollisionScheme;
  magicLambda: number; // 3/16 = 0.1875 for TRT wall-accurate bounce-back
  omegaPlus: number;
  omegaMinus: number;
  massInletFlux: number;
  massOutletFlux: number;
  continuityErrorPct: number;
  reynoldsPore: number;
  pecletNumber: number;
  machMax: number;
  incompressibleValid: boolean;
  darcyPermeabilityM2: number;
  wallShearMinPa: number;
  wallShearMeanPa: number;
  wallShearMaxPa: number;
  residualHistory: ResidualPoint[];
}

export interface AmrMetrics {
  enabled: boolean;
  sensitivity: AmrSensitivity;
  refinementRatio: number; // 2x spatial & temporal
  tauCoarse: number;
  tauFine: number;
  totalBlocks: number;
  activeBlocks: number;
  refinedAreaPct: number;
  coarseCells: number;
  fineCellsActive: number;
  uniformFineCellsEquivalent: number;
  computeSavingPct: number; // % FLOPs saved vs uniform 2x fine grid
  speedupFactor: number; // e.g. 2.8x faster than uniform 2x fine grid
  lastSolveMs: number;
  throatMaxVelocityFineMmS: number;
}

export interface MaterialSpec {
  id: PolymerMaterial;
  label: string;
  shortLabel: string;
  tensileStrengthMPa: number;
  baseContactAngleDeg: number;
  costPerM2Usd: number;
  maxTmpBar: number;
  cipResistance: string;
  foulingFactor: number; // <1 means better fouling resistance
  family: MaterialFamily;
  /** Max continuous feed temperature of a commercial element (°C); above it the design is infeasible. */
  maxOperatingTempC: number;
  /** Typical log-normal pore-size dispersion achievable by the fabrication route. */
  baseSigma: number;
  /** Membrane area per industrial module used for plant sizing (m²). */
  moduleAreaM2: number;
  /** Material-class service-life heuristic (years) used when no fatigue lifetime is supplied. */
  baseLifeYears: number;
  /** Oxidative CIP tolerance budget (ppm·h NaOCl). */
  chlorineBudgetPpmHr: number;
  /** Cyclic hydraulic fatigue endurance (days, Basquin S-N). */
  cyclicEnduranceDays: number;
  foulingResistanceBonus: number;
  /** Bulk (polymer) or dense (ceramic) Young's modulus (MPa). */
  elasticModulusMPa: number;
  /** Dense flexural strength (MPa); used by the ceramic Rice-Duckworth model. */
  flexuralStrengthMPa: number;
  fractureToughnessMPaSqrtM: number;
  maxProcessTempC: number;
  fabricationRoute: string;
  /** Where the default cost comes from / what it assumes. Defaults are indicative and user-editable. */
  costNote: string;
}

export interface FeedProfile {
  id: FeedScenarioId;
  name: string;
  shortName: string;
  description: string;
  viscosityMPaS: number; // dynamic viscosity in mPa·s (cP)
  temperatureC: number;
  operatingTmpBar: number;
  tssMgL: number; // Total Suspended Solids mg/L
  codMgL: number; // Chemical Oxygen Demand mg/L
  dissolvedHeavyMetalsMgL: number; // Soluble Cr/Ni/Zn/Pb ions (mg/L)
  tdsMgL: number; // Total Dissolved Solids (mg/L)
  particleMeanNm: number; // Log-normal geometric mean particle diameter (nm)
  particleSigmaLog: number; // Log-normal std dev
  foulingAffinity: number; // 0.6 (mild) to 1.6 (severe oily emulsion)
  targetRejectionPct: number;
  targetFluxLmh: number;
}

export interface MembraneGenome {
  id: string;
  generation: number;
  poreDiameterNm: number; // 12 - 120 nm (mean flow pore nominal d_p)
  porosity: number; // 0.18 - 0.72
  thicknessUm: number; // 25 - 180 µm (total asymmetric membrane thickness)
  skinThicknessUm: number; // 0.4 - 4.0 µm (Loeb-Sourirajan selective active skin thickness)
  tortuosity: number; // 1.05 - 2.60
  taperRatio: number; // 0.65 - 1.75 (<1 = surface-sieving expanding; >1 = converging funnel)
  poreSizeSigma: number; // 0.08 - 0.34 (ASTM F316 log-normal pore-size dispersion)
  surfaceHydrophilicityDeg: number; // 22 - 92 deg water contact angle
  zetaPotentialMv: number; // -55 to -5 mV (negative electrostatic antifouling charge)
  material: PolymerMaterial;
  seed: number;
}

export type IndustrialStandardGrade = 'ISO_ASTM_A' | 'COMMERCIAL_B' | 'RD_PROTOTYPE';

export interface IndustrialStandardGate {
  id: string;
  code: string;
  label: string;
  measured: string;
  requirement: string;
  passed: boolean;
}

export interface IndustrialPoreStandardAudit {
  grade: IndustrialStandardGrade;
  passedCount: number;
  totalGates: number;
  meanFlowPoreNm: number; // ASTM F316 d_50
  maxPoreBubblePointNm: number; // ASTM F316 d_max (97.5th percentile)
  poreUniformityRatio: number; // d_max / d_50 (Class-A <= 1.65)
  bubblePointPressureBar: number; // ASTM F316 Young-Laplace IPA porometry pressure
  mwcoKda: number; // Molecular Weight Cut-Off (kDa)
  lrv100Nm: number; // EPA LT2ESWTR / ASTM F838 Log Removal Value on 100 nm colloids
  backwashRatingBar: number; // ASTM F2251 reverse hydraulic pressure rating
  gates: IndustrialStandardGate[];
}

export interface OptimizationWeights {
  flux: number; // 0 - 1
  rejection: number; // 0 - 1
  antiFouling: number; // 0 - 1
  efficiency: number; // 0 - 1 (energy + cost)
}

export interface LowFidelityResult {
  cleanFluxLmh: number;
  operatingFluxLmh: number;
  flux24hLmh: number;
  permeabilityLmhBar: number;
  rejectionPct: number;
  foulingRetentionPct: number; // J_24h / J_0 * 100
  backwashRecoveryPct: number; // % permeability recovered after hydraulic backwash (surface-sieving advantage)
  internalPluggingRiskPct: number; // % irreversible internal pore entrapment risk
  poreArchitectureClass: 'surface_sieving' | 'balanced' | 'deep_tortuous';
  mechanicalSafetyFactor: number;
  specificEnergyKwhM3: number;
  moduleCostUsdM2: number;
  /**
   * Lifecycle membrane replacement cost per m³ of permeate ($/m³): module cost amortized over the
   * material's service life at the sustained 24 h flux. Optional for sessions saved before it existed.
   */
  membraneCostPerM3Usd?: number;
  criticalFluxLmh: number;
  industrialAudit: IndustrialPoreStandardAudit;
  fitness: number; // 0 - 100 composite industrial objective
  feasible: boolean;
  failureReason: string | null;
}

export interface CfdParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  diameterNm: number;
  status: 'flowing' | 'rejected' | 'fouled' | 'permeated';
  foulZone?: 'surface' | 'internal';
}

export interface FoulingAccumulationPoint {
  iter: number;
  elapsedMin: number;
  totalAccumulatedParticles: number;
  surfaceCakeParticles: number;
  internalPluggedParticles: number;
  rejectedParticles: number;
  accumulatedMassMgM2: number;
  cloggingRatioPct: number;
  permeabilityLossPct: number;
}

export interface CfdValidationResult {
  iterations: number;
  converged: boolean;
  residual: number;
  cfdFluxLmh: number;
  cfdRejectionPct: number;
  maxVelocityMmS: number;
  meanPoreVelocityMmS: number;
  pressureDropBar: number;
  wallShearMeanPa: number;
  effectivePorosity: number;
  particlesTotal: number;
  particlesRejected: number;
  particlesFouled: number;
  particlesPermeated: number;
  surfaceFouledCount: number;
  internalFouledCount: number;
  poreCloggingPct: number;
  accumulatedMassMgM2: number;
  fluxDeltaPct: number; // (CFD - LowFi) / LowFi * 100
  rejectionDeltaPct: number; // CFD - LowFi
  status: 'validated' | 'warning' | 'diverged';
  axialPressureProfile: number[]; // normalized pressure along x
  foulingHistory: FoulingAccumulationPoint[];
  amr: AmrMetrics;
  industrialAudit: IndustrialCfdAudit;
}

export interface CfdAgentFeedback {
  fluxDeltaPct: number;
  poreCloggingPct: number;
  surfaceFouledCount: number;
  internalFouledCount: number;
  cfdRejectionPct: number;
}

export interface AgentDiagnostics {
  algorithmLabel: string;
  diversityPct: number;
  hypervolumeScore: number;
  stagnationCount: number;
  adaptiveSigma: number;
  memeticGain: number;
  memeticAcceptedMoves: number;
  paretoFrontSize: number;
  classACount: number;
  cfdGuidedActive: boolean;
  strategyNote: string;
}

export interface EvaluatedCandidate {
  genome: MembraneGenome;
  lowFi: LowFidelityResult;
  cfd?: CfdValidationResult;
  paretoRank: number;
  crowdingDistance?: number;
}

export interface GenerationSummary {
  generation: number;
  bestFitness: number;
  meanFitness: number;
  bestFluxLmh: number;
  bestRejectionPct: number;
  bestCandidateId: string;
  cfdValidatedFitness?: number;
  agentDiagnostics?: AgentDiagnostics;
}

export interface PlantSizingEstimate {
  designFlowM3Day: number;
  requiredAreaM2: number;
  moduleAreaM2: number;
  moduleCount: number;
  skidCount: number;
  pumpPowerKw: number;
  dailyEnergyKwh: number;
  cipIntervalDays: number;
  estimatedCapexUsd: number;
  annualOpexEnergyUsd: number;
}

export type PolishingStageMode = 'bypass' | 'nf' | 'ro';

export type SkidMode = 'filtration' | 'backwash' | 'cip';

export interface PlantSkidState {
  id: string;
  mode: SkidMode;
  modeRemainingMin: number;
  revFouling: number; // reversible surface cake fouling index (0..1.5)
  irrFouling: number; // irreversible internal pore plugging index (0..1.5)
  tmpBar: number;
  fluxLmh: number;
  permeabilityPct: number;
}

export interface PlantTelemetryPoint {
  hour: number;
  avgTmpBar: number;
  netFluxLmh: number;
  permeabilityPct: number;
  effluentCodMgL: number;
  effluentMetalMgL: number;
  powerKw: number;
  event?: 'backwash' | 'cip';
}

export interface PlantTwinConfig {
  designFlowM3Day: number;
  coagulantDoseMgL: number; // 0 - 120 mg/L PAC/FeCl3
  polishingStage: PolishingStageMode;
  shockLoadFactor: number; // 1.0 normal, 1.5 peak, 2.2 heavy shock
  backwashIntervalHours: number; // e.g. 2 - 8 h
}

export interface PlantTwinState {
  simHours: number;
  skids: PlantSkidState[];
  totalModules: number;
  totalAreaM2: number;
  currentFlowM3Day: number;
  netRecoveryPct: number;
  avgTmpBar: number;
  avgFluxLmh: number;
  avgPermeabilityPct: number;
  totalPowerKw: number;
  specificEnergyKwhM3: number;
  dailyChemicalCostUsd: number;
  dailyEnergyCostUsd: number;
  inletTssMgL: number;
  inletCodMgL: number;
  inletMetalMgL: number;
  inletTdsMgL: number;
  ufEffluentTssMgL: number;
  ufEffluentCodMgL: number;
  ufEffluentMetalMgL: number;
  finalTssMgL: number;
  finalCodMgL: number;
  finalMetalMgL: number;
  finalTdsMgL: number;
  dischargeCompliant: boolean;
  reuseCompliant: boolean;
  backwashCount: number;
  cipCount: number;
  activeAlarms: string[];
  history: PlantTelemetryPoint[];
}

export interface PlantEconomicsInputs {
  electricityTariffUsdKwh: number; // e.g. 0.11 $/kWh
  waterValueUsdM3: number; // fresh intake + sewer avoidance $/m3
  horizonYears: 5 | 10 | 15;
  discountRatePct: number; // WACC % (e.g. 8)
  energyEscalationPct: number; // annual electricity escalation % (e.g. 3)
  /**
   * Optional fatigue-derived UF membrane service life (years). When provided (e.g. from
   * computePoreFatigueAnalysis), CapEx/OpEx, NPV and payback use the same lifetime as the
   * Pore Fatigue card and Financial Projection, instead of the material-class heuristic.
   */
  membraneLifetimeYearsOverride?: number;
}

export interface PlantCapexBreakdown {
  ufMembraneUsd: number;
  skidsPumpsPipingUsd: number;
  pretreatmentUsd: number;
  polishingStageUsd: number;
  scadaInstrumentationUsd: number;
  totalCapexUsd: number;
}

export interface PlantOpexBreakdown {
  energyUsdYr: number;
  chemicalUsdYr: number;
  membraneReplacementUsdYr: number;
  maintenanceLaborUsdYr: number;
  sludgeDisposalUsdYr: number;
  totalAnnualOpexUsdYr: number;
}

export interface PlantCashFlowYear {
  year: number;
  annualEnergyUsd: number;
  annualOpexUsd: number;
  annualBenefitUsd: number;
  cumulativeEnergyUsd: number;
  cumulativeOpexUsd: number;
  cumulativeNetCashFlowUsd: number;
}

export interface PlantEconomicsReport {
  requiredUfAreaM2: number;
  ufModuleAreaM2: number;
  ufModuleCount: number;
  ufSkidCount: number;
  polishingElementCount: number;
  totalModuleCount: number;
  membraneLifetimeYears: number;
  annualNetWaterM3: number;
  annualEnergyKwh: number;
  unitCapexPerM3Day: number;
  unitTreatmentCostUsdM3: number;
  levelizedWaterCostUsdM3: number;
  annualGrossBenefitUsdYr: number;
  annualNetCashFlowUsdYr: number;
  simplePaybackYears: number | null;
  breakEvenYear: number | null;
  roiHorizonPct: number;
  npvUsd: number;
  capex: PlantCapexBreakdown;
  opex: PlantOpexBreakdown;
  yearlyProjection: PlantCashFlowYear[];
}

export interface CapacityScalingPoint {
  capacityM3Day: number;
  totalCapexUsd: number;
  linearBaselineCapexUsd: number;
  totalAnnualOpexUsdYr: number;
  linearBaselineOpexUsdYr: number;
  unitCapexPerM3Day: number;
  unitOpexUsdM3: number;
  levelizedWaterCostUsdM3: number;
  ufModuleCount: number;
  ufSkidCount: number;
  simplePaybackYears: number | null;
}

export interface CapacityScalingCurve {
  minCapacityM3Day: number;
  maxCapacityM3Day: number;
  points: CapacityScalingPoint[];
  activePoint: CapacityScalingPoint;
  capexScaleExponent: number; // Empirical power-law alpha in C ~ Q^alpha (< 1 = economy of scale)
  opexScaleExponent: number;
  capexScaleSavingsPct: number; // % savings at active capacity vs naive linear scale-up from 500 m3/day
  opexScaleSavingsPct: number;
}

export type PoreFatigueMechanism = 'irreversible_fouling' | 'chemical_cip' | 'cyclic_hydraulic';

export type PoreFatigueRating = 'optimal' | 'moderate' | 'accelerated' | 'critical';

export interface PoreFatigueCurvePoint {
  day: number;
  residualIntegrityPct: number; // 100% at day 0 -> 35% at end-of-life (EOL)
  cumulativeOcclusionPct: number; // irreversible internal pore blockage %
  cumulativeDamagePct: number; // Palmgren-Miner cumulative fatigue damage (0..100%)
}

export interface PoreFatigueLoadScenario {
  shockFactor: number;
  label: string;
  tssMgL: number;
  codMgL: number;
  expectedDays: number;
  expectedYears: number;
  cipIntervalDays: number;
}

export interface PoreFatigueAnalysis {
  expectedLifetimeDays: number;
  expectedLifetimeYears: number;
  typicalLoadLifetimeDays: number; // Reference life at 1.0x nominal wastewater load
  lifetimeDeltaVsTypicalPct: number; // % difference vs 1.0x baseline
  rating: PoreFatigueRating;
  dominantMechanism: PoreFatigueMechanism;
  foulingSharePct: number;
  chemicalSharePct: number;
  mechanicalSharePct: number;
  foulingLimitDays: number;
  chemicalLimitDays: number;
  mechanicalLimitDays: number;
  effectiveCipIntervalDays: number;
  cumulativeCipCyclesToEol: number;
  cumulativeBackwashCyclesToEol: number;
  chlorineExposurePpmHrYr: number;
  materialChlorineBudgetPpmHr: number;
  dailyPollutionLoadKgM2: number; // Specific TSS+colloidal COD load per m2 of UF area per day
  cyclicStressRatioPct: number; // Hydraulic TMP + backwash stress as % of material allowable envelope
  eolIntegrityThresholdPct: number; // 35% residual integrity / permeability EOL criterion
  loadScenarios: PoreFatigueLoadScenario[];
  degradationCurve: PoreFatigueCurvePoint[];
  engineeringInsight: string;
}


