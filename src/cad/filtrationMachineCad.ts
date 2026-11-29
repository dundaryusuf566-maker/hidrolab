import * as THREE from 'three';
import { clamp, computePlantSizing, isCeramicMaterial, MATERIAL_SPECS } from '../physics/lowFidelity';
import type {
  FeedProfile,
  LowFidelityResult,
  MembraneGenome,
  PolymerMaterial,
} from '../physics/types';
import { countGroupGeometry } from './membraneCad';
import type {
  MachineOperatingMode,
  PlcComputedTelemetry,
  PlcControlState,
  ValveRole,
} from '../physics/machinePlc';

export type { MachineOperatingMode };

export interface MachineCadBuildOptions {
  vesselCutaway: boolean;
  wireframe: boolean;
  operatingMode: MachineOperatingMode;
  isSoftwareGl?: boolean;
  designFlowM3Day?: number;
}

export interface MachineBomItem {
  code: string;
  name: string;
  spec: string;
  material: string;
  qty: number;
  unitMassKg: number;
  totalMassKg: number;
}

export interface MachineCadSpecs {
  machineModelCode: string;
  dimensionsMm: { length: number; width: number; height: number };
  dryWeightKg: number;
  operatingWeightKg: number;
  vesselCountOnSkid: number;
  designPressureBar: number;
  hydroTestPressureBar: number;
  inletFlange: string;
  permeateFlange: string;
  motorPowerKw: number;
  nominalFlowM3Hr: number;
  activeMembraneId: string;
  membraneMaterialLabel: string;
  triangleCount: number;
  vertexCount: number;
  bom: MachineBomItem[];
}

export interface FlowPathTrack {
  curve: THREE.CatmullRomCurve3;
  kind: 'feed' | 'permeate' | 'reject' | 'cip' | 'membrane_core';
}

export type CabinetInteractAction = 'hmi' | 'estop' | 'disconnect';

export interface InteractiveCabinetControl {
  mesh: THREE.Object3D;
  action: CabinetInteractAction;
  label: string;
  highlightMat?: THREE.MeshStandardMaterial;
  baseEmissiveHex?: number;
}

export interface LiveGaugeHandle {
  label: string;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
}

export interface MachineAnimationRig {
  root: THREE.Group;
  explodableParts: Array<{
    object: THREE.Object3D;
    basePos: THREE.Vector3;
    explodeOffset: THREE.Vector3;
  }>;
  pumpShaft: THREE.Object3D | null;
  rotameterFloat: THREE.Object3D | null;
  rotameterBaseY: number;
  valveActuatorIndicators: Array<{
    mesh: THREE.Object3D;
    role: ValveRole;
  }>;
  stackLights: {
    green: THREE.MeshStandardMaterial;
    blue: THREE.MeshStandardMaterial;
    amber: THREE.MeshStandardMaterial;
    red: THREE.MeshStandardMaterial;
  };
  estopButtonMesh: THREE.Object3D | null;
  estopBaseZ: number;
  disconnectHandleGroup: THREE.Object3D | null;
  hmiDisplay: {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    texture: THREE.CanvasTexture;
    material: THREE.MeshStandardMaterial;
  } | null;
  liveGauges: {
    inlet: LiveGaugeHandle | null;
    tmp: LiveGaugeHandle | null;
    permeate: LiveGaugeHandle | null;
  };
  interactiveControls: InteractiveCabinetControl[];
  tankLiquidMesh: THREE.Mesh | null;
  tankLiquidBaseScaleY: number;
  membraneFiberMat: THREE.MeshStandardMaterial;
  membraneBaseColorHex: number;
  membraneCakeMat: THREE.MeshStandardMaterial | null;
  flowParticles: THREE.InstancedMesh;
  flowParticleCount: number;
  flowTracks: {
    filtrationFeed: FlowPathTrack[];
    filtrationPermeate: FlowPathTrack[];
    backwashSupply: FlowPathTrack[];
    backwashReject: FlowPathTrack[];
    cipLoop: FlowPathTrack[];
  };
}

export interface HmiSimOverlay {
  permeabilityPct: number;
  cumulativePermeateM3: number;
  foulingIndexPct: number;
}

const MEMBRANE_COLORS: Record<PolymerMaterial, { fiber: number; potting: number }> = {
  PVDF: { fiber: 0xe2eaf2, potting: 0x1e3a5f },
  PES: { fiber: 0xf3eee4, potting: 0x334155 },
  Ceramic_Al2O3: { fiber: 0xe6dacb, potting: 0x7c5838 },
  PTFE: { fiber: 0xf8fafc, potting: 0x0f172a },
  PSf: { fiber: 0xf3e6c8, potting: 0x3f3f46 },
  PAN: { fiber: 0xf5efe6, potting: 0x334155 },
  CA: { fiber: 0xf7f4ee, potting: 0x44403c },
  PP: { fiber: 0xf4f6f8, potting: 0x1e293b },
  Ceramic_TiO2: { fiber: 0xf5f5f2, potting: 0x78614a },
  Ceramic_ZrO2: { fiber: 0xece8e2, potting: 0x6b5a48 },
  Ceramic_SiC: { fiber: 0x5b6470, potting: 0x2f343a },
};

/**
 * Paints the 512x384 procedural industrial HMI touchscreen canvas in-place (zero texture allocations).
 */
export function drawHmiScreenCanvas(
  ctx: CanvasRenderingContext2D,
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  plc?: PlcControlState,
  telemetry?: PlcComputedTelemetry,
  fallbackMode: MachineOperatingMode = 'filtration',
  simOverlay?: HmiSimOverlay
): void {
  const powerOn = plc ? plc.powerOn : true;
  const eStopActive = plc ? plc.eStopActive : false;
  const mode = plc ? plc.operatingMode : fallbackMode;
  const freqHz = plc ? plc.vfdFreqHz : 44;

  // Power OFF: dark unlit glass screen
  if (!powerOn) {
    ctx.fillStyle = '#060a10';
    ctx.fillRect(0, 0, 512, 384);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 12, 488, 360);
    ctx.fillStyle = '#334155';
    ctx.font = 'bold 20px monospace';
    ctx.fillText('ANA SALTER KAPALI (OFF)', 118, 198);
    return;
  }

  const hasCritical = telemetry?.alarms.some((a) => a.severity === 'critical') ?? false;
  const hasWarning = telemetry?.alarms.some((a) => a.severity === 'warning') ?? false;

  // Dark industrial SCADA screen background
  ctx.fillStyle = eStopActive || hasCritical ? '#1f0b12' : '#0b1526';
  ctx.fillRect(0, 0, 512, 384);

  // Top title bar
  ctx.fillStyle = eStopActive || hasCritical ? '#991b1b' : hasWarning ? '#92400e' : '#0369a1';
  ctx.fillRect(0, 0, 512, 48);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 19px monospace';
  ctx.fillText('HIDROLAB UF-SKID PLC', 16, 31);

  const modeLabel = eStopActive
    ? 'ACIL DURDURMA'
    : hasCritical
      ? 'KRITIK ALARM'
      : mode === 'filtration'
        ? 'SUZME AKTIF'
        : mode === 'backwash'
          ? 'GERI YIKAMA'
          : 'CIP YIKAMA';
  const modeColor =
    eStopActive || hasCritical
      ? '#f43f5e'
      : mode === 'filtration'
        ? '#10b981'
        : mode === 'backwash'
          ? '#38bdf8'
          : '#f59e0b';
  ctx.fillStyle = modeColor;
  ctx.fillRect(336, 10, 160, 28);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 14px monospace';
  ctx.fillText(modeLabel, 348, 29);

  // Membrane & VFD Spec Banner
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(16, 60, 480, 50);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.strokeRect(16, 60, 480, 50);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '12px monospace';
  ctx.fillText(
    `MEMBRAN: ${genome.id} (${MATERIAL_SPECS[genome.material].shortLabel})`,
    26,
    80
  );
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 16px monospace';
  const rpmVal = telemetry ? telemetry.pumpRpm : 2560;
  ctx.fillText(
    `VFD: ${freqHz.toFixed(1)} Hz | ${rpmVal} RPM | ${plc?.valveControlMode === 'manual' ? 'MANUEL' : 'OTO'}`,
    26,
    101
  );

  // 3 Telemetry Boxes
  const fluxStr = (telemetry ? telemetry.fluxLmh : lowFi.flux24hLmh).toFixed(1);
  const tmpStr = (telemetry ? telemetry.tmpBar : feed.operatingTmpBar).toFixed(2);
  const flowStr = telemetry ? telemetry.flowM3Hr.toFixed(1) : lowFi.rejectionPct.toFixed(1);
  const thirdLabel = telemetry ? 'DEBI m3/sa' : 'GIDERIM %';

  const boxes = [
    { label: 'AKI (LMH)', val: fluxStr, color: '#38bdf8' },
    {
      label: 'TMP (bar)',
      val: tmpStr,
      color: (telemetry?.tmpBar ?? 0) >= 3.6 ? '#fb7185' : '#f8fafc',
    },
    { label: thirdLabel, val: flowStr, color: '#34d399' },
  ];
  boxes.forEach((b, idx) => {
    const bx = 16 + idx * 164;
    ctx.fillStyle = '#132036';
    ctx.fillRect(bx, 122, 152, 82);
    ctx.strokeStyle = '#1e3a5f';
    ctx.strokeRect(bx, 122, 152, 82);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '12px monospace';
    ctx.fillText(b.label, bx + 12, 145);
    ctx.fillStyle = b.color;
    ctx.font = 'bold 26px monospace';
    ctx.fillText(b.val, bx + 12, 188);
  });

  // 5 Live Pneumatic Valve Status Indicators (XV-101..105)
  ctx.fillStyle = '#94a3b8';
  ctx.font = '12px monospace';
  ctx.fillText('PNOMATIK VANA DURUMU (XV-101 .. XV-105)', 16, 228);

  const valves: Array<{ code: string; open: boolean }> = [
    { code: 'XV-101', open: telemetry ? telemetry.effectiveValves.feed : mode !== 'backwash' },
    { code: 'XV-102', open: telemetry ? telemetry.effectiveValves.permeate : mode === 'filtration' },
    { code: 'XV-103', open: telemetry ? telemetry.effectiveValves.reject : mode !== 'filtration' },
    { code: 'XV-104', open: telemetry ? telemetry.effectiveValves.backwash : mode === 'backwash' },
    { code: 'XV-105', open: telemetry ? telemetry.effectiveValves.cip : mode === 'cip' },
  ];
  valves.forEach((v, idx) => {
    const vx = 16 + idx * 97;
    ctx.fillStyle = v.open ? '#064e3b' : '#1e293b';
    ctx.fillRect(vx, 238, 90, 44);
    ctx.strokeStyle = v.open ? '#10b981' : '#475569';
    ctx.lineWidth = 2;
    ctx.strokeRect(vx, 238, 90, 44);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(v.code, vx + 16, 256);
    ctx.fillStyle = v.open ? '#34d399' : '#94a3b8';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(v.open ? 'ACIK' : 'KAPALI', vx + 18, 274);
  });

  // Bottom Interactive Touch Prompt / Alarm Ticker
  ctx.fillStyle = eStopActive || hasCritical ? '#7f1d1d' : '#132036';
  ctx.fillRect(16, 300, 480, 66);
  ctx.strokeStyle = eStopActive || hasCritical ? '#f43f5e' : '#0284c7';
  ctx.lineWidth = 2;
  ctx.strokeRect(16, 300, 480, 66);
  ctx.fillStyle = eStopActive || hasCritical ? '#fecdd3' : '#7dd3fc';
  ctx.font = 'bold 14px monospace';
  if (eStopActive) {
    ctx.fillText('! ACIL DURDURMA AKTIF — KIRMIZI BUTONU AC', 28, 326);
    ctx.fillStyle = '#fda4af';
    ctx.font = '12px monospace';
    ctx.fillText('VFD POMPA KESILDI · TUM VANALAR KAPALI', 28, 350);
  } else if (telemetry && telemetry.alarms.length > 0) {
    ctx.fillText(`! ${telemetry.alarms[0].code}: INTERLOCK UYARISI`, 28, 326);
    ctx.fillStyle = '#fde68a';
    ctx.font = '12px monospace';
    ctx.fillText('OPERATOR KONSOLU ICIN EKRANA TIKLA', 28, 350);
  } else {
    ctx.fillText(
      simOverlay
        ? `GECIRGENLIK: %${simOverlay.permeabilityPct.toFixed(0)} | ARITILAN: ${simOverlay.cumulativePermeateM3.toFixed(1)} m3`
        : 'HMI KONSOLUNU ACMAK ICIN EKRANA TIKLA',
      28,
      326
    );
    ctx.fillStyle = '#94a3b8';
    ctx.font = '12px monospace';
    ctx.fillText(
      simOverlay
        ? `TIKANMA: %${simOverlay.foulingIndexPct.toFixed(0)} · KONSOL ICIN EKRANA TIKLA`
        : 'VFD Frekans · Manuel Vana Testi · E-Stop',
      28,
      350
    );
  }
}

