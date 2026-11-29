import type {
  FeedProfile,
  FeedScenarioId,
  IndustrialPoreStandardAudit,
  IndustrialStandardGate,
  IndustrialStandardGrade,
  LowFidelityResult,
  MaterialSpec,
  MembraneGenome,
  OptimizationWeights,
  PlantSizingEstimate,
  MaterialCostOverrides,
  PolymerMaterial,
} from './types';

/**
 * Membrane material catalogue (7 polymers + 4 ceramics).
 * Mechanical / chemical properties are approximate handbook-level values for screening; costs are
 * INDICATIVE defaults (see costNote) and can be overridden per material via setMaterialCostOverrides().
 */
export const MATERIAL_SPECS: Record<PolymerMaterial, MaterialSpec> = {
  PVDF: {
    id: 'PVDF',
    label: 'PVDF (Poliviniliden Florür)',
    shortLabel: 'PVDF',
    tensileStrengthMPa: 42,
    baseContactAngleDeg: 68,
    costPerM2Usd: 48,
    maxTmpBar: 4.5,
    cipResistance: 'pH 2–11 · 2000 ppm NaOCl',
    foulingFactor: 0.96,
    family: 'polymer',
    maxOperatingTempC: 60,
    baseSigma: 0.22,
    moduleAreaM2: 37,
    baseLifeYears: 7.0,
    chlorineBudgetPpmHr: 480_000,
    cyclicEnduranceDays: 3800,
    foulingResistanceBonus: 1.04,
    elasticModulusMPa: 1850,
    flexuralStrengthMPa: 55,
    fractureToughnessMPaSqrtM: 3.1,
    maxProcessTempC: 65,
    fabricationRoute: 'NIPS/TIPS Faz-İnversiyon Döküm + Polimerik Kartuş Enjeksiyon / SLS Taşıyıcı',
    costNote: 'Gösterge değer: polimerik UF modülleri tipik olarak ~20–80 $/m² aralığında; kullanıcı tarafından düzenlenebilir.',
  },
  PES: {
    id: 'PES',
    label: 'PES (Polietersülfon)',
    shortLabel: 'PES',
    tensileStrengthMPa: 54,
    baseContactAngleDeg: 52,
    costPerM2Usd: 56,
    maxTmpBar: 5.5,
    cipResistance: 'pH 1–13 · 1000 ppm NaOCl',
    foulingFactor: 0.85,
    family: 'polymer',
    maxOperatingTempC: 80,
    baseSigma: 0.18,
    moduleAreaM2: 37,
    baseLifeYears: 5.5,
    chlorineBudgetPpmHr: 195_000,
    cyclicEnduranceDays: 2850,
    foulingResistanceBonus: 0.88,
    elasticModulusMPa: 2450,
    flexuralStrengthMPa: 80,
    fractureToughnessMPaSqrtM: 2.3,
    maxProcessTempC: 85,
    fabricationRoute: 'NIPS/TIPS Faz-İnversiyon Döküm + Polimerik Kartuş Enjeksiyon / SLS Taşıyıcı',
    costNote: 'Gösterge değer: polimerik UF modülleri tipik olarak ~20–80 $/m² aralığında; kullanıcı tarafından düzenlenebilir.',
  },
  PSf: {
    id: 'PSf',
    label: 'PSf (Polisülfon)',
    shortLabel: 'PSf',
    tensileStrengthMPa: 70,
    baseContactAngleDeg: 72,
    costPerM2Usd: 42,
    maxTmpBar: 5.0,
    cipResistance: 'pH 2–13 · 200 ppm NaOCl',
    foulingFactor: 0.95,
    family: 'polymer',
    maxOperatingTempC: 75,
    baseSigma: 0.18,
    moduleAreaM2: 37,
    baseLifeYears: 5.0,
    chlorineBudgetPpmHr: 150_000,
    cyclicEnduranceDays: 2700,
    foulingResistanceBonus: 0.85,
    elasticModulusMPa: 2480,
    flexuralStrengthMPa: 106,
    fractureToughnessMPaSqrtM: 2.0,
    maxProcessTempC: 85,
    fabricationRoute: 'NIPS/TIPS Faz-İnversiyon Döküm + Polimerik Kartuş Enjeksiyon / SLS Taşıyıcı',
    costNote: 'Gösterge değer: polimerik UF modülleri tipik olarak ~20–80 $/m² aralığında; kullanıcı tarafından düzenlenebilir.',
  },
  PAN: {
    id: 'PAN',
    label: 'PAN (Poliakrilonitril)',
    shortLabel: 'PAN',
    tensileStrengthMPa: 28,
    baseContactAngleDeg: 52,
    costPerM2Usd: 38,
    maxTmpBar: 3.0,
    cipResistance: 'pH 2–10 · 500 ppm NaOCl',
    foulingFactor: 0.86,
    family: 'polymer',
    maxOperatingTempC: 45,
    baseSigma: 0.2,
    moduleAreaM2: 37,
    baseLifeYears: 4.5,
    chlorineBudgetPpmHr: 120_000,
    cyclicEnduranceDays: 2300,
    foulingResistanceBonus: 0.95,
    elasticModulusMPa: 2100,
    flexuralStrengthMPa: 40,
    fractureToughnessMPaSqrtM: 1.8,
    maxProcessTempC: 60,
    fabricationRoute: 'NIPS/TIPS Faz-İnversiyon Döküm + Polimerik Kartuş Enjeksiyon / SLS Taşıyıcı',
    costNote: 'Gösterge değer: polimerik UF modülleri tipik olarak ~20–80 $/m² aralığında; kullanıcı tarafından düzenlenebilir.',
  },
  CA: {
    id: 'CA',
    label: 'CA (Selüloz Asetat)',
    shortLabel: 'CA',
    tensileStrengthMPa: 45,
    baseContactAngleDeg: 55,
    costPerM2Usd: 30,
    maxTmpBar: 3.0,
    cipResistance: 'pH 4–6.5 · ≤1 ppm sürekli Cl₂ (hidroliz sınırlı)',
    foulingFactor: 0.9,
    family: 'polymer',
    maxOperatingTempC: 35,
    baseSigma: 0.2,
    moduleAreaM2: 37,
    baseLifeYears: 3.0,
    chlorineBudgetPpmHr: 60_000,
    cyclicEnduranceDays: 1500,
    foulingResistanceBonus: 0.92,
    elasticModulusMPa: 1600,
    flexuralStrengthMPa: 60,
    fractureToughnessMPaSqrtM: 1.2,
    maxProcessTempC: 40,
    fabricationRoute: 'NIPS Faz-İnversiyon (Aseton/Formamid) + Tavlama',
    costNote: 'Gösterge değer: polimerik UF modülleri tipik olarak ~20–80 $/m² aralığında; kullanıcı tarafından düzenlenebilir.',
  },
  PP: {
    id: 'PP',
    label: 'PP (Polipropilen)',
    shortLabel: 'PP',
    tensileStrengthMPa: 33,
    baseContactAngleDeg: 100,
    costPerM2Usd: 25,
    maxTmpBar: 2.5,
    cipResistance: 'pH 1–14 · oksidanlara zayıf (<100 ppm NaOCl)',
    foulingFactor: 1.22,
    family: 'polymer',
    maxOperatingTempC: 60,
    baseSigma: 0.26,
    moduleAreaM2: 37,
    baseLifeYears: 4.0,
    chlorineBudgetPpmHr: 25_000,
    cyclicEnduranceDays: 3000,
    foulingResistanceBonus: 0.86,
    elasticModulusMPa: 1400,
    flexuralStrengthMPa: 40,
    fractureToughnessMPaSqrtM: 3.0,
    maxProcessTempC: 90,
    fabricationRoute: 'TIPS / Eriyik Germe (MSCS) + Hidrofilik Aşılama',
    costNote: 'Gösterge değer: polimerik UF modülleri tipik olarak ~20–80 $/m² aralığında; kullanıcı tarafından düzenlenebilir.',
  },
  PTFE: {
    id: 'PTFE',
    label: 'PTFE (Genişletilmiş Floropolimer)',
    shortLabel: 'PTFE',
    tensileStrengthMPa: 36,
    baseContactAngleDeg: 82,
    costPerM2Usd: 78,
    maxTmpBar: 4.0,
    cipResistance: 'pH 0–14 · Yüksek Solvent Direnci',
    foulingFactor: 1.12,
    family: 'polymer',
    maxOperatingTempC: 80,
    baseSigma: 0.22,
    moduleAreaM2: 37,
    baseLifeYears: 7.0,
    chlorineBudgetPpmHr: 950_000,
    cyclicEnduranceDays: 4200,
    foulingResistanceBonus: 1.08,
    elasticModulusMPa: 680,
    flexuralStrengthMPa: 20,
    fractureToughnessMPaSqrtM: 2.6,
    maxProcessTempC: 95,
    fabricationRoute: 'Pasta Ekstrüzyon + Çift Eksenli Gerdirme (ePTFE) + Plazma Hidrofilizasyon',
    costNote: 'Gösterge değer: polimerik UF modülleri tipik olarak ~20–80 $/m² aralığında; kullanıcı tarafından düzenlenebilir.',
  },
  Ceramic_Al2O3: {
    id: 'Ceramic_Al2O3',
    label: 'Seramik α-Al₂O₃',
    shortLabel: 'α-Al₂O₃',
    tensileStrengthMPa: 135,
    baseContactAngleDeg: 28,
    costPerM2Usd: 165,
    maxTmpBar: 10.0,
    cipResistance: 'pH 0–14 · Buhar Sterilizasyonu',
    foulingFactor: 0.64,
    family: 'ceramic',
    maxOperatingTempC: 150,
    baseSigma: 0.14,
    moduleAreaM2: 18,
    baseLifeYears: 12.0,
    chlorineBudgetPpmHr: 2_600_000,
    cyclicEnduranceDays: 7200,
    foulingResistanceBonus: 1.28,
    elasticModulusMPa: 340000,
    flexuralStrengthMPa: 285,
    fractureToughnessMPaSqrtM: 3.6,
    maxProcessTempC: 250,
    fabricationRoute: 'Seramik Hamur Ekstrüzyon / LCM Stereolitografi + 1550 °C Sinterleme + Sol-Jel Nano Deri',
    costNote: 'Gösterge değer: seramik modüller büyük ölçekte ~100 $/m², geleneksel üretimde 500–3000 $/m² aralığında raporlanır; kullanıcı tarafından düzenlenebilir.',
  },
  Ceramic_TiO2: {
    id: 'Ceramic_TiO2',
    label: 'Seramik TiO₂ (Titanya)',
    shortLabel: 'TiO₂',
    tensileStrengthMPa: 110,
    baseContactAngleDeg: 24,
    costPerM2Usd: 260,
    maxTmpBar: 10.0,
    cipResistance: 'pH 0–14 · Oksidan & UV/Fotokatalitik Dayanım',
    foulingFactor: 0.62,
    family: 'ceramic',
    maxOperatingTempC: 150,
    baseSigma: 0.13,
    moduleAreaM2: 18,
    baseLifeYears: 12.0,
    chlorineBudgetPpmHr: 2_400_000,
    cyclicEnduranceDays: 7000,
    foulingResistanceBonus: 1.3,
    elasticModulusMPa: 230000,
    flexuralStrengthMPa: 150,
    fractureToughnessMPaSqrtM: 2.8,
    maxProcessTempC: 250,
    fabricationRoute: 'Al₂O₃ Destek Üzerine TiO₂ Sol-Jel Kaplama + 450–1000 °C Kalsinasyon',
    costNote: 'Gösterge değer: seramik modüller büyük ölçekte ~100 $/m², geleneksel üretimde 500–3000 $/m² aralığında raporlanır; kullanıcı tarafından düzenlenebilir.',
  },
  Ceramic_ZrO2: {
    id: 'Ceramic_ZrO2',
    label: 'Seramik ZrO₂ (Zirkonya)',
    shortLabel: 'ZrO₂',
    tensileStrengthMPa: 210,
    baseContactAngleDeg: 30,
    costPerM2Usd: 320,
    maxTmpBar: 12.0,
    cipResistance: 'pH 0–14 · Yüksek Alkali & Buhar Dayanımı',
    foulingFactor: 0.63,
    family: 'ceramic',
    maxOperatingTempC: 150,
    baseSigma: 0.12,
    moduleAreaM2: 18,
    baseLifeYears: 14.0,
    chlorineBudgetPpmHr: 2_800_000,
    cyclicEnduranceDays: 8000,
    foulingResistanceBonus: 1.26,
    elasticModulusMPa: 205000,
    flexuralStrengthMPa: 900,
    fractureToughnessMPaSqrtM: 7.0,
    maxProcessTempC: 250,
    fabricationRoute: 'Y-Stabilize ZrO₂ Sol-Jel / Slip Döküm + 1400 °C Sinterleme',
    costNote: 'Gösterge değer: seramik modüller büyük ölçekte ~100 $/m², geleneksel üretimde 500–3000 $/m² aralığında raporlanır; kullanıcı tarafından düzenlenebilir.',
  },
  Ceramic_SiC: {
    id: 'Ceramic_SiC',
    label: 'Seramik SiC (Silisyum Karbür)',
    shortLabel: 'SiC',
    tensileStrengthMPa: 170,
    baseContactAngleDeg: 18,
    costPerM2Usd: 450,
    maxTmpBar: 12.0,
    cipResistance: 'pH 0–14 · Ozon, Klor & Yüksek Sıcaklık',
    foulingFactor: 0.55,
    family: 'ceramic',
    maxOperatingTempC: 150,
    baseSigma: 0.12,
    moduleAreaM2: 18,
    baseLifeYears: 15.0,
    chlorineBudgetPpmHr: 3_200_000,
    cyclicEnduranceDays: 9000,
    foulingResistanceBonus: 1.38,
    elasticModulusMPa: 410000,
    flexuralStrengthMPa: 400,
    fractureToughnessMPaSqrtM: 3.5,
    maxProcessTempC: 250,
    fabricationRoute: 'Rekristalize SiC (R-SiC) 2000 °C+ Sinterleme / Al₂O₃ Üzerine LPCVD SiC',
    costNote: 'Gösterge değer: seramik modüller büyük ölçekte ~100 $/m², geleneksel üretimde 500–3000 $/m² aralığında raporlanır; kullanıcı tarafından düzenlenebilir.',
  },
};

