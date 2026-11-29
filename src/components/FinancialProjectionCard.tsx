import React, { useMemo } from 'react';
import { TrendingUp } from 'lucide-react';
import type {
  FinancialProjectionResult,
  FinancialRoiRating,
  OpexCostComponent,
} from '../physics/financialProjection';
import type { PlantEconomicsInputs } from '../physics/types';

interface FinancialProjectionCardProps {
  projection: FinancialProjectionResult;
  inputs: PlantEconomicsInputs;
  materialLabel: string;
  designFlowM3Day: number;
  activeShockLoadFactor: number;
  onInputsChange: (patch: Partial<PlantEconomicsInputs>) => void;
  onShockLoadChange: (nextShockFactor: number) => void;
}

const ROI_RATING_META: Record<
  FinancialRoiRating,
  { symbol: string; label: string; toneClass: string }
> = {
  attractive: {
    symbol: '●',
    label: 'Hızlı Yatırım Geri Dönüşü',
    toneClass: 'text-emerald-700',
  },
  viable: {
    symbol: '●',
    label: 'Ekonomik & Uygulanabilir',
    toneClass: 'text-sky-700',
  },
  marginal: {
    symbol: '▲',
    label: 'Uzun Geri Dönüş Süresi',
    toneClass: 'text-amber-700',
  },
  unprofitable: {
    symbol: '✖',
    label: 'Negatif Net Nakit Akışı',
    toneClass: 'text-rose-700',
  },
};

const BAR_COLORS: Record<OpexCostComponent['key'], string> = {
  energy: 'bg-sky-700',
  membrane: 'bg-amber-600',
  labor: 'bg-slate-600',
  chemical: 'bg-emerald-600',
  sludge: 'bg-slate-400',
};

function formatUsd(val: number): string {
  const abs = Math.abs(Math.round(val));
  const sign = val < 0 ? '-' : '';
  return `${sign}$${abs.toLocaleString('tr-TR')}`;
}

