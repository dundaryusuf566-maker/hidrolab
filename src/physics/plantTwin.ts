import { clamp, computePlantSizing, MATERIAL_SPECS } from './lowFidelity';
import type {
  CapacityScalingCurve,
  CapacityScalingPoint,
  CfdValidationResult,
  FeedProfile,
  LowFidelityResult,
  MembraneGenome,
  PlantCashFlowYear,
  PlantEconomicsInputs,
  PlantEconomicsReport,
  PlantSkidState,
  PlantTelemetryPoint,
  PlantTwinConfig,
  PlantTwinState,
  PoreFatigueAnalysis,
  PoreFatigueCurvePoint,
  PoreFatigueLoadScenario,
  PoreFatigueMechanism,
  PoreFatigueRating,
} from './types';

export const DEFAULT_PLANT_CONFIG: PlantTwinConfig = {
  designFlowM3Day: 2500,
  coagulantDoseMgL: 45,
  polishingStage: 'nf',
  shockLoadFactor: 1.0,
  backwashIntervalHours: 4,
};

/**
 * Computes coagulation / chemical precipitation efficiency (PAC / FeCl3) for colloidal agglomeration
 * and dissolved heavy-metal hydroxide precipitation ahead of the UF membrane skids.
 */
export function computeCoagulationEffect(doseMgL: number): {
  flocFoulingReduction: number; // multiplier < 1 lowers UF fouling
  metalPrecipPct: number; // % of dissolved heavy metals precipitated into filterable flocs
  codCoagBonusPct: number; // % extra colloidal COD captured by UF after flocculation
} {
  const d = clamp(doseMgL, 0, 120);
  // Optimal PAC/FeCl3 coagulation band sits around 45-75 mg/L; overdosing marginally degrades fouling
  const optimalFactor = 1 - Math.exp(-d / 28);
  const overdosePenalty = d > 85 ? (d - 85) * 0.004 : 0;
  const flocFoulingReduction = clamp(1 - 0.34 * optimalFactor + overdosePenalty, 0.64, 1.05);
  const metalPrecipPct = clamp(82 * (1 - Math.exp(-d / 32)), 0, 84);
  const codCoagBonusPct = clamp(18 * optimalFactor, 0, 18);
  return { flocFoulingReduction, metalPrecipPct, codCoagBonusPct };
}

/**
 * Evaluates full steady/transient plant mass balance, VFD pump hydraulics, skid fouling,
 * NF/RO ionic polishing, OPEX, and regulatory discharge/reuse compliance.
 */
