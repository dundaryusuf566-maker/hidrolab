import React, { useMemo, useState } from 'react';
import { TrendingDown } from 'lucide-react';
import type { CapacityScalingCurve } from '../physics/types';

interface CapacityScalingChartProps {
  curve: CapacityScalingCurve;
  capacityM3Day: number;
  onCapacityChange: (nextCapacityM3Day: number) => void;
}

type ScalingChartMode = 'total' | 'unit';

const CAPACITY_PRESETS = [500, 1500, 2500, 5000, 10000] as const;

function formatCompactUsd(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000) {
    return `$${(abs / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 10_000) {
    return `$${Math.round(abs / 1_000)}k`;
  }
  if (abs >= 1_000) {
    return `$${(abs / 1_000).toFixed(1)}k`;
  }
  return `$${Math.round(abs)}`;
}

export const CapacityScalingChart: React.FC<CapacityScalingChartProps> = ({
  curve,
  capacityM3Day,
  onCapacityChange,
}) => {
  const [chartMode, setChartMode] = useState<ScalingChartMode>('total');

  const geom = useMemo(() => {
    const width = 760;
    const height = 258;
    const padL = 66;
    const padR = 62;
    const padT = 22;
    const padB = 34;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const minQ = curve.minCapacityM3Day;
    const maxQ = curve.maxCapacityM3Day;
    const xOf = (q: number) => padL + ((q - minQ) / Math.max(maxQ - minQ, 1)) * innerW;

    const pts = curve.points;
    const active = curve.activePoint;

    // Mode 1: Total CapEx ($) + Linear Reference (left axis) & Annual OpEx ($/yr, right axis)
    const maxTotalCapex =
      Math.max(...pts.map((p) => Math.max(p.totalCapexUsd, p.linearBaselineCapexUsd)), 100_000) *
      1.08;
    const maxTotalOpex = Math.max(...pts.map((p) => p.totalAnnualOpexUsdYr), 50_000) * 1.15;

    const yTotalCapex = (v: number) => padT + innerH - (v / maxTotalCapex) * innerH;
    const yTotalOpex = (v: number) => padT + innerH - (v / maxTotalOpex) * innerH;

    // Mode 2: Unit CapEx ($/(m³/day), left axis) & Unit OpEx + LCOE ($/m³, right axis)
    const maxUnitCapex = Math.max(...pts.map((p) => p.unitCapexPerM3Day), 100) * 1.12;
    const maxUnitCostM3 =
      Math.max(...pts.map((p) => Math.max(p.unitOpexUsdM3, p.levelizedWaterCostUsdM3)), 0.5) * 1.15;

    const yUnitCapex = (v: number) => padT + innerH - (v / maxUnitCapex) * innerH;
    const yUnitOpex = (v: number) => padT + innerH - (v / maxUnitCostM3) * innerH;

    const buildPath = (fnY: (p: (typeof pts)[number]) => number) =>
      pts
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(p.capacityM3Day).toFixed(1)},${fnY(p).toFixed(1)}`)
        .join(' ');

    const totalCapexPath = buildPath((p) => yTotalCapex(p.totalCapexUsd));
    const linearCapexPath = buildPath((p) => yTotalCapex(p.linearBaselineCapexUsd));
    const totalOpexPath = buildPath((p) => yTotalOpex(p.totalAnnualOpexUsdYr));

    // Shaded economy-of-scale savings wedge between linear baseline and actual six-tenths CapEx curve
    const savingsAreaPath =
      pts.length > 1
        ? `${pts
            .map(
              (p, idx) =>
                `${idx === 0 ? 'M' : 'L'}${xOf(p.capacityM3Day).toFixed(1)},${yTotalCapex(p.linearBaselineCapexUsd).toFixed(1)}`
            )
            .join(' ')} ${[...pts]
            .reverse()
            .map(
              (p) =>
                `L${xOf(p.capacityM3Day).toFixed(1)},${yTotalCapex(p.totalCapexUsd).toFixed(1)}`
            )
            .join(' ')} Z`
        : '';

    const unitCapexPath = buildPath((p) => yUnitCapex(p.unitCapexPerM3Day));
    const unitOpexPath = buildPath((p) => yUnitOpex(p.unitOpexUsdM3));
    const unitLcoePath = buildPath((p) => yUnitOpex(p.levelizedWaterCostUsdM3));

    const activeX = xOf(active.capacityM3Day);
    const activeLeftY =
      chartMode === 'total'
        ? yTotalCapex(active.totalCapexUsd)
        : yUnitCapex(active.unitCapexPerM3Day);
    const activeRightY =
      chartMode === 'total'
        ? yTotalOpex(active.totalAnnualOpexUsdYr)
        : yUnitOpex(active.unitOpexUsdM3);
    const activeLinearY = yTotalCapex(active.linearBaselineCapexUsd);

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
      maxTotalCapex,
      maxTotalOpex,
      maxUnitCapex,
      maxUnitCostM3,
      totalCapexPath,
      linearCapexPath,
      totalOpexPath,
      savingsAreaPath,
      unitCapexPath,
      unitOpexPath,
      unitLcoePath,
      activeX,
      activeLeftY,
      activeRightY,
      activeLinearY,
    };
  }, [curve, chartMode]);

  const active = curve.activePoint;

  return (
    <section
      data-testid="capacity-scaling-panel"
      className="bg-white border border-slate-200 p-4 space-y-4"
    >
      {/* Header & Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <div className="flex items-start gap-2.5">
          <TrendingDown className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Günlük İşleme Kapasitesi &amp; Non-Lineer CapEx / OpEx Ölçek Ekonomisi Analizi
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Altı-Onda Kuralı (C ∝ Q^α) + kademeli skid/modül artışı: Kapasite arttıkça birim yatırım ve işletme maliyeti doğrusal olmayan biçimde düşer.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          <button
            type="button"
            data-testid="scaling-mode-total"
            onClick={() => setChartMode('total')}
            className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors ${
              chartMode === 'total'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Toplam Maliyet ($)
          </button>
          <button
            type="button"
            data-testid="scaling-mode-unit"
            onClick={() => setChartMode('unit')}
            className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors ${
              chartMode === 'unit'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Birim Maliyet ($/m³)
          </button>
        </div>
      </div>

      {/* Dedicated Daily Processing Capacity Slider + Quick Scale Presets */}
      <div className="bg-slate-50 border border-slate-200 px-4 py-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-2">
            <label
              htmlFor="capacity-scaling-slider"
              className="text-xs font-semibold text-slate-800"
            >
              Tesis Günlük İşleme Kapasitesi:
            </label>
            <span
              data-testid="capacity-scaling-value"
              className="text-base font-mono font-bold tabular-nums text-sky-800"
            >
              {capacityM3Day.toLocaleString('tr-TR')} m³/gün
            </span>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              ({active.ufModuleCount} UF modül · {active.ufSkidCount} skid)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {CAPACITY_PRESETS.map((preset) => {
              const isSelected = capacityM3Day === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onCapacityChange(preset)}
                  className={`px-2 py-1 text-[11px] font-mono tabular-nums border rounded transition-colors ${
                    isSelected
                      ? 'bg-sky-700 text-white border-sky-700'
                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {preset.toLocaleString('tr-TR')}
                </button>
              );
            })}
          </div>
        </div>

        <input
          id="capacity-scaling-slider"
          data-testid="capacity-scaling-slider"
          type="range"
          min={curve.minCapacityM3Day}
          max={curve.maxCapacityM3Day}
          step={250}
          value={capacityM3Day}
          onChange={(e) => onCapacityChange(Number(e.target.value))}
          className="w-full h-2 accent-sky-700 cursor-pointer"
          aria-label="Tesis günlük işleme kapasitesi (m³/gün)"
        />

        <div className="flex justify-between text-[10px] font-mono tabular-nums text-slate-400">
          <span>500 m³/gün (Pilot)</span>
          <span>2.500 m³/gün (Orta OSB)</span>
          <span>5.000 m³/gün (Endüstriyel)</span>
          <span>10.000 m³/gün (Büyük Tesis)</span>
        </div>
      </div>

      {/* 4-Column Non-Linear Scaling KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="border border-slate-200 bg-white px-3 py-2.5">
          <div className="text-[11px] text-slate-500">Seçili Kapasite CapEx</div>
          <div
            data-testid="scaling-active-capex"
            className="mt-0.5 text-base font-mono font-semibold tabular-nums text-sky-800"
          >
            {formatCompactUsd(active.totalCapexUsd)}
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-500">
            Ölçek Üssü α = {curve.capexScaleExponent.toFixed(2)} · Birim ${active.unitCapexPerM3Day.toLocaleString('tr-TR')}/(m³/g)
          </div>
        </div>

        <div className="border border-slate-200 bg-white px-3 py-2.5">
          <div className="text-[11px] text-slate-500">Seçili Kapasite Yıllık OpEx</div>
          <div
            data-testid="scaling-active-opex"
            className="mt-0.5 text-base font-mono font-semibold tabular-nums text-emerald-700"
          >
            {formatCompactUsd(active.totalAnnualOpexUsdYr)}/yıl
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-500">
            Ölçek Üssü α = {curve.opexScaleExponent.toFixed(2)} · Birim ${active.unitOpexUsdM3.toFixed(3)}/m³
          </div>
        </div>

        <div className="border border-slate-200 bg-white px-3 py-2.5">
          <div className="text-[11px] text-slate-500">Doğrusal Ölçeğe Göre CapEx Tasarrufu</div>
          <div
            data-testid="scaling-savings-pct"
            className="mt-0.5 text-base font-mono font-semibold tabular-nums text-emerald-700"
          >
            -%{curve.capexScaleSavingsPct.toFixed(1)}
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-500">
            Doğrusal Ref: {formatCompactUsd(active.linearBaselineCapexUsd)} · OpEx -%{curve.opexScaleSavingsPct.toFixed(1)}
          </div>
        </div>

        <div className="border border-slate-200 bg-white px-3 py-2.5">
          <div className="text-[11px] text-slate-500">LCOE &amp; Basit Amortisman</div>
          <div className="mt-0.5 text-base font-mono font-semibold tabular-nums text-slate-900">
            ${active.levelizedWaterCostUsdM3.toFixed(3)}/m³
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-500">
            Geri Ödeme:{' '}
            <strong className="text-slate-700">
              {active.simplePaybackYears !== null
                ? `${active.simplePaybackYears.toFixed(2)} yıl`
                : 'Geri Ödeme Yok'}
            </strong>
          </div>
        </div>
      </div>

      {/* Non-Linear CapEx / OpEx vs Daily Processing Capacity Dual-Axis SVG Chart */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px] font-mono">
          {chartMode === 'total' ? (
            <div className="flex flex-wrap items-center gap-4">
              <span className="text-sky-700 font-semibold">━ Non-Lineer CapEx ($)</span>
              <span className="text-slate-500">╌ Doğrusal Ölçek Ref. (CapEx)</span>
              <span className="text-emerald-700 font-semibold">━ Yıllık OpEx ($/yıl)</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-4">
              <span className="text-sky-700 font-semibold">━ Birim CapEx ($/(m³/gün))</span>
              <span className="text-emerald-700 font-semibold">━ Birim OpEx ($/m³)</span>
              <span className="text-amber-700 font-medium">╌ Seviyelendirilmiş LCOE ($/m³)</span>
            </div>
          )}
          <span className="text-slate-500 font-sans">
            Grafik noktalarına tıklayarak kapasite seçebilirsiniz
          </span>
        </div>

        <svg
          data-testid="capacity-scaling-svg"
          viewBox={`0 0 ${geom.width} ${geom.height}`}
          className="w-full h-auto block"
          role="img"
          aria-label="Günlük işleme kapasitesinin CapEx ve OpEx maliyetleri üzerindeki non-lineer etkisi grafiği"
        >
          {/* Horizontal gridlines + dual Y-axis ticks */}
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const y = geom.padT + geom.innerH * (1 - frac);
            const leftLabel =
              chartMode === 'total'
                ? formatCompactUsd(geom.maxTotalCapex * frac)
                : `$${Math.round(geom.maxUnitCapex * frac)}`;
            const rightLabel =
              chartMode === 'total'
                ? formatCompactUsd(geom.maxTotalOpex * frac)
                : `$${(geom.maxUnitCostM3 * frac).toFixed(2)}`;
            return (
              <g key={frac}>
                <line
                  x1={geom.padL}
                  y1={y}
                  x2={geom.padL + geom.innerW}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeWidth="1"
                />
                <text
                  x={geom.padL - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="#0369a1"
                  fontSize="10"
                  fontFamily="monospace"
                >
                  {leftLabel}
                </text>
                <text
                  x={geom.padL + geom.innerW + 8}
                  y={y + 3.5}
                  textAnchor="start"
                  fill="#047857"
                  fontSize="10"
                  fontFamily="monospace"
                >
                  {rightLabel}
                </text>
              </g>
            );
          })}

          {/* Axes */}
          <line
            x1={geom.padL}
            y1={geom.padT}
            x2={geom.padL}
            y2={geom.padT + geom.innerH}
            stroke="#cbd5e1"
            strokeWidth="1"
          />
          <line
            x1={geom.padL}
            y1={geom.padT + geom.innerH}
            x2={geom.padL + geom.innerW}
            y2={geom.padT + geom.innerH}
            stroke="#cbd5e1"
            strokeWidth="1"
          />

          {chartMode === 'total' ? (
            <>
              {/* Economy-of-scale CapEx savings shaded region */}
              {geom.savingsAreaPath && (
                <path d={geom.savingsAreaPath} fill="#0284c7" opacity={0.08} />
              )}
              {/* Naive Linear Reference Line */}
              <path
                d={geom.linearCapexPath}
                fill="none"
                stroke="#94a3b8"
                strokeWidth="1.5"
                strokeDasharray="5 4"
              />
              {/* Non-Linear Annual OpEx Curve */}
              <path
                d={geom.totalOpexPath}
                fill="none"
                stroke="#059669"
                strokeWidth="2.3"
                strokeLinejoin="round"
              />
              {/* Non-Linear Total CapEx Curve */}
              <path
                d={geom.totalCapexPath}
                fill="none"
                stroke="#0369a1"
                strokeWidth="2.6"
                strokeLinejoin="round"
              />
            </>
          ) : (
            <>
              {/* LCOE ($/m3) Curve */}
              <path
                d={geom.unitLcoePath}
                fill="none"
                stroke="#d97706"
                strokeWidth="1.8"
                strokeDasharray="4 3"
              />
              {/* Unit OpEx ($/m3) Curve */}
              <path
                d={geom.unitOpexPath}
                fill="none"
                stroke="#059669"
                strokeWidth="2.3"
                strokeLinejoin="round"
              />
              {/* Unit CapEx ($/(m3/day)) Curve */}
              <path
                d={geom.unitCapexPath}
                fill="none"
                stroke="#0369a1"
                strokeWidth="2.6"
                strokeLinejoin="round"
              />
            </>
          )}

          {/* Clickable capacity sample nodes along the curve */}
          {curve.points.map((pt) => {
            const cx = geom.xOf(pt.capacityM3Day);
            return (
              <rect
                key={pt.capacityM3Day}
                x={cx - 12}
                y={geom.padT}
                width={24}
                height={geom.innerH}
                fill="transparent"
                className="cursor-pointer"
                onClick={() => onCapacityChange(pt.capacityM3Day)}
              >
                <title>
                  {pt.capacityM3Day.toLocaleString('tr-TR')} m³/gün · CapEx{' '}
                  {formatCompactUsd(pt.totalCapexUsd)} · OpEx{' '}
                  {formatCompactUsd(pt.totalAnnualOpexUsdYr)}/yıl
                </title>
              </rect>
            );
          })}

          {/* Active Capacity Operating Cursor */}
          <line
            x1={geom.activeX}
            y1={geom.padT}
            x2={geom.activeX}
            y2={geom.padT + geom.innerH}
            stroke="#0f172a"
            strokeWidth="1.2"
            strokeDasharray="3 3"
            opacity={0.7}
          />
          {chartMode === 'total' && (
            <circle
              cx={geom.activeX}
              cy={geom.activeLinearY}
              r={3.5}
              fill="#ffffff"
              stroke="#64748b"
              strokeWidth="1.5"
            />
          )}
          <circle
            cx={geom.activeX}
            cy={geom.activeLeftY}
            r={5}
            fill="#0369a1"
            stroke="#ffffff"
            strokeWidth="1.8"
          />
          <circle
            cx={geom.activeX}
            cy={geom.activeRightY}
            r={4.5}
            fill="#059669"
            stroke="#ffffff"
            strokeWidth="1.8"
          />

          {/* Compact Operating Point Label */}
          <text
            x={geom.activeX > geom.padL + geom.innerW - 110 ? geom.activeX - 8 : geom.activeX + 8}
            y={geom.padT + 12}
            textAnchor={geom.activeX > geom.padL + geom.innerW - 110 ? 'end' : 'start'}
            fill="#0f172a"
            fontSize="10"
            fontWeight="600"
            fontFamily="monospace"
          >
            Q = {capacityM3Day.toLocaleString('tr-TR')} m³/g
          </text>

          {/* X-Axis Capacity Ticks */}
          {[500, 2500, 5000, 7500, 10000].map((tick) => (
            <text
              key={tick}
              x={geom.xOf(tick)}
              y={geom.height - 10}
              textAnchor={tick === 500 ? 'start' : tick === 10000 ? 'end' : 'middle'}
              fill="#64748b"
              fontSize="10"
              fontFamily="monospace"
            >
              {tick.toLocaleString('tr-TR')} m³/g
            </text>
          ))}
        </svg>
      </div>
    </section>
  );
};
