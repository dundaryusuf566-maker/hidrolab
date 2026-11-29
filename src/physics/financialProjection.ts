import { clamp } from './lowFidelity';
import type {
  MembraneGenome,
  PlantEconomicsInputs,
  PlantEconomicsReport,
  PlantTwinConfig,
  PlantTwinState,
  PoreFatigueAnalysis,
} from './types';

export type FinancialRoiRating = 'attractive' | 'viable' | 'marginal' | 'unprofitable';

export interface OpexCostComponent {
  key: 'energy' | 'membrane' | 'chemical' | 'labor' | 'sludge';
  label: string;
  annualUsd: number;
  monthlyUsd: number;
  sharePct: number;
  detail: string;
}

export interface MonthlyProjectionPoint {
  month: number; // 1..12
  label: string;
  cumulativeOpexUsd: number;
  cumulativeEnergyUsd: number;
  cumulativeMembraneReserveUsd: number;
  cumulativeBenefitUsd: number;
  cumulativeNetSavingsUsd: number;
  remainingCapexUsd: number;
}

export interface RoiSensitivityScenario {
  id: 'baseline' | 'energy_surge' | 'short_life_shock';
  label: string;
  assumptionText: string;
  tariffUsdKwh: number;
  membraneLifetimeDays: number;
  annualOpex1YrUsd: number;
  opexDeltaPct: number;
  annualNetSavingsUsd: number;
  paybackYears: number | null;
  firstYearRoiPct: number;
}

export interface FinancialProjectionResult {
  // Membrane lifetime inputs (fatigue-coupled)
  membraneLifetimeDays: number;
  membraneLifetimeYears: number;
  ufMembraneReplacementUsdYr: number;
  polishingReplacementUsdYr: number;
  annualMembraneReplacementUsd: number;
  membraneSharePct: number;

  // Live energy inputs
  specificEnergyKwhM3: number;
  averagePowerKw: number;
  annualEnergyKwh: number;
  annualEnergyMwh: number;
  electricityTariffUsdKwh: number;
  annualEnergyCostUsd: number;
  energySharePct: number;
  energyPlusMembraneSharePct: number;

  // Other 1-year OPEX drivers
  annualChemicalCostUsd: number;
  annualMaintenanceLaborUsd: number;
  annualSludgeDisposalUsd: number;

  // 1-Year OPEX Totals
  annualOpex1YrUsd: number;
  monthlyOpexUsd: number;
  dailyOpexUsd: number;
  unitOpexUsdM3: number;
  annualNetWaterM3: number;
  opexBreakdown: OpexCostComponent[];

  // CapEx, Cash Flow & ROI / Payback
  totalCapexUsd: number;
  annualGrossBenefitUsd: number;
  annualNetSavingsUsd: number;
  estimatedPaybackYears: number | null;
  estimatedPaybackMonths: number | null;
  firstYearRoiPct: number;
  capexRecoveryIn1YrPct: number;
  roiRating: FinancialRoiRating;

  // 12-Month Cumulative Schedule & Sensitivity Scenarios
  monthlySchedule: MonthlyProjectionPoint[];
  sensitivityScenarios: RoiSensitivityScenario[];
  financialInsight: string;
}

/**
 * Converts the Pore Fatigue expected lifetime (days) into the service-life years used for
 * membrane replacement amortization. Shared by Financial Projection and Plant Economics so both
 * panels always amortize the UF membrane over the identical lifetime.
 */
export function fatigueLifetimeYears(expectedLifetimeDays: number): number {
  const days = Math.max(90, Math.round(expectedLifetimeDays));
  return Math.max(days / 365, 0.25);
}

function classifyRoiRating(paybackYears: number | null, annualNetSavingsUsd: number): FinancialRoiRating {
  if (annualNetSavingsUsd <= 0 || paybackYears === null) return 'unprofitable';
  if (paybackYears <= 2.5) return 'attractive';
  if (paybackYears <= 4.5) return 'viable';
  return 'marginal';
}

function formatYearsMonths(years: number): string {
  const wholeYears = Math.floor(years);
  const remMonths = Math.round((years - wholeYears) * 12);
  if (remMonths === 12) return `${wholeYears + 1} yr`;
  if (wholeYears <= 0) return `${Math.max(remMonths, 1)} mo`;
  if (remMonths === 0) return `${wholeYears} yr`;
  return `${wholeYears} yr ${remMonths} mo`;
}

/**
 * Computes a fatigue-coupled 1-year operating cost (OPEX) and estimated investment payback (ROI)
 * projection for PlantDigitalTwinView.
 *
 * Unlike static heuristic replacement factors, this model couples:
 *  1) Expected membrane service life (`poreFatigue.expectedLifetimeDays`) directly into annual
 *     membrane replacement amortization (`ufMembraneUsd / expectedLifetimeYears`).
 *  2) Live plant specific energy consumption (`twinState.specificEnergyKwhM3`, `annualEnergyKwh`)
 *     and industrial electricity tariff (`inputs.electricityTariffUsdKwh`) directly into annual energy OPEX.
 */