function computePlantSnapshot(
  simHours: number,
  skids: PlantSkidState[],
  backwashCount: number,
  cipCount: number,
  history: PlantTelemetryPoint[],
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  config: PlantTwinConfig,
  cfdResult?: CfdValidationResult | null
): PlantTwinState {
  const mat = MATERIAL_SPECS[genome.material];
  const sizing = computePlantSizing(genome, lowFi, feed, config.designFlowM3Day);
  const skidCount = skids.length;
  const totalAreaM2 = sizing.requiredAreaM2;
  const areaPerSkid = totalAreaM2 / Math.max(skidCount, 1);

  const activeSkids = skids.filter((s) => s.mode === 'filtration');
  const onlineCount = Math.max(activeSkids.length, 1);
  const targetFlowLh = (config.designFlowM3Day * 1000) / 24;
  // Remaining online skids pick up load when 1 skid is in backwash or CIP (capped at 1.35x nominal)
  const perOnlineSkidLh = targetFlowLh / onlineCount;
  const targetSkidFluxLmh = clamp(perOnlineSkidLh / Math.max(areaPerSkid, 1), 5, lowFi.cleanFluxLmh * 1.15);

  const basePerm = Math.max(lowFi.permeabilityLmhBar, 5);
  let sumTmp = 0;
  let sumFlux = 0;
  let sumPermPct = 0;
  let totalDeliveredLh = 0;

  const updatedSkids: PlantSkidState[] = skids.map((skid) => {
    const totalResistance = 1 + skid.revFouling + skid.irrFouling;
    const permPct = clamp((1 / totalResistance) * 100, 18, 100);

    if (skid.mode === 'filtration') {
      // VFD pump boosts TMP to hold flux as fouling resistance grows, capped at material max TMP
      const requiredTmp = (targetSkidFluxLmh / basePerm) * totalResistance;
      const actualTmp = clamp(requiredTmp, 0.35, mat.maxTmpBar);
      const actualFlux = (actualTmp * basePerm) / totalResistance;
      totalDeliveredLh += actualFlux * areaPerSkid;
      sumTmp += actualTmp;
      sumFlux += actualFlux;
      sumPermPct += permPct;
      return {
        ...skid,
        tmpBar: Number(actualTmp.toFixed(2)),
        fluxLmh: Number(actualFlux.toFixed(1)),
        permeabilityPct: Number(permPct.toFixed(1)),
      };
    }

    // Backwash or CIP skid runs low-pressure flush/recirculation, no net permeate delivery
    const flushTmp = skid.mode === 'backwash' ? 1.4 : 0.8;
    sumPermPct += permPct;
    return {
      ...skid,
      tmpBar: flushTmp,
      fluxLmh: 0,
      permeabilityPct: Number(permPct.toFixed(1)),
    };
  });

  const avgTmpBar = activeSkids.length > 0 ? sumTmp / activeSkids.length : feed.operatingTmpBar;
  const avgFluxLmh = activeSkids.length > 0 ? sumFlux / activeSkids.length : 0;
  const avgPermeabilityPct = sumPermPct / Math.max(skidCount, 1);

  // Coagulation & shock load inlet chemistry
  const shock = clamp(config.shockLoadFactor, 0.6, 2.5);
  const inletTssMgL = feed.tssMgL * shock;
  const inletCodMgL = feed.codMgL * shock;
  const inletMetalMgL = feed.dissolvedHeavyMetalsMgL * shock;
  const inletTdsMgL = feed.tdsMgL * (0.85 + 0.15 * shock);

  const coag = computeCoagulationEffect(config.coagulantDoseMgL);
  const ufBaseRej = (cfdResult?.cfdRejectionPct ?? lowFi.rejectionPct) / 100;
  // TSS removal by UF is near-complete (>99.3% on intact UF pores)
  const ufTssRej = clamp(0.96 + ufBaseRej * 0.039, 0.94, 0.999);
  const ufEffluentTssMgL = inletTssMgL * (1 - ufTssRej);

  // COD has both colloidal/suspended fraction (~72% removable by coag+UF) and soluble small-organic fraction
  const ufCodRej = clamp(ufBaseRej * 0.68 + (coag.codCoagBonusPct / 100), 0.35, 0.88);
  const ufEffluentCodMgL = inletCodMgL * (1 - ufCodRej);

  // Dissolved heavy metals pass through bare UF unless precipitated into flocs via coagulation!
  const ufMetalRej = (coag.metalPrecipPct / 100) * ufTssRej;
  const ufEffluentMetalMgL = inletMetalMgL * (1 - ufMetalRej);

  // Stage 4: Optional NF (8 bar, Donnan multivalent exclusion) or RO (18 bar, full desalination)
  let polishRecovery = 1.0;
  let polishBar = 0;
  let finalTssMgL = ufEffluentTssMgL;
  let finalCodMgL = ufEffluentCodMgL;
  let finalMetalMgL = ufEffluentMetalMgL;
  let finalTdsMgL = inletTdsMgL;

  if (config.polishingStage === 'nf') {
    polishRecovery = 0.86;
    polishBar = 8.2;
    finalTssMgL = ufEffluentTssMgL * 0.1;
    finalCodMgL = ufEffluentCodMgL * 0.16; // 84% soluble COD cut
    finalMetalMgL = ufEffluentMetalMgL * 0.06; // 94% multivalent heavy metal Donnan rejection
    finalTdsMgL = inletTdsMgL * 0.42; // 58% monovalent/divalent salt cut
  } else if (config.polishingStage === 'ro') {
    polishRecovery = 0.78;
    polishBar = 18.5;
    finalTssMgL = ufEffluentTssMgL * 0.02;
    finalCodMgL = ufEffluentCodMgL * 0.04; // 96% dissolved organic cut
    finalMetalMgL = ufEffluentMetalMgL * 0.006; // 99.4% multivalent ionic heavy metal cut (BWRO)
    finalTdsMgL = inletTdsMgL * 0.03; // 97% TDS desalination
  }

  // UF loses ~4.5% feed water to backwash flush; NF/RO rejects concentrate brine
  const ufRecovery = 0.955;
  const netRecoveryPct = ufRecovery * polishRecovery * 100;
  const ufFlowM3Day = (totalDeliveredLh * 24) / 1000;
  const currentFlowM3Day = ufFlowM3Day * polishRecovery;

  // Live Plant Energy & OPEX
  const pumpEta = 0.74;
  const ufHydraulicKwhM3 = (avgTmpBar * 1e5) / (3.6e6 * pumpEta);
  const crossflowKwhM3 = (15.0 / Math.max(avgFluxLmh, 12)) * (0.65 + 0.35 * feed.foulingAffinity);
  const polishKwhM3 =
    polishBar > 0 ? ((polishBar * 1e5) / (3.6e6 * 0.78)) / Math.max(polishRecovery, 0.5) : 0;
  const coagMixKwhM3 = config.coagulantDoseMgL > 0 ? 0.025 : 0;
  const specificEnergyKwhM3 = clamp(
    ufHydraulicKwhM3 + crossflowKwhM3 + polishKwhM3 + coagMixKwhM3,
    0.12,
    4.5
  );
  const totalPowerKw = (Math.max(currentFlowM3Day, 50) * specificEnergyKwhM3) / 24;
  const dailyEnergyCostUsd = totalPowerKw * 24 * 0.11;

  // Chemical OPEX: PAC/FeCl3 ($0.45/kg) + amortized CIP NaOCl/Citric acid
  const dailyCoagKg = (config.designFlowM3Day * config.coagulantDoseMgL) / 1000;
  const dailyChemicalCostUsd = dailyCoagKg * 0.45 + (skidCount * 14) / Math.max(sizing.cipIntervalDays, 3);

  // Turkish SKKY / OSB Industrial Discharge & Process Reuse Compliance
  const dischargeCompliant = finalTssMgL <= 30 && finalCodMgL <= 160 && finalMetalMgL <= 2.0;
  const reuseCompliant =
    finalTssMgL <= 5 && finalCodMgL <= 50 && finalMetalMgL <= 0.25 && finalTdsMgL <= 600;

  const activeAlarms: string[] = [];
  if (avgTmpBar >= mat.maxTmpBar * 0.85) {
    activeAlarms.push(`High TMP Warning (${avgTmpBar.toFixed(2)} bar / Limit ${mat.maxTmpBar.toFixed(1)} bar)`);
  }
  if (avgPermeabilityPct < 55) {
    activeAlarms.push(`Low Membrane Permeability (${avgPermeabilityPct.toFixed(0)}%) — CIP Recommended`);
  }
  if (!dischargeCompliant) {
    if (finalMetalMgL > 2.0) {
      activeAlarms.push(`Heavy Metal Discharge Limit Exceeded (${finalMetalMgL.toFixed(2)} > 2.0 mg/L) — Increase Coagulant or NF/RO`);
    } else if (finalCodMgL > 160) {
      activeAlarms.push(`COD Discharge Limit Exceeded (${finalCodMgL.toFixed(0)} > 160 mg/L) — NF/RO Polishing Recommended`);
    }
  }

  return {
    simHours: Number(simHours.toFixed(1)),
    skids: updatedSkids,
    totalModules: sizing.moduleCount,
    totalAreaM2: sizing.requiredAreaM2,
    currentFlowM3Day: Math.round(currentFlowM3Day),
    netRecoveryPct: Number(netRecoveryPct.toFixed(1)),
    avgTmpBar: Number(avgTmpBar.toFixed(2)),
    avgFluxLmh: Number(avgFluxLmh.toFixed(1)),
    avgPermeabilityPct: Number(avgPermeabilityPct.toFixed(1)),
    totalPowerKw: Number(totalPowerKw.toFixed(1)),
    specificEnergyKwhM3: Number(specificEnergyKwhM3.toFixed(2)),
    dailyChemicalCostUsd: Number(dailyChemicalCostUsd.toFixed(0)),
    dailyEnergyCostUsd: Number(dailyEnergyCostUsd.toFixed(0)),
    inletTssMgL: Number(inletTssMgL.toFixed(0)),
    inletCodMgL: Number(inletCodMgL.toFixed(0)),
    inletMetalMgL: Number(inletMetalMgL.toFixed(1)),
    inletTdsMgL: Number(inletTdsMgL.toFixed(0)),
    ufEffluentTssMgL: Number(ufEffluentTssMgL.toFixed(1)),
    ufEffluentCodMgL: Number(ufEffluentCodMgL.toFixed(0)),
    ufEffluentMetalMgL: Number(ufEffluentMetalMgL.toFixed(2)),
    finalTssMgL: Number(finalTssMgL.toFixed(1)),
    finalCodMgL: Number(finalCodMgL.toFixed(0)),
    finalMetalMgL: Number(finalMetalMgL.toFixed(2)),
    finalTdsMgL: Number(finalTdsMgL.toFixed(0)),
    dischargeCompliant,
    reuseCompliant,
    backwashCount,
    cipCount,
    activeAlarms,
    history,
  };
}

/**
 * Initializes the live Plant Digital Twin from the active lab membrane & feed profile.
 * Simulates an initial 12h warm-up trace so SCADA trend charts are immediately rich and informative.
 */
export function createPlantTwinState(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  config: PlantTwinConfig = DEFAULT_PLANT_CONFIG,
  cfdResult?: CfdValidationResult | null
): PlantTwinState {
  const sizing = computePlantSizing(genome, lowFi, feed, config.designFlowM3Day);
  const displaySkids = clamp(sizing.skidCount, 2, 6);

  const initialSkids: PlantSkidState[] = Array.from({ length: displaySkids }, (_, idx) => ({
    id: `UF-SKID-0${idx + 1}`,
    mode: 'filtration',
    modeRemainingMin: 0,
    // Slightly staggered fouling offsets across parallel skids (real staggered industrial operation)
    revFouling: idx * 0.02,
    irrFouling: idx * 0.008,
    tmpBar: feed.operatingTmpBar,
    fluxLmh: lowFi.flux24hLmh,
    permeabilityPct: 100,
  }));

  let state = computePlantSnapshot(
    0,
    initialSkids,
    0,
    0,
    [],
    genome,
    lowFi,
    feed,
    config,
    cfdResult
  );
  state.history = [
    {
      hour: 0,
      avgTmpBar: state.avgTmpBar,
      netFluxLmh: state.avgFluxLmh,
      permeabilityPct: state.avgPermeabilityPct,
      effluentCodMgL: state.finalCodMgL,
      effluentMetalMgL: state.finalMetalMgL,
      powerKw: state.totalPowerKw,
    },
  ];

  // Warm up 12 simulated plant hours in 1h increments so the SCADA chart shows real dynamics immediately
  for (let h = 0; h < 12; h++) {
    state = stepPlantTwin(state, 1.0, genome, lowFi, feed, config, cfdResult);
  }
  return state;
}