export const ALL_MATERIALS = Object.keys(MATERIAL_SPECS) as PolymerMaterial[];

export function isCeramicMaterial(material: PolymerMaterial): boolean {
  return MATERIAL_SPECS[material].family === 'ceramic';
}

// ---------------------------------------------------------------------------------------------
// User-editable material costs. Kept as module state so every evaluateLowFidelity() call site
// (GA, plant twin, Pareto benchmark, CAD studio) automatically uses the same prices.
// ---------------------------------------------------------------------------------------------
export const MATERIAL_COST_BOUNDS = { min: 1, max: 5000 } as const;
let activeMaterialCostOverrides: MaterialCostOverrides = {};

/** Validates a cost override map: keeps only known materials with finite, bounded $/m² values. */
export function sanitizeMaterialCostOverrides(raw: unknown): MaterialCostOverrides {
  const out: MaterialCostOverrides = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const mat of ALL_MATERIALS) {
    const v = (raw as Record<string, unknown>)[mat];
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[mat] = Number(clamp(v, MATERIAL_COST_BOUNDS.min, MATERIAL_COST_BOUNDS.max).toFixed(2));
    }
  }
  return out;
}

export function setMaterialCostOverrides(overrides: MaterialCostOverrides): void {
  activeMaterialCostOverrides = sanitizeMaterialCostOverrides(overrides);
}

