import { clamp, MATERIAL_SPECS } from './lowFidelity';
import { computeCoagulationEffect } from './plantTwin';
import type {
  MachineOperatingMode,
  PlcAlarm,
  PlcComputedTelemetry,
  PlcControlState,
} from './machinePlc';
import type { FeedProfile, LowFidelityResult, MembraneGenome } from './types';

export type MachineTimeScale = 1 | 10 | 60;

export type MachineFaultType =
  | 'none'
  | 'fiber_break'
  | 'feed_shock'
  | 'strainer_clog'
  | 'sensor_drift';

export interface MachineFaultSpec {
  id: MachineFaultType;
  label: string;
  shortLabel: string;
  severity: 'none' | 'warning' | 'critical';
  description: string;
}

export const MACHINE_FAULT_CATALOG: MachineFaultSpec[] = [
  {
    id: 'none',
    label: 'Normal Operation',
    shortLabel: 'Normal',
    severity: 'none',
    description: 'All mechanical, hydraulic and sensor subsystems are within nominal range.',
  },
  {
    id: 'fiber_break',
    label: 'Membrane Fiber Break',
    shortLabel: 'Fiber Break',
    severity: 'critical',
    description: 'Fiber rupture in the V-01 cartridge — rejection collapses, effluent turbidity/TSS spikes.',
  },
  {
    id: 'feed_shock',
    label: 'Sudden COD / TSS Shock (2.4×)',
    shortLabel: 'Pollution Shock',
    severity: 'warning',
    description: 'Sudden organic/suspended-solids surge in the raw feed — rapid cake build-up and TMP rise.',
  },
  {
    id: 'strainer_clog',
    label: 'Strainer Clog / Cavitation',
    shortLabel: 'Kavitasyon',
    severity: 'critical',
    description: '200 µm basket strainer clogged — suction vacuum drops, flow falls 38%, the pump cavitates.',
  },
  {
    id: 'sensor_drift',
    label: 'TMP Sensor Drift (+0.72 bar)',
    shortLabel: 'Sensor Drift',
    severity: 'warning',
    description: 'PT-101/102 differential pressure transmitter calibration drift — false high TMP reading.',
  },
];

export interface MachineSimParams {
  feedTempC: number; // 10 - 45 °C (affects water dynamic viscosity via Andrade law)
  pollutionLoadFactor: number; // 0.5 - 2.5x inlet TSS/COD/metal load
  coagulantDoseMgL: number; // 0 - 100 mg/L PAC/FeCl3
  autoBackwashTmpBar: number; // 1.6 - 4.0 bar automatic PLC BW trigger
  autoBackwashDurationMin: number; // 2 - 8 min reverse hydraulic flush
  autoCipPermThresholdPct: number; // 45 - 75% permeability automatic CIP trigger
  autoCycleEnabled: boolean; // Autonomous PLC filtration -> BW -> CIP sequencing
  timeScale: MachineTimeScale;
  activeFault: MachineFaultType; // Field fault injection for SCADA protection testing
}

export interface MachineTelemetryPoint {
  min: number;
  tmpBar: number;
  flowM3Hr: number;
  permeabilityPct: number;
  foulingIndexPct: number;
  effluentCodMgL: number;
  mode: MachineOperatingMode;
  event?: 'backwash' | 'cip';
}

export interface MachineSimState {
  simMinutes: number;
  revFouling: number; // Reversible surface cake resistance (0..2.2)
  irrFouling: number; // Irreversible internal pore plugging resistance (0..2.2)
  foulingIndexPct: number; // 0..100 normalized visual fouling metric for 3D cartridge
  permeabilityPct: number; // 18..100% live permeability
  viscosityMPaS: number; // Temperature-corrected dynamic viscosity
  effectiveTmpBar: number;
  effectiveFlowM3Hr: number;
  effectiveFluxLmh: number;
  inletTssMgL: number;
  effluentTssMgL: number;
  inletCodMgL: number;
  effluentCodMgL: number;
  inletMetalMgL: number;
  effluentMetalMgL: number;
  effectiveRejectionPct: number;
  cumulativePermeateM3: number;
  cumulativeEnergyKwh: number;
  cipTankLevelPct: number; // 15..100% live 650 L buffer tank level
  activeAutoMode: MachineOperatingMode;
  phaseRemainingMin: number;
  backwashCount: number;
  cipCount: number;
  lastCycleEvent: { mode: 'backwash' | 'cip'; message: string; atMin: number } | null;
  activeFault: MachineFaultType;
  effluentTurbidityNtu: number;
  history: MachineTelemetryPoint[];
}