/**
 * Advances the industrial Plant Digital Twin by `dtHours` simulated hours,
 * driving Hermia reversible cake growth, irreversible internal pore plugging,
 * automatic staggered backwash cycles, and automatic/manual CIP recovery.
 */
export function stepPlantTwin(
  prev: PlantTwinState,
  dtHours: number,
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  config: PlantTwinConfig,
  cfdResult?: CfdValidationResult | null
): PlantTwinState {
  const nextHour = prev.simHours + dtHours;
  const dtMin = dtHours * 60;
  const coag = computeCoagulationEffect(config.coagulantDoseMgL);
  const shock = clamp(config.shockLoadFactor, 0.6, 2.5);

  // Hourly fouling accumulation calibrated directly to the membrane's lab-measured physics:
  // - Surface-sieving membranes accumulate mostly reversible cake -> high backwash recovery
  // - Deep-tortuous membranes accumulate fast irreversible internal plugging -> rapid CIP need
  const baseDailyFouling = clamp((100 - lowFi.foulingRetentionPct) / 100, 0.04, 0.72);
  const hourlyBase = (baseDailyFouling / 18) * shock * coag.flocFoulingReduction;
  const irrShare = clamp(lowFi.internalPluggingRiskPct / 135, 0.06, 0.62);
  const revShare = 1 - irrShare;

  // Backwash recovery ratio from our pore-architecture physics model
  const bwEfficiency = clamp(lowFi.backwashRecoveryPct / 100, 0.45, 0.975);

  let backwashCount = prev.backwashCount;
  let cipCount = prev.cipCount;
  let cycleEvent: 'backwash' | 'cip' | undefined;

  const bwInterval = Math.max(config.backwashIntervalHours, 1.5);
  const prevBwBucket = Math.floor(prev.simHours / bwInterval);
  const nextBwBucket = Math.floor(nextHour / bwInterval);
  const autoBackwashDue = nextBwBucket > prevBwBucket;

  // Pick the most fouled skid for staggered automatic backwash so plant never shuts down completely
  let targetBwIdx = -1;
  if (autoBackwashDue) {
    let maxRev = -1;
    prev.skids.forEach((s, idx) => {
      if (s.mode === 'filtration' && s.revFouling > maxRev) {
        maxRev = s.revFouling;
        targetBwIdx = idx;
      }
    });
  }

  const nextSkids: PlantSkidState[] = prev.skids.map((skid, idx) => {
    if (skid.mode === 'backwash') {
      const rem = skid.modeRemainingMin - dtMin;
      if (rem <= 0) {
        // Backwash finishes: clears reversible surface cake proportional to backwashRecoveryPct
        return {
          ...skid,
          mode: 'filtration',
          modeRemainingMin: 0,
          revFouling: skid.revFouling * (1 - bwEfficiency),
        };
      }
      return { ...skid, modeRemainingMin: rem };
    }

    if (skid.mode === 'cip') {
      const rem = skid.modeRemainingMin - dtMin;
      if (rem <= 0) {
        // Chemical CIP dissolves ~95% of irreversible pore plugging + all cake
        return {
          ...skid,
          mode: 'filtration',
          modeRemainingMin: 0,
          revFouling: 0.01,
          irrFouling: skid.irrFouling * 0.06,
        };
      }
      return { ...skid, modeRemainingMin: rem };
    }

    // Normal filtration fouling accumulation
    let nextRev = clamp(skid.revFouling + hourlyBase * revShare * dtHours * 2.1, 0, 1.6);
    let nextIrr = clamp(skid.irrFouling + hourlyBase * irrShare * dtHours * 0.72, 0, 1.8);

    // Automatic CIP trigger if irreversible plugging pushes skid permeability below ~48%
    const permCheck = 1 / (1 + nextRev + nextIrr);
    if (permCheck < 0.48 && !prev.skids.some((s) => s.mode === 'cip')) {
      cipCount += 1;
      cycleEvent = 'cip';
      // Complete quick CIP recovery within step if dtHours >= 1
      if (dtHours >= 1.0) {
        nextRev = 0.01;
        nextIrr = nextIrr * 0.06;
        return { ...skid, revFouling: nextRev, irrFouling: nextIrr };
      }
      return {
        ...skid,
        mode: 'cip',
        modeRemainingMin: 45,
        revFouling: nextRev,
        irrFouling: nextIrr,
      };
    }

    // Automatic staggered hydraulic backwash
    if (idx === targetBwIdx && nextRev > 0.06) {
      backwashCount += 1;
      cycleEvent = cycleEvent ?? 'backwash';
      // A real UF backwash lasts ~2-5 min; within an hourly step it completes and restores reversible cake
      nextRev = nextRev * (1 - bwEfficiency);
      return {
        ...skid,
        revFouling: nextRev,
        irrFouling: nextIrr,
      };
    }

    return {
      ...skid,
      revFouling: nextRev,
      irrFouling: nextIrr,
    };
  });

  const snapshot = computePlantSnapshot(
    nextHour,
    nextSkids,
    backwashCount,
    cipCount,
    prev.history,
    genome,
    lowFi,
    feed,
    config,
    cfdResult
  );

  const nextPoint: PlantTelemetryPoint = {
    hour: snapshot.simHours,
    avgTmpBar: snapshot.avgTmpBar,
    netFluxLmh: snapshot.avgFluxLmh,
    permeabilityPct: snapshot.avgPermeabilityPct,
    effluentCodMgL: snapshot.finalCodMgL,
    effluentMetalMgL: snapshot.finalMetalMgL,
    powerKw: snapshot.totalPowerKw,
    event: cycleEvent,
  };

  snapshot.history = [...prev.history.slice(-71), nextPoint];
  return snapshot;
}

/**
 * Operator manual override: triggers an immediate hydraulic backwash across all filtration skids.
 */
export function triggerPlantBackwash(
  prev: PlantTwinState,
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  config: PlantTwinConfig,
  cfdResult?: CfdValidationResult | null
): PlantTwinState {
  const bwEfficiency = clamp(lowFi.backwashRecoveryPct / 100, 0.45, 0.975);
  const nextSkids = prev.skids.map((s) => ({
    ...s,
    mode: 'filtration' as const,
    modeRemainingMin: 0,
    revFouling: s.revFouling * (1 - bwEfficiency),
  }));

  const snapshot = computePlantSnapshot(
    prev.simHours + 0.2,
    nextSkids,
    prev.backwashCount + 1,
    prev.cipCount,
    prev.history,
    genome,
    lowFi,
    feed,
    config,
    cfdResult
  );

  snapshot.history = [
    ...prev.history.slice(-71),
    {
      hour: snapshot.simHours,
      avgTmpBar: snapshot.avgTmpBar,
      netFluxLmh: snapshot.avgFluxLmh,
      permeabilityPct: snapshot.avgPermeabilityPct,
      effluentCodMgL: snapshot.finalCodMgL,
      effluentMetalMgL: snapshot.finalMetalMgL,
      powerKw: snapshot.totalPowerKw,
      event: 'backwash',
    },
  ];
  return snapshot;
}