export function getMaterialCostOverrides(): MaterialCostOverrides {
  return { ...activeMaterialCostOverrides };
}

/** Effective membrane material cost ($/m²): user override if set, otherwise the catalogue default. */
export function getMaterialCostUsdM2(material: PolymerMaterial): number {
  return activeMaterialCostOverrides[material] ?? MATERIAL_SPECS[material].costPerM2Usd;
}

/** Validates the set of materials the GA may explore; falls back to all materials. */
export function sanitizeAllowedMaterials(raw: unknown): PolymerMaterial[] {
  if (!Array.isArray(raw)) return [...ALL_MATERIALS];
  const allowed = ALL_MATERIALS.filter((m) => raw.includes(m));
  return allowed.length > 0 ? allowed : [...ALL_MATERIALS];
}

export const FEED_PROFILES: Record<FeedScenarioId, FeedProfile> = {
  textile: {
    id: 'textile',
    name: 'Tekstil Boyahane Atık Suyu',
    shortName: 'Tekstil Boyahane',
    description: 'Yüksek renkli reaktif boya kolloidleri ve lif kalıntıları içeren 35 °C proses çıkışı.',
    viscosityMPaS: 0.82,
    temperatureC: 35,
    operatingTmpBar: 2.4,
    tssMgL: 420,
    codMgL: 1240,
    dissolvedHeavyMetalsMgL: 4.5,
    tdsMgL: 3400,
    particleMeanNm: 48,
    particleSigmaLog: 0.42,
    foulingAffinity: 1.15,
    targetRejectionPct: 95.0,
    targetFluxLmh: 85,
  },
  oily: {
    id: 'oily',
    name: 'Petrokimya Yağlı Emülsiyon',
    shortName: 'Petrokimya Yağlı',
    description: 'Hidrofobik yüzeylerde hızlı tıkanma yapan emülsifiye hidrokarbon damlacıkları.',
    viscosityMPaS: 1.12,
    temperatureC: 28,
    operatingTmpBar: 2.0,
    tssMgL: 680,
    codMgL: 2450,
    dissolvedHeavyMetalsMgL: 8.2,
    tdsMgL: 5100,
    particleMeanNm: 68,
    particleSigmaLog: 0.48,
    foulingAffinity: 1.55,
    targetRejectionPct: 96.5,
    targetFluxLmh: 72,
  },
  heavy_metal: {
    id: 'heavy_metal',
    name: 'Ağır Metal & Galvaniz Atık Suyu',
    shortName: 'Ağır Metal / Galvaniz',
    description: 'Yüksek askıda katı, metal hidroksit kolloidleri ve çözünmüş Cr⁶⁺/Ni²⁺/Zn²⁺ içeren ağır sanayi çıkışı.',
    viscosityMPaS: 1.06,
    temperatureC: 30,
    operatingTmpBar: 2.6,
    tssMgL: 1150,
    codMgL: 890,
    dissolvedHeavyMetalsMgL: 68.0,
    tdsMgL: 4600,
    particleMeanNm: 55,
    particleSigmaLog: 0.46,
    foulingAffinity: 1.48,
    targetRejectionPct: 97.5,
    targetFluxLmh: 68,
  },
  municipal_mbr: {
    id: 'municipal_mbr',
    name: 'Kentsel MBR Biyoreaktör',
    shortName: 'Kentsel MBR',
    description: 'Düşük vakum basıncında çalışan aktif çamur flokları ve biyopolimer (EPS) karışımı.',
    viscosityMPaS: 1.02,
    temperatureC: 22,
    operatingTmpBar: 0.6,
    tssMgL: 8500,
    codMgL: 520,
    dissolvedHeavyMetalsMgL: 0.6,
    tdsMgL: 1150,
    particleMeanNm: 95,
    particleSigmaLog: 0.52,
    foulingAffinity: 1.25,
    targetRejectionPct: 98.0,
    targetFluxLmh: 38,
  },
  pharma: {
    id: 'pharma',
    name: 'İlaç & Kimya İnce Kolloid',
    shortName: 'İlaç Proses',
    description: 'Düşük moleküler ağırlıklı aktif bileşenler ve 15–45 nm ince kolloidal fraksiyon.',
    viscosityMPaS: 0.96,
    temperatureC: 25,
    operatingTmpBar: 3.6,
    tssMgL: 240,
    codMgL: 1860,
    dissolvedHeavyMetalsMgL: 3.2,
    tdsMgL: 2900,
    particleMeanNm: 26,
    particleSigmaLog: 0.36,
    foulingAffinity: 0.92,
    targetRejectionPct: 94.0,
    targetFluxLmh: 62,
  },
  custom: {
    id: 'custom',
    name: 'Özel Tesis / Laboratuvar Profili',
    shortName: 'Özel Profil',
    description:
      'Kullanıcı laboratuvar analiz verileriyle (AKM, KOİ, ağır metal, partikül çapı, sıcaklık) tanımlanmış özel atık su profili.',
    viscosityMPaS: 0.98,
    temperatureC: 25,
    operatingTmpBar: 2.2,
    tssMgL: 520,
    codMgL: 1400,
    dissolvedHeavyMetalsMgL: 12.0,
    tdsMgL: 3400,
    particleMeanNm: 48,
    particleSigmaLog: 0.42,
    foulingAffinity: 1.2,
    targetRejectionPct: 96.0,
    targetFluxLmh: 75,
  },
};