export const DEFAULT_MACHINE_SIM_PARAMS: MachineSimParams = {
  feedTempC: 25,
  pollutionLoadFactor: 1.0,
  coagulantDoseMgL: 45,
  autoBackwashTmpBar: 2.8,
  autoBackwashDurationMin: 4,
  autoCipPermThresholdPct: 58,
  autoCycleEnabled: true,
  timeScale: 10,
  activeFault: 'none',
};

/**
 * Computes temperature-corrected dynamic viscosity (mPa·s) using the Vogel-Fulcher-Tammann
 * empirical water viscosity curve anchored to the feed profile's base viscosity at its nominal temperature.
 */
export function computeWaterViscosityMPaS(tempC: number, feed: FeedProfile): number {
  const t = clamp(tempC, 5, 55);
  const tRef = clamp(feed.temperatureC, 5, 55);
  // Pure water viscosity VFT approximation (mPa·s): mu(T) = 0.02414 * 10^(247.8 / (T + 133.15))
  const muWaterT = 0.02414 * Math.pow(10, 247.8 / (t + 133.15));
  const muWaterRef = 0.02414 * Math.pow(10, 247.8 / (tRef + 133.15));
  const scaled = feed.viscosityMPaS * (muWaterT / Math.max(muWaterRef, 0.2));
  return Number(clamp(scaled, 0.45, 2.2).toFixed(3));
}