/**
 * Operator manual override: runs Chemical Clean-in-Place (CIP) restoring irreversible internal plugging.
 */
export function triggerPlantCip(
  prev: PlantTwinState,
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  config: PlantTwinConfig,
  cfdResult?: CfdValidationResult | null
): PlantTwinState {
  const nextSkids = prev.skids.map((s) => ({
    ...s,
    mode: 'filtration' as const,
    modeRemainingMin: 0,
    revFouling: 0.01,
    irrFouling: s.irrFouling * 0.05,
  }));

  const snapshot = computePlantSnapshot(
    prev.simHours + 1.0,
    nextSkids,
    prev.backwashCount,
    prev.cipCount + 1,
    prev.history,
    genome,
    lowFi,
    feed,
    config,
    cfdResult
  );

  snapshot.history = [
    ...prev.history.slice(-71),
    {
      hour: snapshot.simHours,
      avgTmpBar: snapshot.avgTmpBar,
      netFluxLmh: snapshot.avgFluxLmh,
      permeabilityPct: snapshot.avgPermeabilityPct,
      effluentCodMgL: snapshot.finalCodMgL,
      effluentMetalMgL: snapshot.finalMetalMgL,
      powerKw: snapshot.totalPowerKw,
      event: 'cip',
    },
  ];
  return snapshot;
}

export const DEFAULT_ECONOMICS_INPUTS: PlantEconomicsInputs = {
  electricityTariffUsdKwh: 0.11,
  waterValueUsdM3: 1.55,
  horizonYears: 10,
  discountRatePct: 8,
  energyEscalationPct: 3,
};

/**
 * Pure industrial CapEx / OpEx, module count, multi-year energy projection & amortization engine.
 * Driven directly by the active membrane genome's predicted flux, material lifetime, CFD/SCADA SEC,
 * and plant polishing stage configuration.
 */