/**
 * Estimates pure water dynamic viscosity (mPa·s) at temperature T (°C) via NIST-accurate VFT law.
 */
export function estimateWaterViscosityMPaS(tempC: number): number {
  const t = clamp(tempC, 5, 65);
  return Number((0.02414 * Math.pow(10, 247.8 / (t + 133.15))).toFixed(3));
}

/**
 * Sanitizes and bounds user-entered laboratory wastewater analysis into a valid FeedProfile.
 */
export function sanitizeCustomFeed(
  patch: Partial<Omit<FeedProfile, 'id'>>,
  base: FeedProfile = FEED_PROFILES.custom
): FeedProfile {
  const temperatureC = Number(clamp(patch.temperatureC ?? base.temperatureC, 5, 65).toFixed(1));
  const viscosityMPaS = Number(
    clamp(
      patch.viscosityMPaS ??
        (patch.temperatureC !== undefined
          ? estimateWaterViscosityMPaS(temperatureC)
          : base.viscosityMPaS),
      0.4,
      3.5
    ).toFixed(3)
  );
  const name = (patch.name ?? base.name).trim() || 'Özel Tesis / Laboratuvar Profili';
  return {
    id: 'custom',
    name,
    shortName: name.length > 18 ? `${name.slice(0, 17)}…` : name,
    description:
      (patch.description ?? base.description).trim() ||
      'Laboratuvar analiz değerleriyle oluşturulmuş özel atık su profili.',
    viscosityMPaS,
    temperatureC,
    operatingTmpBar: Number(clamp(patch.operatingTmpBar ?? base.operatingTmpBar, 0.4, 4.5).toFixed(2)),
    tssMgL: Math.round(clamp(patch.tssMgL ?? base.tssMgL, 10, 12000)),
    codMgL: Math.round(clamp(patch.codMgL ?? base.codMgL, 20, 12000)),
    dissolvedHeavyMetalsMgL: Number(
      clamp(patch.dissolvedHeavyMetalsMgL ?? base.dissolvedHeavyMetalsMgL, 0, 300).toFixed(1)
    ),
    tdsMgL: Math.round(clamp(patch.tdsMgL ?? base.tdsMgL, 100, 35000)),
    particleMeanNm: Math.round(clamp(patch.particleMeanNm ?? base.particleMeanNm, 15, 250)),
    particleSigmaLog: Number(
      clamp(patch.particleSigmaLog ?? base.particleSigmaLog, 0.2, 0.7).toFixed(2)
    ),
    foulingAffinity: Number(
      clamp(patch.foulingAffinity ?? base.foulingAffinity, 0.6, 1.75).toFixed(2)
    ),
    targetRejectionPct: Number(
      clamp(patch.targetRejectionPct ?? base.targetRejectionPct, 75, 99.5).toFixed(1)
    ),
    targetFluxLmh: Math.round(clamp(patch.targetFluxLmh ?? base.targetFluxLmh, 20, 160)),
  };
}

export const GENOME_BOUNDS = {
  poreDiameterNm: { min: 12, max: 120 },
  porosity: { min: 0.18, max: 0.72 },
  thicknessUm: { min: 25, max: 180 },
  skinThicknessUm: { min: 0.4, max: 4.0 },
  tortuosity: { min: 1.05, max: 2.6 },
  taperRatio: { min: 0.65, max: 1.75 },
  poreSizeSigma: { min: 0.08, max: 0.34 },
  surfaceHydrophilicityDeg: { min: 22, max: 92 },
  zetaPotentialMv: { min: -55, max: -5 },
} as const;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Ferry-Faxen steric rejection model for a rigid spherical particle of ratio
 * lambda = d_particle / d_pore traversing a cylindrical/tapered pore.
 */
export function ferryStericRejection(lambda: number): number {
  if (lambda <= 0) return 0;
  if (lambda >= 1) return 1;
  const oneMinus = 1 - lambda;
  const stericPartition = oneMinus * oneMinus;
  const hydrodynamicFactor = (2 - stericPartition) * Math.exp(-0.7146 * lambda * lambda);
  const sievingCoeff = stericPartition * hydrodynamicFactor;
  return clamp(1 - sievingCoeff, 0, 1);
}

/**
 * Effective mean selective throat diameter (d_50) accounting for asymmetric taper.
 */
export function computeEffectiveThroatNm(genome: MembraneGenome): number {
  const throatFactor =
    genome.taperRatio < 1
      ? 1 - 0.22 * (1 - genome.taperRatio)
      : 1 / (1 + 0.16 * (genome.taperRatio - 1));
  return genome.poreDiameterNm * throatFactor;
}

/**
 * Computes flow-weighted steric passage of a single monodisperse UF challenge particle (60 nm
 * EPA / ASTM F838 colloidal/viral integrity standard) across a membrane with log-normal pore-size
 * dispersion sigma_p. Hagen-Poiseuille weighting scales each pore's volumetric flow by d_pore^4.
 */
export function computeReferenceLrv(
  meanFlowPoreNm: number,
  poreSizeSigma: number,
  referenceParticleNm = 60,
  zetaPotentialMv = -28
): number {
  const sigma = clamp(poreSizeSigma, 0.05, 0.45);
  // Subtle Debye-layer effective pore narrowing from strong negative zeta potential (0.3 - 2.2 nm)
  const debyeShrinkNm = clamp((Math.abs(zetaPotentialMv) - 5) * 0.04, 0, 2.2);
  const steps = 36;
  const zMin = -3.2;
  const zMax = 3.8; // extend upper tail to catch oversized defect pores accurately
  const dz = (zMax - zMin) / steps;

  let flowTotal = 0;
  let flowPassed = 0;

  for (let i = 0; i < steps; i++) {
    const z = zMin + (i + 0.5) * dz;
    const dPore = Math.max(meanFlowPoreNm * Math.exp(z * sigma) - debyeShrinkNm, 2);
    const pdf = Math.exp(-0.5 * z * z);
    // Volumetric flow through a pore scales as d^4 (Poiseuille)
    const flowWeight = pdf * Math.pow(dPore / Math.max(meanFlowPoreNm, 1), 4);
    const rej = ferryStericRejection(referenceParticleNm / dPore);
    flowTotal += flowWeight;
    flowPassed += flowWeight * (1 - rej);
  }

  const passage = clamp(flowPassed / Math.max(flowTotal, 1e-12), 1e-7, 1);
  return Number(clamp(-Math.log10(passage), 0, 6.5).toFixed(2));
}

/**
 * Computes full ASTM F316 / EPA LT2ESWTR / ASTM F2251 Industrial Pore Standard Audit.
 */