function evaluateSnapshotMetrics(
  simMinutes: number,
  revFouling: number,
  irrFouling: number,
  cipTankLevelPct: number,
  cumulativePermeateM3: number,
  cumulativeEnergyKwh: number,
  activeAutoMode: MachineOperatingMode,
  phaseRemainingMin: number,
  backwashCount: number,
  cipCount: number,
  lastCycleEvent: MachineSimState['lastCycleEvent'],
  history: MachineTelemetryPoint[],
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  params: MachineSimParams,
  plc: PlcControlState,
  baseTelemetry: PlcComputedTelemetry
): MachineSimState {
  const mat = MATERIAL_SPECS[genome.material];
  const viscosityMPaS = computeWaterViscosityMPaS(params.feedTempC, feed);
  const viscRatio = viscosityMPaS / Math.max(feed.viscosityMPaS, 0.35);

  const totalResistance = 1 + revFouling + irrFouling;
  const permeabilityPct = Number(clamp((1 / totalResistance) * 100, 18, 100).toFixed(1));
  // Visual fouling index maps cake + internal plugging cleanly to 0..100%
  const foulingIndexPct = Number(
    clamp(((revFouling * 0.72 + irrFouling * 1.15) / 1.45) * 100, 0, 100).toFixed(1)
  );

  const effectiveMode = params.autoCycleEnabled ? activeAutoMode : plc.operatingMode;

  let effectiveTmpBar = baseTelemetry.tmpBar;
  let effectiveFlowM3Hr = baseTelemetry.flowM3Hr;
  let effectiveFluxLmh = baseTelemetry.fluxLmh;

  const activeFault: MachineFaultType = params.activeFault ?? 'none';

  if (plc.powerOn && !plc.eStopActive && baseTelemetry.pumpRunning && !baseTelemetry.deadHeadBlocked) {
    if (effectiveMode === 'filtration') {
      // VFD maintains pressure envelope while Darcy-Hermia fouling + viscosity raise TMP and damp flux
      const resistanceTmpBoost = 1 + (totalResistance - 1) * 0.68;
      let rawTmp = clamp(
        baseTelemetry.tmpBar * viscRatio * resistanceTmpBoost,
        0.35,
        Math.min(mat.maxTmpBar, 5.4)
      );
      // Flux scales with effective TMP / (viscosity * totalResistance)
      let fluxRetentionFactor = clamp(
        (rawTmp / Math.max(baseTelemetry.tmpBar, 0.35)) / (viscRatio * totalResistance),
        0.24,
        1.25
      );

      // Apply field fault physics
      if (activeFault === 'fiber_break') {
        // Bypass rupture relieves TMP slightly while leaking unfiltered feed into permeate
        rawTmp = Math.max(0.35, rawTmp - 0.28);
        fluxRetentionFactor = Math.min(1.25, fluxRetentionFactor * 1.08);
      } else if (activeFault === 'strainer_clog') {
        // Suction starvation / cavitation drops pump discharge pressure & flow sharply
        rawTmp = Math.max(0.35, rawTmp * 0.68);
        fluxRetentionFactor = fluxRetentionFactor * 0.62;
      } else if (activeFault === 'sensor_drift') {
        // Calibration offset shifts reported TMP upward without changing true hydraulic flux
        rawTmp = clamp(rawTmp + 0.72, 0.35, 5.6);
      }

      effectiveTmpBar = Number(rawTmp.toFixed(2));
      effectiveFlowM3Hr = Number((baseTelemetry.flowM3Hr * fluxRetentionFactor).toFixed(1));
      effectiveFluxLmh = Number((baseTelemetry.fluxLmh * fluxRetentionFactor).toFixed(1));
    } else if (effectiveMode === 'backwash') {
      effectiveTmpBar = Number(clamp(1.85 * Math.pow(viscRatio, 0.4), 1.1, 3.0).toFixed(2));
      effectiveFlowM3Hr = Number((baseTelemetry.flowM3Hr * 0.95).toFixed(1));
      effectiveFluxLmh = Number((baseTelemetry.fluxLmh * 0.95).toFixed(1));
    } else {
      effectiveTmpBar = Number(clamp(1.25 * Math.pow(viscRatio, 0.35), 0.7, 2.2).toFixed(2));
      effectiveFlowM3Hr = Number((baseTelemetry.flowM3Hr * 0.65).toFixed(1));
      effectiveFluxLmh = Number((baseTelemetry.fluxLmh * 0.65).toFixed(1));
    }
  }

  // Real-time water quality mass balance driven by active membrane rejection + coagulation + fault injection
  const shockMult = activeFault === 'feed_shock' ? 2.4 : 1.0;
  const load = clamp(params.pollutionLoadFactor * shockMult, 0.5, 4.5);
  const coag = computeCoagulationEffect(params.coagulantDoseMgL);
  const inletTssMgL = Number((feed.tssMgL * load).toFixed(0));
  const inletCodMgL = Number((feed.codMgL * load).toFixed(0));
  const inletMetalMgL = Number((feed.dissolvedHeavyMetalsMgL * load).toFixed(1));

  // Slight dynamic secondary cake-layer sieving bonus (+0.4%) when surface cake forms
  const cakeBonus = Math.min(revFouling * 0.45, 0.6);
  const fiberBreakPenalty = activeFault === 'fiber_break' ? 32.5 : 0;
  const effectiveRejectionPct = Number(
    clamp(lowFi.rejectionPct + cakeBonus - fiberBreakPenalty, 38, 99.9).toFixed(2)
  );
  const rejFrac = effectiveRejectionPct / 100;

  const tssRej =
    activeFault === 'fiber_break'
      ? clamp(0.62 + rejFrac * 0.14, 0.58, 0.78)
      : clamp(0.95 + rejFrac * 0.049, 0.93, 0.999);
  const codRej = clamp(rejFrac * 0.68 + coag.codCoagBonusPct / 100, 0.22, 0.91);
  const metalRej = clamp((coag.metalPrecipPct / 100) * tssRej, 0, 0.85);

  const effluentTssMgL = Number((inletTssMgL * (1 - tssRej)).toFixed(1));
  const effluentCodMgL = Number((inletCodMgL * (1 - codRej)).toFixed(0));
  const effluentMetalMgL = Number((inletMetalMgL * (1 - metalRej)).toFixed(2));
  // Online permeate turbidimeter (NTU): nominal UF < 0.25 NTU, ruptured fiber spikes > 8 NTU
  const effluentTurbidityNtu = Number(
    clamp(
      activeFault === 'fiber_break'
        ? 6.8 + effluentTssMgL * 0.18
        : 0.06 + effluentTssMgL * 0.032,
      0.04,
      85
    ).toFixed(2)
  );

  return {
    simMinutes: Number(simMinutes.toFixed(1)),
    revFouling: Number(revFouling.toFixed(4)),
    irrFouling: Number(irrFouling.toFixed(4)),
    foulingIndexPct,
    permeabilityPct,
    viscosityMPaS,
    effectiveTmpBar,
    effectiveFlowM3Hr,
    effectiveFluxLmh,
    inletTssMgL,
    effluentTssMgL,
    inletCodMgL,
    effluentCodMgL,
    inletMetalMgL,
    effluentMetalMgL,
    effectiveRejectionPct,
    cumulativePermeateM3: Number(cumulativePermeateM3.toFixed(2)),
    cumulativeEnergyKwh: Number(cumulativeEnergyKwh.toFixed(2)),
    cipTankLevelPct: Number(clamp(cipTankLevelPct, 15, 100).toFixed(1)),
    activeAutoMode,
    phaseRemainingMin: Number(Math.max(0, phaseRemainingMin).toFixed(1)),
    backwashCount,
    cipCount,
    lastCycleEvent,
    activeFault,
    effluentTurbidityNtu,
    history,
  };
}