export function computePlantEconomics(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  config: PlantTwinConfig,
  twinState: PlantTwinState,
  inputs: PlantEconomicsInputs = DEFAULT_ECONOMICS_INPUTS
): PlantEconomicsReport {
  const sizing = computePlantSizing(genome, lowFi, feed, config.designFlowM3Day);
  const ufModuleAreaM2 = sizing.moduleAreaM2;
  const ufModuleCount = sizing.moduleCount;
  const ufSkidCount = sizing.skidCount;
  const requiredUfAreaM2 = sizing.requiredAreaM2;

  // Polishing 8040 spiral-wound element count (37 m2/element; NF @ 20 LMH, RO @ 16 LMH)
  const designFlowLh = (config.designFlowM3Day * 1000) / 24;
  let polishingElementCount = 0;
  if (config.polishingStage === 'nf') {
    polishingElementCount = Math.max(6, Math.ceil((designFlowLh / 20) / 37));
  } else if (config.polishingStage === 'ro') {
    polishingElementCount = Math.max(6, Math.ceil((designFlowLh / 16) / 37));
  }
  const totalModuleCount = ufModuleCount + polishingElementCount;

  // Industrial Economy-of-Scale Power-Law Factors (Peters & Timmerhaus Six-Tenths Rule)
  // Anchored at Q_ref = 2500 m3/day so baseline plant economics remain calibrated while scaling non-linearly across 500..10000 m3/day.
  const qRef = 2500;
  const qRatio = Math.max(config.designFlowM3Day, 200) / qRef;
  // Bulk membrane discount (~Q^-0.08), mechanical equipment six-tenths (~Q^-0.24), SCADA strong sub-linearity (~Q^-0.38)
  const membraneBulkFactor = clamp(Math.pow(qRatio, -0.085), 0.78, 1.18);
  const equipmentScaleFactor = clamp(Math.pow(qRatio, -0.24), 0.64, 1.52);
  const scadaScaleFactor = clamp(Math.pow(qRatio, -0.36), 0.52, 1.85);
  // Larger VFD pumps & manifolds improve hydraulic efficiency from ~0.68 (500 m3/d) to ~0.81 (10000 m3/d)
  const energyScaleFactor = clamp(Math.pow(qRatio, -0.075), 0.85, 1.16);
  // Bulk reagent & sludge hauling discounts
  const chemScaleFactor = clamp(Math.pow(qRatio, -0.065), 0.87, 1.14);

  // 1. Industrial CapEx Breakdown ($) — Non-linear economy of scale + discrete skid/module steps
  const ufMembraneUsd = Math.round(
    ufModuleCount * ufModuleAreaM2 * lowFi.moduleCostUsdM2 * membraneBulkFactor
  );
  const skidsPumpsPipingUsd = Math.round(
    (requiredUfAreaM2 * 82 + twinState.totalPowerKw * 920) * equipmentScaleFactor +
      ufSkidCount * 18500
  );
  const pretreatmentUsd = Math.round(
    config.designFlowM3Day * (config.coagulantDoseMgL > 0 ? 22 : 12) * equipmentScaleFactor + 28000
  );
  const polishingStageUsd =
    config.polishingStage === 'nf'
      ? Math.round((config.designFlowM3Day * 135 + polishingElementCount * 780) * clamp(Math.pow(qRatio, -0.16), 0.74, 1.32))
      : config.polishingStage === 'ro'
        ? Math.round((config.designFlowM3Day * 215 + polishingElementCount * 890) * clamp(Math.pow(qRatio, -0.16), 0.74, 1.32))
        : 0;
  const mechanicalSubtotal =
    ufMembraneUsd + skidsPumpsPipingUsd + pretreatmentUsd + polishingStageUsd;
  const scadaInstrumentationUsd = Math.round(
    (mechanicalSubtotal * 0.11 + 14000) * scadaScaleFactor
  );
  const totalCapexUsd = mechanicalSubtotal + scadaInstrumentationUsd;

  // 2. Annual Production, Energy & OpEx Breakdown ($/yr)
  const operatingDaysYr = 355; // 97.3% industrial plant availability
  const annualNetWaterM3 = Math.round(Math.max(twinState.currentFlowM3Day, 100) * operatingDaysYr);
  const annualEnergyKwh = Math.round(
    annualNetWaterM3 * twinState.specificEnergyKwhM3 * energyScaleFactor
  );
  const energyUsdYr = Math.round(annualEnergyKwh * inputs.electricityTariffUsdKwh);

  // Coagulant + CIP + NF/RO antiscalant chemicals
  const antiscalantUsdYr =
    config.polishingStage === 'bypass' ? 0 : Math.round(annualNetWaterM3 * 0.018 * chemScaleFactor);
  const chemicalUsdYr = Math.round(
    twinState.dailyChemicalCostUsd * operatingDaysYr * chemScaleFactor + antiscalantUsdYr
  );

  // Material-specific industrial membrane lifetime adjusted by backwash recoverability
  const baseLifeYr = MATERIAL_SPECS[genome.material].baseLifeYears;
  const bwLifeFactor = clamp(0.75 + (lowFi.backwashRecoveryPct / 100) * 0.3, 0.72, 1.05);
  const lifetimeOverride = inputs.membraneLifetimeYearsOverride;
  const hasLifetimeOverride =
    typeof lifetimeOverride === 'number' && Number.isFinite(lifetimeOverride) && lifetimeOverride > 0;
  const membraneLifetimeYears = hasLifetimeOverride
    ? Number(Math.max(lifetimeOverride, 0.25).toFixed(2))
    : Number((baseLifeYr * bwLifeFactor).toFixed(1));
  const polishReplaceUsdYr =
    config.polishingStage === 'bypass'
      ? 0
      : (polishingElementCount * 820 * membraneBulkFactor) / 4.0;
  const membraneReplacementUsdYr = Math.round(
    ufMembraneUsd /
      (hasLifetimeOverride ? Math.max(lifetimeOverride as number, 0.25) : Math.max(membraneLifetimeYears, 3)) +
      polishReplaceUsdYr
  );

  // Operator shift labor scales strongly sub-linearly with capacity (Q^0.42)
  const maintenanceLaborUsdYr = Math.round(
    mechanicalSubtotal * 0.022 + 34000 * Math.pow(qRatio, 0.42)
  );
  // Dewatered sludge / concentrate disposal proportional to removed TSS + coagulant precipitates
  const dailySludgeDryKg =
    (config.designFlowM3Day * (twinState.inletTssMgL + config.coagulantDoseMgL * 0.65)) / 1000;
  const sludgeDisposalUsdYr = Math.round(
    dailySludgeDryKg * operatingDaysYr * 0.065 * chemScaleFactor
  );

  const totalAnnualOpexUsdYr =
    energyUsdYr +
    chemicalUsdYr +
    membraneReplacementUsdYr +
    maintenanceLaborUsdYr +
    sludgeDisposalUsdYr;

  // 3. Water Reuse / Discharge Compliance Value & Net Cash Flow
  const complianceValueMultiplier = twinState.reuseCompliant
    ? 1.0
    : twinState.dischargeCompliant
      ? 0.64
      : 0.28;
  const annualGrossBenefitUsdYr = Math.round(
    annualNetWaterM3 * inputs.waterValueUsdM3 * complianceValueMultiplier
  );
  const annualNetCashFlowUsdYr = annualGrossBenefitUsdYr - totalAnnualOpexUsdYr;

  const simplePaybackYears =
    annualNetCashFlowUsdYr > 0
      ? Number((totalCapexUsd / annualNetCashFlowUsdYr).toFixed(2))
      : null;

  // 4. Multi-Year Cash Flow, Escalated Energy Projection, Break-Even & NPV
  const horizon = inputs.horizonYears;
  const rDiscount = inputs.discountRatePct / 100;
  const rEsc = inputs.energyEscalationPct / 100;

  const yearlyProjection: PlantCashFlowYear[] = [
    {
      year: 0,
      annualEnergyUsd: 0,
      annualOpexUsd: 0,
      annualBenefitUsd: 0,
      cumulativeEnergyUsd: 0,
      cumulativeOpexUsd: 0,
      cumulativeNetCashFlowUsd: -totalCapexUsd,
    },
  ];

  let cumEnergy = 0;
  let cumOpex = 0;
  let cumNet = -totalCapexUsd;
  let npv = -totalCapexUsd;
  let breakEvenYear: number | null = null;

  for (let yr = 1; yr <= horizon; yr++) {
    const escalatedEnergy = Math.round(energyUsdYr * Math.pow(1 + rEsc, yr - 1));
    const nonEnergyOpex = totalAnnualOpexUsdYr - energyUsdYr;
    const yrOpex = escalatedEnergy + nonEnergyOpex;
    const yrBenefit = Math.round(annualGrossBenefitUsdYr * Math.pow(1 + 0.02, yr - 1));
    const yrNet = yrBenefit - yrOpex;

    const prevCumNet = cumNet;
    cumEnergy += escalatedEnergy;
    cumOpex += yrOpex;
    cumNet += yrNet;
    npv += yrNet / Math.pow(1 + rDiscount, yr);

    if (breakEvenYear === null && cumNet >= 0 && prevCumNet < 0 && yrNet > 0) {
      breakEvenYear = Number((yr - 1 + -prevCumNet / yrNet).toFixed(2));
    }

    yearlyProjection.push({
      year: yr,
      annualEnergyUsd: escalatedEnergy,
      annualOpexUsd: yrOpex,
      annualBenefitUsd: yrBenefit,
      cumulativeEnergyUsd: cumEnergy,
      cumulativeOpexUsd: cumOpex,
      cumulativeNetCashFlowUsd: Math.round(cumNet),
    });
  }

  const totalWaterOverHorizon = Math.max(annualNetWaterM3 * horizon, 1);
  const totalTcoUsd = totalCapexUsd + cumOpex;
  const levelizedWaterCostUsdM3 = Number((totalTcoUsd / totalWaterOverHorizon).toFixed(3));
  const unitTreatmentCostUsdM3 = Number((totalAnnualOpexUsdYr / Math.max(annualNetWaterM3, 1)).toFixed(3));
  const unitCapexPerM3Day = Number((totalCapexUsd / Math.max(config.designFlowM3Day, 1)).toFixed(1));
  const roiHorizonPct = Number((((cumNet) / Math.max(totalCapexUsd, 1)) * 100).toFixed(1));

  return {
    requiredUfAreaM2,
    ufModuleAreaM2,
    ufModuleCount,
    ufSkidCount,
    polishingElementCount,
    totalModuleCount,
    membraneLifetimeYears,
    annualNetWaterM3,
    annualEnergyKwh,
    unitCapexPerM3Day,
    unitTreatmentCostUsdM3,
    levelizedWaterCostUsdM3,
    annualGrossBenefitUsdYr,
    annualNetCashFlowUsdYr,
    simplePaybackYears,
    breakEvenYear,
    roiHorizonPct,
    npvUsd: Math.round(npv),
    capex: {
      ufMembraneUsd,
      skidsPumpsPipingUsd,
      pretreatmentUsd,
      polishingStageUsd,
      scadaInstrumentationUsd,
      totalCapexUsd,
    },
    opex: {
      energyUsdYr,
      chemicalUsdYr,
      membraneReplacementUsdYr,
      maintenanceLaborUsdYr,
      sludgeDisposalUsdYr,
      totalAnnualOpexUsdYr,
    },
    yearlyProjection,
  };
}

/**
 * Evaluates a fast, consistent PlantTwinState snapshot scaled directly to a target capacity
 * without re-running the 12-hour transient warm-up, preserving the active SCADA fouling/quality state.
 */
function scaleTwinStateForCapacity(
  baseTwinState: PlantTwinState,
  baseFlowM3Day: number,
  targetCapacityM3Day: number,
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  config: PlantTwinConfig
): PlantTwinState {
  const ratio = targetCapacityM3Day / Math.max(baseFlowM3Day, 1);
  const sizing = computePlantSizing(genome, lowFi, feed, targetCapacityM3Day);
  const dailyCoagKg = (targetCapacityM3Day * config.coagulantDoseMgL) / 1000;
  const dailyChemicalCostUsd =
    dailyCoagKg * 0.45 + (sizing.skidCount * 14) / Math.max(sizing.cipIntervalDays, 3);

  return {
    ...baseTwinState,
    totalModules: sizing.moduleCount,
    totalAreaM2: sizing.requiredAreaM2,
    currentFlowM3Day: Math.max(50, Math.round(baseTwinState.currentFlowM3Day * ratio)),
    totalPowerKw: Number((baseTwinState.totalPowerKw * ratio).toFixed(1)),
    dailyChemicalCostUsd: Number(dailyChemicalCostUsd.toFixed(0)),
    dailyEnergyCostUsd: Number((baseTwinState.dailyEnergyCostUsd * ratio).toFixed(0)),
  };
}