export function computeIndustrialPoreAudit(
  genome: MembraneGenome,
  feed: FeedProfile,
  rejectionPct: number,
  backwashRecoveryPct: number,
  mechanicalSafetyFactor: number
): IndustrialPoreStandardAudit {
  const meanFlowPoreNm = Number(computeEffectiveThroatNm(genome).toFixed(1));
  const sigma = clamp(genome.poreSizeSigma, 0.08, 0.34);

  // ASTM F316 Bubble-Point Maximum Pore Size (97.5th percentile tail, z = 1.96)
  const maxPoreBubblePointNm = Number((meanFlowPoreNm * Math.exp(1.96 * sigma)).toFixed(1));
  const poreUniformityRatio = Number((maxPoreBubblePointNm / Math.max(meanFlowPoreNm, 1)).toFixed(2));

  // ASTM F316 Young-Laplace capillary bubble-point pressure in standard IPA wetting fluid (gamma = 0.0217 N/m, cos theta ~ 1)
  // P_BP (Pa) = 4 * gamma / d_max (m) -> bar = Pa / 1e5
  const gammaIpaNm = 0.0217;
  const dMaxMeters = Math.max(maxPoreBubblePointNm * 1e-9, 1e-9);
  const bubblePointPressureBar = Number(clamp((4 * gammaIpaNm) / dMaxMeters / 1e5, 0.3, 45).toFixed(2));

  // Industrial UF Molecular Weight Cut-Off (MWCO in kDa) using d_90 = d_50 * exp(1.28 * sigma)
  const d90Nm = meanFlowPoreNm * Math.exp(1.28 * sigma);
  const mwcoKda = Math.round(clamp(Math.pow(d90Nm / 0.165, 2.05) * 0.01, 5, 2500));

  // EPA LT2ESWTR / ASTM F838 Log Removal Value on 60 nm UF challenge colloids/viruses
  const lrv100Nm = computeReferenceLrv(meanFlowPoreNm, sigma, 60, genome.zetaPotentialMv);

  // ASTM F2251 reverse hydraulic backwash pressure rating (depends on material, skin adhesion & SF)
  const mat = MATERIAL_SPECS[genome.material];
  const skinSupportRatio = clamp(genome.thicknessUm / Math.max(genome.skinThicknessUm * 18, 12), 0.7, 1.45);
  const backwashRatingBar = Number(
    clamp(
      Math.min(mat.maxTmpBar * 0.65, feed.operatingTmpBar * 0.45 * mechanicalSafetyFactor * 0.45) *
        skinSupportRatio,
      0.8,
      6.0
    ).toFixed(2)
  );

  const gates: IndustrialStandardGate[] = [
    {
      id: 'astm_f316',
      code: 'ASTM F316',
      label: 'Gözenek Dağılım Darlığı (dₘₐₓ/d₅₀)',
      measured: `${poreUniformityRatio.toFixed(2)}×`,
      requirement: '≤ 1.65×',
      passed: poreUniformityRatio <= 1.65,
    },
    {
      id: 'epa_lrv',
      code: 'EPA / F838',
      label: '60 nm UF Kolloid LRV Bütünlüğü',
      measured: `LRV ${lrv100Nm.toFixed(2)}`,
      requirement: '≥ 4.00',
      passed: lrv100Nm >= 4.0,
    },
    {
      id: 'backwash',
      code: 'ISO Geri Yıkama',
      label: 'Hidrolik Geri Yıkama Kurtarma',
      measured: `%${backwashRecoveryPct.toFixed(1)}`,
      requirement: '≥ %85.0',
      passed: backwashRecoveryPct >= 85.0,
    },
    {
      id: 'astm_mech',
      code: 'ASTM F2251',
      label: 'Mekanik & Ters Basınç',
      measured: `${mechanicalSafetyFactor.toFixed(1)}× · ${backwashRatingBar.toFixed(1)} bar`,
      requirement: '≥2.5× · ≥2 bar',
      passed: mechanicalSafetyFactor >= 2.5 && backwashRatingBar >= 2.0,
    },
    {
      id: 'stream_rej',
      code: 'SKKY / Proses',
      label: 'Akış Kirletici Giderim Hedefi',
      measured: `%${rejectionPct.toFixed(2)}`,
      requirement: `≥ %${feed.targetRejectionPct.toFixed(1)}`,
      passed: rejectionPct >= feed.targetRejectionPct,
    },
  ];

  const passedCount = gates.filter((g) => g.passed).length;
  const grade: IndustrialStandardGrade =
    passedCount === gates.length
      ? 'ISO_ASTM_A'
      : passedCount >= 3
        ? 'COMMERCIAL_B'
        : 'RD_PROTOTYPE';

  return {
    grade,
    passedCount,
    totalGates: gates.length,
    meanFlowPoreNm,
    maxPoreBubblePointNm,
    poreUniformityRatio,
    bubblePointPressureBar,
    mwcoKda,
    lrv100Nm,
    backwashRatingBar,
    gates,
  };
}

/**
 * Integrates rejection across BOTH the wastewater stream's log-normal particle size distribution
 * AND the membrane's own log-normal pore-size dispersion (poreSizeSigma) + zeta potential Donnan boost.
 */
export function computeStreamRejectionPct(
  genome: MembraneGenome,
  feed: FeedProfile
): number {
  const effectivePoreNm = computeEffectiveThroatNm(genome);
  const poreSigma = clamp(genome.poreSizeSigma, 0.08, 0.34);

  // Oversized pores in the upper tail of the membrane pore distribution carry disproportionately high flow (d^4)
  // causing realistic leakage when poreSizeSigma is wide!
  const poreTailPenaltyNm = effectivePoreNm * Math.exp(0.55 * poreSigma * poreSigma + 0.38 * poreSigma);
  const tortuosityCaptureBoost = 1 + 0.04 * (genome.tortuosity - 1);

  const muLog = Math.log(feed.particleMeanNm);
  const sigma = feed.particleSigmaLog;
  const steps = 28;
  const zMin = -3.0;
  const zMax = 3.0;
  const dz = (zMax - zMin) / steps;

  let weightedRejection = 0;
  let totalWeight = 0;

  for (let i = 0; i < steps; i++) {
    const z = zMin + (i + 0.5) * dz;
    const dParticle = Math.exp(muLog + z * sigma);
    const pdf = Math.exp(-0.5 * z * z) * Math.pow(dParticle / feed.particleMeanNm, 0.85);
    const lambda = (dParticle / poreTailPenaltyNm) * tortuosityCaptureBoost;
    const rej = ferryStericRejection(lambda);
    weightedRejection += pdf * rej;
    totalWeight += pdf;
  }

  // Hydrophilic hydration-layer + negative zeta-potential Donnan electrostatic exclusion.
  // Applied MULTIPLICATIVELY to the steric passage (1 - R): a surface effect can only remove a
  // fraction of what still passes, so it cannot push an already-tight membrane to a hard 99.95 %
  // ceiling (the former additive "+4.2 points" bonus saturated almost every elite design).
  const hydrationBonus = clamp((65 - genome.surfaceHydrophilicityDeg) * 0.04, -1.2, 2.0);
  const zetaDonnanBonus = clamp((Math.abs(genome.zetaPotentialMv) - 15) * 0.055, -0.5, 2.2);
  const stericRejection = weightedRejection / Math.max(totalWeight, 1e-9);
  const stericPassage = clamp(1 - stericRejection, 0, 1);
  const surfacePassageFactor = Math.exp(-(hydrationBonus + zetaDonnanBonus) / SURFACE_EXCLUSION_SCALE);
  const passage = clamp(stericPassage * surfacePassageFactor, 0, 1);
  return clamp((1 - passage) * 100, 12, REJECTION_CEILING_PCT);
}