/**
 * Creates a clean initial dynamic simulation state for the 1:1 Filtration Machine
 * pre-populated with a short 20-minute startup trace so live charts are immediately informative.
 */
export function createMachineSimState(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  params: MachineSimParams,
  plc: PlcControlState,
  baseTelemetry: PlcComputedTelemetry
): MachineSimState {
  let state = evaluateSnapshotMetrics(
    0,
    0.02,
    0.005,
    86,
    0,
    0,
    plc.operatingMode,
    0,
    0,
    0,
    null,
    [],
    genome,
    lowFi,
    feed,
    params,
    plc,
    baseTelemetry
  );

  state.history = [
    {
      min: 0,
      tmpBar: state.effectiveTmpBar,
      flowM3Hr: state.effectiveFlowM3Hr,
      permeabilityPct: state.permeabilityPct,
      foulingIndexPct: state.foulingIndexPct,
      effluentCodMgL: state.effluentCodMgL,
      mode: state.activeAutoMode,
    },
  ];

  // Warm up 20 simulated minutes in 5-min increments so operator trend charts show immediate baseline dynamics
  for (let i = 0; i < 4; i++) {
    state = stepMachineSimulation(state, 5, genome, lowFi, feed, params, plc, baseTelemetry);
  }
  return state;
}

/**
 * Advances the membrane-coupled filtration machine simulation by `dtMinutes` simulated minutes.
 * Models Hermia reversible cake growth, irreversible internal pore plugging, temperature viscosity,
 * cumulative clean water & energy production, CIP tank draw/refill, and autonomous PLC BW/CIP sequencing.
 */