/**
 * Creates a live-updatable procedural industrial HMI touchscreen handle (safe no-op in Node.js tests).
 */
function createHmiScreenHandle(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  mode: MachineOperatingMode
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; texture: THREE.CanvasTexture } | null {
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  drawHmiScreenCanvas(ctx, genome, lowFi, feed, undefined, undefined, mode);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { canvas, ctx, texture };
}

/**
 * Redraws the 3D cabinet HMI screen in-place without rebuilding geometry.
 */
export function updateMachineHmiScreen(
  rig: MachineAnimationRig,
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  plc: PlcControlState,
  telemetry: PlcComputedTelemetry,
  simOverlay?: HmiSimOverlay
): void {
  if (!rig.hmiDisplay) return;
  drawHmiScreenCanvas(
    rig.hmiDisplay.ctx,
    genome,
    lowFi,
    feed,
    plc,
    telemetry,
    plc.operatingMode,
    simOverlay
  );
  rig.hmiDisplay.texture.needsUpdate = true;
  rig.hmiDisplay.material.emissiveIntensity = plc.powerOn
    ? plc.eStopActive || telemetry.deadHeadBlocked
      ? 0.35
      : 0.24
    : 0.0;
}

/**
 * Draws an analog glycerin pressure gauge dial face in-place.
 */
function drawPressureGaugeCanvas(
  ctx: CanvasRenderingContext2D,
  label: string,
  pressureBar: number
): void {
  ctx.clearRect(0, 0, 128, 128);
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(64, 64, 62, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Scale arc ticks (0..6 bar)
  for (let i = 0; i <= 12; i++) {
    const ang = Math.PI * 0.75 + (i / 12) * Math.PI * 1.5;
    const inner = i % 2 === 0 ? 40 : 46;
    ctx.strokeStyle = i >= 10 ? '#dc2626' : '#334155';
    ctx.lineWidth = i % 2 === 0 ? 2.5 : 1.2;
    ctx.beginPath();
    ctx.moveTo(64 + Math.cos(ang) * inner, 64 + Math.sin(ang) * inner);
    ctx.lineTo(64 + Math.cos(ang) * 54, 64 + Math.sin(ang) * 54);
    ctx.stroke();
  }

  // Label & numeric bar readout
  ctx.fillStyle = '#334155';
  ctx.font = 'bold 14px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(label, 64, 45);
  ctx.fillStyle = pressureBar >= 3.8 ? '#dc2626' : '#0f172a';
  ctx.font = 'bold 13px monospace';
  ctx.fillText(`${pressureBar.toFixed(1)}b`, 64, 100);

  // Needle
  const frac = clamp(pressureBar / 6.0, 0.02, 0.98);
  const needleAng = Math.PI * 0.75 + frac * Math.PI * 1.5;
  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(64, 64);
  ctx.lineTo(64 + Math.cos(needleAng) * 44, 64 + Math.sin(needleAng) * 44);
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(64, 64, 5.5, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Creates a live-updatable analog pressure gauge face handle (safe no-op in Node.js tests).
 */
function createPressureGaugeHandle(label: string, pressureBar: number): LiveGaugeHandle | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  drawPressureGaugeCanvas(ctx, label, pressureBar);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { label, canvas, ctx, texture };
}

/**
 * Updates all 3 analog pressure gauge needles in-place when VFD pressure or E-Stop changes.
 */
export function updateMachinePressureGauges(
  rig: MachineAnimationRig,
  inletBar: number,
  tmpBar: number,
  permeateBar: number
): void {
  const pairs: Array<[LiveGaugeHandle | null, number]> = [
    [rig.liveGauges.inlet, inletBar],
    [rig.liveGauges.tmp, tmpBar],
    [rig.liveGauges.permeate, permeateBar],
  ];
  for (const [handle, val] of pairs) {
    if (!handle) continue;
    drawPressureGaugeCanvas(handle.ctx, handle.label, val);
    handle.texture.needsUpdate = true;
  }
}

/**
 * Generates an etched AISI 316L nameplate decal for the pressure vessels.
 */
function createNameplateTexture(genome: MembraneGenome): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 248, 120);

  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 18px monospace';
  ctx.fillText('HIDROLAB UF-8060', 18, 32);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 16px monospace';
  ctx.fillText(`GENOM: ${genome.id}`, 18, 60);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '14px monospace';
  ctx.fillText(
    `MAT: ${MATERIAL_SPECS[genome.material].shortLabel} | d=${genome.poreDiameterNm.toFixed(0)}nm`,
    18,
    86
  );
  ctx.fillText('ASME SEC VIII | PN10 MAX', 18, 110);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Adds a flanged pipe run along a 3D CatmullRomCurve3 with ANSI/DIN bolted flanges at both ends.
 */
function addFlangedPipe(
  parent: THREE.Group,
  points: THREE.Vector3[],
  radius: number,
  pipeMat: THREE.Material,
  flangeMat: THREE.Material,
  bandMat: THREE.Material | null,
  name: string
): THREE.CatmullRomCurve3 {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.12);
  const tubeGeo = new THREE.TubeGeometry(curve, Math.max(24, points.length * 10), radius, 14, false);
  const tubeMesh = new THREE.Mesh(tubeGeo, pipeMat);
  tubeMesh.castShadow = true;
  tubeMesh.receiveShadow = true;
  tubeMesh.name = name;
  parent.add(tubeMesh);

  // Add bolted end flanges aligned with curve start/end tangents
  const up = new THREE.Vector3(0, 1, 0);
  const flangeGeo = new THREE.CylinderGeometry(radius * 1.65, radius * 1.65, 0.024, 18);
  const gasketGeo = new THREE.CylinderGeometry(radius * 1.42, radius * 1.42, 0.008, 18);
  const gasketMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.9,
    metalness: 0.05,
  });

  [0.01, 0.99].forEach((t, idx) => {
    const pos = curve.getPointAt(t);
    const tan = curve.getTangentAt(t).normalize();
    const quat = new THREE.Quaternion().setFromUnitVectors(up, tan);
    const flange = new THREE.Mesh(flangeGeo, flangeMat);
    flange.position.copy(pos);
    flange.quaternion.copy(quat);
    flange.name = `${name}_Flange_${idx}`;
    parent.add(flange);

    const gasket = new THREE.Mesh(gasketGeo, gasketMat);
    gasket.position.copy(pos).addScaledVector(tan, idx === 0 ? -0.014 : 0.014);
    gasket.quaternion.copy(quat);
    parent.add(gasket);
  });

  // Color-coded industrial pipe identification collar at midpoint
  if (bandMat) {
    const midPos = curve.getPointAt(0.5);
    const midTan = curve.getTangentAt(0.5).normalize();
    const collarGeo = new THREE.CylinderGeometry(radius * 1.12, radius * 1.12, 0.085, 16);
    const collar = new THREE.Mesh(collarGeo, bandMat);
    collar.position.copy(midPos);
    collar.quaternion.setFromUnitVectors(up, midTan);
    collar.name = `${name}_IdBand`;
    parent.add(collar);
  }

  return curve;
}

/**
 * Builds an industrial pneumatic butterfly valve with rack-and-pinion actuator and position indicator.
 */