/** e-fold scale for surface (hydration + Donnan) exclusion acting on steric passage. */
const SURFACE_EXCLUSION_SCALE = 7.0;
/**
 * Reporting ceiling for stream particle rejection: LRV 4 (99.99 %). Kept at 2 visible decimals so the
 * UI never rounds a non-perfect membrane to "100.00 %"; finer integrity is reported via the LRV audit.
 */
export const REJECTION_CEILING_PCT = 99.99;

/**
 * Membrane replacement cost per m³ of permeate ($/m³) = module cost / lifetime permeate volume.
 * Lifetime volume per m² = J [L/m²h] × 8760 h/yr × life [yr] / 1000.
 */
export function membraneLifecycleCostPerM3(
  moduleCostUsdM2: number,
  flux24hLmh: number,
  lifeYears: number
): number {
  const lifetimeM3PerM2 = (Math.max(flux24hLmh, 4) * 8760 * Math.max(lifeYears, 0.5)) / 1000;
  return moduleCostUsdM2 / lifetimeM3PerM2;
}

/** Lifecycle cost of an evaluated design; recomputed for sessions saved before the field existed. */
export function candidateMembraneCostPerM3(genome: MembraneGenome, lowFi: LowFidelityResult): number {
  return (
    lowFi.membraneCostPerM3Usd ??
    membraneLifecycleCostPerM3(lowFi.moduleCostUsdM2, lowFi.flux24hLmh, MATERIAL_SPECS[genome.material].baseLifeYears)
  );
}

/**
 * Soft-saturating objective score (0..100) for a target-normalized ratio r (r = 1 means the
 * design exactly meets its target). 1 - exp(-a r) gives ~85 at target, ~95 at 1.6x and keeps
 * rewarding over-performance with diminishing returns, so distinct designs never tie at 100.
 */
export function softTargetScore(ratio: number): number {
  const a = 1.897; // -ln(0.15): score 85 at r = 1
  return 100 * (1 - Math.exp(-a * Math.max(ratio, 0)));
}

/**
 * Industrial Low-Fidelity Analytical Physics Engine:
 * - Loeb-Sourirajan dual-layer asymmetric resistance (ultra-thin active skin + flared porous support)
 * - Log-normal pore-size distribution (ASTM F316) + Ferry-Faxen steric & Donnan zeta rejection
 * - Heavy-wastewater Hermia fouling & hydraulic backwash recoverability
 * - Gibson-Ashby mechanical safety factor + ASTM F2251 reverse backwash rating
 * - SEC energy, manufacturing cost (skin precision + sigma tolerance + zeta grafting) & ISO/ASTM audit
 */