export function stepMachineSimulation(
  prev: MachineSimState,
  dtMinutes: number,
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  params: MachineSimParams,
  plc: PlcControlState,
  baseTelemetry: PlcComputedTelemetry
): MachineSimState {
  const dt = Math.max(dtMinutes, 0.05);
  const dtHours = dt / 60;
  const nextMin = prev.simMinutes + dt;

  // If power is OFF, E-Stop is active, or pump is stopped -> freeze hydraulics & fouling cleanly
  if (!plc.powerOn || plc.eStopActive || !baseTelemetry.pumpRunning || baseTelemetry.deadHeadBlocked) {
    const halted = evaluateSnapshotMetrics(
      nextMin,
      prev.revFouling,
      prev.irrFouling,
      prev.cipTankLevelPct,
      prev.cumulativePermeateM3,
      prev.cumulativeEnergyKwh,
      params.autoCycleEnabled ? prev.activeAutoMode : plc.operatingMode,
      prev.phaseRemainingMin,
      prev.backwashCount,
      prev.cipCount,
      prev.lastCycleEvent,
      prev.history,
      genome,
      lowFi,
      feed,
      params,
      plc,
      baseTelemetry
    );
    halted.history = [
      ...prev.history.slice(-59),
      {
        min: halted.simMinutes,
        tmpBar: halted.effectiveTmpBar,
        flowM3Hr: halted.effectiveFlowM3Hr,
        permeabilityPct: halted.permeabilityPct,
        foulingIndexPct: halted.foulingIndexPct,
        effluentCodMgL: halted.effluentCodMgL,
        mode: halted.activeAutoMode,
      },
    ];
    return halted;
  }

  const coag = computeCoagulationEffect(params.coagulantDoseMgL);
  const shockMult = params.activeFault === 'feed_shock' ? 2.4 : 1.0;
  const load = clamp(params.pollutionLoadFactor * shockMult, 0.5, 4.5);
  const bwEfficiency = clamp(lowFi.backwashRecoveryPct / 100, 0.45, 0.975);

  let mode: MachineOperatingMode = params.autoCycleEnabled ? prev.activeAutoMode : plc.operatingMode;
  let phaseRem = prev.phaseRemainingMin;
  let rev = prev.revFouling;
  let irr = prev.irrFouling;
  let tankPct = prev.cipTankLevelPct;
  let cumWater = prev.cumulativePermeateM3;
  let cumEnergy = prev.cumulativeEnergyKwh;
  let bwCount = prev.backwashCount;
  let cipCount = prev.cipCount;
  let lastCycleEvent = prev.lastCycleEvent;
  let pointEvent: 'backwash' | 'cip' | undefined;

  // Energy consumed over dtHours
  cumEnergy += baseTelemetry.powerKw * dtHours;

  if (mode === 'filtration') {
    // Produce net permeate water
    cumWater += prev.effectiveFlowM3Hr * dtHours;
    // Slowly refill 650 L CIP/BW buffer tank from clean permeate slip-stream
    tankPct = clamp(tankPct + dt * 0.45, 15, 96);

    // Membrane-specific fouling kinetics directly coupled to active genome & lowFi physics!
    const baseHourlyFouling = clamp((100 - lowFi.foulingRetentionPct) / 100, 0.035, 0.72) / 5.2;
    const taperMult = genome.taperRatio <= 1.0 ? 0.88 : 1.0 + (genome.taperRatio - 1.0) * 0.85;
    const hydroMult = clamp(0.75 + (genome.surfaceHydrophilicityDeg / 90) * 0.55, 0.78, 1.35);
    const fluxStressMult = clamp(prev.effectiveFluxLmh / Math.max(lowFi.criticalFluxLmh, 20), 0.55, 1.85);

    const totalFoulRateHr =
      baseHourlyFouling * load * coag.flocFoulingReduction * taperMult * hydroMult * fluxStressMult;
    const irrShare = clamp(lowFi.internalPluggingRiskPct / 125, 0.06, 0.58);
    const revShare = 1 - irrShare;

    rev = clamp(rev + totalFoulRateHr * revShare * dtHours * 2.4, 0, 2.0);
    irr = clamp(irr + totalFoulRateHr * irrShare * dtHours * 0.85, 0, 2.0);

    // Check autonomous PLC triggers for CIP or Backwash
    if (params.autoCycleEnabled) {
      const nextRes = 1 + rev + irr;
      const nextPermPct = (1 / nextRes) * 100;
      const viscRatio = computeWaterViscosityMPaS(params.feedTempC, feed) / Math.max(feed.viscosityMPaS, 0.35);
      const estTmp = baseTelemetry.tmpBar * viscRatio * (1 + (nextRes - 1) * 0.68);

      if (nextPermPct <= params.autoCipPermThresholdPct && irr > 0.14) {
        mode = 'cip';
        phaseRem = 15;
        cipCount += 1;
        pointEvent = 'cip';
        lastCycleEvent = {
          mode: 'cip',
          message: `Automatic CIP started (permeability ${nextPermPct.toFixed(0)}% ≤ ${params.autoCipPermThresholdPct}%)`,
          atMin: Number(nextMin.toFixed(1)),
        };
      } else if (estTmp >= params.autoBackwashTmpBar && rev > 0.08) {
        mode = 'backwash';
        phaseRem = params.autoBackwashDurationMin;
        bwCount += 1;
        pointEvent = 'backwash';
        lastCycleEvent = {
          mode: 'backwash',
          message: `Automatic backwash started (TMP ${estTmp.toFixed(2)} bar ≥ ${params.autoBackwashTmpBar.toFixed(1)} bar)`,
          atMin: Number(nextMin.toFixed(1)),
        };
      }
    }
  } else if (mode === 'backwash') {
    // Reverse hydraulic flush removes reversible surface cake proportional to membrane backwashRecoveryPct
    const bwDuration = Math.max(params.autoBackwashDurationMin, 2);
    const fracCleared = clamp(dt / bwDuration, 0.05, 1.0);
    const targetRev = rev * (1 - bwEfficiency * fracCleared);
    rev = Math.max(0.01, targetRev);
    tankPct = clamp(tankPct - dt * 5.2, 22, 96);

    if (params.autoCycleEnabled) {
      phaseRem -= dt;
      if (phaseRem <= 0) {
        rev = Math.max(0.01, rev * (1 - bwEfficiency * 0.4));
        mode = 'filtration';
        phaseRem = 0;
      }
    }
  } else {
    // Chemical CIP recirculation dissolves ~94% of irreversible internal plugging + surface cake
    const fracCleaned = clamp(dt / 15, 0.05, 1.0);
    rev = Math.max(0.005, rev * (1 - 0.92 * fracCleaned));
    irr = Math.max(0.005, irr * (1 - 0.88 * fracCleaned));
    tankPct = clamp(tankPct - dt * 1.4, 28, 96);

    if (params.autoCycleEnabled) {
      phaseRem -= dt;
      if (phaseRem <= 0) {
        rev = 0.01;
        irr = irr * 0.08;
        mode = 'filtration';
        phaseRem = 0;
      }
    }
  }

  const nextState = evaluateSnapshotMetrics(
    nextMin,
    rev,
    irr,
    tankPct,
    cumWater,
    cumEnergy,
    mode,
    phaseRem,
    bwCount,
    cipCount,
    lastCycleEvent,
    prev.history,
    genome,
    lowFi,
    feed,
    params,
    plc,
    baseTelemetry
  );

  nextState.history = [
    ...prev.history.slice(-59),
    {
      min: nextState.simMinutes,
      tmpBar: nextState.effectiveTmpBar,
      flowM3Hr: nextState.effectiveFlowM3Hr,
      permeabilityPct: nextState.permeabilityPct,
      foulingIndexPct: nextState.foulingIndexPct,
      effluentCodMgL: nextState.effluentCodMgL,
      mode: nextState.activeAutoMode,
      event: pointEvent,
    },
  ];

  return nextState;
}

