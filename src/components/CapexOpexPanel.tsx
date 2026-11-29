import React, { useMemo } from 'react';
import type {
  PlantEconomicsInputs,
  PlantEconomicsReport,
  PolishingStageMode,
} from '../physics/types';

interface CapexOpexPanelProps {
  economics: PlantEconomicsReport;
  inputs: PlantEconomicsInputs;
  onInputsChange: (patch: Partial<PlantEconomicsInputs>) => void;
  polishingStage: PolishingStageMode;
  membraneId: string;
  materialLabel: string;
  flux24hLmh: number;
  cipIntervalDays: number;
  cfdDeltaPct?: number | null;
  dischargeCompliant: boolean;
  reuseCompliant: boolean;
}

function formatCompactUsd(val: number): string {
  const sign = val < 0 ? '-' : '';
  const abs = Math.abs(val);
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 10_000) {
    return `${sign}$${Math.round(abs / 1_000)}k`;
  }
  if (abs >= 1_000) {
    return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  }
  return `${sign}$${Math.round(abs)}`;
}

function formatSignedUsd(val: number): string {
  const prefix = val > 0 ? '+$' : val < 0 ? '-$' : '$';
  return `${prefix}${Math.abs(Math.round(val)).toLocaleString('tr-TR')}`;
}