function formatUsdCompact(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}k`;
  return `${sign}$${Math.round(abs)}`;
}

function formatPayback(years: number | null, months: number | null): string {
  if (years === null || months === null) return 'Geri Dönüş Yok';
  const wholeYr = Math.floor(months / 12);
  const remMo = months % 12;
  if (wholeYr <= 0) return `${Math.max(remMo, 1)} ay`;
  if (remMo === 0) return `${wholeYr} yıl`;
  return `${wholeYr} yıl ${remMo} ay`;
}

export const FinancialProjectionCard: React.FC<FinancialProjectionCardProps> = ({
  projection,
  inputs,
  materialLabel,
  designFlowM3Day,
  activeShockLoadFactor,
  onInputsChange,
  onShockLoadChange,
}) => {
  const ratingMeta = ROI_RATING_META[projection.roiRating];

  const chartGeom = useMemo(() => {
    const width = 560;
    const height = 212;
    const padL = 54;
    const padR = 54;
    const padT = 18;
    const padB = 30;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const pts = projection.monthlySchedule;
    const peakUsd = Math.max(
      projection.annualOpex1YrUsd,
      projection.annualGrossBenefitUsd,
      1000
    ) * 1.12;

    const xOf = (m: number) => padL + ((m - 1) / 11) * innerW;
    const yOf = (usd: number) =>
      padT + innerH - (Math.min(Math.max(usd, 0), peakUsd) / peakUsd) * innerH;

    const benefitPath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.month).toFixed(1)},${yOf(p.cumulativeBenefitUsd).toFixed(1)}`)
      .join(' ');

    const opexPath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.month).toFixed(1)},${yOf(p.cumulativeOpexUsd).toFixed(1)}`)
      .join(' ');

    const energyMembranePath = pts
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'}${xOf(p.month).toFixed(1)},${yOf(
            p.cumulativeEnergyUsd + p.cumulativeMembraneReserveUsd
          ).toFixed(1)}`
      )
      .join(' ');

    const netAreaPath =
      pts.length > 1
        ? `${benefitPath} ${[...pts]
            .reverse()
            .map((p) => `L${xOf(p.month).toFixed(1)},${yOf(p.cumulativeOpexUsd).toFixed(1)}`)
            .join(' ')} Z`
        : '';

    const yTicks = [0, peakUsd * 0.33, peakUsd * 0.66, peakUsd];
    const xTicks = [1, 3, 6, 9, 12];

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      innerW,
      innerH,
      xOf,
      yOf,
      benefitPath,
      opexPath,
      energyMembranePath,
      netAreaPath,
      yTicks,
      xTicks,
    };
  }, [projection]);

  const paybackText = formatPayback(
    projection.estimatedPaybackYears,
    projection.estimatedPaybackMonths
  );

  return (
    <section
      data-testid="financial-projection-card"
      className="bg-white border border-slate-200 p-4"
    >
      {/* Card Header */}
      <div className="flex flex-wrap items-baseline justify-between gap-3 pb-3 mb-4 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-sky-700 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              Finansal Projeksiyon — 1 Yıllık OPEX &amp; Yatırım Geri Dönüşü (ROI)
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            <span>{materialLabel}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {designFlowM3Day.toLocaleString('tr-TR')} m³/gün kapasite
            </span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Ömür: {projection.membraneLifetimeDays.toLocaleString('tr-TR')} gün
            </span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              SEC: {projection.specificEnergyKwhM3.toFixed(2)} kWh/m³
            </span>
          </p>
        </div>

        <div
          data-testid="fin-proj-verdict"
          className={`text-xs font-medium whitespace-nowrap ${ratingMeta.toneClass}`}
        >
          <span className="mr-1.5" aria-hidden="true">{ratingMeta.symbol}</span>
          {ratingMeta.label}
        </div>
      </div>

      {/* 4-Column Primary Financial KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <div
          data-testid="fin-proj-opex-1yr"
          className="bg-slate-50 border border-slate-200 p-3"
        >
          <div className="text-[11px] font-medium text-slate-500">
            1 Yıllık İşletme Maliyeti (OPEX)
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-xl font-mono tabular-nums font-semibold text-slate-900">
              {formatUsd(projection.annualOpex1YrUsd)}
            </span>
            <span className="text-[11px] font-mono text-slate-500">/yıl</span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-600">
            {formatUsd(projection.monthlyOpexUsd)}/ay · ${projection.unitOpexUsdM3.toFixed(3)}/m³
          </div>
        </div>

        <div
          data-testid="fin-proj-payback"
          className="bg-slate-50 border border-slate-200 p-3"
        >
          <div className="text-[11px] font-medium text-slate-500">
            Tahmini Geri Dönüş Süresi (ROI)
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span
              className={`text-xl font-mono tabular-nums font-semibold ${
                projection.roiRating === 'attractive'
                  ? 'text-emerald-700'
                  : projection.roiRating === 'viable'
                    ? 'text-sky-700'
                    : projection.roiRating === 'marginal'
                      ? 'text-amber-700'
                      : 'text-rose-700'
              }`}
            >
              {paybackText}
            </span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-600">
            1. Yıl ROI: {projection.firstYearRoiPct >= 0 ? '+' : ''}
            %{projection.firstYearRoiPct.toFixed(1)} · CapEx {formatUsdCompact(projection.totalCapexUsd)}
          </div>
        </div>

        <div
          data-testid="fin-proj-energy"
          className="bg-slate-50 border border-slate-200 p-3"
        >
          <div className="text-[11px] font-medium text-slate-500">
            Yıllık Enerji Tüketimi &amp; Maliyeti
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-xl font-mono tabular-nums font-semibold text-sky-800">
              {formatUsd(projection.annualEnergyCostUsd)}
            </span>
            <span className="text-[11px] font-mono text-slate-500">/yıl</span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-600">
            {projection.annualEnergyMwh.toLocaleString('tr-TR')} MWh · OPEX Payı %{projection.energySharePct.toFixed(1)}
          </div>
        </div>

        <div
          data-testid="fin-proj-membrane"
          className="bg-slate-50 border border-slate-200 p-3"
        >
          <div className="text-[11px] font-medium text-slate-500">
            Membran Ömrü Yenileme Rezervi
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-xl font-mono tabular-nums font-semibold text-amber-700">
              {formatUsd(projection.annualMembraneReplacementUsd)}
            </span>
            <span className="text-[11px] font-mono text-slate-500">/yıl</span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-600">
            {projection.membraneLifetimeYears.toFixed(2)} yıl ömür · OPEX Payı %{projection.membraneSharePct.toFixed(1)}
          </div>
        </div>
      </div>

      {/* Main 2-Column Analytical Body */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left Column: 12-Month Cumulative Chart + 1-Year OPEX Breakdown */}
        <div className="xl:col-span-6 flex flex-col justify-between gap-4">
          {/* 12-Month Cumulative SVG Chart */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-xs font-semibold text-slate-800">
                12 Aylık Kümülatif OPEX ve Su Kazancı Akışı
              </h3>
              <div className="flex items-center gap-3 text-[11px] text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-emerald-600 inline-block" aria-hidden="true" />
                  Brüt Kazanç
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-sky-700 inline-block" aria-hidden="true" />
                  Toplam OPEX
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-3 h-0.5 border-t border-dashed border-amber-600 inline-block"
                    aria-hidden="true"
                  />
                  Enerji + Membran
                </span>
              </div>
            </div>

            <div className="border border-slate-200 bg-slate-50/60 p-2">
              <svg
                viewBox={`0 0 ${chartGeom.width} ${chartGeom.height}`}
                className="w-full h-auto block"
                role="img"
                aria-label="12 aylık kümülatif OPEX ve su kazancı grafiği"
              >
                {/* Horizontal gridlines */}
                {chartGeom.yTicks.map((val, idx) => {
                  const y = chartGeom.yOf(val);
                  return (
                    <g key={idx}>
                      <line
                        x1={chartGeom.padL}
                        y1={y}
                        x2={chartGeom.width - chartGeom.padR}
                        y2={y}
                        stroke="#e2e8f0"
                        strokeWidth="1"
                      />
                      <text
                        x={chartGeom.padL - 8}
                        y={y + 3}
                        textAnchor="end"
                        fill="#64748b"
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        {formatUsdCompact(val)}
                      </text>
                    </g>
                  );
                })}

                {/* Net savings shaded band between benefit and OPEX */}
                {chartGeom.netAreaPath && (
                  <path
                    d={chartGeom.netAreaPath}
                    fill={projection.annualNetSavingsUsd >= 0 ? '#10b981' : '#f43f5e'}
                    opacity="0.10"
                  />
                )}

                {/* Energy + Membrane Reserve sub-curve */}
                <path
                  d={chartGeom.energyMembranePath}
                  fill="none"
                  stroke="#d97706"
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                />

                {/* Total OPEX Curve */}
                <path
                  d={chartGeom.opexPath}
                  fill="none"
                  stroke="#0369a1"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />

                {/* Gross Benefit Curve */}
                <path
                  d={chartGeom.benefitPath}
                  fill="none"
                  stroke="#059669"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />

                {/* Month 12 endpoint markers & value callouts */}
                <circle
                  cx={chartGeom.xOf(12)}
                  cy={chartGeom.yOf(projection.annualGrossBenefitUsd)}
                  r="3.5"
                  fill="#059669"
                />
                <text
                  x={chartGeom.xOf(12) + 7}
                  y={chartGeom.yOf(projection.annualGrossBenefitUsd) + 3}
                  textAnchor="start"
                  fill="#047857"
                  fontSize="10"
                  fontWeight="600"
                  fontFamily="monospace"
                >
                  {formatUsdCompact(projection.annualGrossBenefitUsd)}
                </text>
                <circle
                  cx={chartGeom.xOf(12)}
                  cy={chartGeom.yOf(projection.annualOpex1YrUsd)}
                  r="3.5"
                  fill="#0369a1"
                />
                <text
                  x={chartGeom.xOf(12) + 7}
                  y={
                    Math.abs(
                      chartGeom.yOf(projection.annualOpex1YrUsd) -
                        chartGeom.yOf(projection.annualGrossBenefitUsd)
                    ) < 14
                      ? chartGeom.yOf(projection.annualOpex1YrUsd) + 14
                      : chartGeom.yOf(projection.annualOpex1YrUsd) + 3
                  }
                  textAnchor="start"
                  fill="#0369a1"
                  fontSize="10"
                  fontWeight="600"
                  fontFamily="monospace"
                >
                  {formatUsdCompact(projection.annualOpex1YrUsd)}
                </text>

                {/* X-axis month labels */}
                {chartGeom.xTicks.map((m) => (
                  <text
                    key={m}
                    x={chartGeom.xOf(m)}
                    y={chartGeom.height - 8}
                    textAnchor="middle"
                    fill="#64748b"
                    fontSize="10"
                    fontFamily="monospace"
                  >
                    Ay {m}
                  </text>
                ))}
              </svg>
            </div>

            {/* 1-Year CapEx Amortization Progress Bar */}
            <div className="mt-2.5 pt-2.5 border-t border-slate-100">
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="text-slate-600 font-medium">
                  1. Yıl Net Nakit Akışı ile CapEx Geri Kazanım Oranı
                </span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  %{projection.capexRecoveryIn1YrPct.toFixed(1)} ({formatUsd(projection.annualNetSavingsUsd)} / {formatUsd(projection.totalCapexUsd)})
                </span>
              </div>
              <div className="h-2 w-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    projection.annualNetSavingsUsd > 0 ? 'bg-emerald-600' : 'bg-rose-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, projection.capexRecoveryIn1YrPct))}%` }}
                />
              </div>
            </div>
          </div>

          {/* 1-Year OPEX Breakdown */}
          <div className="pt-3 border-t border-slate-200">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-slate-800">
                1 Yıllık OPEX Maliyet Kalemleri
              </h3>
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                Enerji + Membran Payı: %{projection.energyPlusMembraneSharePct.toFixed(1)}
              </span>
            </div>

            <div className="space-y-2.5">
              {projection.opexBreakdown.map((item) => (
                <div key={item.key}>
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="text-slate-700 font-medium truncate">{item.label}</span>
                    <span className="font-mono tabular-nums text-slate-900 shrink-0">
                      {formatUsd(item.annualUsd)}
                      <span className="text-slate-500 ml-1.5">(%{item.sharePct.toFixed(1)})</span>
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full ${BAR_COLORS[item.key]}`}
                      style={{ width: `${Math.min(100, Math.max(2, item.sharePct))}%` }}
                    />
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-[11px] text-slate-500">
                    <span>{item.detail}</span>
                    <span className="font-mono tabular-nums">{formatUsd(item.monthlyUsd)}/ay</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Column: Interactive Financial Assumptions + CapEx/Cashflow Summary + Sensitivity Risk Matrix */}
        <div className="xl:col-span-6 flex flex-col gap-4 border-t xl:border-t-0 xl:border-l border-slate-200 pt-4 xl:pt-0 xl:pl-5">
          {/* Interactive Tariff & Water Value Controls (synced with CapexOpexPanel) */}
          <div>
            <div className="flex items-baseline justify-between mb-2.5">
              <h3 className="text-xs font-semibold text-slate-800">
                Projeksiyon Varsayımları (Canlı Senkron)
              </h3>
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {projection.annualNetWaterM3.toLocaleString('tr-TR')} m³/yıl net su
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="bg-slate-50 border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="fin-proj-tariff-slider"
                    className="text-xs font-medium text-slate-700"
                  >
                    Elektrik Tarifesi
                  </label>
                  <span
                    data-testid="fin-proj-tariff-val"
                    className="text-xs font-mono tabular-nums font-semibold text-sky-800"
                  >
                    ${inputs.electricityTariffUsdKwh.toFixed(2)}/kWh
                  </span>
                </div>
                <input
                  id="fin-proj-tariff-slider"
                  data-testid="fin-proj-tariff-slider"
                  type="range"
                  min={0.05}
                  max={0.28}
                  step={0.01}
                  value={inputs.electricityTariffUsdKwh}
                  onChange={(e) =>
                    onInputsChange({ electricityTariffUsdKwh: Number(e.target.value) })
                  }
                  className="w-full accent-sky-700 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-1">
                  <span>$0.05</span>
                  <span>Ortalama güç: {projection.averagePowerKw.toFixed(1)} kW</span>
                  <span>$0.28</span>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="fin-proj-water-slider"
                    className="text-xs font-medium text-slate-700"
                  >
                    Su Geri Kazanım Değeri
                  </label>
                  <span
                    data-testid="fin-proj-water-val"
                    className="text-xs font-mono tabular-nums font-semibold text-emerald-700"
                  >
                    ${inputs.waterValueUsdM3.toFixed(2)}/m³
                  </span>
                </div>
                <input
                  id="fin-proj-water-slider"
                  data-testid="fin-proj-water-slider"
                  type="range"
                  min={0.6}
                  max={3.0}
                  step={0.05}
                  value={inputs.waterValueUsdM3}
                  onChange={(e) => onInputsChange({ waterValueUsdM3: Number(e.target.value) })}
                  className="w-full accent-emerald-600 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-1">
                  <span>$0.60</span>
                  <span>Brüt: {formatUsdCompact(projection.annualGrossBenefitUsd)}/yıl</span>
                  <span>$3.00</span>
                </div>
              </div>
            </div>
          </div>

          {/* CapEx & 1-Year Net Cash Flow Bridge */}
          <div className="grid grid-cols-3 gap-2.5 pt-3 border-t border-slate-200">
            <div className="bg-slate-50 border border-slate-200 px-3 py-2">
              <div className="text-[10px] font-medium text-slate-500">Toplam Yatırım (CapEx)</div>
              <div className="mt-0.5 text-sm font-mono tabular-nums font-semibold text-slate-900">
                {formatUsd(projection.totalCapexUsd)}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 px-3 py-2">
              <div className="text-[10px] font-medium text-slate-500">1 Yıllık Brüt Kazanç</div>
              <div className="mt-0.5 text-sm font-mono tabular-nums font-semibold text-emerald-700">
                {formatUsd(projection.annualGrossBenefitUsd)}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 px-3 py-2">
              <div className="text-[10px] font-medium text-slate-500">1 Yıllık Net Tasarruf</div>
              <div
                className={`mt-0.5 text-sm font-mono tabular-nums font-semibold ${
                  projection.annualNetSavingsUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {formatUsd(projection.annualNetSavingsUsd)}
              </div>
            </div>
          </div>

          {/* ROI Sensitivity Matrix */}
          <div className="pt-3 border-t border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-xs font-semibold text-slate-800">
                Enerji &amp; Membran Ömrü ROI Duyarlılık Matrisi
              </h3>
              <button
                type="button"
                data-testid="fin-proj-shock-toggle"
                onClick={() => onShockLoadChange(activeShockLoadFactor >= 2.0 ? 1.0 : 2.2)}
                className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {activeShockLoadFactor >= 2.0
                  ? 'Normal Yüke Dön (1.0×)'
                  : 'Ağır Şok Uygula (2.2×)'}
              </button>
            </div>

            <div className="overflow-x-auto border border-slate-200">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 px-2.5 font-medium">Senaryo</th>
                    <th className="py-2 px-2.5 font-medium text-right">1 Yıllık OPEX</th>
                    <th className="py-2 px-2.5 font-medium text-right">Net Tasarruf</th>
                    <th className="py-2 px-2.5 font-medium text-right">Geri Dönüş</th>
                    <th className="py-2 px-2.5 font-medium text-right">1. Yıl ROI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {projection.sensitivityScenarios.map((scen) => (
                    <tr
                      key={scen.id}
                      className={scen.id === 'baseline' ? 'bg-sky-50/40' : 'bg-white'}
                    >
                      <td className="py-2 px-2.5 font-sans">
                        <div className="font-medium text-slate-800">{scen.label}</div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {scen.assumptionText}
                        </div>
                      </td>
                      <td className="py-2 px-2.5 text-right text-slate-900">
                        <div>{formatUsd(scen.annualOpex1YrUsd)}</div>
                        {scen.id !== 'baseline' && (
                          <div className="text-[10px] text-amber-700">
                            {scen.opexDeltaPct >= 0 ? '+' : ''}%{scen.opexDeltaPct.toFixed(1)}
                          </div>
                        )}
                      </td>
                      <td
                        className={`py-2 px-2.5 text-right font-medium ${
                          scen.annualNetSavingsUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {formatUsd(scen.annualNetSavingsUsd)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-semibold text-slate-900">
                        {scen.paybackYears !== null ? `${scen.paybackYears.toFixed(2)} yıl` : '—'}
                      </td>
                      <td
                        className={`py-2 px-2.5 text-right ${
                          scen.firstYearRoiPct >= 25
                            ? 'text-emerald-700'
                            : scen.firstYearRoiPct >= 0
                              ? 'text-slate-800'
                              : 'text-rose-700'
                        }`}
                      >
                        {scen.firstYearRoiPct >= 0 ? '+' : ''}%{scen.firstYearRoiPct.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Engineering Financial Summary */}
          <div className="bg-slate-50 border border-slate-200 p-3">
            <div className="text-[11px] font-semibold text-slate-700 mb-1">
              Finansal Fizibilite Değerlendirmesi
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {projection.financialInsight}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