/**
 * Computes the non-linear CapEx / OpEx capacity scaling curve across 500..10,000 m³/day,
 * exposing Six-Tenths economy-of-scale power-law exponents, unit cost decay, and linear-scale savings.
 */
export function computeCapacityScalingCurve(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  config: PlantTwinConfig,
  twinState: PlantTwinState,
  inputs: PlantEconomicsInputs = DEFAULT_ECONOMICS_INPUTS,
  minCapacityM3Day = 500,
  maxCapacityM3Day = 10000,
  stepM3Day = 500
): CapacityScalingCurve {
  const evaluatePoint = (
    cap: number,
    baseCapexAtMin: number,
    baseOpexAtMin: number
  ): CapacityScalingPoint => {
    const capCfg: PlantTwinConfig = { ...config, designFlowM3Day: cap };
    const scaledTwin =
      cap === config.designFlowM3Day
        ? twinState
        : scaleTwinStateForCapacity(
            twinState,
            config.designFlowM3Day,
            cap,
            genome,
            lowFi,
            feed,
            capCfg
          );
    const econ = computePlantEconomics(genome, lowFi, feed, capCfg, scaledTwin, inputs);
    const linScale = cap / Math.max(minCapacityM3Day, 1);

    return {
      capacityM3Day: cap,
      totalCapexUsd: econ.capex.totalCapexUsd,
      linearBaselineCapexUsd: Math.round(baseCapexAtMin * linScale),
      totalAnnualOpexUsdYr: econ.opex.totalAnnualOpexUsdYr,
      linearBaselineOpexUsdYr: Math.round(baseOpexAtMin * linScale),
      unitCapexPerM3Day: econ.unitCapexPerM3Day,
      unitOpexUsdM3: econ.unitTreatmentCostUsdM3,
      levelizedWaterCostUsdM3: econ.levelizedWaterCostUsdM3,
      ufModuleCount: econ.ufModuleCount,
      ufSkidCount: econ.ufSkidCount,
      simplePaybackYears: econ.simplePaybackYears,
    };
  };

  // Evaluate reference anchor at minCapacityM3Day first to establish pure linear scale-up baseline
  const minCfg: PlantTwinConfig = { ...config, designFlowM3Day: minCapacityM3Day };
  const minTwin = scaleTwinStateForCapacity(
    twinState,
    config.designFlowM3Day,
    minCapacityM3Day,
    genome,
    lowFi,
    feed,
    minCfg
  );
  const minEcon = computePlantEconomics(genome, lowFi, feed, minCfg, minTwin, inputs);
  const baseCapexAtMin = minEcon.capex.totalCapexUsd;
  const baseOpexAtMin = minEcon.opex.totalAnnualOpexUsdYr;

  const points: CapacityScalingPoint[] = [];
  for (let cap = minCapacityM3Day; cap <= maxCapacityM3Day; cap += stepM3Day) {
    points.push(evaluatePoint(cap, baseCapexAtMin, baseOpexAtMin));
  }

  const activePoint = evaluatePoint(config.designFlowM3Day, baseCapexAtMin, baseOpexAtMin);
  const first = points[0];
  const last = points[points.length - 1];

  const logQSpan = Math.log(last.capacityM3Day / Math.max(first.capacityM3Day, 1));
  const capexScaleExponent = Number(
    (Math.log(last.totalCapexUsd / Math.max(first.totalCapexUsd, 1)) / logQSpan).toFixed(2)
  );
  const opexScaleExponent = Number(
    (
      Math.log(last.totalAnnualOpexUsdYr / Math.max(first.totalAnnualOpexUsdYr, 1)) / logQSpan
    ).toFixed(2)
  );

  const capexScaleSavingsPct = Number(
    clamp(
      (1 - activePoint.totalCapexUsd / Math.max(activePoint.linearBaselineCapexUsd, 1)) * 100,
      0,
      80
    ).toFixed(1)
  );
  const opexScaleSavingsPct = Number(
    clamp(
      (1 - activePoint.totalAnnualOpexUsdYr / Math.max(activePoint.linearBaselineOpexUsdYr, 1)) *
        100,
      0,
      80
    ).toFixed(1)
  );

  return {
    minCapacityM3Day,
    maxCapacityM3Day,
    points,
    activePoint,
    capexScaleExponent,
    opexScaleExponent,
    capexScaleSavingsPct,
    opexScaleSavingsPct,
  };
}

/**
 * Material-specific industrial oxidative CIP chlorine tolerance budgets (ppm·hour of NaOCl)
 * and cyclic hydraulic fatigue endurance multipliers (Basquin S-N resistance), read from the
 * material catalogue (MATERIAL_SPECS) so new materials need no extra table here.
 */
function materialFatigueParams(material: MembraneGenome['material']): {
  chlorineBudgetPpmHr: number;
  cyclicEnduranceDays: number;
  foulingResistanceBonus: number;
} {
  const spec = MATERIAL_SPECS[material];
  return {
    chlorineBudgetPpmHr: spec.chlorineBudgetPpmHr,
    cyclicEnduranceDays: spec.cyclicEnduranceDays,
    foulingResistanceBonus: spec.foulingResistanceBonus,
  };
}