export function computeFinancialProjection(
  _genome: MembraneGenome,
  config: PlantTwinConfig,
  twinState: PlantTwinState,
  poreFatigue: PoreFatigueAnalysis,
  economics: PlantEconomicsReport,
  inputs: PlantEconomicsInputs
): FinancialProjectionResult {
  const operatingDaysYr = 355;
  const qRef = 2500;
  const qRatio = Math.max(config.designFlowM3Day, 200) / qRef;
  const membraneBulkFactor = clamp(Math.pow(qRatio, -0.085), 0.78, 1.18);

  // 1. Fatigue-driven membrane lifetime & annual replacement reserve
  const membraneLifetimeDays = Math.max(90, Math.round(poreFatigue.expectedLifetimeDays));
  const exactLifeYears = fatigueLifetimeYears(poreFatigue.expectedLifetimeDays);
  const membraneLifetimeYears = Number((membraneLifetimeDays / 365).toFixed(2));
  const ufMembraneReplacementUsdYr = Math.round(
    economics.capex.ufMembraneUsd / exactLifeYears
  );
  const polishingReplacementUsdYr =
    config.polishingStage === 'bypass'
      ? 0
      : Math.round((economics.polishingElementCount * 820 * membraneBulkFactor) / 4.0);
  const annualMembraneReplacementUsd = ufMembraneReplacementUsdYr + polishingReplacementUsdYr;

  // 2. Live energy consumption & electricity cost
  const annualEnergyKwh = Math.max(0, Math.round(economics.annualEnergyKwh));
  const annualEnergyMwh = Number((annualEnergyKwh / 1000).toFixed(1));
  const electricityTariffUsdKwh = clamp(inputs.electricityTariffUsdKwh, 0.03, 0.5);
  const annualEnergyCostUsd = Math.round(annualEnergyKwh * electricityTariffUsdKwh);

  // 3. Remaining annual OPEX lines aligned with PlantEconomicsReport
  const annualChemicalCostUsd = Math.max(0, Math.round(economics.opex.chemicalUsdYr));
  const annualMaintenanceLaborUsd = Math.max(0, Math.round(economics.opex.maintenanceLaborUsdYr));
  const annualSludgeDisposalUsd = Math.max(0, Math.round(economics.opex.sludgeDisposalUsdYr));

  // 4. Exact 1-Year OPEX summation
  const annualOpex1YrUsd =
    annualEnergyCostUsd +
    annualMembraneReplacementUsd +
    annualChemicalCostUsd +
    annualMaintenanceLaborUsd +
    annualSludgeDisposalUsd;
  const monthlyOpexUsd = Math.round(annualOpex1YrUsd / 12);
  const dailyOpexUsd = Math.round(annualOpex1YrUsd / operatingDaysYr);
  const annualNetWaterM3 = Math.max(1, economics.annualNetWaterM3);
  const unitOpexUsdM3 = Number((annualOpex1YrUsd / annualNetWaterM3).toFixed(3));

  const safeOpexDenom = Math.max(annualOpex1YrUsd, 1);
  const energySharePct = Number(((annualEnergyCostUsd / safeOpexDenom) * 100).toFixed(1));
  const membraneSharePct = Number(((annualMembraneReplacementUsd / safeOpexDenom) * 100).toFixed(1));
  const chemicalSharePct = Number(((annualChemicalCostUsd / safeOpexDenom) * 100).toFixed(1));
  const laborSharePct = Number(((annualMaintenanceLaborUsd / safeOpexDenom) * 100).toFixed(1));
  const sludgeSharePct = Number(
    Math.max(0, 100 - energySharePct - membraneSharePct - chemicalSharePct - laborSharePct).toFixed(1)
  );
  const energyPlusMembraneSharePct = Number((energySharePct + membraneSharePct).toFixed(1));

  const opexBreakdown: OpexCostComponent[] = [
    {
      key: 'energy',
      label: 'Energy (Pumps & Polishing)',
      annualUsd: annualEnergyCostUsd,
      monthlyUsd: Math.round(annualEnergyCostUsd / 12),
      sharePct: energySharePct,
      detail: `${annualEnergyMwh.toLocaleString('en-US')} MWh/yr · $${electricityTariffUsdKwh.toFixed(2)}/kWh`,
    },
    {
      key: 'membrane',
      label: 'Membrane Life Replacement Reserve',
      annualUsd: annualMembraneReplacementUsd,
      monthlyUsd: Math.round(annualMembraneReplacementUsd / 12),
      sharePct: membraneSharePct,
      detail: `based on ${membraneLifetimeDays.toLocaleString('en-US')} days (${membraneLifetimeYears.toFixed(2)} yr) life`,
    },
    {
      key: 'labor',
      label: 'Maintenance, Labor & Automation',
      annualUsd: annualMaintenanceLaborUsd,
      monthlyUsd: Math.round(annualMaintenanceLaborUsd / 12),
      sharePct: laborSharePct,
      detail: `${economics.ufSkidCount} skids · 355 operating days/yr`,
    },
    {
      key: 'chemical',
      label: 'Chemicals (Coagulant & CIP)',
      annualUsd: annualChemicalCostUsd,
      monthlyUsd: Math.round(annualChemicalCostUsd / 12),
      sharePct: chemicalSharePct,
      detail: `${config.coagulantDoseMgL} mg/L PAC + CIP every ${poreFatigue.effectiveCipIntervalDays} days`,
    },
    {
      key: 'sludge',
      label: 'Sludge & Concentrate Disposal',
      annualUsd: annualSludgeDisposalUsd,
      monthlyUsd: Math.round(annualSludgeDisposalUsd / 12),
      sharePct: sludgeSharePct,
      detail: `based on inlet TSS ${twinState.inletTssMgL} mg/L`,
    },
  ];

  // 5. CapEx, Annual Benefit, Net Cash Flow & Estimated ROI Payback
  const totalCapexUsd = Math.max(1, economics.capex.totalCapexUsd);
  const annualGrossBenefitUsd = Math.max(0, economics.annualGrossBenefitUsdYr);
  const annualNetSavingsUsd = annualGrossBenefitUsd - annualOpex1YrUsd;

  const estimatedPaybackYears =
    annualNetSavingsUsd > 0 ? Number((totalCapexUsd / annualNetSavingsUsd).toFixed(2)) : null;
  const estimatedPaybackMonths =
    estimatedPaybackYears !== null ? Math.round(estimatedPaybackYears * 12) : null;
  const firstYearRoiPct = Number(((annualNetSavingsUsd / totalCapexUsd) * 100).toFixed(1));
  const capexRecoveryIn1YrPct = Number(
    clamp((Math.max(annualNetSavingsUsd, 0) / totalCapexUsd) * 100, 0, 100).toFixed(1)
  );
  const roiRating = classifyRoiRating(estimatedPaybackYears, annualNetSavingsUsd);

  // 6. 12-Month Cumulative Operating Cost vs Water Recovery Benefit Schedule
  const monthlySchedule: MonthlyProjectionPoint[] = Array.from({ length: 12 }, (_, idx) => {
    const month = idx + 1;
    const isFinal = month === 12;
    const cumulativeOpexUsd = isFinal
      ? annualOpex1YrUsd
      : Math.round((annualOpex1YrUsd * month) / 12);
    const cumulativeEnergyUsd = isFinal
      ? annualEnergyCostUsd
      : Math.round((annualEnergyCostUsd * month) / 12);
    const cumulativeMembraneReserveUsd = isFinal
      ? annualMembraneReplacementUsd
      : Math.round((annualMembraneReplacementUsd * month) / 12);
    const cumulativeBenefitUsd = isFinal
      ? annualGrossBenefitUsd
      : Math.round((annualGrossBenefitUsd * month) / 12);
    const cumulativeNetSavingsUsd = cumulativeBenefitUsd - cumulativeOpexUsd;
    const remainingCapexUsd = Math.max(0, totalCapexUsd - Math.max(0, cumulativeNetSavingsUsd));

    return {
      month,
      label: `Month ${month}`,
      cumulativeOpexUsd,
      cumulativeEnergyUsd,
      cumulativeMembraneReserveUsd,
      cumulativeBenefitUsd,
      cumulativeNetSavingsUsd,
      remainingCapexUsd,
    };
  });

  // 7. Sensitivity Stress Scenarios (Energy +25% & Shortened Membrane Lifetime / Shock Load)
  const buildScenario = (
    id: RoiSensitivityScenario['id'],
    label: string,
    assumptionText: string,
    scenarioTariff: number,
    scenarioLifeDays: number
  ): RoiSensitivityScenario => {
    const safeLifeDays = Math.max(90, Math.round(scenarioLifeDays));
    const safeLifeYears = Math.max(safeLifeDays / 365, 0.25);
    const scenEnergyUsd = Math.round(annualEnergyKwh * scenarioTariff);
    const scenMembraneUsd =
      Math.round(economics.capex.ufMembraneUsd / safeLifeYears) + polishingReplacementUsdYr;
    const scenOpex =
      scenEnergyUsd +
      scenMembraneUsd +
      annualChemicalCostUsd +
      annualMaintenanceLaborUsd +
      annualSludgeDisposalUsd;
    const scenNet = annualGrossBenefitUsd - scenOpex;
    const scenPayback = scenNet > 0 ? Number((totalCapexUsd / scenNet).toFixed(2)) : null;
    const scenRoi = Number(((scenNet / totalCapexUsd) * 100).toFixed(1));
    const opexDeltaPct = Number((((scenOpex - annualOpex1YrUsd) / safeOpexDenom) * 100).toFixed(1));

    return {
      id,
      label,
      assumptionText,
      tariffUsdKwh: Number(scenarioTariff.toFixed(3)),
      membraneLifetimeDays: safeLifeDays,
      annualOpex1YrUsd: scenOpex,
      opexDeltaPct,
      annualNetSavingsUsd: scenNet,
      paybackYears: scenPayback,
      firstYearRoiPct: scenRoi,
    };
  };

  const shockScenario = poreFatigue.loadScenarios.find((s) => s.shockFactor >= 2.0);
  const stressedLifeDays =
    shockScenario && shockScenario.expectedDays < membraneLifetimeDays * 0.9
      ? shockScenario.expectedDays
      : Math.max(90, Math.round(membraneLifetimeDays * 0.65));

  const sensitivityScenarios: RoiSensitivityScenario[] = [
    buildScenario(
      'baseline',
      'Current Operation',
      `$${electricityTariffUsdKwh.toFixed(2)}/kWh · ${membraneLifetimeDays.toLocaleString('en-US')}-day life`,
      electricityTariffUsdKwh,
      membraneLifetimeDays
    ),
    buildScenario(
      'energy_surge',
      'Electricity Tariff +25%',
      `$${(electricityTariffUsdKwh * 1.25).toFixed(2)}/kWh · same membrane life`,
      electricityTariffUsdKwh * 1.25,
      membraneLifetimeDays
    ),
    buildScenario(
      'short_life_shock',
      'Heavy Shock / Short Life',
      `$${electricityTariffUsdKwh.toFixed(2)}/kWh · ${stressedLifeDays.toLocaleString('en-US')}-day life`,
      electricityTariffUsdKwh,
      stressedLifeDays
    ),
  ];

  // 8. Engineering Insight
  const dominantCostDriver =
    annualEnergyCostUsd >= annualMembraneReplacementUsd
      ? `energy use (${energySharePct.toFixed(1)}%, ${twinState.specificEnergyKwhM3.toFixed(2)} kWh/m³)`
      : `membrane replacement reserve (${membraneSharePct.toFixed(1)}%, ${membraneLifetimeDays.toLocaleString('en-US')}-day life)`;

  let financialInsight: string;
  if (estimatedPaybackYears !== null) {
    financialInsight =
      `Energy and membrane-life amortization make up ${energyPlusMembraneSharePct.toFixed(1)}% of the 1-year $${annualOpex1YrUsd.toLocaleString('en-US')} OPEX budget; the dominant cost driver is ${dominantCostDriver}. ` +
      `With $${annualNetSavingsUsd.toLocaleString('en-US')} net savings per year, the $${totalCapexUsd.toLocaleString('en-US')} investment pays back in about ${formatYearsMonths(estimatedPaybackYears)} (year-1 ROI ${firstYearRoiPct.toFixed(1)}%).`;
  } else {
    financialInsight =
      `At the current $${inputs.waterValueUsdM3.toFixed(2)}/m³ water value and discharge compliance, annual OPEX ($${annualOpex1YrUsd.toLocaleString('en-US')}) exceeds the gross water benefit ($${annualGrossBenefitUsd.toLocaleString('en-US')}). ` +
      `Enable the polishing stage (NF/RO) for reuse compliance, or reduce ${dominantCostDriver}.`;
  }

  return {
    membraneLifetimeDays,
    membraneLifetimeYears,
    ufMembraneReplacementUsdYr,
    polishingReplacementUsdYr,
    annualMembraneReplacementUsd,
    membraneSharePct,
    specificEnergyKwhM3: twinState.specificEnergyKwhM3,
    averagePowerKw: twinState.totalPowerKw,
    annualEnergyKwh,
    annualEnergyMwh,
    electricityTariffUsdKwh,
    annualEnergyCostUsd,
    energySharePct,
    energyPlusMembraneSharePct,
    annualChemicalCostUsd,
    annualMaintenanceLaborUsd,
    annualSludgeDisposalUsd,
    annualOpex1YrUsd,
    monthlyOpexUsd,
    dailyOpexUsd,
    unitOpexUsdM3,
    annualNetWaterM3,
    opexBreakdown,
    totalCapexUsd,
    annualGrossBenefitUsd,
    annualNetSavingsUsd,
    estimatedPaybackYears,
    estimatedPaybackMonths,
    firstYearRoiPct,
    capexRecoveryIn1YrPct,
    roiRating,
    monthlySchedule,
    sensitivityScenarios,
    financialInsight,
  };
}
