import { clamp } from './lowFidelity';
import type { FeedProfile, LowFidelityResult } from './types';

export type MachineOperatingMode = 'filtration' | 'backwash' | 'cip';

export type ValveRole = 'feed' | 'permeate' | 'reject' | 'backwash' | 'cip';

export interface ValveCatalogEntry {
  code: string;
  role: ValveRole;
  label: string;
  line: string;
}

export const VALVE_CATALOG: ReadonlyArray<ValveCatalogEntry> = [
  { code: 'XV-101', role: 'feed', label: 'Besleme Vanası', line: 'DN100 Ham Su' },
  { code: 'XV-102', role: 'permeate', label: 'Permeat Vanası', line: 'DN80 Temiz Su' },
  { code: 'XV-103', role: 'reject', label: 'Tahliye Vanası', line: 'DN65 Konsantre' },
  { code: 'XV-104', role: 'backwash', label: 'Geri Yıkama Vanası', line: 'DN80 Ters Akış' },
  { code: 'XV-105', role: 'cip', label: 'CIP Sirkülasyon', line: 'DN65 Kimyasal' },
];

export interface PlcControlState {
  powerOn: boolean;
  eStopActive: boolean;
  operatingMode: MachineOperatingMode;
  vfdFreqHz: number; // 25..50 Hz (nominal 44 Hz)
  valveControlMode: 'auto' | 'manual';
  manualValves: Record<ValveRole, boolean>;
}

export interface PlcAlarm {
  code: string;
  severity: 'critical' | 'warning';
  message: string;
}

export interface PlcEventLogEntry {
  id: number;
  time: string;
  source: '3D-Pano' | 'HMI' | 'PLC';
  text: string;
  tone: 'info' | 'warn' | 'alarm';
}

export interface PlcComputedTelemetry {
  effectiveValves: Record<ValveRole, boolean>;
  pumpRunning: boolean;
  deadHeadBlocked: boolean;
  pumpRpm: number;
  flowM3Hr: number;
  fluxLmh: number;
  tmpBar: number;
  inletPressureBar: number;
  permeatePressureBar: number;
  powerKw: number;
  rotameterNorm: number; // 0..1 vertical float travel
  flowSpeedFactor: number; // 0 when halted/blocked
  stackLightState: 'off' | 'filtration' | 'backwash' | 'cip' | 'alarm_warning' | 'alarm_critical';
  alarms: PlcAlarm[];
  statusLabel: string;
}

export function getAutoValveMap(mode: MachineOperatingMode): Record<ValveRole, boolean> {
  if (mode === 'filtration') {
    return {
      feed: true,
      permeate: true,
      reject: false,
      backwash: false,
      cip: false,
    };
  }
  if (mode === 'backwash') {
    return {
      feed: false,
      permeate: false,
      reject: true,
      backwash: true,
      cip: false,
    };
  }
  // CIP closed-loop recirculation
  return {
    feed: true,
    permeate: false,
    reject: true,
    backwash: false,
    cip: true,
  };
}

export function createInitialPlcState(): PlcControlState {
  return {
    powerOn: true,
    eStopActive: false,
    operatingMode: 'filtration',
    vfdFreqHz: 44,
    valveControlMode: 'auto',
    manualValves: getAutoValveMap('filtration'),
  };
}

/**
 * Pure industrial PLC/SCADA interlock & hydraulic affinity-law evaluator.
 * Translates panel hardware state (Main Disconnect, E-Stop, VFD Hz, Auto/Manual Valves)
 * into real-time pump RPM, TMP pressure, flow rate, analog gauge readings, and safety alarms.
 */