export function evaluateLowFidelity(
  genome: MembraneGenome,
  feed: FeedProfile,
  weights: OptimizationWeights
): LowFidelityResult {
  const mat = MATERIAL_SPECS[genome.material];

  // 1. Loeb-Sourirajan Dual-Layer Clean Permeability (Series Resistance: Active Skin + Flared Support)
  const rSkinMeters = (computeEffectiveThroatNm(genome) * 0.5) * 1e-9;
  const skinUm = clamp(genome.skinThicknessUm, 0.4, 4.0);
  const supportUm = Math.max(genome.thicknessUm - skinUm, 10);
  const skinMeters = skinUm * 1e-6;
  const supportMeters = supportUm * 1e-6;
  const muPaS = feed.viscosityMPaS * 1e-3;
  const tmpPa = feed.operatingTmpBar * 1e5;

  // Support layer pores flare rapidly into 4.5x-7x wider macrovoids/sponge channels (Loeb-Sourirajan)
  const supportFlareFactor = genome.taperRatio < 1 ? 6.5 - genome.taperRatio * 1.4 : 4.2;
  const rSupportMeters = rSkinMeters * supportFlareFactor;
  const supportPorosity = clamp(genome.porosity + 0.16, 0.35, 0.84);

  // Hydraulic resistance per unit flux (1/m): R = 8 * tau * delta / (epsilon * r^2)
  const skinResistance =
    (8 * clamp(1 + (genome.tortuosity - 1) * 0.55, 1.02, 2.0) * skinMeters) /
    Math.max(genome.porosity * rSkinMeters * rSkinMeters, 1e-22);
  const supportResistance =
    (8 * genome.tortuosity * supportMeters) /
    Math.max(supportPorosity * rSupportMeters * rSupportMeters, 1e-22);

  // Slight pore-dispersion conductance factor (wider sigma increases clean flow by exp(2*sigma^2) via wide pores)
  const sigmaFlowFactor = Math.exp(1.1 * genome.poreSizeSigma * genome.poreSizeSigma);
  const wettingFactor = clamp(1.16 - (genome.surfaceHydrophilicityDeg / 120) * 0.34, 0.78, 1.14);

  // Calibrated industrial UF resistance scale (surface active porosity & Sampson entrance loss -> 45-240 LMH/bar)
  const totalResistance = (skinResistance + supportResistance) * 82;
  const cleanVelocityMs =
    (tmpPa / Math.max(muPaS * totalResistance, 1e-9)) * wettingFactor * sigmaFlowFactor;

  const cleanFluxLmh = clamp(cleanVelocityMs * 3.6e6, 4, 480);
  const permeabilityLmhBar = cleanFluxLmh / Math.max(feed.operatingTmpBar, 0.1);

  // 2. Solute & Colloidal Rejection
  const rejectionPct = computeStreamRejectionPct(genome, feed);

  // 3. Heavy-Wastewater Critical Flux, Internal Pore Plugging & Backwash Recoverability
  const hydrophilicityScore = clamp((95 - genome.surfaceHydrophilicityDeg) / 73, 0.05, 1.0);
  const zetaRepulsionScore = clamp((Math.abs(genome.zetaPotentialMv) - 5) / 50, 0, 1);

  const surfaceSievingAdvantage = clamp(1.18 - genome.taperRatio, -0.55, 0.55);
  const funnelEntrapment = Math.max(0, genome.taperRatio - 0.95);
  const tortuosityEntrapment = Math.max(0, genome.tortuosity - 1.35) / 1.25;
  const sigmaDefectEntrapment = Math.max(0, genome.poreSizeSigma - 0.14) * 1.15;
  const sizeMatchPlugging =
    genome.poreDiameterNm > feed.particleMeanNm * 0.42 &&
    genome.poreDiameterNm < feed.particleMeanNm * 1.45
      ? 0.22
      : 0.06;

  const tssLoadFactor = clamp(0.75 + Math.log10(Math.max(feed.tssMgL, 100) / 100) * 0.35, 0.75, 1.5);
  const rawInternalPlugging =
    (sizeMatchPlugging +
      funnelEntrapment * 0.34 +
      tortuosityEntrapment * 0.28 +
      sigmaDefectEntrapment * 0.26 +
      (1 - hydrophilicityScore) * 0.2) *
    (1 - zetaRepulsionScore * 0.22) *
    feed.foulingAffinity *
    mat.foulingFactor *
    tssLoadFactor;
  const internalPluggingRiskPct = Number(clamp(rawInternalPlugging * 48, 4, 88).toFixed(1));

  // Backwash permeability recovery (%): surface-sieving + narrow sigma + negative zeta achieves 90-97.5%
  const backwashRecoveryPct = Number(
    clamp(
      98.8 -
        internalPluggingRiskPct * 0.48 -
        Math.max(0, genome.tortuosity - 1.4) * 5.8 +
        (genome.taperRatio <= 0.98 ? 3.2 : 0) +
        zetaRepulsionScore * 2.4,
      46,
      97.8
    ).toFixed(1)
  );

  const poreArchitectureClass: 'surface_sieving' | 'balanced' | 'deep_tortuous' =
    genome.taperRatio <= 0.98 && genome.tortuosity <= 1.6
      ? 'surface_sieving'
      : genome.taperRatio >= 1.2 || genome.tortuosity >= 1.95
        ? 'deep_tortuous'
        : 'balanced';

  const architectureAntiFoulingFactor = clamp(
    1 + surfaceSievingAdvantage * 0.26 + zetaRepulsionScore * 0.16,
    0.82,
    1.28
  );
  const criticalFluxLmh =
    ((28 + 54 * hydrophilicityScore + 14 * zetaRepulsionScore) * architectureAntiFoulingFactor) /
    (feed.foulingAffinity * mat.foulingFactor);

  // Concentration polarization boundary layer
  const cpResistance = 1 + 0.15 * (feed.tssMgL / 1000) * (cleanFluxLmh / Math.max(criticalFluxLmh, 15));
  const operatingFluxLmh = cleanFluxLmh / clamp(cpResistance, 1.04, 2.35);

  // Hermia 24h fouling decay
  const overloadRatio = Math.max(0, operatingFluxLmh / Math.max(criticalFluxLmh, 10) - 0.65);
  const hydrophobicPenalty = (1 - hydrophilicityScore) * 0.24 * feed.foulingAffinity;
  const foulingDecayRate =
    ((0.05 +
      0.22 * overloadRatio * overloadRatio +
      (internalPluggingRiskPct / 100) * 0.32 +
      hydrophobicPenalty) *
      mat.foulingFactor) /
    architectureAntiFoulingFactor;

  const foulingRetentionRatio = clamp(Math.exp(-foulingDecayRate * 1.1), 0.24, 0.978);
  const flux24hLmh = operatingFluxLmh * foulingRetentionRatio;
  const foulingRetentionPct = foulingRetentionRatio * 100;

  // 4. Mechanical Safety Factor (Gibson-Ashby porous support strength vs transmembrane bending stress)
  const solidFraction = 1 - genome.porosity;
  const effectiveStrengthMPa = mat.tensileStrengthMPa * Math.pow(solidFraction, 1.55);
  const spacerSpanUm = 420;
  const bendingStressMPa =
    (feed.operatingTmpBar * 0.1) *
    0.75 *
    Math.pow(spacerSpanUm / Math.max(genome.thicknessUm, 15), 1.35);
  const mechanicalSafetyFactor = clamp(effectiveStrengthMPa / Math.max(bendingStressMPa, 0.05), 0.3, 18);

  // 5. Industrial Standards Audit (ASTM F316, EPA LRV, ISO Backwash, ASTM F2251)
  const industrialAudit = computeIndustrialPoreAudit(
    genome,
    feed,
    rejectionPct,
    backwashRecoveryPct,
    mechanicalSafetyFactor
  );

  // 6. Specific Energy Consumption (SEC in kWh/m³) & Industrial Manufacturing Cost ($/m²)
  const pumpEta = 0.72;
  const hydraulicKwhM3 = (feed.operatingTmpBar * 1e5) / (3.6e6 * pumpEta);
  const crossflowKwhM3 = (18.5 / Math.max(flux24hLmh, 6)) * (0.65 + 0.35 * feed.foulingAffinity);
  const specificEnergyKwhM3 = clamp(hydraulicKwhM3 + crossflowKwhM3, 0.08, 4.5);

  const surfaceModificationCost =
    genome.surfaceHydrophilicityDeg < mat.baseContactAngleDeg
      ? (mat.baseContactAngleDeg - genome.surfaceHydrophilicityDeg) * 0.6
      : 0;
  const zetaGraftCost = Math.max(0, Math.abs(genome.zetaPotentialMv) - 22) * 0.45;
  const precisionSigmaCost = Math.max(0, 0.22 - genome.poreSizeSigma) * 140;
  const ultraThinSkinCost = skinUm < 1.0 ? (1.0 - skinUm) * 18 : 0;
  const taperPrecisionCost = Math.abs(genome.taperRatio - 1) * 12;
  const thicknessFactor = 0.85 + (genome.thicknessUm / 180) * 0.35;
  const moduleCostUsdM2 =
    getMaterialCostUsdM2(genome.material) * thicknessFactor +
    surfaceModificationCost +
    zetaGraftCost +
    precisionSigmaCost +
    ultraThinSkinCost +
    taperPrecisionCost;

  // 7. Industrial Feasibility Gate
  let feasible = true;
  let failureReason: string | null = null;
  if (mechanicalSafetyFactor < 1.8) {
    feasible = false;
    failureReason = `Mekanik emniyet düşük (SF ${mechanicalSafetyFactor.toFixed(2)} < 1.80)`;
  } else if (feed.operatingTmpBar > mat.maxTmpBar) {
    feasible = false;
    failureReason = `${mat.shortLabel} maks. basınç limiti aşıldı`;
  } else if (feed.temperatureC > mat.maxOperatingTempC) {
    feasible = false;
    failureReason = `${mat.shortLabel} maks. işletme sıcaklığı aşıldı (${feed.temperatureC.toFixed(0)} °C > ${mat.maxOperatingTempC} °C)`;
  } else if (rejectionPct < 75) {
    feasible = false;
    failureReason = `Giderim endüstriyel sınırın altında (%${rejectionPct.toFixed(1)})`;
  }

  // 8. Normalized Multi-Objective Fitness (0 - 100) including ASTM/EPA industrial standard compliance
  const wSum = Math.max(weights.flux + weights.rejection + weights.antiFouling + weights.efficiency, 0.01);
  const wFlux = weights.flux / wSum;
  const wRej = weights.rejection / wSum;
  const wFoul = weights.antiFouling / wSum;
  const wEff = weights.efficiency / wSum;

  // Target-normalized soft-saturating objective scores (see softTargetScore).
  const fluxScore = softTargetScore(flux24hLmh / Math.max(feed.targetFluxLmh, 1));
  // Rejection is scored in log-passage (LRV-like) space relative to the stream target,
  // so 99 % -> 99.9 % is rewarded like 90 % -> 99 %, as in real UF practice.
  const passageNow = Math.max(1 - rejectionPct / 100, 1e-5);
  const passageTarget = Math.max(1 - feed.targetRejectionPct / 100, 1e-4);
  const rejStreamScore =
    rejectionPct <= 50
      ? 0
      : softTargetScore(Math.log10(0.5 / passageNow) / Math.log10(0.5 / passageTarget));
  const lrvScore = softTargetScore(industrialAudit.lrv100Nm / 4.0); // EPA/F838 gate: LRV 4
  const uniformityScore = softTargetScore(
    (2.1 - industrialAudit.poreUniformityRatio) / (2.1 - 1.65) // ASTM F316 gate: 1.65x
  );
  const rejScore = rejStreamScore * 0.65 + lrvScore * 0.2 + uniformityScore * 0.15;

  const retentionScore = softTargetScore((foulingRetentionPct - 35) / (85 - 35));
  const backwashScore = softTargetScore((backwashRecoveryPct - 50) / (85 - 50)); // ISO gate: 85 %
  const foulingScore = retentionScore * 0.54 + backwashScore * 0.46;

  // Lower-is-better metrics use reference / value. Cost is scored as CAPEX intensity per unit of
  // sustained permeate ($/m2 / LMH): a pricier but higher-flux membrane needs less area, so
  // comparing raw $/m2 would mis-rank ceramics vs polymers. Reference: 80 $/m2 at the target flux.
  const secScore = softTargetScore(0.4 / Math.max(specificEnergyKwhM3, 0.05));
  // Lifecycle cost: a cheap but short-lived / chlorine-sensitive membrane (e.g. CA) is replaced more
  // often, so cost is scored as membrane replacement $ per m³ of permeate over its service life.
  const membraneCostPerM3Usd = membraneLifecycleCostPerM3(moduleCostUsdM2, flux24hLmh, mat.baseLifeYears);
  const referenceCostPerM3 = membraneLifecycleCostPerM3(80, feed.targetFluxLmh, 7);
  const costScore = softTargetScore(referenceCostPerM3 / Math.max(membraneCostPerM3Usd, 1e-6));
  const effScore = secScore * 0.65 + costScore * 0.35;

  let fitness = wFlux * fluxScore + wRej * rejScore + wFoul * foulingScore + wEff * effScore;
  // Full ISO/ASTM Class-A certification closes 25 % of the remaining gap to 100: keeps ordering
  // and never produces artificial ties at the 100 ceiling (the former flat +3.5 did).
  if (industrialAudit.grade === 'ISO_ASTM_A') {
    fitness += (100 - fitness) * 0.25;
  }

  if (mechanicalSafetyFactor < 1.8) {
    fitness *= clamp(mechanicalSafetyFactor / 1.8, 0.25, 0.95) * 0.72;
  }
  if (rejectionPct < feed.targetRejectionPct - 12) {
    fitness *= 0.8;
  }
  // Operating TMP above the material's rated limit is a hard infeasibility: penalize it like the
  // mechanical gate so an over-pressured design can never out-score a feasible one on fitness alone.
  if (feed.operatingTmpBar > mat.maxTmpBar) {
    fitness *= clamp(mat.maxTmpBar / feed.operatingTmpBar, 0.25, 0.95) * 0.72;
  }
  if (feed.temperatureC > mat.maxOperatingTempC) {
    fitness *= clamp(mat.maxOperatingTempC / feed.temperatureC, 0.25, 0.95) * 0.72;
  }

  return {
    cleanFluxLmh,
    operatingFluxLmh,
    flux24hLmh,
    permeabilityLmhBar,
    rejectionPct,
    foulingRetentionPct,
    backwashRecoveryPct,
    internalPluggingRiskPct,
    poreArchitectureClass,
    mechanicalSafetyFactor,
    specificEnergyKwhM3,
    moduleCostUsdM2,
    membraneCostPerM3Usd: Number(membraneCostPerM3Usd.toFixed(5)),
    criticalFluxLmh,
    industrialAudit,
    fitness: clamp(fitness, 0, 100),
    feasible,
    failureReason,
  };
}

