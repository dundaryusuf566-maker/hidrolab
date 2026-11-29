import { clamp, getMaterialCostUsdM2, MATERIAL_SPECS } from './lowFidelity';
import type { FeedProfile, LowFidelityResult, MembraneGenome, PolymerMaterial } from './types';

export type MaterialClassId = 'polymer' | 'ceramic' | 'composite';

export type ManufacturabilityVerdict = 'production_ready' | 'conditional' | 'high_risk';

export type MechanicalRiskLevel = 'safe' | 'caution' | 'critical';

export interface MaterialManufacturabilityGate {
  id: string;
  label: string;
  measured: string;
  target: string;
  status: 'pass' | 'warn' | 'fail';
}

export interface StressEnvelopePoint {
  loadLabel: string;
  pressureBar: number;
  vonMisesMPa: number;
  utilizationPct: number; // % of effective allowable strength
}

export interface MaterialStressAnalysisResult {
  materialClass: MaterialClassId;
  classLabel: string;
  formulationTitle: string;
  fabricationRoute: string;
  // Mechanical Properties (Porosity & Temperature Corrected)
  effectiveModulusMPa: number;
  effectiveStrengthMPa: number; // Yield (polymer/composite) or Flexural Fracture (ceramic)
  fractureToughnessMPaSqrtM: number;
  stressConcentrationKt: number;
  // Operating & Surge Stress State
  operatingVonMisesMPa: number;
  backwashVonMisesMPa: number;
  surgeVonMisesMPa: number;
  compactionStrainPct: number;
  burstPressureBar: number;
  structuralSafetyFactor: number;
  backwashFatigueCyclesK: number; // Thousands of cycles to fatigue onset
  stressUtilizationPct: number; // Operating von Mises / effectiveStrength * 100
  mechanicalRisk: MechanicalRiskLevel;
  stressEnvelope: StressEnvelopePoint[];
  // Manufacturability (DFM) Score & Process Checks
  manufacturabilityScore: number; // 0..100
  verdict: ManufacturabilityVerdict;
  verdictLabel: string;
  estimatedYieldPct: number; // First-pass manufacturing yield (%)
  relativeUnitCostIndex: number; // 1.0x baseline polymer
  maxProcessTempC: number;
  chemicalWindow: string;
  gates: MaterialManufacturabilityGate[];
  engineeringSummary: string;
}

export interface MaterialClassComparisonSuite {
  defaultClass: MaterialClassId;
  byClass: Record<MaterialClassId, MaterialStressAnalysisResult>;
}

export function inferMaterialClass(material: PolymerMaterial): MaterialClassId {
  return MATERIAL_SPECS[material].family === 'ceramic' ? 'ceramic' : 'polymer';
}

/** Polymer used as matrix/host when a ceramic genome is analysed in polymer/composite class. */
const DEFAULT_POLYMER_HOST: PolymerMaterial = 'PVDF';
/** Ceramic used when a polymer genome is analysed in the ceramic class. */
const DEFAULT_CERAMIC: PolymerMaterial = 'Ceramic_Al2O3';

/**
 * Evaluates material-class specific manufacturability (DFM) and solid-mechanics stress resistance
 * (Gibson-Ashby porous polymer, Rice-Duckworth sintered ceramic, Halpin-Tsai reinforced composite)
 * directly from the active MembraneGenome and operating FeedProfile.
 */