function evaluateSingleLoadFatigue(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  config: PlantTwinConfig,
  twinState: PlantTwinState,
  shockFactor: number,
  cfdResult?: CfdValidationResult | null
): {
  expectedLifetimeDays: number;
  foulingLimitDays: number;
  chemicalLimitDays: number;
  mechanicalLimitDays: number;
  effectiveCipIntervalDays: number;
  chlorineExposurePpmHrYr: number;
  materialChlorineBudgetPpmHr: number;
  dailyPollutionLoadKgM2: number;
  cyclicStressRatioPct: number;
  foulingSharePct: number;
  chemicalSharePct: number;
  mechanicalSharePct: number;
  dominantMechanism: PoreFatigueMechanism;
} {
  const mat = MATERIAL_SPECS[genome.material];
  const matFatigue = materialFatigueParams(genome.material);
  const coag = computeCoagulationEffect(config.coagulantDoseMgL);
  const shock = clamp(shockFactor, 0.6, 2.5);

  // 1. Specific daily wastewater pollution load on the membrane surface (kg foulant / m2 / day)
  const effectiveTss = feed.tssMgL * shock;
  const effectiveCod = feed.codMgL * shock;
  const fluxM3M2Day = (Math.max(lowFi.flux24hLmh, 10) * 24) / 1000;
  // Colloidal/particulate load reaching the membrane skin (TSS + ~38% particulate/colloidal COD fraction)
  const rawFoulantConcKgM3 = (effectiveTss + effectiveCod * 0.38) / 1000;
  const dailyPollutionLoadKgM2 = Number(
    (rawFoulantConcKgM3 * fluxM3M2Day * coag.flocFoulingReduction).toFixed(3)
  );

  // Dimensionless wastewater aggressiveness index using log-compressible cake scaling (TSS/COD),
  // dissolved heavy-metal scaling risk, and feed fouling affinity
  const effectiveMetal = feed.dissolvedHeavyMetalsMgL * shock;
  const pollutionIntensity = clamp(
    (0.24 * Math.log1p(effectiveTss / 520) +
      0.38 * Math.log1p(effectiveCod / 620) +
      0.14 * Math.log1p(effectiveMetal / 25) +
      0.76 * feed.foulingAffinity) *
      Math.pow(shock, 0.58),
    0.55,
    5.5
  );
  // Convective foulant deposition scales with operating permeate flux (sub-critical MBR flux lowers stress)
  const convectiveFluxFactor = Math.pow(clamp(lowFi.flux24hLmh / 58, 0.46, 1.48), 0.55);
  const effectiveLoadFactor = pollutionIntensity * convectiveFluxFactor * coag.flocFoulingReduction;

  // 2. Irreversible Internal Pore Occlusion Limit (days until permanent blockage drops permeability < 35%)
  // Driven by pore architecture (taperRatio, tortuosity, poreSizeSigma), surface chemistry (contact angle, zeta),
  // backwash recoverability, and CFD-measured clogging ratio when available.
  const taperPenalty =
    genome.taperRatio <= 1.0
      ? clamp(0.84 + (genome.taperRatio - 0.65) * 0.32, 0.84, 0.96)
      : clamp(1.0 + (genome.taperRatio - 1.0) * 0.92, 1.0, 1.72);
  const tortuosityPenalty = clamp(0.78 + (genome.tortuosity - 1.0) * 0.46, 0.78, 1.55);
  const dispersionPenalty = clamp(0.88 + Math.max(0, genome.poreSizeSigma - 0.1) * 1.45, 0.88, 1.28);
  const surfacePenalty =
    clamp(0.76 + (genome.surfaceHydrophilicityDeg / 90) * 0.56, 0.78, 1.36) *
    clamp(1.12 + (genome.zetaPotentialMv / 55) * 0.24, 0.86, 1.12);
  const internalRiskFactor = clamp(0.68 + (lowFi.internalPluggingRiskPct / 45) * 0.75, 0.68, 1.78);
  const bwProtectionFactor = clamp(lowFi.backwashRecoveryPct / 82, 0.62, 1.24);
  const cfdCloggingPenalty =
    cfdResult && cfdResult.poreCloggingPct > 0
      ? clamp(0.88 + (cfdResult.poreCloggingPct / 100) * 0.45, 0.88, 1.32)
      : 1.0;

  const operatingTmp = Math.max(twinState.avgTmpBar, feed.operatingTmpBar);
  // Ruth compressible cake / droplet deformation factor (alpha ~ TMP^0.34):
  // Low-vacuum MBR (0.6 bar) forms loose reversible flocs; pressurized oily/industrial UF (2.0-3.6 bar) compacts cake
  const tmpCompactionFactor = Math.pow(clamp(operatingTmp / 1.8, 0.52, 1.65), 0.34);

  const foulingSeverity =
    (effectiveLoadFactor *
      tmpCompactionFactor *
      taperPenalty *
      tortuosityPenalty *
      dispersionPenalty *
      surfacePenalty *
      internalRiskFactor *
      cfdCloggingPenalty) /
    (bwProtectionFactor * matFatigue.foulingResistanceBonus);

  const foulingLimitDays = Math.round(clamp(2650 / Math.max(foulingSeverity, 0.32), 180, 7500));

  // 3. Chemical CIP Oxidative Aging Limit (days until cumulative NaOCl ppm·h exhausts polymer backbone)
  const baseCipDays = clamp(
    (28 / Math.max(effectiveLoadFactor * tmpCompactionFactor, 0.35)) *
      bwProtectionFactor *
      (1.15 / Math.max(internalRiskFactor, 0.6)),
    3.5,
    60
  );
  const effectiveCipIntervalDays = Number(baseCipDays.toFixed(1));
  const cipsPerYear = 365 / effectiveCipIntervalDays;
  // Standard industrial maintenance + recovery CIP oxidative dose (~480 ppm·h NaOCl equivalent per cycle,
  // scaled slightly higher when fouling affinity is severe)
  const ppmHrPerCip = 420 + feed.foulingAffinity * 110;
  const chlorineExposurePpmHrYr = Math.round(cipsPerYear * ppmHrPerCip);
  const chemicalLimitDays = Math.round(
    clamp(
      (matFatigue.chlorineBudgetPpmHr / Math.max(chlorineExposurePpmHrYr, 1000)) * 365,
      260,
      14000
    )
  );

  // 4. Cyclic Hydraulic & Mechanical Pressure Fatigue Limit (Basquin S-N model for TMP + Backwash reversal)
  const bwCyclesPerDay = 24 / Math.max(config.backwashIntervalHours, 1.5);
  const tmpStressRatio = clamp(operatingTmp / Math.max(mat.maxTmpBar, 1.5), 0.12, 0.98);
  // Reverse backwash pressure (1.4 bar) loads the thin selective skin and porous support walls
  const bwReverseStress = clamp(1.4 / Math.max(lowFi.industrialAudit.backwashRatingBar, 1.8), 0.15, 0.95);
  const porosityStressAmplifier = clamp(0.82 + Math.max(0, genome.porosity - 0.35) * 1.15, 0.82, 1.38);
  const skinStressAmplifier = clamp(1.0 + Math.max(0, 0.75 - genome.skinThicknessUm) * 0.45, 1.0, 1.25);
  const safetyRelief = clamp(lowFi.mechanicalSafetyFactor / 2.2, 0.55, 1.65);

  const cyclicStressRatio = clamp(
    ((tmpStressRatio * 0.58 + bwReverseStress * 0.42) * porosityStressAmplifier * skinStressAmplifier) /
      Math.sqrt(safetyRelief),
    0.1,
    0.96
  );
  const cyclicStressRatioPct = Number((cyclicStressRatio * 100).toFixed(1));
  // Basquin fatigue scaling: cycles to failure scales inversely with stress^2.1 and cycle frequency
  const cycleFreqRatio = bwCyclesPerDay / 6; // normalized to 4h backwash interval (6 cycles/day)
  const mechanicalLimitDays = Math.round(
    clamp(
      matFatigue.cyclicEnduranceDays /
        (Math.pow(cyclicStressRatio / 0.34, 2.05) * Math.pow(cycleFreqRatio, 0.65)),
      220,
      12000
    )
  );

  // 5. Palmgren-Miner Cumulative Damage Superposition with mild fouling-TMP synergy
  const dFoul = 1 / foulingLimitDays;
  const dChem = 1 / chemicalLimitDays;
  const dMech = 1 / mechanicalLimitDays;
  const rawDailyDamage = dFoul + dChem + dMech;
  // Synergistic coupling when both fouling and cyclic stress are elevated simultaneously
  const synergyMultiplier = 1 + 0.14 * clamp(foulingSeverity * cyclicStressRatio, 0, 1.2);
  const totalDailyDamage = rawDailyDamage * synergyMultiplier;

  const expectedLifetimeDays = Math.round(clamp(1 / Math.max(totalDailyDamage, 1 / 5475), 90, 5475));

  const foulingSharePct = Number(((dFoul / rawDailyDamage) * 100).toFixed(1));
  const chemicalSharePct = Number(((dChem / rawDailyDamage) * 100).toFixed(1));
  const mechanicalSharePct = Number(
    clamp(100 - foulingSharePct - chemicalSharePct, 0, 100).toFixed(1)
  );

  let dominantMechanism: PoreFatigueMechanism = 'irreversible_fouling';
  if (chemicalSharePct >= foulingSharePct && chemicalSharePct >= mechanicalSharePct) {
    dominantMechanism = 'chemical_cip';
  } else if (mechanicalSharePct >= foulingSharePct && mechanicalSharePct >= chemicalSharePct) {
    dominantMechanism = 'cyclic_hydraulic';
  }

  return {
    expectedLifetimeDays,
    foulingLimitDays,
    chemicalLimitDays,
    mechanicalLimitDays,
    effectiveCipIntervalDays,
    chlorineExposurePpmHrYr,
    materialChlorineBudgetPpmHr: matFatigue.chlorineBudgetPpmHr,
    dailyPollutionLoadKgM2,
    cyclicStressRatioPct,
    foulingSharePct,
    chemicalSharePct,
    mechanicalSharePct,
    dominantMechanism,
  };
}