function createPneumaticValve(
  position: THREE.Vector3,
  axis: 'x' | 'y' | 'z',
  pipeRadius: number,
  bodyMat: THREE.Material,
  actuatorMat: THREE.Material,
  indicatorMat: THREE.Material,
  name: string
): { group: THREE.Group; indicator: THREE.Object3D } {
  const group = new THREE.Group();
  group.position.copy(position);
  group.name = name;

  const waferGeo = new THREE.CylinderGeometry(pipeRadius * 1.55, pipeRadius * 1.55, 0.062, 18);
  if (axis === 'x') waferGeo.rotateZ(Math.PI / 2);
  if (axis === 'z') waferGeo.rotateX(Math.PI / 2);
  const wafer = new THREE.Mesh(waferGeo, bodyMat);
  wafer.castShadow = true;
  group.add(wafer);

  // Actuator mounting stem
  const stemGeo = new THREE.CylinderGeometry(0.016, 0.02, 0.095, 10);
  const stem = new THREE.Mesh(stemGeo, bodyMat);
  stem.position.y = pipeRadius * 1.55 + 0.04;
  group.add(stem);

  // Double-acting pneumatic rack-and-pinion actuator body
  const actBodyGeo = new THREE.BoxGeometry(0.15, 0.072, 0.078);
  const actBody = new THREE.Mesh(actBodyGeo, actuatorMat);
  actBody.position.y = pipeRadius * 1.55 + 0.115;
  actBody.castShadow = true;
  group.add(actBody);

  // End caps on pneumatic cylinder
  const capGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.018, 12);
  capGeo.rotateZ(Math.PI / 2);
  [-0.082, 0.082].forEach((dx) => {
    const cap = new THREE.Mesh(capGeo, bodyMat);
    cap.position.set(dx, pipeRadius * 1.55 + 0.115, 0);
    group.add(cap);
  });

  // Rotating top position indicator beacon (parallel = open, perpendicular = closed)
  const indicator = new THREE.Group();
  indicator.position.set(0, pipeRadius * 1.55 + 0.165, 0);
  const barGeo = new THREE.BoxGeometry(0.095, 0.022, 0.024);
  const bar = new THREE.Mesh(barGeo, indicatorMat);
  indicator.add(bar);
  group.add(indicator);

  return { group, indicator };
}

/**
 * Creates a radial contact shadow plane grounded just above y=0 (excluded from STL).
 */
function createMachineContactShadow(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(4.4, 2.55);
  geo.rotateX(-Math.PI / 2);

  let mat: THREE.MeshBasicMaterial;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(128, 80, 12, 128, 80, 124);
      grad.addColorStop(0, 'rgba(15, 23, 42, 0.30)');
      grad.addColorStop(0.65, 'rgba(15, 23, 42, 0.12)');
      grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 160);
    }
    const tex = new THREE.CanvasTexture(canvas);
    mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  } else {
    mat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
  }

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, 0.004, 0);
  mesh.userData.excludeFromStl = true;
  return mesh;
}

/**
 * Procedural directional brushed AISI 316L steel bump & roughness maps (Node/SSR safe).
 */
function createMachineBrushedSteelTextures(): {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} | null {
  if (typeof document === 'undefined') return null;

  const size = 256;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  if (!bCtx || !rCtx) return null;

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#404040';
  rCtx.fillRect(0, 0, size, size);

  let seed = 41103;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let y = 0; y < size; y++) {
    const streak = Math.floor(110 + rand() * 44);
    bCtx.fillStyle = `rgb(${streak},${streak},${streak})`;
    bCtx.fillRect(0, y, size, 1);

    const roughVal = Math.floor(48 + rand() * 34);
    rCtx.fillStyle = `rgb(${roughVal},${roughVal},${roughVal})`;
    rCtx.fillRect(0, y, size, 1);
  }

  for (let i = 0; i < 160; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 28 + rand() * 90;
    const v = rand() > 0.5 ? 168 : 92;
    bCtx.fillStyle = `rgba(${v},${v},${v},0.32)`;
    bCtx.fillRect(x, y, len, 1);
  }

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(3, 3);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(3, 3);

  return { bumpMap, roughnessMap };
}

/**
 * Procedural fine industrial powder-coat / filament-wound FRP matte micro-grain bump texture (Node/SSR safe).
 */
function createPowderCoatBumpTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  let seed = 77319;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let i = 0; i < size * size; i++) {
    const v = Math.floor(108 + rand() * 40);
    const idx = i * 4;
    img.data[idx] = v;
    img.data[idx + 1] = v;
    img.data[idx + 2] = v;
    img.data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

/**
 * Builds the Production-Ready 1:1 Industrial UF Wastewater Filtration Skid Machine 3D CAD Assembly.
 * Scale: 1.0 Three.js unit = 1.0 meter. Grounded flush at y = 0.
 * Directly embeds the active GA/selected membrane genome inside the cutaway hero pressure vessel.
 */
export function buildFiltrationMachineCad(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  options: MachineCadBuildOptions
): MachineAnimationRig {
  const root = new THREE.Group();
  root.name = `HidroLab_UFSkidMachine_${genome.id}`;

  const wf = options.wireframe;
  const memColors = MEMBRANE_COLORS[genome.material];
  const explodableParts: MachineAnimationRig['explodableParts'] = [];

  const registerExplodable = (obj: THREE.Object3D, explodeOffset: THREE.Vector3) => {
    explodableParts.push({
      object: obj,
      basePos: obj.position.clone(),
      explodeOffset,
    });
  };

  const brushedMaps = createMachineBrushedSteelTextures();
  const powderBump = createPowderCoatBumpTexture();

  // Shared Industrial PBR Materials (varied metalness & roughness >= 0.25 contrast between adjacent parts)
  const frameSteelMat = new THREE.MeshStandardMaterial({
    color: 0x334155, // RAL 7016 Anthracite powder-coated structural steel
    roughness: 0.56,
    metalness: 0.38,
    bumpMap: powderBump,
    bumpScale: powderBump ? 0.006 : 0,
    wireframe: wf,
  });
  const stainlessMat = new THREE.MeshStandardMaterial({
    color: 0xd8e0e8, // Brushed AISI 316L stainless steel
    roughness: brushedMaps ? 0.92 : 0.24,
    metalness: 0.88,
    bumpMap: brushedMaps ? brushedMaps.bumpMap : null,
    bumpScale: brushedMaps ? 0.008 : 0,
    roughnessMap: brushedMaps ? brushedMaps.roughnessMap : null,
    wireframe: wf,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.42,
    metalness: 0.72,
    wireframe: wf,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x111827, // EPDM vibration pads & gaskets
    roughness: 0.9,
    metalness: 0.04,
    wireframe: wf,
  });
  const pumpBlueMat = new THREE.MeshStandardMaterial({
    color: 0x0369a1, // Industrial RAL 5015 electric motor & actuator blue
    roughness: 0.36,
    metalness: 0.32,
    bumpMap: powderBump,
    bumpScale: powderBump ? 0.004 : 0,
    wireframe: wf,
  });
  const vesselFrpMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9, // Glossy filament-wound ASME FRP / white-enamel pressure vessel
    roughness: 0.22,
    metalness: 0.14,
    bumpMap: powderBump,
    bumpScale: powderBump ? 0.003 : 0,
    wireframe: wf,
  });
  const vesselCutWallMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.45,
    metalness: 0.25,
    side: THREE.DoubleSide,
    wireframe: wf,
  });
  const membraneFiberMat = new THREE.MeshStandardMaterial({
    color: memColors.fiber,
    roughness: clamp(0.28 + (genome.surfaceHydrophilicityDeg / 100) * 0.35, 0.28, 0.65),
    metalness: 0.05,
    wireframe: wf,
  });
  const pottingResinMat = new THREE.MeshStandardMaterial({
    color: memColors.potting,
    roughness: 0.34,
    metalness: 0.12,
    wireframe: wf,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd97706,
    roughness: 0.28,
    metalness: 0.82,
    wireframe: wf,
  });
  const feedBandMat = new THREE.MeshStandardMaterial({
    color: 0xb45309,
    roughness: 0.45,
    metalness: 0.1,
    wireframe: wf,
  });
  const permBandMat = new THREE.MeshStandardMaterial({
    color: 0x059669,
    roughness: 0.42,
    metalness: 0.1,
    wireframe: wf,
  });
  const rejectBandMat = new THREE.MeshStandardMaterial({
    color: 0xe11d48,
    roughness: 0.45,
    metalness: 0.1,
    wireframe: wf,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xe0f2fe,
    roughness: 0.08,
    metalness: 0.02,
    transparent: true,
    opacity: options.isSoftwareGl ? 0.34 : 0.32,
    depthWrite: false,
    wireframe: wf,
  });

  // Ground contact shadow
  root.add(createMachineContactShadow());

  // =========================================================================
  // 1. STRUCTURAL STEEL SKID CHASSIS & DRIP TRAY (3.40m x 1.50m, grounded y=0)
  // =========================================================================
  const skidGroup = new THREE.Group();
  skidGroup.name = 'SubAssembly_01_SkidFrame_AISI304';

  const skidL = 3.4;
  const skidW = 1.5;
  const padH = 0.045;
  const beamH = 0.12;
  const deckY = padH + beamH; // 0.165 m top of structural base beams

  // 6 anti-vibration leveling feet grounded flush at y = 0
  const padGeo = new THREE.CylinderGeometry(0.068, 0.075, 0.026, 16);
  const studGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.032, 10);
  const footXs = [-1.52, 0, 1.52];
  const footZs = [-0.64, 0.64];
  footXs.forEach((fx) => {
    footZs.forEach((fz) => {
      const pad = new THREE.Mesh(padGeo, rubberMat);
      pad.position.set(fx, 0.013, fz);
      pad.receiveShadow = true;
      skidGroup.add(pad);

      const stud = new THREE.Mesh(studGeo, stainlessMat);
      stud.position.set(fx, 0.035, fz);
      skidGroup.add(stud);
    });
  });

  // Longitudinal perimeter beams (front & back)
  const longBeamGeo = new THREE.BoxGeometry(skidL, beamH, 0.095);
  [-skidW / 2 + 0.05, skidW / 2 - 0.05].forEach((bz) => {
    const beam = new THREE.Mesh(longBeamGeo, frameSteelMat);
    beam.position.set(0, padH + beamH / 2, bz);
    beam.castShadow = true;
    beam.receiveShadow = true;
    skidGroup.add(beam);
  });

  // Transverse cross-beams (5 welded cross-members)
  const crossBeamGeo = new THREE.BoxGeometry(0.09, beamH, skidW - 0.14);
  [-1.65, -0.82, 0.0, 0.82, 1.65].forEach((bx) => {
    const cb = new THREE.Mesh(crossBeamGeo, frameSteelMat);
    cb.position.set(bx, padH + beamH / 2, 0);
    cb.castShadow = true;
    cb.receiveShadow = true;
    skidGroup.add(cb);
  });

  // Stainless drip containment tray seated atop structural beams
  const trayGeo = new THREE.BoxGeometry(skidL - 0.08, 0.018, skidW - 0.08);
  const trayMesh = new THREE.Mesh(trayGeo, stainlessMat);
  trayMesh.position.set(0, deckY + 0.009, 0);
  trayMesh.receiveShadow = true;
  trayMesh.name = 'Stainless_DripTray_Deck';
  skidGroup.add(trayMesh);

  // Forklift pockets welded under the front & back beams + safety yellow entry trim collars
  const safetyYellowMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.44,
    metalness: 0.14,
    wireframe: wf,
  });
  const pocketGeo = new THREE.BoxGeometry(0.22, 0.075, skidW + 0.04);
  const pocketTrimGeo = new THREE.BoxGeometry(0.245, 0.092, 0.018);
  [-0.55, 0.55].forEach((px) => {
    const pocket = new THREE.Mesh(pocketGeo, darkMetalMat);
    pocket.position.set(px, padH + beamH * 0.45, 0);
    skidGroup.add(pocket);

    [-skidW / 2 - 0.015, skidW / 2 + 0.015].forEach((tz) => {
      const trim = new THREE.Mesh(pocketTrimGeo, safetyYellowMat);
      trim.position.set(px, padH + beamH * 0.45, tz);
      trim.name = 'Forklift_Pocket_SafetyTrim';
      skidGroup.add(trim);
    });
  });

  // Vertical AISI 304 Pressure Vessel Support Portal Frame (center zone x = -0.62..0.72)
  const uprightGeo = new THREE.BoxGeometry(0.068, 1.98, 0.068);
  const uprightPositions: Array<[number, number]> = [
    [-0.68, -0.44],
    [0.74, -0.44],
    [-0.68, 0.24],
    [0.74, 0.24],
  ];
  uprightPositions.forEach(([ux, uz]) => {
    const col = new THREE.Mesh(uprightGeo, frameSteelMat);
    col.position.set(ux, deckY + 0.99, uz);
    col.castShadow = true;
    skidGroup.add(col);
  });

  // 4 Forged DIN 580 Stainless Corner Lifting Eyebolts atop portal frame uprights (crane hoisting points)
  const liftingGroup = new THREE.Group();
  liftingGroup.name = 'Skid_Lifting_Eyebolts';
  const eyeCollarGeo = new THREE.CylinderGeometry(0.022, 0.026, 0.022, 14);
  const eyeRingGeo = new THREE.TorusGeometry(0.032, 0.009, 10, 22);
  uprightPositions.forEach(([ux, uz]) => {
    const collar = new THREE.Mesh(eyeCollarGeo, stainlessMat);
    collar.position.set(ux, deckY + 1.995, uz);
    liftingGroup.add(collar);

    const ring = new THREE.Mesh(eyeRingGeo, stainlessMat);
    ring.position.set(ux, deckY + 2.036, uz);
    ring.rotation.y = Math.PI * 0.25;
    liftingGroup.add(ring);
  });
  skidGroup.add(liftingGroup);

  // Horizontal upper & mid support rails tying the vessel rack rigidly
  const railLongGeo = new THREE.BoxGeometry(1.48, 0.056, 0.056);
  [deckY + 0.58, deckY + 1.48, deckY + 1.96].forEach((ry) => {
    [-0.44, 0.24].forEach((rz) => {
      const rail = new THREE.Mesh(railLongGeo, frameSteelMat);
      rail.position.set(0.03, ry, rz);
      rail.castShadow = true;
      skidGroup.add(rail);
    });
  });

  const railShortGeo = new THREE.BoxGeometry(0.056, 0.056, 0.72);
  [-0.68, 0.74].forEach((rx) => {
    const topTie = new THREE.Mesh(railShortGeo, frameSteelMat);
    topTie.position.set(rx, deckY + 1.96, -0.1);
    skidGroup.add(topTie);
  });

  root.add(skidGroup);

  // =========================================================================
  // 2. PRE-FILTER SIMPLEX BASKET STRAINER (Left Front Inlet: x = -1.36, z = 0.36)
  // =========================================================================
  const strainerGroup = new THREE.Group();
  strainerGroup.name = 'SubAssembly_02_PreFilter_Strainer';
  strainerGroup.position.set(-1.36, deckY + 0.018, 0.36);

  const strBase = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.05, 16), frameSteelMat);
  strBase.position.y = 0.025;
  strainerGroup.add(strBase);

  const strBody = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.52, 24), stainlessMat);
  strBody.position.y = 0.31;
  strBody.castShadow = true;
  strainerGroup.add(strBody);

  // Bolted top quick-release blind flange lid
  const strLid = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.034, 20), stainlessMat);
  strLid.position.y = 0.585;
  strainerGroup.add(strLid);

  const lidBoltGeo = new THREE.CylinderGeometry(0.01, 0.01, 0.05, 6);
  for (let b = 0; b < 8; b++) {
    const ang = (b / 8) * Math.PI * 2;
    const bolt = new THREE.Mesh(lidBoltGeo, darkMetalMat);
    bolt.position.set(Math.cos(ang) * 0.132, 0.59, Math.sin(ang) * 0.132);
    strainerGroup.add(bolt);
  }

  // Raw water inlet nozzle stub pointing outward (-X)
  const inletNozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.18, 16), stainlessMat);
  inletNozzle.rotation.z = Math.PI / 2;
  inletNozzle.position.set(-0.18, 0.42, 0);
  strainerGroup.add(inletNozzle);

  const inletFlange = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.088, 0.022, 18), stainlessMat);
  inletFlange.rotation.z = Math.PI / 2;
  inletFlange.position.set(-0.26, 0.42, 0);
  strainerGroup.add(inletFlange);

  root.add(strainerGroup);
  registerExplodable(strainerGroup, new THREE.Vector3(-0.38, 0.05, 0.24));

  // =========================================================================
  // 3. VFD CENTRIFUGAL FEED PUMP & IE4 MOTOR (Left Center: x = -1.16, z = -0.18)
  // =========================================================================
  const pumpGroup = new THREE.Group();
  pumpGroup.name = 'SubAssembly_03_VfdCentrifugalPump';
  pumpGroup.position.set(-1.14, deckY + 0.018, -0.18);

  // Machined pump baseplate plinth
  const pumpPlinth = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.075, 0.34), frameSteelMat);
  pumpPlinth.position.set(0, 0.0375, 0);
  pumpPlinth.castShadow = true;
  pumpGroup.add(pumpPlinth);

  // Finned IE4 Electric Motor body (back-left side of plinth)
  const motorBody = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 0.34, 24), pumpBlueMat);
  motorBody.rotation.z = Math.PI / 2;
  motorBody.position.set(-0.14, 0.25, 0);
  motorBody.castShadow = true;
  pumpGroup.add(motorBody);

  // Radial cooling fins around motor casing
  const finGeo = new THREE.BoxGeometry(0.3, 0.012, 0.315);
  for (let f = 0; f < 6; f++) {
    const fin = new THREE.Mesh(finGeo, pumpBlueMat);
    fin.position.set(-0.14, 0.25, 0);
    fin.rotation.x = (f / 6) * Math.PI;
    pumpGroup.add(fin);
  }

  // Motor terminal box on top
  const termBox = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.085, 0.11), darkMetalMat);
  termBox.position.set(-0.14, 0.41, 0);
  pumpGroup.add(termBox);

  // Rear fan cowl
  const fanCowl = new THREE.Mesh(new THREE.CylinderGeometry(0.142, 0.125, 0.11, 20), darkMetalMat);
  fanCowl.rotation.z = Math.PI / 2;
  fanCowl.position.set(-0.34, 0.25, 0);
  pumpGroup.add(fanCowl);

  // Animated stainless coupling shaft + visible impeller hub
  const pumpShaft = new THREE.Group();
  pumpShaft.position.set(0.08, 0.25, 0);
  const shaftCore = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.14, 14), stainlessMat);
  shaftCore.rotation.z = Math.PI / 2;
  pumpShaft.add(shaftCore);
  for (let v = 0; v < 4; v++) {
    const vane = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.09, 0.014), brassMat);
    vane.rotation.x = (v / 4) * Math.PI;
    pumpShaft.add(vane);
  }
  pumpGroup.add(pumpShaft);

  // Stainless Steel Volute Pump Casing (front-right of plinth)
  const volute = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.12, 26), stainlessMat);
  volute.rotation.z = Math.PI / 2;
  volute.position.set(0.19, 0.25, 0);
  volute.castShadow = true;
  pumpGroup.add(volute);

  // Top discharge nozzle pointing +Y
  const dischNozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.16, 16), stainlessMat);
  dischNozzle.position.set(0.19, 0.42, 0);
  pumpGroup.add(dischNozzle);

  root.add(pumpGroup);
  registerExplodable(pumpGroup, new THREE.Vector3(-0.34, 0.06, -0.28));

  // =========================================================================
  // 4. FOUR VERTICAL 8" INDUSTRIAL UF PRESSURE VESSELS (Hero Vessel #1 Cutaway!)
  // =========================================================================
  const vesselRackGroup = new THREE.Group();
  vesselRackGroup.name = 'SubAssembly_04_UF_PressureVesselRack';

  const vesselXs = [-0.42, -0.12, 0.18, 0.48];
  const vesselZ = -0.1;
  const vesselRadius = 0.112; // 224 mm OD industrial 8-inch UF housing
  const vesselHeight = 1.62;
  const vesselBaseY = deckY + 0.22;
  const nameplateTex = createNameplateTexture(genome);
  let membraneCakeMat: THREE.MeshStandardMaterial | null = null;

  vesselXs.forEach((vx, idx) => {
    const isHeroCutaway = idx === 0 && options.vesselCutaway;
    const vGroup = new THREE.Group();
    vGroup.position.set(vx, vesselBaseY, vesselZ);
    vGroup.name = `UF_PressureVessel_V0${idx + 1}`;

    // Bottom dished ASME end-cap & Victaulic stainless clamp ring
    const botCap = new THREE.Mesh(
      new THREE.CylinderGeometry(vesselRadius * 0.96, vesselRadius * 0.78, 0.085, 24),
      darkMetalMat
    );
    botCap.position.y = 0.042;
    vGroup.add(botCap);

    const clampRingGeo = new THREE.TorusGeometry(vesselRadius + 0.008, 0.015, 10, 28);
    clampRingGeo.rotateX(Math.PI / 2);
    [0.09, vesselHeight - 0.09].forEach((cy) => {
      const clampRing = new THREE.Mesh(clampRingGeo, stainlessMat);
      clampRing.position.y = cy;
      vGroup.add(clampRing);
    });

    // Top dished end-cap + top permeate nozzle + air vent
    const topCap = new THREE.Mesh(
      new THREE.CylinderGeometry(vesselRadius * 0.78, vesselRadius * 0.96, 0.085, 24),
      darkMetalMat
    );
    topCap.position.y = vesselHeight - 0.042;
    vGroup.add(topCap);

    const topNozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.12, 14), stainlessMat);
    topNozzle.position.y = vesselHeight + 0.04;
    vGroup.add(topNozzle);

    // Side concentrate/backwash port on upper front/back
    const sidePort = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.11, 14), stainlessMat);
    sidePort.rotation.x = Math.PI / 2;
    sidePort.position.set(0, vesselHeight - 0.22, -vesselRadius - 0.03);
    vGroup.add(sidePort);

    // Steel U-bolt saddle clamps tying vessel to horizontal rack rails
    [0.36, 1.26].forEach((sy) => {
      const saddle = new THREE.Mesh(
        new THREE.TorusGeometry(vesselRadius + 0.014, 0.012, 8, 24),
        frameSteelMat
      );
      saddle.rotation.x = Math.PI / 2;
      saddle.position.y = sy;
      vGroup.add(saddle);
    });

    if (isHeroCutaway) {
      // OPEN CUTAWAY SHELL (220 deg back shell so front-facing active membrane cartridge shines!)
      const shellBody = new THREE.Mesh(
        new THREE.CylinderGeometry(
          vesselRadius,
          vesselRadius,
          vesselHeight - 0.17,
          28,
          1,
          true,
          Math.PI * 0.65,
          Math.PI * 1.45
        ),
        vesselFrpMat
      );
      shellBody.position.y = vesselHeight * 0.5;
      shellBody.castShadow = true;
      shellBody.name = 'HeroVessel_Cutaway_Shell';
      vGroup.add(shellBody);

      // Inner shell wall liner for thick-walled cutaway solid realism
      const innerShell = new THREE.Mesh(
        new THREE.CylinderGeometry(
          vesselRadius - 0.014,
          vesselRadius - 0.014,
          vesselHeight - 0.17,
          28,
          1,
          true,
          Math.PI * 0.65,
          Math.PI * 1.45
        ),
        vesselCutWallMat
      );
      innerShell.position.y = vesselHeight * 0.5;
      vGroup.add(innerShell);

      // Transparent acrylic inspection shield over cutaway opening (excluded from STL)
      const sightShield = new THREE.Mesh(
        new THREE.CylinderGeometry(
          vesselRadius + 0.002,
          vesselRadius + 0.002,
          vesselHeight - 0.2,
          24,
          1,
          true,
          -Math.PI * 0.22,
          Math.PI * 0.72
        ),
        glassMat
      );
      sightShield.position.y = vesselHeight * 0.5;
      sightShield.userData.excludeFromStl = true;
      vGroup.add(sightShield);

      // === ACTIVE AGENT MEMBRANE MODULE CARTRIDGE INSIDE HERO VESSEL ===
      const cartridgeGroup = new THREE.Group();
      cartridgeGroup.name = `ActiveMembraneCartridge_${genome.id}`;

      // Top & bottom epoxy/PU potting tube sheets
      const potGeo = new THREE.CylinderGeometry(vesselRadius - 0.02, vesselRadius - 0.02, 0.075, 22);
      [0.16, vesselHeight - 0.16].forEach((py) => {
        const pot = new THREE.Mesh(potGeo, pottingResinMat);
        pot.position.y = py;
        cartridgeGroup.add(pot);
      });

      // Central perforated stainless permeate collection core tube
      const coreTube = new THREE.Mesh(
        new THREE.CylinderGeometry(0.024, 0.024, vesselHeight - 0.24, 14),
        stainlessMat
      );
      coreTube.position.y = vesselHeight * 0.5;
      cartridgeGroup.add(coreTube);

      // Dense instanced bundle of membrane fibers / ceramic multichannel rods driven by active genome!
      const fiberCount = isCeramicMaterial(genome.material) ? 19 : 36;
      const fiberRadius =
        isCeramicMaterial(genome.material)
          ? 0.011
          : clamp(0.0045 + (genome.poreDiameterNm / 120) * 0.003, 0.0045, 0.0075);
      const fiberGeo = new THREE.CylinderGeometry(fiberRadius, fiberRadius, vesselHeight - 0.34, 8);
      const fiberInst = new THREE.InstancedMesh(fiberGeo, membraneFiberMat, fiberCount);
      const dummy = new THREE.Object3D();
      let fIdx = 0;
      const rings = isCeramicMaterial(genome.material) ? [1, 6, 12] : [6, 12, 18];
      const ringRadii = isCeramicMaterial(genome.material) ? [0.036, 0.056, 0.078] : [0.042, 0.062, 0.082];
      rings.forEach((cnt, rIdx) => {
        const rr = ringRadii[rIdx];
        for (let k = 0; k < cnt && fIdx < fiberCount; k++) {
          const ang = (k / cnt) * Math.PI * 2 + rIdx * 0.35;
          dummy.position.set(Math.cos(ang) * rr, vesselHeight * 0.5, Math.sin(ang) * rr);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          fiberInst.setMatrixAt(fIdx++, dummy.matrix);
        }
      });
      fiberInst.instanceMatrix.needsUpdate = true;
      fiberInst.computeBoundingSphere();
      fiberInst.name = 'ActiveMembrane_FiberBundle';
      cartridgeGroup.add(fiberInst);

      // Dynamic translucent foulant cake sleeve (opacity driven 0..0.55 by live machine foulingIndexPct)
      membraneCakeMat = new THREE.MeshStandardMaterial({
        color: 0x784421,
        roughness: 0.92,
        metalness: 0.0,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        wireframe: options.wireframe,
      });
      const cakeSleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(0.088, 0.088, vesselHeight - 0.36, 20, 1, true),
        membraneCakeMat
      );
      cakeSleeve.position.y = vesselHeight * 0.5;
      cakeSleeve.name = 'ActiveMembrane_FoulingCakeSleeve';
      cakeSleeve.userData.excludeFromStl = true;
      cakeSleeve.renderOrder = 2;
      cartridgeGroup.add(cakeSleeve);

      // Mid anti-telescoping distribution spacer bands
      const spacerGeo = new THREE.TorusGeometry(vesselRadius - 0.022, 0.006, 8, 22);
      spacerGeo.rotateX(Math.PI / 2);
      [0.52, 0.86, 1.18].forEach((sy) => {
        const sp = new THREE.Mesh(spacerGeo, brassMat);
        sp.position.y = sy;
        cartridgeGroup.add(sp);
      });

      vGroup.add(cartridgeGroup);
      registerExplodable(cartridgeGroup, new THREE.Vector3(-0.18, 0.25, 0.42));
    } else {
      // COMPLETE PRODUCTION PRESSURE VESSEL SHELL
      const fullShell = new THREE.Mesh(
        new THREE.CylinderGeometry(vesselRadius, vesselRadius, vesselHeight - 0.17, 28),
        vesselFrpMat
      );
      fullShell.position.y = vesselHeight * 0.5;
      fullShell.castShadow = true;
      fullShell.receiveShadow = true;
      vGroup.add(fullShell);

      // Etched ASME / HidroLab genome specification nameplate on front of vessel
      if (nameplateTex) {
        const plateGeo = new THREE.PlaneGeometry(0.14, 0.072);
        const plateMat = new THREE.MeshStandardMaterial({
          map: nameplateTex,
          roughness: 0.35,
          metalness: 0.4,
        });
        const plate = new THREE.Mesh(plateGeo, plateMat);
        plate.position.set(0, vesselHeight * 0.56, vesselRadius + 0.003);
        plate.userData.excludeFromStl = true;
        vGroup.add(plate);
      }
    }

    vesselRackGroup.add(vGroup);
  });

  root.add(vesselRackGroup);
  registerExplodable(vesselRackGroup, new THREE.Vector3(0, 0.28, 0));

  // =========================================================================
  // 5. PROCESS PIPING HEADERS (Schedule 10S Stainless Steel + Color ID Bands)
  // =========================================================================
  const pipingGroup = new THREE.Group();
  pipingGroup.name = 'SubAssembly_05_ProcessPiping_AISI316L';

  // Suction pipe: Strainer -> Pump Suction
  const suctionCurve = addFlangedPipe(
    pipingGroup,
    [
      new THREE.Vector3(-1.36, deckY + 0.26, 0.24),
      new THREE.Vector3(-1.36, deckY + 0.26, 0.04),
      new THREE.Vector3(-0.95, deckY + 0.26, 0.04),
      new THREE.Vector3(-0.95, deckY + 0.27, -0.18),
    ],
    0.04,
    stainlessMat,
    stainlessMat,
    feedBandMat,
    'Pipe_RawFeed_Suction'
  );

  // Pump Discharge -> Bottom Feed Header supplying all 4 UF vessels
  const feedHeaderCurve = addFlangedPipe(
    pipingGroup,
    [
      new THREE.Vector3(-0.95, deckY + 0.52, -0.18),
      new THREE.Vector3(-0.95, deckY + 0.62, 0.22),
      new THREE.Vector3(-0.54, deckY + 0.24, 0.28),
      new THREE.Vector3(0.56, deckY + 0.24, 0.28),
    ],
    0.038,
    stainlessMat,
    stainlessMat,
    feedBandMat,
    'Pipe_UF_FeedHeader'
  );

  // Individual riser branches from bottom feed header into each UF vessel bottom port
  vesselXs.forEach((vx, idx) => {
    addFlangedPipe(
      pipingGroup,
      [
        new THREE.Vector3(vx, deckY + 0.24, 0.28),
        new THREE.Vector3(vx, deckY + 0.16, 0.1),
        new THREE.Vector3(vx, vesselBaseY + 0.02, vesselZ),
      ],
      0.024,
      stainlessMat,
      stainlessMat,
      null,
      `Pipe_FeedBranch_V0${idx + 1}`
    );
  });

  // Top Permeate Collection Header -> exact top flange of inline FT-101 Rotameter
  const permeateUpperCurve = addFlangedPipe(
    pipingGroup,
    [
      new THREE.Vector3(-0.42, vesselBaseY + vesselHeight + 0.12, vesselZ),
      new THREE.Vector3(0.48, vesselBaseY + vesselHeight + 0.12, vesselZ),
      new THREE.Vector3(0.84, vesselBaseY + vesselHeight + 0.12, 0.16),
      new THREE.Vector3(0.84, vesselBaseY + vesselHeight - 0.12, 0.34),
      new THREE.Vector3(0.84, deckY + 1.39, 0.34),
    ],
    0.034,
    stainlessMat,
    stainlessMat,
    permBandMat,
    'Pipe_CleanPermeate_UpperHeader'
  );

  // Lower Permeate Outlet from exact bottom flange of FT-101 Rotameter -> Skid Outlet Flange
  const permeateLowerCurve = addFlangedPipe(
    pipingGroup,
    [
      new THREE.Vector3(0.84, deckY + 0.97, 0.34),
      new THREE.Vector3(0.84, deckY + 0.42, 0.34),
      new THREE.Vector3(1.12, deckY + 0.42, 0.52),
    ],
    0.034,
    stainlessMat,
    stainlessMat,
    permBandMat,
    'Pipe_CleanPermeate_LowerOutlet'
  );

  // Straight flow path through glass rotameter column for fluid tracers
  const rotameterCoreCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.84, deckY + 1.39, 0.34),
    new THREE.Vector3(0.84, deckY + 1.18, 0.34),
    new THREE.Vector3(0.84, deckY + 0.97, 0.34),
  ]);

  // Top risers from each vessel into permeate header
  vesselXs.forEach((vx, idx) => {
    const riser = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.12, 12), stainlessMat);
    riser.position.set(vx, vesselBaseY + vesselHeight + 0.06, vesselZ);
    riser.name = `Pipe_PermRiser_V0${idx + 1}`;
    pipingGroup.add(riser);
  });

  // Back Concentrate / Backwash Reject Header (rear of vessels -> Drain outlet)
  const rejectHeaderCurve = addFlangedPipe(
    pipingGroup,
    [
      new THREE.Vector3(-0.42, vesselBaseY + vesselHeight - 0.22, -0.32),
      new THREE.Vector3(0.48, vesselBaseY + vesselHeight - 0.22, -0.32),
      new THREE.Vector3(0.76, vesselBaseY + vesselHeight - 0.22, -0.52),
      new THREE.Vector3(0.76, deckY + 0.28, -0.52),
      new THREE.Vector3(1.18, deckY + 0.28, -0.52),
    ],
    0.03,
    stainlessMat,
    stainlessMat,
    rejectBandMat,
    'Pipe_Reject_BackwashDrain'
  );

  // CIP Recirculation pipe connecting CIP Tank to Pump Suction
  const cipPipeCurve = addFlangedPipe(
    pipingGroup,
    [
      new THREE.Vector3(-1.32, deckY + 0.28, -0.44),
      new THREE.Vector3(-1.32, deckY + 0.28, -0.56),
      new THREE.Vector3(-0.96, deckY + 0.28, -0.56),
      new THREE.Vector3(-0.96, deckY + 0.28, -0.24),
    ],
    0.026,
    stainlessMat,
    stainlessMat,
    brassMat,
    'Pipe_CIP_Recirculation'
  );

  root.add(pipingGroup);
  registerExplodable(pipingGroup, new THREE.Vector3(0, 0.14, 0.34));

  // =========================================================================
  // 6. PNEUMATIC BUTTERFLY VALVES, PRESSURE GAUGES & ACRYLIC ROTAMETER
  // =========================================================================
  const instrGroup = new THREE.Group();
  instrGroup.name = 'SubAssembly_06_ValvesAndInstrumentation';
  const valveActuatorIndicators: MachineAnimationRig['valveActuatorIndicators'] = [];

  const valveSpecs: Array<{
    pos: THREE.Vector3;
    axis: 'x' | 'y' | 'z';
    role: 'feed' | 'permeate' | 'reject' | 'backwash' | 'cip';
    name: string;
  }> = [
    { pos: new THREE.Vector3(-0.74, deckY + 0.42, 0.25), axis: 'x', role: 'feed', name: 'XV-101_FeedValve' },
    { pos: new THREE.Vector3(0.72, vesselBaseY + vesselHeight + 0.12, 0.06), axis: 'x', role: 'permeate', name: 'XV-102_PermeateValve' },
    { pos: new THREE.Vector3(0.76, deckY + 0.85, -0.52), axis: 'y', role: 'reject', name: 'XV-103_RejectValve' },
    { pos: new THREE.Vector3(0.84, deckY + 0.56, 0.34), axis: 'y', role: 'backwash', name: 'XV-104_BackwashValve' },
    { pos: new THREE.Vector3(-1.14, deckY + 0.28, -0.56), axis: 'x', role: 'cip', name: 'XV-105_CipValve' },
  ];

  valveSpecs.forEach((vs) => {
    const { group, indicator } = createPneumaticValve(
      vs.pos,
      vs.axis,
      0.036,
      darkMetalMat,
      pumpBlueMat,
      brassMat,
      vs.name
    );
    instrGroup.add(group);
    valveActuatorIndicators.push({ mesh: indicator, role: vs.role });
  });

  // 3 Glycerin-Filled Analog Pressure Gauges (PI-101 Inlet, PI-102 TMP, PI-103 Permeate)
  const gaugePositions: Array<{
    key: 'inlet' | 'tmp' | 'permeate';
    pos: THREE.Vector3;
    label: string;
    bar: number;
  }> = [
    { key: 'inlet', pos: new THREE.Vector3(-1.36, deckY + 0.72, 0.36), label: 'PI-101', bar: feed.operatingTmpBar + 0.42 },
    { key: 'tmp', pos: new THREE.Vector3(-0.42, deckY + 0.39, 0.32), label: 'TMP', bar: feed.operatingTmpBar },
    { key: 'permeate', pos: new THREE.Vector3(0.48, vesselBaseY + vesselHeight + 0.25, -0.02), label: 'PI-103', bar: 0.45 },
  ];

  const liveGauges: MachineAnimationRig['liveGauges'] = {
    inlet: null,
    tmp: null,
    permeate: null,
  };

  gaugePositions.forEach((gp) => {
    const gWrap = new THREE.Group();
    gWrap.position.copy(gp.pos);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.07, 8), brassMat);
    stem.position.y = -0.045;
    gWrap.add(stem);

    const caseMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.032, 20), stainlessMat);
    caseMesh.rotation.x = Math.PI / 2;
    gWrap.add(caseMesh);

    const gaugeHandle = createPressureGaugeHandle(gp.label, gp.bar);
    liveGauges[gp.key] = gaugeHandle;
    const dialMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: gaugeHandle?.texture ?? null,
      roughness: 0.3,
    });
    const dial = new THREE.Mesh(new THREE.CircleGeometry(0.046, 20), dialMat);
    dial.position.z = 0.017;
    dial.userData.excludeFromStl = true;
    gWrap.add(dial);

    instrGroup.add(gWrap);
  });

  // Acrylic Permeate Flowmeter (Rotameter FT-101) mounted vertically on right permeate drop pipe
  const rotaGroup = new THREE.Group();
  rotaGroup.position.set(0.84, deckY + 1.18, 0.34);
  rotaGroup.name = 'FT-101_AcrylicRotameter';

  const rotaTube = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.036, 0.42, 20), glassMat);
  rotaTube.userData.excludeFromStl = true;
  rotaGroup.add(rotaTube);

  [-0.21, 0.21].forEach((ry) => {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.03, 16), stainlessMat);
    cap.position.y = ry;
    rotaGroup.add(cap);
  });

  // Animated Stainless Rotameter Float Bob
  const rotameterFloat = new THREE.Mesh(
    new THREE.ConeGeometry(0.024, 0.048, 14),
    darkMetalMat
  );
  rotameterFloat.rotation.x = Math.PI;
  const rotameterBaseY = 0;
  rotameterFloat.position.y = rotameterBaseY;
  rotaGroup.add(rotameterFloat);

  instrGroup.add(rotaGroup);
  root.add(instrGroup);
  registerExplodable(instrGroup, new THREE.Vector3(0.18, 0.22, 0.38));

  // =========================================================================
  // 7. INTEGRATED CIP / BACKWASH BUFFER TANK (Rear-Left: x = -1.32, z = -0.44)
  // =========================================================================
  const tankGroup = new THREE.Group();
  tankGroup.name = 'SubAssembly_07_CIP_BackwashTank';
  tankGroup.position.set(-1.32, deckY + 0.018, -0.44);

  const tankRadius = 0.25;
  const tankHeight = 1.08;
  const tankShell = new THREE.Mesh(
    new THREE.CylinderGeometry(tankRadius, tankRadius, tankHeight, 28),
    stainlessMat
  );
  tankShell.position.y = tankHeight / 2;
  tankShell.castShadow = true;
  tankShell.receiveShadow = true;
  tankGroup.add(tankShell);

  // Stiffening ribs
  [0.24, 0.56, 0.88].forEach((ry) => {
    const rib = new THREE.Mesh(
      new THREE.TorusGeometry(tankRadius + 0.008, 0.009, 8, 28),
      frameSteelMat
    );
    rib.rotation.x = Math.PI / 2;
    rib.position.y = ry;
    tankGroup.add(rib);
  });

  // Top bolted manway cover & chemical dosing pump head
  const manway = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.045, 18), darkMetalMat);
  manway.position.set(0, tankHeight + 0.02, 0);
  tankGroup.add(manway);

  const dosingPump = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.1), pumpBlueMat);
  dosingPump.position.set(0.14, tankHeight + 0.07, 0.08);
  tankGroup.add(dosingPump);

  // External Sight-Level Gauge Tube with animated liquid column
  const sightGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.82, 12), glassMat);
  sightGlass.position.set(0, 0.54, tankRadius + 0.028);
  sightGlass.userData.excludeFromStl = true;
  tankGroup.add(sightGlass);

  const tankLiquidGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.78, 10);
  tankLiquidGeo.translate(0, 0.39, 0); // pivot at bottom so scale.y animates liquid level cleanly
  const tankLiquidMat = new THREE.MeshStandardMaterial({
    color: 0x0ea5e9,
    roughness: 0.2,
    metalness: 0.05,
  });
  const tankLiquidMesh = new THREE.Mesh(tankLiquidGeo, tankLiquidMat);
  tankLiquidMesh.position.set(0, 0.15, tankRadius + 0.028);
  tankLiquidMesh.scale.y = 0.78;
  tankLiquidMesh.userData.excludeFromStl = true;
  tankGroup.add(tankLiquidMesh);

  root.add(tankGroup);
  registerExplodable(tankGroup, new THREE.Vector3(-0.32, 0.18, -0.38));

  // =========================================================================
  // 8. IP65 STAINLESS PLC / HMI CONTROL CABINET (Right End: x = 1.28, z = -0.05)
  // =========================================================================
  const plcGroup = new THREE.Group();
  plcGroup.name = 'SubAssembly_08_PlcHmiCabinet_IP65';
  plcGroup.position.set(1.28, deckY + 0.018, -0.04);

  // Steel support legs raising cabinet ergonomically to operator eye height
  const legGeo = new THREE.BoxGeometry(0.06, 0.54, 0.06);
  [
    [-0.28, -0.17],
    [0.28, -0.17],
    [-0.28, 0.17],
    [0.28, 0.17],
  ].forEach(([lx, lz]) => {
    const leg = new THREE.Mesh(legGeo, frameSteelMat);
    leg.position.set(lx, 0.27, lz);
    plcGroup.add(leg);
  });

  // Main NEMA 4X / IP65 brushed stainless steel enclosure (0.68m W x 1.18m H x 0.42m D)
  const cabBody = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.18, 0.42), stainlessMat);
  cabBody.position.y = 0.54 + 0.59;
  cabBody.castShadow = true;
  cabBody.receiveShadow = true;
  plcGroup.add(cabBody);

  // Front door bezel rim + quarter-turn stainless cabinet door latches
  const doorRim = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.1, 0.022), frameSteelMat);
  doorRim.position.set(0, 1.13, 0.212);
  plcGroup.add(doorRim);

  const latchBodyGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.016, 12);
  latchBodyGeo.rotateX(Math.PI / 2);
  const latchSlotGeo = new THREE.BoxGeometry(0.005, 0.022, 0.008);
  [0.82, 1.42].forEach((ly) => {
    const latch = new THREE.Mesh(latchBodyGeo, stainlessMat);
    latch.position.set(-0.278, ly, 0.228);
    plcGroup.add(latch);

    const slot = new THREE.Mesh(latchSlotGeo, darkMetalMat);
    slot.position.set(-0.278, ly, 0.236);
    plcGroup.add(slot);
  });

  // IP65 Side Ventilation Louver Slats (right side cabinet cooling grille)
  const louverSlatGeo = new THREE.BoxGeometry(0.012, 0.018, 0.24);
  for (let i = 0; i < 6; i++) {
    const slat = new THREE.Mesh(louverSlatGeo, darkMetalMat);
    slat.position.set(0.344, 0.86 + i * 0.034, 0);
    slat.rotation.z = -0.35;
    plcGroup.add(slat);
  }

  // Bottom M32 Waterproof PG Cable Glands (5 industrial strain-relief conduits entering cabinet floor)
  const glandRow = new THREE.Group();
  glandRow.name = 'PLC_CableGland_Row';
  const glandNutGeo = new THREE.CylinderGeometry(0.019, 0.019, 0.022, 6);
  const glandBootGeo = new THREE.CylinderGeometry(0.014, 0.011, 0.038, 12);
  const conduitGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.14, 10);
  [-0.2, -0.1, 0, 0.1, 0.2].forEach((gx) => {
    const nut = new THREE.Mesh(glandNutGeo, stainlessMat);
    nut.position.set(gx, 0.532, -0.02);
    glandRow.add(nut);

    const boot = new THREE.Mesh(glandBootGeo, rubberMat);
    boot.position.set(gx, 0.504, -0.02);
    glandRow.add(boot);

    const cable = new THREE.Mesh(conduitGeo, darkMetalMat);
    cable.position.set(gx, 0.425, -0.02);
    glandRow.add(cable);
  });
  plcGroup.add(glandRow);

  // Recessed Anodized Outer Bezel framing the 12" Industrial HMI Touchscreen
  const hmiBezel = new THREE.Mesh(new THREE.BoxGeometry(0.495, 0.375, 0.014), darkMetalMat);
  hmiBezel.position.set(0, 1.34, 0.219);
  plcGroup.add(hmiBezel);

  // 12" Industrial HMI Touchscreen with live-updatable procedural CanvasTexture
  const interactiveControls: InteractiveCabinetControl[] = [];
  const hmiHandle = createHmiScreenHandle(genome, lowFi, feed, options.operatingMode);
  const hmiScreenMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: hmiHandle?.texture ?? null,
    emissive: 0x0c4a6e,
    emissiveIntensity: 0.24,
    roughness: 0.18,
    metalness: 0.1,
  });
  const hmiScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.34), hmiScreenMat);
  hmiScreen.position.set(0, 1.34, 0.228);
  hmiScreen.name = 'PLC_HMI_Touchscreen_Interactive';
  hmiScreen.userData.excludeFromStl = true;
  hmiScreen.userData.plcAction = 'hmi';
  plcGroup.add(hmiScreen);
  interactiveControls.push({
    mesh: hmiScreen,
    action: 'hmi',
    label: '12" Dokunmatik HMI Ekranı — Operatör Konsolunu Aç',
    highlightMat: hmiScreenMat,
    baseEmissiveHex: 0x0c4a6e,
  });

  // Emergency Stop mushroom push-button (red) + yellow safety shroud (clickable & plunges on latch)
  const estopBase = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.082, 0.025), brassMat);
  estopBase.position.set(-0.18, 0.96, 0.225);
  plcGroup.add(estopBase);

  const estopBtnMat = new THREE.MeshStandardMaterial({
    color: 0xe11d48,
    emissive: 0x3b0712,
    emissiveIntensity: 0.18,
    roughness: 0.35,
    metalness: 0.12,
    wireframe: wf,
  });
  const estopBtn = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.022, 0.036, 18),
    estopBtnMat
  );
  estopBtn.rotation.x = Math.PI / 2;
  const estopBaseZ = 0.252;
  estopBtn.position.set(-0.18, 0.96, estopBaseZ);
  estopBtn.name = 'PLC_EStop_Button_Interactive';
  estopBtn.userData.plcAction = 'estop';
  plcGroup.add(estopBtn);
  interactiveControls.push({
    mesh: estopBtn,
    action: 'estop',
    label: 'Acil Durdurma (E-Stop) — Sistemi Durdur / Sıfırla',
    highlightMat: estopBtnMat,
    baseEmissiveHex: 0x3b0712,
  });

  // Main Rotary Disconnect Switch (yellow base + animated red rotary handle bar, clickable)
  const discSwitchPlate = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.088, 0.026), brassMat);
  discSwitchPlate.position.set(0.18, 0.96, 0.225);
  plcGroup.add(discSwitchPlate);

  const discSwitchMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    emissive: 0x000000,
    emissiveIntensity: 0.0,
    roughness: 0.38,
    metalness: 0.55,
    wireframe: wf,
  });
  const disconnectHandleGroup = new THREE.Group();
  disconnectHandleGroup.position.set(0.18, 0.96, 0.244);
  disconnectHandleGroup.name = 'PLC_MainDisconnect_Interactive';
  const rotaryHub = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.02, 16), discSwitchMat);
  rotaryHub.rotation.x = Math.PI / 2;
  disconnectHandleGroup.add(rotaryHub);
  const rotaryBar = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.068, 0.026), rejectBandMat);
  rotaryBar.position.set(0, 0.01, 0.012);
  rotaryBar.userData.plcAction = 'disconnect';
  disconnectHandleGroup.add(rotaryBar);
  rotaryHub.userData.plcAction = 'disconnect';
  plcGroup.add(disconnectHandleGroup);
  interactiveControls.push({
    mesh: disconnectHandleGroup,
    action: 'disconnect',
    label: 'Ana Şalter (Main Disconnect) — Enerjiyi Aç / Kes',
    highlightMat: discSwitchMat,
    baseEmissiveHex: 0x000000,
  });

  // 4-Tier Industrial Stack Light Tower atop PLC cabinet (Green Run / Blue BW / Amber Warn-CIP / Red Alarm)
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.16, 10), stainlessMat);
  pole.position.set(0.22, 1.8, 0);
  plcGroup.add(pole);

  const greenLightMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10b981,
    emissiveIntensity: 0.95,
    roughness: 0.25,
  });
  const blueLightMat = new THREE.MeshStandardMaterial({
    color: 0x0ea5e9,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.12,
    roughness: 0.25,
  });
  const amberLightMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.12,
    roughness: 0.25,
  });
  const redLightMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 0.08,
    roughness: 0.25,
  });

  const tierGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.048, 16);
  [
    { y: 1.9, mat: greenLightMat },
    { y: 1.95, mat: blueLightMat },
    { y: 2.0, mat: amberLightMat },
    { y: 2.05, mat: redLightMat },
  ].forEach((t) => {
    const seg = new THREE.Mesh(tierGeo, t.mat);
    seg.position.set(0.22, t.y, 0);
    plcGroup.add(seg);
  });

  root.add(plcGroup);
  registerExplodable(plcGroup, new THREE.Vector3(0.45, 0.08, 0.12));

  // =========================================================================
  // 9. LIVE ANIMATED FLUID FLOW PARTICLE SYSTEM (InstancedMesh, excluded from STL)
  // =========================================================================
  const vesselCoreCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(vesselXs[0], vesselBaseY + 0.16, vesselZ + 0.055),
    new THREE.Vector3(vesselXs[0] + 0.025, vesselBaseY + vesselHeight * 0.45, vesselZ + 0.065),
    new THREE.Vector3(vesselXs[0] - 0.015, vesselBaseY + vesselHeight * 0.78, vesselZ + 0.06),
    new THREE.Vector3(vesselXs[0], vesselBaseY + vesselHeight - 0.12, vesselZ + 0.03),
  ]);

  const backwashDownCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(vesselXs[0], vesselBaseY + vesselHeight - 0.12, vesselZ + 0.03),
    new THREE.Vector3(vesselXs[0] + 0.02, vesselBaseY + vesselHeight * 0.65, vesselZ + 0.065),
    new THREE.Vector3(vesselXs[0] - 0.02, vesselBaseY + vesselHeight * 0.3, vesselZ + 0.065),
    new THREE.Vector3(vesselXs[0], vesselBaseY + 0.18, vesselZ + 0.04),
  ]);

  const flowParticleCount = 120;
  const particleGeo = new THREE.SphereGeometry(0.016, 8, 6);
  const particleMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const flowParticles = new THREE.InstancedMesh(particleGeo, particleMat, flowParticleCount);
  flowParticles.frustumCulled = false;
  flowParticles.userData.excludeFromStl = true;
  flowParticles.name = 'LiveFluid_FlowTracers';
  root.add(flowParticles);

  return {
    root,
    explodableParts,
    pumpShaft,
    rotameterFloat,
    rotameterBaseY,
    valveActuatorIndicators,
    stackLights: {
      green: greenLightMat,
      blue: blueLightMat,
      amber: amberLightMat,
      red: redLightMat,
    },
    estopButtonMesh: estopBtn,
    estopBaseZ,
    disconnectHandleGroup,
    hmiDisplay: hmiHandle
      ? {
          canvas: hmiHandle.canvas,
          ctx: hmiHandle.ctx,
          texture: hmiHandle.texture,
          material: hmiScreenMat,
        }
      : null,
    liveGauges,
    interactiveControls,
    tankLiquidMesh,
    tankLiquidBaseScaleY: 0.78,
    membraneFiberMat,
    membraneBaseColorHex: memColors.fiber,
    membraneCakeMat,
    flowParticles,
    flowParticleCount,
    flowTracks: {
      filtrationFeed: [
        { curve: suctionCurve, kind: 'feed' },
        { curve: feedHeaderCurve, kind: 'feed' },
        { curve: vesselCoreCurve, kind: 'membrane_core' },
      ],
      filtrationPermeate: [
        { curve: permeateUpperCurve, kind: 'permeate' },
        { curve: rotameterCoreCurve, kind: 'permeate' },
        { curve: permeateLowerCurve, kind: 'permeate' },
      ],
      backwashSupply: [
        { curve: backwashDownCurve, kind: 'membrane_core' },
        { curve: cipPipeCurve, kind: 'cip' },
      ],
      backwashReject: [{ curve: rejectHeaderCurve, kind: 'reject' }],
      cipLoop: [
        { curve: cipPipeCurve, kind: 'cip' },
        { curve: feedHeaderCurve, kind: 'cip' },
        { curve: vesselCoreCurve, kind: 'cip' },
        { curve: rejectHeaderCurve, kind: 'cip' },
      ],
    },
  };
}