export function analyzeMaterialManufacturabilityAndStress(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  materialClass: MaterialClassId
): MaterialStressAnalysisResult {
  const eps = clamp(genome.porosity, 0.15, 0.78);
  const deltaUm = clamp(genome.thicknessUm, 20, 220);
  const skinUm = clamp(genome.skinThicknessUm, 0.3, 5.0);
  const taper = clamp(genome.taperRatio, 0.6, 1.8);
  const sigmaP = clamp(genome.poreSizeSigma, 0.08, 0.35);
  const tmpBar = Math.max(0.4, feed.operatingTmpBar);
  const tempC = clamp(feed.temperatureC, 8, 65);

  // Pore-edge geometric stress concentration factor K_t (Kirsch hole factor ~2.1 amplified by asymmetry & dispersion)
  const taperAsymPenalty = Math.abs(taper - 1.0) * 0.42;
  const poreDispersionPenalty = Math.max(0, sigmaP - 0.12) * 2.1;
  const stressConcentrationKt = Number(
    (2.05 + eps * 0.85 + taperAsymPenalty + poreDispersionPenalty).toFixed(2)
  );

  // Characteristic span-to-thickness bending geometry factor for feed-spacer supported porous membrane
  // Standard UF feed-spacer / underdrain channel bridge pitch a ≈ 1.25 mm (1250 µm); plate bending ~ 0.045 * (a / delta)^2 * TMP
  const effectiveSupportSpanUm = 1250;
  const slendernessRatio = effectiveSupportSpanUm / Math.max(deltaUm, 28);
  const baseBendingFactor = 0.045 * slendernessRatio * slendernessRatio;

  let classLabel: string;
  let formulationTitle: string;
  let fabricationRoute: string;
  let effectiveModulusMPa: number;
  let effectiveStrengthMPa: number;
  let fractureToughnessMPaSqrtM: number;
  let maxProcessTempC: number;
  let chemicalWindow: string;
  let relativeUnitCostIndex: number;
  let brittlenessPenalty = 0;

  if (materialClass === 'polymer') {
    classLabel = 'Polimer';
    const polyMat: PolymerMaterial =
      MATERIAL_SPECS[genome.material].family === 'polymer' ? genome.material : DEFAULT_POLYMER_HOST;
    const polySpec = MATERIAL_SPECS[polyMat];
    formulationTitle = `${polySpec.shortLabel} Asimetrik Faz-İnversiyon (NIPS/TIPS)`;
    fabricationRoute = polySpec.fabricationRoute;

    const bulkModulusMPa = polySpec.elasticModulusMPa;
    const bulkStrengthMPa = polySpec.tensileStrengthMPa; // 36 - 54 MPa
    // Thermal viscoelastic softening above 25 C
    const thermalSoftening = clamp(1 - Math.max(0, tempC - 25) * 0.0055, 0.72, 1.0);
    // Gibson-Ashby open-cell porous polymer scaling
    effectiveModulusMPa = bulkModulusMPa * Math.pow(1 - eps, 2.0) * thermalSoftening;
    effectiveStrengthMPa = bulkStrengthMPa * Math.pow(1 - eps, 1.5) * thermalSoftening;
    fractureToughnessMPaSqrtM = polySpec.fractureToughnessMPaSqrtM;
    maxProcessTempC = polySpec.maxProcessTempC;
    chemicalWindow = polySpec.cipResistance;
    relativeUnitCostIndex = Number((getMaterialCostUsdM2(polyMat) / 48).toFixed(2));
  } else if (materialClass === 'ceramic') {
    classLabel = 'Seramik';
    const cerMat: PolymerMaterial =
      MATERIAL_SPECS[genome.material].family === 'ceramic' ? genome.material : DEFAULT_CERAMIC;
    const cerSpec = MATERIAL_SPECS[cerMat];
    formulationTitle = `Monolitik ${cerSpec.shortLabel} Sinterlenmiş Seramik`;
    fabricationRoute = cerSpec.fabricationRoute;

    const bulkModulusMPa = cerSpec.elasticModulusMPa; // dense ceramic Young's modulus
    const bulkFlexuralStrengthMPa = cerSpec.flexuralStrengthMPa; // dense flexural strength
    // Rice-Duckworth exponential porosity degradation + Weibull flaw sensitivity to pore dispersion sigmaP
    const weibullFlawFactor = 1 / Math.sqrt(1 + 3.2 * sigmaP);
    effectiveModulusMPa = bulkModulusMPa * Math.exp(-3.15 * eps);
    effectiveStrengthMPa = bulkFlexuralStrengthMPa * Math.exp(-3.9 * eps) * weibullFlawFactor;
    fractureToughnessMPaSqrtM = cerSpec.fractureToughnessMPaSqrtM * Math.exp(-1.8 * eps);
    maxProcessTempC = cerSpec.maxProcessTempC;
    chemicalWindow = cerSpec.cipResistance;
    relativeUnitCostIndex = Number((getMaterialCostUsdM2(cerMat) / 48).toFixed(2));
    // Thin brittle ceramic skins suffer heightened micro-cracking risk during sintering/backwash shock
    brittlenessPenalty = (deltaUm < 65 ? (65 - deltaUm) * 0.45 : 0) + (sigmaP > 0.2 ? (sigmaP - 0.2) * 90 : 0);
  } else {
    classLabel = 'Kompozit';
    const hostMat: PolymerMaterial =
      MATERIAL_SPECS[genome.material].family === 'polymer' ? genome.material : DEFAULT_POLYMER_HOST;
    const hostSpec = MATERIAL_SPECS[hostMat];
    formulationTitle = `${hostSpec.shortLabel} + %18 Nano-Al₂O₃ / PET Destekli TFC Kompozit`;
    fabricationRoute =
      'Nano-Dolgulu Karma Matris Döküm + Dokusuz PET/PP Taşıyıcı Laminasyon + Arayüzey Kür';

    // Halpin-Tsai composite micromechanics: polymer matrix reinforced with 18 vol% nano-alumina + non-woven backing
    const matrixE = hostSpec.elasticModulusMPa;
    const fillerE = 320000;
    const phiF = 0.18;
    const xi = 2.4; // nano-platelet/rod aspect parameter
    const eta = (fillerE / matrixE - 1) / (fillerE / matrixE + xi);
    const compositeBulkE = matrixE * ((1 + xi * eta * phiF) / (1 - eta * phiF));
    const thermalRetention = clamp(1 - Math.max(0, tempC - 25) * 0.0025, 0.86, 1.0);
    const backingReinforcement = 1.48 + clamp((deltaUm - 40) / 280, 0, 0.28);

    effectiveModulusMPa = compositeBulkE * Math.pow(1 - eps, 1.65) * thermalRetention;
    effectiveStrengthMPa =
      Math.max(48, hostSpec.tensileStrengthMPa * 0.92) *
      Math.pow(1 - eps, 1.32) *
      backingReinforcement *
      thermalRetention;
    fractureToughnessMPaSqrtM = 4.4 * Math.pow(1 - eps * 0.45, 0.8);
    maxProcessTempC = 105;
    chemicalWindow = 'pH 1–13 · 3000 ppm NaOCl + Yüksek Hidrolik Darbe Dayanımı';
    relativeUnitCostIndex = 1.85;
  }

  // Convert TMP (bar -> MPa: 1 bar = 0.1 MPa) into peak local von Mises stress (MPa)
  const tmpMPa = tmpBar * 0.1;
  // Ceramic monolith supports transfer bending more stiffly across thick pore ribs; composite backing shares load
  const supportLoadShare =
    materialClass === 'composite' ? 0.68 : materialClass === 'ceramic' ? 0.78 : 1.0;

  const operatingVonMisesMPa = Number(
    (tmpMPa * (1.2 + baseBendingFactor * supportLoadShare) * stressConcentrationKt).toFixed(2)
  );
  const backwashPressureBar = Number((tmpBar * 1.65).toFixed(2));
  const surgePressureBar = Number((tmpBar * 2.25).toFixed(2));

  // Reverse hydraulic backwash imposes peel/tensile load on active skin; higher multiplier for brittle/layered walls
  const bwPeelFactor =
    materialClass === 'ceramic' ? 1.18 : materialClass === 'composite' ? 1.12 : 1.06;
  const backwashVonMisesMPa = Number((operatingVonMisesMPa * 1.65 * bwPeelFactor).toFixed(2));
  const surgeVonMisesMPa = Number((operatingVonMisesMPa * 2.25).toFixed(2));

  // Porous compaction strain under operating TMP (%)
  const compactionStrainPct = Number(
    clamp((tmpMPa / Math.max(effectiveModulusMPa, 12)) * 100 * (1 + 2.4 * eps), 0.001, 18.0).toFixed(3)
  );

  // Structural Safety Factor (using operating vs effective strength)
  const structuralSafetyFactor = Number(
    clamp(effectiveStrengthMPa / Math.max(operatingVonMisesMPa, 0.08), 0.3, 25.0).toFixed(2)
  );
  const burstPressureBar = Number(
    clamp(tmpBar * structuralSafetyFactor * 0.92, 0.8, 65.0).toFixed(1)
  );
  const stressUtilizationPct = Number(
    clamp((operatingVonMisesMPa / Math.max(effectiveStrengthMPa, 0.1)) * 100, 1, 180).toFixed(1)
  );

  // Basquin-type cyclic backwash fatigue life (thousands of cycles)
  const fatigueExponent = materialClass === 'ceramic' ? 5.2 : materialClass === 'composite' ? 6.4 : 4.6;
  const bwStressRatio = clamp(backwashVonMisesMPa / Math.max(effectiveStrengthMPa, 0.2), 0.05, 1.5);
  const backwashFatigueCyclesK = Number(
    clamp(12 * Math.pow(0.45 / bwStressRatio, fatigueExponent), 1.5, 2500).toFixed(1)
  );

  const stressEnvelope: StressEnvelopePoint[] = [
    {
      loadLabel: 'Normal İşletme (TMP)',
      pressureBar: Number(tmpBar.toFixed(1)),
      vonMisesMPa: operatingVonMisesMPa,
      utilizationPct: Number(clamp((operatingVonMisesMPa / effectiveStrengthMPa) * 100, 1, 160).toFixed(1)),
    },
    {
      loadLabel: 'Ters Yıkama (1.65× BW)',
      pressureBar: backwashPressureBar,
      vonMisesMPa: backwashVonMisesMPa,
      utilizationPct: Number(clamp((backwashVonMisesMPa / effectiveStrengthMPa) * 100, 1, 160).toFixed(1)),
    },
    {
      loadLabel: 'Su Darbesi Pik (2.25×)',
      pressureBar: surgePressureBar,
      vonMisesMPa: surgeVonMisesMPa,
      utilizationPct: Number(clamp((surgeVonMisesMPa / effectiveStrengthMPa) * 100, 1, 160).toFixed(1)),
    },
  ];

  // Material-specific Manufacturability (DFM) Gates
  const skinToWallRatioPct = Number(((skinUm / deltaUm) * 100).toFixed(2));
  const gates: MaterialManufacturabilityGate[] = [];

  if (materialClass === 'polymer') {
    const sfPass = structuralSafetyFactor >= 2.2 ? 'pass' : structuralSafetyFactor >= 1.5 ? 'warn' : 'fail';
    const compactionPass = compactionStrainPct <= 0.35 ? 'pass' : compactionStrainPct <= 0.85 ? 'warn' : 'fail';
    const poroPass = eps <= 0.62 ? 'pass' : eps <= 0.68 ? 'warn' : 'fail';
    const skinPass =
      skinUm >= 0.5 && skinToWallRatioPct <= 6.5 ? 'pass' : skinUm >= 0.4 ? 'warn' : 'fail';
    const tempPass = tempC <= maxProcessTempC - 15 ? 'pass' : tempC <= maxProcessTempC ? 'warn' : 'fail';

    gates.push(
      {
        id: 'poly_sf',
        label: 'Mekanik Akma Emniyeti (SF)',
        measured: `${structuralSafetyFactor.toFixed(2)}×`,
        target: '≥ 2.2×',
        status: sfPass,
      },
      {
        id: 'poly_compact',
        label: 'Gözenek Sıkışma (Compaction)',
        measured: `%${compactionStrainPct.toFixed(2)}`,
        target: '≤ %0.35',
        status: compactionPass,
      },
      {
        id: 'poly_poro',
        label: 'NIPS Faz-İnversiyon Gözeneklilik',
        measured: `%${(eps * 100).toFixed(0)}`,
        target: '≤ %62',
        status: poroPass,
      },
      {
        id: 'poly_skin',
        label: 'Aktif Deri Döküm Sürekliliği',
        measured: `${skinUm.toFixed(2)} µm`,
        target: '≥ 0.5 µm',
        status: skinPass,
      },
      {
        id: 'poly_temp',
        label: 'Termal Sürünme (Creep) Penceresi',
        measured: `${tempC.toFixed(0)} °C`,
        target: `≤ ${maxProcessTempC - 15} °C`,
        status: tempPass,
      }
    );
  } else if (materialClass === 'ceramic') {
    const wallPass = deltaUm >= 75 ? 'pass' : deltaUm >= 55 ? 'warn' : 'fail';
    const weibullPass = sigmaP <= 0.16 ? 'pass' : sigmaP <= 0.23 ? 'warn' : 'fail';
    const taperSinterPass =
      Math.abs(taper - 1.0) <= 0.35 ? 'pass' : Math.abs(taper - 1.0) <= 0.55 ? 'warn' : 'fail';
    const poroPass = eps <= 0.52 ? 'pass' : eps <= 0.6 ? 'warn' : 'fail';
    const sfPass = structuralSafetyFactor >= 3.0 ? 'pass' : structuralSafetyFactor >= 2.0 ? 'warn' : 'fail';

    gates.push(
      {
        id: 'cer_wall',
        label: 'Sinterleme Min. Destek Kalınlığı',
        measured: `${deltaUm.toFixed(0)} µm`,
        target: '≥ 75 µm',
        status: wallPass,
      },
      {
        id: 'cer_weibull',
        label: 'Weibull Çatlak & Gözenek Dağılımı',
        measured: `σ=${sigmaP.toFixed(2)}`,
        target: '≤ 0.16',
        status: weibullPass,
      },
      {
        id: 'cer_sinter',
        label: '1550 °C Çekme / Koniklik Stabilitesi',
        measured: `${taper.toFixed(2)}×`,
        target: '0.65–1.35×',
        status: taperSinterPass,
      },
      {
        id: 'cer_poro',
        label: 'Rice-Duckworth Gözeneklilik Limiti',
        measured: `%${(eps * 100).toFixed(0)}`,
        target: '≤ %52',
        status: poroPass,
      },
      {
        id: 'cer_sf',
        label: 'Kırılganlık Emniyet Katsayısı',
        measured: `${structuralSafetyFactor.toFixed(2)}×`,
        target: '≥ 3.0×',
        status: sfPass,
      }
    );
  } else {
    // Composite (TFC / Mixed-Matrix Nano-Reinforced)
    const sfPass = structuralSafetyFactor >= 2.6 ? 'pass' : structuralSafetyFactor >= 1.8 ? 'warn' : 'fail';
    const delamRatio = Number((backwashVonMisesMPa / Math.max(effectiveStrengthMPa * 0.55, 1)).toFixed(2));
    const delamPass = delamRatio <= 0.65 ? 'pass' : delamRatio <= 0.95 ? 'warn' : 'fail';
    const dispersionPass =
      genome.poreDiameterNm >= 18 && sigmaP <= 0.22 ? 'pass' : sigmaP <= 0.28 ? 'warn' : 'fail';
    const compactionPass = compactionStrainPct <= 0.18 ? 'pass' : compactionStrainPct <= 0.45 ? 'warn' : 'fail';
    const skinPass = skinUm >= 0.45 && deltaUm >= 45 ? 'pass' : 'warn';

    gates.push(
      {
        id: 'comp_sf',
        label: 'Hibrit Akma & Patlama Emniyeti',
        measured: `${structuralSafetyFactor.toFixed(2)}×`,
        target: '≥ 2.6×',
        status: sfPass,
      },
      {
        id: 'comp_delam',
        label: 'Ters Yıkama Arayüzey Delaminasyon',
        measured: `${(delamRatio * 100).toFixed(0)}%`,
        target: '≤ %65',
        status: delamPass,
      },
      {
        id: 'comp_disp',
        label: 'Nano-Dolgu Dispersiyon Uyumu',
        measured: `σ=${sigmaP.toFixed(2)}`,
        target: '≤ 0.22',
        status: dispersionPass,
      },
      {
        id: 'comp_compact',
        label: 'Anti-Sıkışma Modül Stabilitesi',
        measured: `%${compactionStrainPct.toFixed(3)}`,
        target: '≤ %0.18',
        status: compactionPass,
      },
      {
        id: 'comp_lam',
        label: 'TFC / Destek Laminasyon Kalınlığı',
        measured: `${deltaUm.toFixed(0)} / ${skinUm.toFixed(1)} µm`,
        target: '≥ 45 µm',
        status: skinPass,
      }
    );
  }

  // Composite Manufacturability Score (0..100)
  const gateScore = gates.reduce(
    (sum, g) => sum + (g.status === 'pass' ? 18 : g.status === 'warn' ? 10 : 2),
    0
  );
  const sfBonus = clamp((structuralSafetyFactor - 1.5) * 2.4, -10, 10);
  const manufacturabilityScore = Math.round(clamp(gateScore + sfBonus - brittlenessPenalty * 0.25, 18, 99));

  const failCount = gates.filter((g) => g.status === 'fail').length;
  const verdict: ManufacturabilityVerdict =
    failCount === 0 && manufacturabilityScore >= 78
      ? 'production_ready'
      : failCount <= 1 && manufacturabilityScore >= 56
        ? 'conditional'
        : 'high_risk';

  const verdictLabel =
    verdict === 'production_ready'
      ? 'Üretime Uygun'
      : verdict === 'conditional'
        ? 'Proses Revizyonu Önerilir'
        : 'Yüksek Üretim / Stres Riski';

  const mechanicalRisk: MechanicalRiskLevel =
    structuralSafetyFactor >= (materialClass === 'ceramic' ? 3.0 : 2.2) &&
    stressEnvelope[1].utilizationPct <= 70
      ? 'safe'
      : structuralSafetyFactor >= 1.4
        ? 'caution'
        : 'critical';

  const estimatedYieldPct = Number(
    clamp(
      (materialClass === 'polymer' ? 94 : materialClass === 'composite' ? 90 : 85) -
        (100 - manufacturabilityScore) * 0.34,
      48,
      98.5
    ).toFixed(1)
  );

  const engineeringSummary =
    materialClass === 'polymer'
      ? `${formulationTitle}: ${(eps * 100).toFixed(0)}% gözeneklilikte ${effectiveStrengthMPa.toFixed(1)} MPa etkin akma ve ${burstPressureBar.toFixed(1)} bar patlama dayanımı sunar (24s akı ${lowFi.flux24hLmh.toFixed(1)} LMH). ${compactionStrainPct > 0.35 ? 'Yüksek TMP altında gözenek sıkışmasını önlemek için kalınlık artırımı veya kompozit destek önerilir.' : 'NIPS seri döküm ve 1:1 kartuş üretimi için dengeli maliyet/esneklik profili sağlar.'}`
      : materialClass === 'ceramic'
        ? `${formulationTitle}: ${Math.round(effectiveModulusMPa / 1000)} GPa elastisite modülü ile neredeyse sıfır sıkışma (%${compactionStrainPct.toFixed(3)}) ve ${burstPressureBar.toFixed(1)} bar patlama direnci üretir. ${deltaUm < 75 || sigmaP > 0.18 ? 'İnce duvar veya geniş σ_p dağılımı 1550 °C sinterleme sonrası mikro-çatlak riskini artırır.' : 'Yüksek sıcaklık, buhar sterilizasyonu ve agresif CIP çevrimleri için en kararlı yapıdır.'}`
        : `${formulationTitle}: Nano-Al₂O₃ takviyesi ve dokusuz destek sayesinde polimere kıyasla yüksek modül (${Math.round(effectiveModulusMPa)} MPa) ve ${burstPressureBar.toFixed(1)} bar patlama direnci birleştirilir; ters yıkama yorulma ömrü ${backwashFatigueCyclesK.toFixed(0)}k çevrim düzeyindedir.`;

  return {
    materialClass,
    classLabel,
    formulationTitle,
    fabricationRoute,
    effectiveModulusMPa: Number(effectiveModulusMPa.toFixed(1)),
    effectiveStrengthMPa: Number(effectiveStrengthMPa.toFixed(1)),
    fractureToughnessMPaSqrtM: Number(fractureToughnessMPaSqrtM.toFixed(2)),
    stressConcentrationKt,
    operatingVonMisesMPa,
    backwashVonMisesMPa,
    surgeVonMisesMPa,
    compactionStrainPct,
    burstPressureBar,
    structuralSafetyFactor,
    backwashFatigueCyclesK,
    stressUtilizationPct,
    mechanicalRisk,
    stressEnvelope,
    manufacturabilityScore,
    verdict,
    verdictLabel,
    estimatedYieldPct,
    relativeUnitCostIndex,
    maxProcessTempC,
    chemicalWindow,
    gates,
    engineeringSummary,
  };
}

/**
 * Computes manufacturability & mechanical stress resistance across all 3 material classes
 * (Polymer, Ceramic, Composite) for side-by-side comparison inside CadStudioView.
 */
export function computeMaterialClassComparison(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile
): MaterialClassComparisonSuite {
  return {
    defaultClass: inferMaterialClass(genome.material),
    byClass: {
      polymer: analyzeMaterialManufacturabilityAndStress(genome, lowFi, feed, 'polymer'),
      ceramic: analyzeMaterialManufacturabilityAndStress(genome, lowFi, feed, 'ceramic'),
      composite: analyzeMaterialManufacturabilityAndStress(genome, lowFi, feed, 'composite'),
    },
  };
}