export const CapexOpexPanel: React.FC<CapexOpexPanelProps> = ({
  economics,
  inputs,
  onInputsChange,
  polishingStage,
  membraneId,
  materialLabel,
  flux24hLmh,
  cipIntervalDays,
  cfdDeltaPct,
  dischargeCompliant,
  reuseCompliant,
}) => {
  const polishShort =
    polishingStage === 'ro' ? 'RO' : polishingStage === 'nf' ? 'NF' : 'Bypass';

  const complianceMultiplierLabel = reuseCompliant
    ? 'Proses Geri Kullanım (%100 değer)'
    : dischargeCompliant
      ? 'SKKY Deşarj Uyumu (%64 değer)'
      : 'Limit Aşımı Cezalı (%28 değer)';

  const paybackDisplay = useMemo(() => {
    if (economics.breakEvenYear !== null) {
      return {
        text: `${economics.breakEvenYear.toFixed(1)} Yıl`,
        tone:
          economics.breakEvenYear <= 4.5
            ? 'text-emerald-700'
            : economics.breakEvenYear <= inputs.horizonYears
              ? 'text-sky-700'
              : 'text-amber-700',
      };
    }
    if (economics.simplePaybackYears !== null) {
      return {
        text: `>${inputs.horizonYears} Yıl (${economics.simplePaybackYears.toFixed(1)}y)`,
        tone: 'text-amber-700',
      };
    }
    return {
      text: 'Geri Ödeme Yok',
      tone: 'text-rose-700',
    };
  }, [economics.breakEvenYear, economics.simplePaybackYears, inputs.horizonYears]);

  // Multi-year cash-flow & energy projection SVG geometry
  const chart = useMemo(() => {
    const pts = economics.yearlyProjection;
    const width = 640;
    const height = 248;
    const padL = 62;
    const padR = 54;
    const padT = 20;
    const padB = 34;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const maxYr = Math.max(inputs.horizonYears, 1);

    const cashValues = pts.map((p) => p.cumulativeNetCashFlowUsd);
    const cumEnergyValues = pts.map((p) => p.cumulativeEnergyUsd);
    const allLeft = [...cashValues, ...cumEnergyValues, 0];
    const rawMin = Math.min(...allLeft);
    const rawMax = Math.max(...allLeft);
    const span = Math.max(rawMax - rawMin, 100_000);
    const yMin = rawMin - span * 0.08;
    const yMax = rawMax + span * 0.1;

    const maxAnnualEnergy = Math.max(
      ...pts.map((p) => p.annualEnergyUsd),
      10_000
    ) * 1.25;

    const xOf = (yr: number) => padL + (yr / maxYr) * innerW;
    const yLeft = (val: number) =>
      padT + innerH - ((val - yMin) / (yMax - yMin)) * innerH;
    const yEnergyBarHeight = (val: number) =>
      Math.max(0, (val / maxAnnualEnergy) * (innerH * 0.55));

    const cashPath = pts
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'}${xOf(p.year).toFixed(1)},${yLeft(p.cumulativeNetCashFlowUsd).toFixed(1)}`
      )
      .join(' ');

    const cumEnergyPath = pts
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'}${xOf(p.year).toFixed(1)},${yLeft(p.cumulativeEnergyUsd).toFixed(1)}`
      )
      .join(' ');

    const yZero = yLeft(0);
    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
      const val = yMin + (yMax - yMin) * frac;
      return { y: yLeft(val), label: formatCompactUsd(val) };
    });

    const barWidth = Math.max(8, Math.min(20, (innerW / maxYr) * 0.42));

    const breakEvenX =
      economics.breakEvenYear !== null && economics.breakEvenYear <= maxYr
        ? xOf(economics.breakEvenYear)
        : null;

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      innerW,
      innerH,
      maxYr,
      pts,
      xOf,
      yLeft,
      yZero,
      yTicks,
      yEnergyBarHeight,
      maxAnnualEnergy,
      barWidth,
      cashPath,
      cumEnergyPath,
      breakEvenX,
    };
  }, [economics.yearlyProjection, economics.breakEvenYear, inputs.horizonYears]);

  const capexRows = [
    {
      label: `UF Membran Modülleri (${economics.ufModuleCount} adet)`,
      value: economics.capex.ufMembraneUsd,
      barClass: 'bg-sky-700',
    },
    {
      label: `Skid, VFD Pompa & Borulama (${economics.ufSkidCount} skid)`,
      value: economics.capex.skidsPumpsPipingUsd,
      barClass: 'bg-slate-700',
    },
    {
      label: 'Ön Arıtma (Koagülasyon / Flokülasyon)',
      value: economics.capex.pretreatmentUsd,
      barClass: 'bg-slate-500',
    },
    {
      label: `İyonik Parlatma (${polishShort}${economics.polishingElementCount > 0 ? ` · ${economics.polishingElementCount} el.` : ''})`,
      value: economics.capex.polishingStageUsd,
      barClass: 'bg-emerald-700',
    },
    {
      label: 'SCADA, PLC & Enstrümantasyon (%11)',
      value: economics.capex.scadaInstrumentationUsd,
      barClass: 'bg-slate-400',
    },
  ];

  const opexRows = [
    {
      label: `Enerji Tüketimi (+%${inputs.energyEscalationPct}/yıl art.)`,
      value: economics.opex.energyUsdYr,
      barClass: 'bg-amber-600',
    },
    {
      label: 'Kimyasal (Koagülant + CIP + Antiskalant)',
      value: economics.opex.chemicalUsdYr,
      barClass: 'bg-sky-600',
    },
    {
      label: `Membran Yenileme Karşılığı (${economics.membraneLifetimeYears}y)`,
      value: economics.opex.membraneReplacementUsdYr,
      barClass: 'bg-slate-700',
    },
    {
      label: 'Bakım, Yedek Parça & İşçilik',
      value: economics.opex.maintenanceLaborUsdYr,
      barClass: 'bg-slate-500',
    },
    {
      label: 'Çamur Susuzlaştırma & Bertaraf',
      value: economics.opex.sludgeDisposalUsdYr,
      barClass: 'bg-slate-400',
    },
  ];

  const finalYearPoint =
    economics.yearlyProjection[economics.yearlyProjection.length - 1];

  return (
    <section
      data-testid="capex-opex-panel"
      className="bg-white border border-slate-200 p-4 space-y-4"
    >
      {/* Panel Header */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            CapEx / OpEx &amp; Amortisman Analiz Paneli
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
            Aktif Membran: {membraneId} ({materialLabel}) · Öngörülen Akı J₂₄ ={' '}
            {flux24hLmh.toFixed(1)} LMH · Yıllık Net Su:{' '}
            {economics.annualNetWaterM3.toLocaleString('tr-TR')} m³/yıl
          </p>
        </div>
        <div className="text-[11px] font-mono tabular-nums text-slate-500">
          {complianceMultiplierLabel}
        </div>
      </div>

      {/* Interactive Financial Assumptions Bar */}
      <div className="bg-slate-50 border border-slate-200 p-3 grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <div className="flex justify-between text-xs mb-1">
            <label htmlFor="econ-tariff-slider" className="text-slate-600">
              Elektrik Tarifesi ($/kWh)
            </label>
            <span className="font-mono tabular-nums font-semibold text-slate-900">
              ${inputs.electricityTariffUsdKwh.toFixed(2)}/kWh
            </span>
          </div>
          <input
            id="econ-tariff-slider"
            type="range"
            min={0.05}
            max={0.25}
            step={0.01}
            value={inputs.electricityTariffUsdKwh}
            onChange={(e) =>
              onInputsChange({ electricityTariffUsdKwh: Number(e.target.value) })
            }
            className="w-full h-1.5"
          />
          <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-1">
            Yıllık enerji artışı +%
            {inputs.energyEscalationPct} · {inputs.horizonYears}y toplam enerji:{' '}
            {formatCompactUsd(finalYearPoint?.cumulativeEnergyUsd ?? 0)}
          </div>
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1">
            <label htmlFor="econ-water-slider" className="text-slate-600">
              Su / Geri Kazanım Değeri ($/m³)
            </label>
            <span className="font-mono tabular-nums font-semibold text-slate-900">
              ${inputs.waterValueUsdM3.toFixed(2)}/m³
            </span>
          </div>
          <input
            id="econ-water-slider"
            type="range"
            min={0.6}
            max={3.5}
            step={0.05}
            value={inputs.waterValueUsdM3}
            onChange={(e) =>
              onInputsChange({ waterValueUsdM3: Number(e.target.value) })
            }
            className="w-full h-1.5"
          />
          <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-1">
            Yıllık brüt tasarruf: $
            {economics.annualGrossBenefitUsdYr.toLocaleString('tr-TR')}/yıl
          </div>
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1.5">
            <span className="text-slate-600">Projeksiyon Ufku</span>
            <span className="font-mono tabular-nums text-slate-500">
              İskonto %{inputs.discountRatePct}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-200/75 rounded">
            {([5, 10, 15] as const).map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => onInputsChange({ horizonYears: yr })}
                className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  inputs.horizonYears === yr
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {yr} Yıl
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 4-Column Financial Headline KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-slate-50/70 border border-slate-200 p-3.5">
          <div className="text-[11px] font-medium text-slate-500">
            Toplam Modül &amp; Membran Alanı
          </div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="econ-modules"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              {economics.totalModuleCount}
            </span>
            <span className="text-xs font-mono text-slate-500 ml-1.5">Modül</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-600">
            {economics.ufModuleCount} UF ({economics.ufModuleAreaM2} m²)
            {economics.polishingElementCount > 0
              ? ` + ${economics.polishingElementCount} ${polishShort}`
              : ''}{' '}
            · {economics.requiredUfAreaM2.toLocaleString('tr-TR')} m²
          </div>
        </div>

        <div className="bg-slate-50/70 border border-slate-200 p-3.5">
          <div className="text-[11px] font-medium text-slate-500">
            Toplam Yatırım Maliyeti (CapEx)
          </div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="econ-capex"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              ${economics.capex.totalCapexUsd.toLocaleString('tr-TR')}
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-600">
            ${economics.unitCapexPerM3Day.toFixed(0)} / (m³/gün) ·{' '}
            {economics.ufSkidCount} UF Skid
          </div>
        </div>

        <div className="bg-slate-50/70 border border-slate-200 p-3.5">
          <div className="text-[11px] font-medium text-slate-500">
            Yıllık OpEx &amp; Enerji Maliyeti
          </div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="econ-opex"
              className="text-2xl font-mono font-semibold tabular-nums text-slate-900"
            >
              ${economics.opex.totalAnnualOpexUsdYr.toLocaleString('tr-TR')}
            </span>
            <span className="text-xs font-mono text-slate-500 ml-1">/yıl</span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-600">
            Enerji ${economics.opex.energyUsdYr.toLocaleString('tr-TR')}/yıl · Birim $
            {economics.unitTreatmentCostUsdM3.toFixed(2)}/m³
          </div>
        </div>

        <div className="bg-slate-50/70 border border-slate-200 p-3.5">
          <div className="text-[11px] font-medium text-slate-500">
            Amortisman Süresi (Geri Ödeme)
          </div>
          <div className="mt-1 flex items-baseline">
            <span
              data-testid="econ-payback"
              className={`text-2xl font-mono font-semibold tabular-nums ${paybackDisplay.tone}`}
            >
              {paybackDisplay.text}
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-600">
            {inputs.horizonYears}y NPV: {formatSignedUsd(economics.npvUsd)} · LCOE $
            {economics.levelizedWaterCostUsdM3.toFixed(2)}/m³
          </div>
        </div>
      </div>

      {/* 12-Column Visual Financial Analysis Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 7 cols: Multi-Year Cash Flow & Energy Projection Chart */}
        <div className="lg:col-span-7 border border-slate-200 p-3.5 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 mb-2 border-b border-slate-200">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">
                  {inputs.horizonYears} Yıllık Nakit Akışı, Enerji Maliyeti Projeksiyonu &amp; Başabaş Analizi
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Kümülatif net nakit akışı ($), kümülatif enerji gideri ve yıllık artan enerji faturası
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[10.5px] font-mono">
                <span className="text-emerald-700 font-medium">━ Küm. Net Nakit</span>
                <span className="text-amber-700 font-medium">┄ Küm. Enerji</span>
                <span className="text-amber-600">▮ Yıllık Enerji</span>
              </div>
            </div>

            <svg
              viewBox={`0 0 ${chart.width} ${chart.height}`}
              className="w-full h-auto block select-none"
              role="img"
              aria-label="Çok yıllı nakit akışı, enerji maliyeti projeksiyonu ve amortisman grafiği"
            >
              {/* Horizontal Gridlines & Left Y-Axis Labels */}
              {chart.yTicks.map((tick, idx) => (
                <g key={idx}>
                  <line
                    x1={chart.padL}
                    y1={tick.y}
                    x2={chart.padL + chart.innerW}
                    y2={tick.y}
                    stroke="#e2e8f0"
                    strokeWidth="1"
                  />
                  <text
                    x={chart.padL - 7}
                    y={tick.y + 3.5}
                    textAnchor="end"
                    fill="#475569"
                    fontSize="9.5"
                    fontFamily="monospace"
                  >
                    {tick.label}
                  </text>
                </g>
              ))}

              {/* Right Y-Axis Scale for Annual Energy Bars */}
              {[0, 0.5, 1].map((frac) => {
                const barH = frac * (chart.innerH * 0.55);
                const y = chart.padT + chart.innerH - barH;
                const val = chart.maxAnnualEnergy * frac;
                return (
                  <text
                    key={frac}
                    x={chart.padL + chart.innerW + 6}
                    y={y + 3.5}
                    textAnchor="start"
                    fill="#b45309"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    {formatCompactUsd(val)}
                  </text>
                );
              })}

              {/* Annual Escalating Energy Bars (Year 1..horizon) */}
              {chart.pts
                .filter((p) => p.year > 0)
                .map((p) => {
                  const h = chart.yEnergyBarHeight(p.annualEnergyUsd);
                  const cx = chart.xOf(p.year);
                  return (
                    <rect
                      key={`eb-${p.year}`}
                      x={cx - chart.barWidth / 2}
                      y={chart.padT + chart.innerH - h}
                      width={chart.barWidth}
                      height={h}
                      fill="#f59e0b"
                      opacity={0.28}
                    />
                  );
                })}

              {/* $0 Break-Even Reference Line */}
              <line
                x1={chart.padL}
                y1={chart.yZero}
                x2={chart.padL + chart.innerW}
                y2={chart.yZero}
                stroke="#475569"
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
              <text
                x={chart.padL + chart.innerW - 4}
                y={chart.yZero - 5}
                textAnchor="end"
                fill="#334155"
                fontSize="9"
                fontFamily="monospace"
                stroke="#ffffff"
                strokeWidth="3"
                paintOrder="stroke"
              >
                $0 Başabaş
              </text>

              {/* Cumulative Energy Cost Curve */}
              <path
                d={chart.cumEnergyPath}
                fill="none"
                stroke="#d97706"
                strokeWidth="1.8"
                strokeDasharray="5 3"
                strokeLinejoin="round"
              />

              {/* Cumulative Net Cash Flow Curve */}
              <path
                d={chart.cashPath}
                fill="none"
                stroke="#059669"
                strokeWidth="2.4"
                strokeLinejoin="round"
              />

              {/* Yearly Dots on Cumulative Net Cash Flow */}
              {chart.pts.map((p) => (
                <circle
                  key={`pt-${p.year}`}
                  cx={chart.xOf(p.year)}
                  cy={chart.yLeft(p.cumulativeNetCashFlowUsd)}
                  r={p.year === 0 || p.year === chart.maxYr ? 3.2 : 2.2}
                  fill={p.cumulativeNetCashFlowUsd >= 0 ? '#059669' : '#0369a1'}
                />
              ))}

              {/* Exact Break-Even Amortization Marker */}
              {chart.breakEvenX !== null && economics.breakEvenYear !== null && (
                <g>
                  <line
                    x1={chart.breakEvenX}
                    y1={chart.padT}
                    x2={chart.breakEvenX}
                    y2={chart.padT + chart.innerH}
                    stroke="#047857"
                    strokeWidth="1.3"
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={chart.breakEvenX}
                    cy={chart.yZero}
                    r="4.5"
                    fill="#ffffff"
                    stroke="#047857"
                    strokeWidth="2"
                  />
                  <text
                    x={
                      chart.breakEvenX > chart.padL + chart.innerW * 0.65
                        ? chart.breakEvenX - 6
                        : chart.breakEvenX + 6
                    }
                    y={chart.padT + 11}
                    textAnchor={
                      chart.breakEvenX > chart.padL + chart.innerW * 0.65
                        ? 'end'
                        : 'start'
                    }
                    fill="#065f46"
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="monospace"
                  >
                    Amortisman: {economics.breakEvenYear.toFixed(1)} Yıl
                  </text>
                </g>
              )}

              {/* X-Axis Year Labels */}
              {chart.pts
                .filter(
                  (p) =>
                    chart.maxYr <= 10 || p.year % 3 === 0 || p.year === chart.maxYr
                )
                .map((p) => (
                  <text
                    key={`xl-${p.year}`}
                    x={chart.xOf(p.year)}
                    y={chart.height - 10}
                    textAnchor="middle"
                    fill="#64748b"
                    fontSize="9.5"
                    fontFamily="monospace"
                  >
                    Y{p.year}
                  </text>
                ))}
            </svg>
          </div>

          {/* Compact Engineering & Financial Summary Strip */}
          <div className="mt-3 pt-3 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="bg-slate-50 border border-slate-200 px-2.5 py-2">
              <div className="text-[10px] text-slate-500">Membran Ömrü</div>
              <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                {economics.membraneLifetimeYears.toFixed(1)} yıl
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 px-2.5 py-2">
              <div className="text-[10px] text-slate-500">Tahmini CIP Periyodu</div>
              <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                {cipIntervalDays} gün
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 px-2.5 py-2">
              <div className="text-[10px] text-slate-500">Yıllık Enerji</div>
              <div className="font-mono tabular-nums font-semibold text-amber-800 mt-0.5">
                {(economics.annualEnergyKwh / 1000).toFixed(0)} MWh/yıl
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 px-2.5 py-2">
              <div className="text-[10px] text-slate-500">
                {inputs.horizonYears} Yıllık Küm. ROI
              </div>
              <div
                className={`font-mono tabular-nums font-semibold mt-0.5 ${
                  economics.roiHorizonPct >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {economics.roiHorizonPct >= 0 ? '+' : ''}%
                {economics.roiHorizonPct.toFixed(0)}
              </div>
            </div>
          </div>
        </div>

        {/* Right 5 cols: Itemized CapEx & Annual OpEx Breakdown */}
        <div className="lg:col-span-5 border border-slate-200 p-3.5 space-y-4">
          {/* CapEx Breakdown */}
          <div>
            <div className="flex items-baseline justify-between pb-1.5 mb-2 border-b border-slate-200">
              <h3 className="text-xs font-semibold text-slate-900">
                CapEx Yatırım Kırılımı
              </h3>
              <span className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                ${economics.capex.totalCapexUsd.toLocaleString('tr-TR')}
              </span>
            </div>
            <div className="space-y-2">
              {capexRows.map((row) => {
                const pct =
                  economics.capex.totalCapexUsd > 0
                    ? (row.value / economics.capex.totalCapexUsd) * 100
                    : 0;
                return (
                  <div key={row.label} className="text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-700 truncate">{row.label}</span>
                      <span className="font-mono tabular-nums text-slate-900 whitespace-nowrap shrink-0">
                        ${row.value.toLocaleString('tr-TR')}{' '}
                        <span className="text-slate-400">({pct.toFixed(0)}%)</span>
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full ${row.barClass}`}
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* OpEx Breakdown */}
          <div className="pt-2 border-t border-slate-200">
            <div className="flex items-baseline justify-between pb-1.5 mb-2 border-b border-slate-200">
              <h3 className="text-xs font-semibold text-slate-900">
                Yıllık OpEx Kırılımı (1. Yıl)
              </h3>
              <span className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                ${economics.opex.totalAnnualOpexUsdYr.toLocaleString('tr-TR')}/yıl
              </span>
            </div>
            <div className="space-y-2">
              {opexRows.map((row) => {
                const pct =
                  economics.opex.totalAnnualOpexUsdYr > 0
                    ? (row.value / economics.opex.totalAnnualOpexUsdYr) * 100
                    : 0;
                return (
                  <div key={row.label} className="text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-700 truncate">{row.label}</span>
                      <span className="font-mono tabular-nums text-slate-900 whitespace-nowrap shrink-0">
                        ${row.value.toLocaleString('tr-TR')}{' '}
                        <span className="text-slate-400">({pct.toFixed(0)}%)</span>
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full ${row.barClass}`}
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Bottom Cash-Flow & CFD Reconciliation Strip */}
          <div className="pt-2.5 border-t border-slate-200 space-y-1 text-[11px] font-mono tabular-nums">
            <div className="flex justify-between">
              <span className="font-sans text-slate-600">Yıllık Net Nakit Akışı (1. Yıl)</span>
              <span
                className={`font-semibold ${
                  economics.annualNetCashFlowUsdYr >= 0
                    ? 'text-emerald-700'
                    : 'text-rose-700'
                }`}
              >
                {formatSignedUsd(economics.annualNetCashFlowUsdYr)}/yıl
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-600">CFD Akı Doğrulama Sapması</span>
              <span className="text-slate-800 font-medium">
                {cfdDeltaPct != null
                  ? `${cfdDeltaPct > 0 ? '+' : ''}${cfdDeltaPct.toFixed(1)}%`
                  : 'Bekliyor'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