/**
 * Computes exact 1:1 production specifications and industrial Bill of Materials (BOM)
 * for the filtration skid machine housing the active membrane genome.
 */
export function computeMachineCadSpecs(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  meshRoot?: THREE.Object3D,
  designFlowM3Day = 2500
): MachineCadSpecs {
  const matSpec = MATERIAL_SPECS[genome.material];
  const sizing = computePlantSizing(genome, lowFi, feed, designFlowM3Day);
  const vesselCountOnSkid = 4;
  // Nominal single-skid capacity (4 vessels * moduleArea * flux24h)
  const skidAreaM2 = vesselCountOnSkid * sizing.moduleAreaM2;
  const nominalFlowM3Hr = Number(((skidAreaM2 * lowFi.flux24hLmh) / 1000).toFixed(1));
  const motorPowerKw = Number(
    clamp((nominalFlowM3Hr * (feed.operatingTmpBar + 0.8)) / (36 * 0.76), 2.2, 22).toFixed(1)
  );

  const bom: MachineBomItem[] = [
    {
      code: 'SKD-01',
      name: 'Ana Çelik Şasi, Damlama Tavası & Kazan Portali',
      spec: '3400 × 1500 mm · RAL 7016 + AISI 304 Tepsi',
      material: 'AISI 304 / S235JR',
      qty: 1,
      unitMassKg: 410,
      totalMassKg: 410,
    },
    {
      code: 'UFV-02',
      name: `8" Basınçlı UF Membran Kazanları (${genome.id})`,
      spec: `Ø224 × 1620 mm · ASME Sec VIII · PN10 (${sizing.moduleAreaM2} m²/modül)`,
      material: `FRP + ${matSpec.shortLabel}`,
      qty: vesselCountOnSkid,
      unitMassKg: isCeramicMaterial(genome.material) ? 78 : 54,
      totalMassKg: vesselCountOnSkid * (isCeramicMaterial(genome.material) ? 78 : 54),
    },
    {
      code: 'PMP-03',
      name: 'VFD Santrifüj Besleme Pompası + IE4 Motor',
      spec: `${motorPowerKw} kW · 2900 RPM · EN 733 · IP55`,
      material: 'AISI 316L / GG25',
      qty: 1,
      unitMassKg: 138,
      totalMassKg: 138,
    },
    {
      code: 'STR-04',
      name: 'Simpleks Sepet Ön Filtre (200 µm Elek)',
      spec: 'DN100 PN16 · Hızlı Açılır Flanşlı Kapak',
      material: 'AISI 316L',
      qty: 1,
      unitMassKg: 46,
      totalMassKg: 46,
    },
    {
      code: 'PIP-05',
      name: 'Süreç Kolektörleri, Flanşlar & Victaulic Kelepçeler',
      spec: 'Sch 10S · DN100 Besleme / DN80 Permeat / DN65 Tahliye',
      material: 'AISI 316L / EPDM',
      qty: 1,
      unitMassKg: 165,
      totalMassKg: 165,
    },
    {
      code: 'VLV-06',
      name: 'Pnömatik Aktüatörlü Kelebek Vanalar (XV-101..105)',
      spec: 'DN80/DN65 · Çift Etkili 6 bar · Konum Göstergeli',
      material: 'AISI 316L / Al-Eloksal',
      qty: 5,
      unitMassKg: 14,
      totalMassKg: 70,
    },
    {
      code: 'INS-07',
      name: 'Gliserinli Basınç Manometreleri & Akrilik Rotametre',
      spec: '3× PI (0–6 bar) + FT-101 Değişken Alanlı Debimetre',
      material: 'AISI 316L / PMMA',
      qty: 4,
      unitMassKg: 4.5,
      totalMassKg: 18,
    },
    {
      code: 'TNK-08',
      name: 'Entegre CIP / Geri Yıkama Denge Tankı & Dozaj Pompası',
      spec: '650 L · Seviye Göstergeli · Kimyasal Dozaj Kafalı',
      material: 'AISI 316L',
      qty: 1,
      unitMassKg: 92,
      totalMassKg: 92,
    },
    {
      code: 'PLC-09',
      name: 'IP65 PLC / 12" Dokunmatik HMI Otomasyon Panosu',
      spec: 'NEMA 4X · E-Stop · Ana Şalter · 3 Renkli İkaz Kulesi',
      material: 'AISI 304',
      qty: 1,
      unitMassKg: 84,
      totalMassKg: 84,
    },
  ];

  const dryWeightKg = Math.round(bom.reduce((acc, item) => acc + item.totalMassKg, 0));
  const operatingWeightKg = dryWeightKg + 650 + vesselCountOnSkid * 48 + 95; // water holdup in tank, vessels, headers

  let triangleCount = 0;
  let vertexCount = 0;
  if (meshRoot) {
    const counts = countGroupGeometry(meshRoot);
    triangleCount = counts.triangles;
    vertexCount = counts.vertices;
  }

  return {
    machineModelCode: `HL-UF8060-4V-${matSpec.shortLabel.replace(/[^A-Z0-9]/gi, '').toUpperCase()}`,
    dimensionsMm: { length: 3400, width: 1650, height: 2350 },
    dryWeightKg,
    operatingWeightKg,
    vesselCountOnSkid,
    designPressureBar: 10.0,
    hydroTestPressureBar: 15.0,
    inletFlange: 'DN100 PN16 (EN 1092-1)',
    permeateFlange: 'DN80 PN16 (EN 1092-1)',
    motorPowerKw,
    nominalFlowM3Hr,
    activeMembraneId: genome.id,
    membraneMaterialLabel: matSpec.label,
    triangleCount,
    vertexCount,
    bom,
  };
}

/**
 * Exports the Machine BOM table to a clean UTF-8 CSV file for procurement / ERP / manufacturing.
 */
export function exportMachineBomCsv(specs: MachineCadSpecs): string {
  const header = [
    `# HidroLab 1:1 Uretim Makinesi BOM - ${specs.machineModelCode}`,
    `# Aktif Membran: ${specs.activeMembraneId} (${specs.membraneMaterialLabel})`,
    `# Boyutlar (mm): ${specs.dimensionsMm.length}x${specs.dimensionsMm.width}x${specs.dimensionsMm.height} | Bos Kutle: ${specs.dryWeightKg} kg | Isletme Kutlesi: ${specs.operatingWeightKg} kg`,
    'Kod,Bilesen,Teknik_Ozellik,Malzeme,Adet,Birim_Kutle_kg,Toplam_Kutle_kg',
  ];
  const rows = specs.bom.map(
    (b) =>
      `"${b.code}","${b.name}","${b.spec}","${b.material}",${b.qty},${b.unitMassKg},${b.totalMassKg}`
  );
  return [...header, ...rows].join('\n');
}