/**
 * Scales the validated membrane parameters to a real industrial treatment plant.
 */
export function computePlantSizing(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  designFlowM3Day = 2500
): PlantSizingEstimate {
  const effectiveFlux = Math.max(lowFi.flux24hLmh, 8);
  const flowLh = (designFlowM3Day * 1000) / 24;
  const requiredAreaM2 = (flowLh / effectiveFlux) * 1.12;
  const moduleAreaM2 = MATERIAL_SPECS[genome.material].moduleAreaM2;
  const moduleCount = Math.max(1, Math.ceil(requiredAreaM2 / moduleAreaM2));
  const modulesPerSkid = 24;
  const skidCount = Math.max(1, Math.ceil(moduleCount / modulesPerSkid));

  const dailyEnergyKwh = designFlowM3Day * lowFi.specificEnergyKwhM3;
  const pumpPowerKw = dailyEnergyKwh / 24;

  const irrLossRate = Math.max(
    1.2,
    (100 - lowFi.foulingRetentionPct) * (1 - lowFi.backwashRecoveryPct / 115)
  );
  const cipIntervalDays = clamp(Math.round((48 / irrLossRate) * 2.4), 3, 45);

  const estimatedCapexUsd = Math.round(moduleCount * moduleAreaM2 * lowFi.moduleCostUsdM2 * 1.45);
  const annualOpexEnergyUsd = Math.round(dailyEnergyKwh * 365 * 0.11);

  return {
    designFlowM3Day,
    requiredAreaM2: Math.round(requiredAreaM2),
    moduleAreaM2,
    moduleCount,
    skidCount,
    pumpPowerKw,
    dailyEnergyKwh,
    cipIntervalDays,
    estimatedCapexUsd,
    annualOpexEnergyUsd,
  };
}

export function getParticleDistributionCurve(
  genome: MembraneGenome,
  feed: FeedProfile
): Array<{ diameterNm: number; particleDensity: number; rejectionPct: number }> {
  const points: Array<{ diameterNm: number; particleDensity: number; rejectionPct: number }> = [];
  const muLog = Math.log(feed.particleMeanNm);
  const sigma = feed.particleSigmaLog;
  const effectivePoreNm = computeEffectiveThroatNm(genome);

  for (let d = 5; d <= 160; d += 5) {
    const z = (Math.log(d) - muLog) / sigma;
    const density = Math.exp(-0.5 * z * z) / (d * sigma * Math.sqrt(2 * Math.PI));
    const rej = ferryStericRejection(d / effectivePoreNm) * 100;
    points.push({
      diameterNm: d,
      particleDensity: density,
      rejectionPct: clamp(rej, 0, 100),
    });
  }
  const maxD = Math.max(...points.map((p) => p.particleDensity), 1e-9);
  return points.map((p) => ({
    ...p,
    particleDensity: (p.particleDensity / maxD) * 100,
  }));
}