export function evaluateMachinePlc(
  plc: PlcControlState,
  nominalFlowM3Hr: number,
  nominalMotorPowerKw: number,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  isPlaying: boolean
): PlcComputedTelemetry {
  const alarms: PlcAlarm[] = [];

  const allClosed: Record<ValveRole, boolean> = {
    feed: false,
    permeate: false,
    reject: false,
    backwash: false,
    cip: false,
  };

  // 1. Main Disconnect Switch OFF -> zero energy state
  if (!plc.powerOn) {
    return {
      effectiveValves: allClosed,
      pumpRunning: false,
      deadHeadBlocked: false,
      pumpRpm: 0,
      flowM3Hr: 0,
      fluxLmh: 0,
      tmpBar: 0,
      inletPressureBar: 0,
      permeatePressureBar: 0,
      powerKw: 0,
      rotameterNorm: 0,
      flowSpeedFactor: 0,
      stackLightState: 'off',
      alarms: [
        {
          code: 'PWR-000',
          severity: 'warning',
          message: 'Ana şalter kapalı (OFF) — Pano ve sürücü enerjisiz.',
        },
      ],
      statusLabel: 'ENERJİ KESİK',
    };
  }

  // 2. Emergency Stop (E-Stop) -> fail-safe immediate pump cut + all pneumatic valves spring-closed
  if (plc.eStopActive) {
    return {
      effectiveValves: allClosed,
      pumpRunning: false,
      deadHeadBlocked: false,
      pumpRpm: 0,
      flowM3Hr: 0,
      fluxLmh: 0,
      tmpBar: 0.12,
      inletPressureBar: 0.15,
      permeatePressureBar: 0.03,
      powerKw: 0,
      rotameterNorm: 0,
      flowSpeedFactor: 0,
      stackLightState: 'alarm_critical',
      alarms: [
        {
          code: 'ALM-ESTP',
          severity: 'critical',
          message: 'ACİL DURDURMA (E-Stop) aktif — VFD kesildi, tüm vanalar güvenli kapalı.',
        },
      ],
      statusLabel: 'ACİL DURDURMA',
    };
  }

  const effectiveValves: Record<ValveRole, boolean> =
    plc.valveControlMode === 'auto'
      ? getAutoValveMap(plc.operatingMode)
      : { ...plc.manualValves };

  // Check hydraulic continuity (suction path & discharge/outlet path)
  const hasSuctionPath =
    plc.operatingMode === 'backwash'
      ? effectiveValves.backwash
      : plc.operatingMode === 'cip'
        ? effectiveValves.cip || effectiveValves.feed
        : effectiveValves.feed;

  const hasOutletPath =
    plc.operatingMode === 'filtration'
      ? effectiveValves.permeate || effectiveValves.reject
      : plc.operatingMode === 'backwash'
        ? effectiveValves.reject
        : effectiveValves.reject || effectiveValves.permeate;

  const deadHeadBlocked = hasSuctionPath && !hasOutletPath;
  const dryRunBlocked = !hasSuctionPath;

  if (deadHeadBlocked) {
    alarms.push({
      code: 'ALM-HH-TMP',
      severity: 'critical',
      message: 'Çıkış hattı kapalı (XV-102/103) — Yüksek basınç koruması devrede.',
    });
  } else if (dryRunBlocked) {
    alarms.push({
      code: 'ALM-DRY-RUN',
      severity: 'warning',
      message: 'Emiş vanası kapalı — Kuru çalışma kilidi pompa akışını durdurdu.',
    });
  }

  if (plc.valveControlMode === 'manual') {
    alarms.push({
      code: 'WRN-MAN-VLV',
      severity: 'warning',
      message: 'Vanalar MANUEL test modunda — PLC otomatik sekansı askıda.',
    });
  }

  const freqHz = clamp(plc.vfdFreqHz, 25, 50);
  const freqRatio = freqHz / 44; // 44 Hz = nominal 1.0x operating point

  const modeFlowMult =
    plc.operatingMode === 'filtration' ? 1.0 : plc.operatingMode === 'backwash' ? 1.42 : 0.58;
  const modeTmpBase =
    plc.operatingMode === 'filtration'
      ? feed.operatingTmpBar
      : plc.operatingMode === 'backwash'
        ? 2.15
        : 1.35;
  const modePowerMult =
    plc.operatingMode === 'filtration' ? 1.0 : plc.operatingMode === 'backwash' ? 1.18 : 0.62;

  // Pump affinity laws: Q ~ N, H/TMP ~ N^1.6, P ~ N^2.5
  const canPumpSpin = isPlaying && !dryRunBlocked;
  const pumpRunning = canPumpSpin;

  const pumpRpm = canPumpSpin ? Math.round(freqHz * 58.2) : 0;

  let tmpBar: number;
  let inletPressureBar: number;
  let permeatePressureBar: number;
  let flowM3Hr: number;
  let fluxLmh: number;
  let powerKw: number;

  if (!canPumpSpin) {
    tmpBar = 0.1;
    inletPressureBar = 0.15;
    permeatePressureBar = 0.05;
    flowM3Hr = 0;
    fluxLmh = 0;
    powerKw = 0;
  } else if (deadHeadBlocked) {
    // Closed discharge causes dead-head pressure spike & zero throughput
    tmpBar = Number(clamp(modeTmpBase * 1.75 * Math.pow(freqRatio, 1.3), 3.6, 5.4).toFixed(2));
    inletPressureBar = Number(clamp(tmpBar + 0.45, 4.0, 5.8).toFixed(2));
    permeatePressureBar = 0.08;
    flowM3Hr = 0;
    fluxLmh = 0;
    powerKw = Number((nominalMotorPowerKw * 0.48 * Math.pow(freqRatio, 2.2)).toFixed(1));
  } else {
    tmpBar = Number(clamp(modeTmpBase * Math.pow(freqRatio, 1.55), 0.35, 5.2).toFixed(2));
    permeatePressureBar =
      plc.operatingMode === 'filtration' && effectiveValves.permeate
        ? Number(clamp(0.45 * freqRatio, 0.15, 0.95).toFixed(2))
        : 0.12;
    // Exact crossflow TMP balance: TMP = (P_in + P_ret)/2 - P_perm => P_in = TMP + P_perm + dP_channel/2
    const channelHalfDropBar = 0.12 * freqRatio;
    inletPressureBar = Number(
      clamp(tmpBar + permeatePressureBar + channelHalfDropBar, 0.6, 6.2).toFixed(2)
    );
    flowM3Hr = Number((nominalFlowM3Hr * modeFlowMult * freqRatio).toFixed(1));
    fluxLmh = Number((lowFi.flux24hLmh * modeFlowMult * freqRatio).toFixed(1));
    powerKw = Number(
      clamp(nominalMotorPowerKw * modePowerMult * Math.pow(freqRatio, 2.45), 0.4, 28).toFixed(1)
    );
  }

  if (tmpBar >= 3.8 && !deadHeadBlocked) {
    alarms.push({
      code: 'WRN-HI-TMP',
      severity: 'warning',
      message: `Yüksek TMP (${tmpBar.toFixed(2)} bar) — VFD frekansını düşürün veya geri yıkama başlatın.`,
    });
  }

  const rotameterNorm =
    pumpRunning && !deadHeadBlocked && effectiveValves.permeate && plc.operatingMode === 'filtration'
      ? clamp((flowM3Hr / Math.max(nominalFlowM3Hr * 1.25, 1)) * 0.9, 0.08, 1.0)
      : pumpRunning && !deadHeadBlocked && plc.operatingMode === 'backwash'
        ? 0.28
        : 0.0;

  const flowSpeedFactor =
    pumpRunning && !deadHeadBlocked ? clamp(0.45 + freqRatio * 0.58, 0.35, 1.35) : 0;

  const hasCritical = alarms.some((a) => a.severity === 'critical');
  const hasWarning = alarms.some((a) => a.severity === 'warning');

  const stackLightState: PlcComputedTelemetry['stackLightState'] = hasCritical
    ? 'alarm_critical'
    : hasWarning
      ? 'alarm_warning'
      : plc.operatingMode;

  const statusLabel = hasCritical
    ? 'KRİTİK ALARM'
    : !isPlaying
      ? 'DURAKLATILDI'
      : dryRunBlocked
        ? 'EMİŞ KAPALI'
        : plc.operatingMode === 'filtration'
          ? 'SÜZME AKTİF'
          : plc.operatingMode === 'backwash'
            ? 'GERİ YIKAMA'
            : 'CIP YIKAMA';

  return {
    effectiveValves,
    pumpRunning,
    deadHeadBlocked,
    pumpRpm,
    flowM3Hr,
    fluxLmh,
    tmpBar,
    inletPressureBar,
    permeatePressureBar,
    powerKw,
    rotameterNorm,
    flowSpeedFactor,
    stackLightState,
    alarms,
    statusLabel,
  };
}