/**
 * Merges live membrane fouling/viscosity/auto-cycle dynamics back into PlcComputedTelemetry
 * so the 3D HMI screen, 3D analog pressure gauges, 3D rotameter, and stack lights react in real time.
 */
export function mergeDynamicTelemetry(
  base: PlcComputedTelemetry,
  sim: MachineSimState,
  plc: PlcControlState,
  nominalFlowM3Hr: number
): PlcComputedTelemetry {
  if (!plc.powerOn || plc.eStopActive || !base.pumpRunning || base.deadHeadBlocked) {
    return base;
  }

  const alarms: PlcAlarm[] = [...base.alarms];
  if (sim.activeFault === 'fiber_break') {
    alarms.push({
      code: 'ALM-FBR-BRK',
      severity: 'critical',
      message: `CRITICAL: membrane fiber break! Effluent turbidity ${sim.effluentTurbidityNtu.toFixed(1)} NTU (TSS ${sim.effluentTssMgL} mg/L) — permeate diverted to drain.`,
    });
  } else if (sim.activeFault === 'strainer_clog') {
    alarms.push({
      code: 'ALM-PMP-CAV',
      severity: 'critical',
      message: `CRITICAL: 200 µm strainer clogged — pump suction vacuum dropped, cavitation risk! Flow down 38%.`,
    });
  } else if (sim.activeFault === 'feed_shock') {
    alarms.push({
      code: 'WRN-FEED-SHK',
      severity: 'warning',
      message: `WARNING: 2.4× sudden COD/TSS shock in raw feed (TSS ${sim.inletTssMgL} mg/L) — accelerated fouling active.`,
    });
  } else if (sim.activeFault === 'sensor_drift') {
    alarms.push({
      code: 'WRN-SNS-DRF',
      severity: 'warning',
      message: `WARNING: PT-101/102 differential pressure transmitter drifting +0.72 bar — calibration required.`,
    });
  }

  if (sim.effectiveTmpBar >= 3.8 && !alarms.some((a) => a.code === 'WRN-HI-TMP')) {
    alarms.push({
      code: 'WRN-HI-TMP',
      severity: 'warning',
      message: `High TMP (${sim.effectiveTmpBar.toFixed(2)} bar) — membrane fouling increased, backwash recommended.`,
    });
  }
  if (sim.permeabilityPct < 55 && !alarms.some((a) => a.code === 'WRN-LOW-PERM')) {
    alarms.push({
      code: 'WRN-LOW-PERM',
      severity: 'warning',
      message: `Membrane permeability dropped (${sim.permeabilityPct.toFixed(0)}%) — chemical CIP recommended.`,
    });
  }

  // Maintain exact gauge pressure identity: P_in = TMP + P_perm + dP_channel/2
  const inletPressureBar = Number(
    clamp(sim.effectiveTmpBar + base.permeatePressureBar + 0.12, 0.55, 6.5).toFixed(2)
  );
  const rotameterNorm =
    base.effectiveValves.permeate && plc.operatingMode === 'filtration'
      ? clamp((sim.effectiveFlowM3Hr / Math.max(nominalFlowM3Hr * 1.25, 1)) * 0.9, 0.06, 1.0)
      : plc.operatingMode === 'backwash'
        ? 0.28
        : 0.0;

  const hasCritical = alarms.some((a) => a.severity === 'critical');
  const hasWarning = alarms.some((a) => a.severity === 'warning');
  const stackLightState: PlcComputedTelemetry['stackLightState'] = hasCritical
    ? 'alarm_critical'
    : hasWarning
      ? 'alarm_warning'
      : plc.operatingMode;
  const statusLabel =
    sim.activeFault === 'fiber_break'
      ? 'CRITICAL: Fiber Break (Turbidity)'
      : sim.activeFault === 'strainer_clog'
        ? 'CRITICAL: Strainer Clogged / Cavitation'
        : base.statusLabel;

  return {
    ...base,
    tmpBar: sim.effectiveTmpBar,
    inletPressureBar,
    flowM3Hr: sim.effectiveFlowM3Hr,
    fluxLmh: sim.effectiveFluxLmh,
    rotameterNorm,
    alarms,
    stackLightState,
    statusLabel,
  };
}