/**
 * Computes comprehensive Membrane Pore Fatigue & Expected Service Life Analysis (in days)
 * under the active wastewater pollution load, pore geometry, polymer chemistry, and plant SCADA settings.
 */
export function computePoreFatigueAnalysis(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  config: PlantTwinConfig,
  twinState: PlantTwinState,
  cfdResult?: CfdValidationResult | null
): PoreFatigueAnalysis {
  const active = evaluateSingleLoadFatigue(
    genome,
    lowFi,
    feed,
    config,
    twinState,
    config.shockLoadFactor,
    cfdResult
  );

  const typicalBaseline =
    Math.abs(config.shockLoadFactor - 1.0) < 0.01
      ? active
      : evaluateSingleLoadFatigue(genome, lowFi, feed, config, twinState, 1.0, cfdResult);

  const expectedLifetimeYears = Number((active.expectedLifetimeDays / 365).toFixed(2));
  const lifetimeDeltaVsTypicalPct = Number(
    (
      ((active.expectedLifetimeDays - typicalBaseline.expectedLifetimeDays) /
        Math.max(typicalBaseline.expectedLifetimeDays, 1)) *
      100
    ).toFixed(1)
  );

  const rating: PoreFatigueRating =
    active.expectedLifetimeDays >= 1825
      ? 'optimal'
      : active.expectedLifetimeDays >= 1095
        ? 'moderate'
        : active.expectedLifetimeDays >= 540
          ? 'accelerated'
          : 'critical';

  const cumulativeCipCyclesToEol = Math.max(
    1,
    Math.round(active.expectedLifetimeDays / Math.max(active.effectiveCipIntervalDays, 1))
  );
  const cumulativeBackwashCyclesToEol = Math.max(
    1,
    Math.round(active.expectedLifetimeDays * (24 / Math.max(config.backwashIntervalHours, 1.5)))
  );

  // Compare 3 standard industrial wastewater pollution load regimes (1.0x Typical, 1.5x Peak, 2.2x Heavy Shock)
  const loadTiers = [
    { shockFactor: 1.0, label: '1.0× Typical Load' },
    { shockFactor: 1.5, label: '1.5× Peak Load' },
    { shockFactor: 2.2, label: '2.2× Heavy Shock' },
  ];
  const loadScenarios: PoreFatigueLoadScenario[] = loadTiers.map((tier) => {
    const evalTier =
      Math.abs(tier.shockFactor - config.shockLoadFactor) < 0.02
        ? active
        : evaluateSingleLoadFatigue(
            genome,
            lowFi,
            feed,
            config,
            twinState,
            tier.shockFactor,
            cfdResult
          );
    return {
      shockFactor: tier.shockFactor,
      label: tier.label,
      tssMgL: Math.round(feed.tssMgL * tier.shockFactor),
      codMgL: Math.round(feed.codMgL * tier.shockFactor),
      expectedDays: evalTier.expectedLifetimeDays,
      expectedYears: Number((evalTier.expectedLifetimeDays / 365).toFixed(2)),
      cipIntervalDays: evalTier.effectiveCipIntervalDays,
    };
  });

  // 13-point non-linear Palmgren-Miner fatigue degradation curve (0 -> expectedLifetimeDays)
  // Integrity decays from 100% down to EOL threshold 35% with realistic late-life acceleration (exponent ~1.35)
  const eolIntegrityThresholdPct = 35;
  const steps = 12;
  const degradationCurve: PoreFatigueCurvePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const frac = i / steps; // 0..1
    const day = Math.round(frac * active.expectedLifetimeDays);
    // Accelerating Miner damage curve (initial steady plateau followed by steeper late-life fatigue)
    const nonlinearFrac = 0.65 * frac + 0.35 * Math.pow(frac, 1.85);
    const residualIntegrityPct = Number(
      clamp(100 - (100 - eolIntegrityThresholdPct) * nonlinearFrac, eolIntegrityThresholdPct, 100).toFixed(1)
    );
    const occlusionMax = clamp(28 + (active.foulingSharePct / 100) * 52, 24, 78);
    const cumulativeOcclusionPct = Number((occlusionMax * Math.pow(frac, 1.15)).toFixed(1));
    const cumulativeDamagePct = Number((nonlinearFrac * 100).toFixed(1));

    degradationCurve.push({
      day,
      residualIntegrityPct,
      cumulativeOcclusionPct,
      cumulativeDamagePct,
    });
  }

  // Actionable, physics-driven engineering insight tailored to the active dominant mechanism
  let engineeringInsight = '';
  if (active.dominantMechanism === 'irreversible_fouling') {
    engineeringInsight =
      config.coagulantDoseMgL < 45
        ? `The dominant wear mechanism is irreversible internal pore clogging (${active.foulingSharePct.toFixed(0)}%). Raising the pre-coagulation dose to 50–65 mg/L or keeping a surface-sieving geometry (taper < 1.0) clearly extends membrane life.`
        : `The dominant wear mechanism is irreversible pore clogging (${active.foulingSharePct.toFixed(0)}%). A hydrophilic, low-contact-angle surface and a narrow pore distribution (σ ≤ 0.16) optimize life at this wastewater load.`;
  } else if (active.dominantMechanism === 'chemical_cip') {
    engineeringInsight = `The dominant wear mechanism is chemical CIP oxidation (${active.chemicalSharePct.toFixed(0)}%; ${active.chlorineExposurePpmHrYr.toLocaleString('en-US')} ppm·h NaOCl per year). Switching to a chlorine-resistant PVDF, PTFE or ceramic body can multiply membrane life.`;
  } else {
    engineeringInsight = `The dominant wear mechanism is hydraulic pressure and backwash cycling fatigue (${active.mechanicalSharePct.toFixed(0)}%; ~${cumulativeBackwashCyclesToEol.toLocaleString('en-US')} cycles). A longer backwash interval or keeping porosity within the mechanical safety limit reduces fatigue.`;
  }

  return {
    expectedLifetimeDays: active.expectedLifetimeDays,
    expectedLifetimeYears,
    typicalLoadLifetimeDays: typicalBaseline.expectedLifetimeDays,
    lifetimeDeltaVsTypicalPct,
    rating,
    dominantMechanism: active.dominantMechanism,
    foulingSharePct: active.foulingSharePct,
    chemicalSharePct: active.chemicalSharePct,
    mechanicalSharePct: active.mechanicalSharePct,
    foulingLimitDays: active.foulingLimitDays,
    chemicalLimitDays: active.chemicalLimitDays,
    mechanicalLimitDays: active.mechanicalLimitDays,
    effectiveCipIntervalDays: active.effectiveCipIntervalDays,
    cumulativeCipCyclesToEol,
    cumulativeBackwashCyclesToEol,
    chlorineExposurePpmHrYr: active.chlorineExposurePpmHrYr,
    materialChlorineBudgetPpmHr: active.materialChlorineBudgetPpmHr,
    dailyPollutionLoadKgM2: active.dailyPollutionLoadKgM2,
    cyclicStressRatioPct: active.cyclicStressRatioPct,
    eolIntegrityThresholdPct,
    loadScenarios,
    degradationCurve,
    engineeringInsight,
  };
}


