import * as THREE from 'three';
import { createRng } from '../physics/geneticAgent';
import { clamp, ferryStericRejection } from '../physics/lowFidelity';
import type { FeedProfile, MembraneGenome, PolymerMaterial } from '../physics/types';

export type CadViewMode = 'patch' | 'pore' | 'printable';

export interface CadBuildOptions {
  cutawayRatio: number; // 0 = intact, 0.5 = half cutaway, 1 = deep cutaway
  wireframe: boolean;
  showFlowGuide: boolean;
  isSoftwareGl?: boolean;
}

export interface CadMetrics {
  patchSizeUm: number;
  activeSkinUm: number;
  supportLayerUm: number;
  inletDiameterNm: number;
  throatDiameterNm: number;
  outletDiameterNm: number;
  maxPoreBubblePointNm: number;
  poreUniformityRatio: number;
  bubblePointPressureBar: number;
  mwcoKda: number;
  zetaPotentialMv: number;
  poreChannelLengthUm: number;
  surfacePoreDensityPerUm2: number;
  specificSurfaceAreaM2PerCm3: number;
  stericRatioLambda: number;
  stericRejectionPct: number;
  contactAngleDeg: number;
  triangleCount: number;
  vertexCount: number;
}

interface MaterialVisualSpec {
  skinColor: number;
  subLayerColor: number;
  supportColor: number;
  skinRoughness: number;
  subRoughness: number;
  skinMetalness: number;
}

const MATERIAL_VISUALS: Record<PolymerMaterial, MaterialVisualSpec> = {
  PVDF: {
    skinColor: 0xe6ecf2,
    subLayerColor: 0xc5d2e0,
    supportColor: 0x64748b,
    skinRoughness: 0.34,
    subRoughness: 0.78,
    skinMetalness: 0.06,
  },
  PES: {
    skinColor: 0xf1ece1,
    subLayerColor: 0xd4cbbd,
    supportColor: 0x71717a,
    skinRoughness: 0.3,
    subRoughness: 0.74,
    skinMetalness: 0.05,
  },
  Ceramic_Al2O3: {
    skinColor: 0xe7dfd5,
    subLayerColor: 0xc8b5a2,
    supportColor: 0x7c6a5c,
    skinRoughness: 0.46,
    subRoughness: 0.86,
    skinMetalness: 0.04,
  },
  PTFE: {
    skinColor: 0xf8fafc,
    subLayerColor: 0xd9e2ec,
    supportColor: 0x64748b,
    skinRoughness: 0.26,
    subRoughness: 0.7,
    skinMetalness: 0.08,
  },
  PSf: {
    skinColor: 0xf3e6c8,
    subLayerColor: 0xd9c9a6,
    supportColor: 0x78716c,
    skinRoughness: 0.3,
    subRoughness: 0.74,
    skinMetalness: 0.05,
  },
  PAN: {
    skinColor: 0xf5efe6,
    subLayerColor: 0xdcd3c4,
    supportColor: 0x71717a,
    skinRoughness: 0.32,
    subRoughness: 0.76,
    skinMetalness: 0.04,
  },
  CA: {
    skinColor: 0xf7f4ee,
    subLayerColor: 0xe2dccf,
    supportColor: 0x78716c,
    skinRoughness: 0.36,
    subRoughness: 0.8,
    skinMetalness: 0.03,
  },
  PP: {
    skinColor: 0xf4f6f8,
    subLayerColor: 0xdde3ea,
    supportColor: 0x64748b,
    skinRoughness: 0.38,
    subRoughness: 0.82,
    skinMetalness: 0.03,
  },
  Ceramic_TiO2: {
    skinColor: 0xf5f5f2,
    subLayerColor: 0xdedcd4,
    supportColor: 0x8a8378,
    skinRoughness: 0.44,
    subRoughness: 0.84,
    skinMetalness: 0.05,
  },
  Ceramic_ZrO2: {
    skinColor: 0xece8e2,
    subLayerColor: 0xd3cbbf,
    supportColor: 0x7d7366,
    skinRoughness: 0.42,
    subRoughness: 0.82,
    skinMetalness: 0.06,
  },
  Ceramic_SiC: {
    skinColor: 0x5b6470,
    subLayerColor: 0x454c55,
    supportColor: 0x2f343a,
    skinRoughness: 0.5,
    subRoughness: 0.88,
    skinMetalness: 0.12,
  },
};

/**
 * Evaluates exact parametric pore throat & geometric CAD metrics from the active MembraneGenome.
 */
export function computeCadMetrics(
  genome: MembraneGenome,
  feed?: FeedProfile,
  meshGroup?: THREE.Object3D
): CadMetrics {
  const taper = genome.taperRatio;
  const inletFactor = taper >= 1 ? 1 + 0.32 * (taper - 1) : 1 - 0.22 * (1 - taper);
  const throatFactor = taper >= 1 ? 1 / (1 + 0.18 * (taper - 1)) : inletFactor;
  const outletFactor = taper >= 1 ? 1 + 0.14 * (taper - 1) : 1 + 0.28 * (1 - taper);

  const inletDiameterNm = genome.poreDiameterNm * inletFactor;
  const throatDiameterNm = genome.poreDiameterNm * throatFactor;
  const outletDiameterNm = genome.poreDiameterNm * outletFactor;

  const poreChannelLengthUm = genome.thicknessUm * genome.tortuosity;
  const activeSkinUm = Number(clamp(genome.skinThicknessUm ?? 1.5, 0.4, 4.0).toFixed(2));
  const supportLayerUm = Number(Math.max(genome.thicknessUm - activeSkinUm, 10).toFixed(1));

  const sigma = clamp(genome.poreSizeSigma ?? 0.18, 0.08, 0.34);
  const maxPoreBubblePointNm = Number((throatDiameterNm * Math.exp(1.96 * sigma)).toFixed(1));
  const poreUniformityRatio = Number((maxPoreBubblePointNm / Math.max(throatDiameterNm, 1)).toFixed(2));
  const bubblePointPressureBar = Number(
    clamp((4 * 0.0217) / Math.max(maxPoreBubblePointNm * 1e-9, 1e-9) / 1e5, 0.3, 45).toFixed(2)
  );
  const d90Nm = throatDiameterNm * Math.exp(1.28 * sigma);
  const mwcoKda = Math.round(clamp(Math.pow(d90Nm / 0.165, 2.05) * 0.01, 5, 2500));

  const radiusUm = (inletDiameterNm * 0.5) / 1000;
  const singlePoreAreaUm2 = Math.PI * radiusUm * radiusUm;
  const surfacePoreDensityPerUm2 = genome.porosity / Math.max(singlePoreAreaUm2, 1e-6);

  const dThroatM = throatDiameterNm * 1e-9;
  const specificSurfaceAreaM2PerM3 = (4 * genome.porosity * genome.tortuosity) / Math.max(dThroatM, 1e-9);
  const specificSurfaceAreaM2PerCm3 = specificSurfaceAreaM2PerM3 * 1e-6;

  const particleMeanNm = feed?.particleMeanNm ?? 46;
  const stericRatioLambda = particleMeanNm / Math.max(throatDiameterNm, 1);
  const stericRejectionPct = ferryStericRejection(stericRatioLambda) * 100;

  let triangleCount = 0;
  let vertexCount = 0;
  if (meshGroup) {
    const counts = countGroupGeometry(meshGroup);
    triangleCount = counts.triangles;
    vertexCount = counts.vertices;
  }

  return {
    patchSizeUm: 2.0,
    activeSkinUm,
    supportLayerUm,
    inletDiameterNm: Number(inletDiameterNm.toFixed(1)),
    throatDiameterNm: Number(throatDiameterNm.toFixed(1)),
    outletDiameterNm: Number(outletDiameterNm.toFixed(1)),
    maxPoreBubblePointNm,
    poreUniformityRatio,
    bubblePointPressureBar,
    mwcoKda,
    zetaPotentialMv: Number((genome.zetaPotentialMv ?? -28).toFixed(1)),
    poreChannelLengthUm: Number(poreChannelLengthUm.toFixed(1)),
    surfacePoreDensityPerUm2: Math.round(surfacePoreDensityPerUm2),
    specificSurfaceAreaM2PerCm3: Number(specificSurfaceAreaM2PerCm3.toFixed(1)),
    stericRatioLambda: Number(stericRatioLambda.toFixed(2)),
    stericRejectionPct: Number(stericRejectionPct.toFixed(1)),
    contactAngleDeg: Number(genome.surfaceHydrophilicityDeg.toFixed(1)),
    triangleCount,
    vertexCount,
  };
}

export function countGroupGeometry(root: THREE.Object3D): { triangles: number; vertices: number } {
  let triangles = 0;
  let vertices = 0;

  root.traverse((obj) => {
    if (obj.userData?.excludeFromStl) return;
    if (obj instanceof THREE.InstancedMesh) {
      const geo = obj.geometry;
      const pos = geo.getAttribute('position');
      if (!pos) return;
      const instTris = geo.index ? geo.index.count / 3 : pos.count / 3;
      triangles += Math.floor(instTris) * obj.count;
      vertices += pos.count * obj.count;
    } else if (obj instanceof THREE.Mesh) {
      const geo = obj.geometry;
      const pos = geo.getAttribute('position');
      if (!pos) return;
      const meshTris = geo.index ? geo.index.count / 3 : pos.count / 3;
      triangles += Math.floor(meshTris);
      vertices += pos.count;
    }
  });

  return { triangles, vertices };
}

/**
 * Generates procedural SEM micro-porous relief bump & roughness CanvasTextures when running in browser.
 */
function createMicroPorousTextures(seed: number, porosity: number): {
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

  bCtx.fillStyle = '#cfcfcf';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#929292';
  rCtx.fillRect(0, 0, size, size);

  const rng = createRng(seed + 31337);
  const poreDots = Math.round(180 + porosity * 320);

  // Fine polymeric/ceramic grain speckle
  for (let g = 0; g < 600; g++) {
    const gx = rng() * size;
    const gy = rng() * size;
    const shade = Math.round(165 + rng() * 60);
    bCtx.fillStyle = `rgba(${shade},${shade},${shade},0.35)`;
    bCtx.fillRect(gx, gy, 2, 2);
  }

  for (let i = 0; i < poreDots; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const rad = 1.1 + rng() * 3.8;
    const grad = bCtx.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, 'rgba(20, 20, 20, 0.95)');
    grad.addColorStop(0.55, 'rgba(85, 85, 85, 0.52)');
    grad.addColorStop(0.85, 'rgba(235, 235, 235, 0.4)');
    grad.addColorStop(1, 'rgba(205, 205, 205, 0)');
    bCtx.fillStyle = grad;
    bCtx.beginPath();
    bCtx.arc(x, y, rad, 0, Math.PI * 2);
    bCtx.fill();

    rCtx.fillStyle = 'rgba(230, 230, 230, 0.48)';
    rCtx.beginPath();
    rCtx.arc(x, y, rad * 1.15, 0, Math.PI * 2);
    rCtx.fill();
  }

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2.5, 2.5);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2.5, 2.5);

  return { bumpMap, roughnessMap };
}

/**
 * Generates directional brushed AISI 316L stainless steel micro-grain texture (browser only).
 */
function createBrushedMetalTextures(): {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} | null {
  if (typeof document === 'undefined') return null;

  const size = 256;
  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d');

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d');
  if (!bCtx || !rCtx) return null;

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#686868';
  rCtx.fillRect(0, 0, size, size);

  const rng = createRng(90411);
  for (let y = 0; y < size; y++) {
    const streak = Math.round(112 + rng() * 34);
    bCtx.fillStyle = `rgb(${streak},${streak},${streak})`;
    bCtx.fillRect(0, y, size, 1);

    const rStreak = Math.round(84 + rng() * 44);
    rCtx.fillStyle = `rgb(${rStreak},${rStreak},${rStreak})`;
    rCtx.fillRect(0, y, size, 1);
  }

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 2);

  return { bumpMap, roughnessMap };
}

/**
 * Generates an engraved metrology scale-bar decal texture ("2.0 µm | ASTM F316") for the datum bar.
 */
function createDatumScaleTexture(genomeId: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 512, 64);
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 3;
  ctx.strokeRect(3, 3, 506, 58);

  // Calibrated ruler ticks
  for (let i = 0; i <= 10; i++) {
    const x = 28 + i * 24;
    const h = i % 5 === 0 ? 22 : 12;
    ctx.strokeStyle = i % 5 === 0 ? '#38bdf8' : '#94a3b8';
    ctx.lineWidth = i % 5 === 0 ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(x, 54);
    ctx.lineTo(x, 54 - h);
    ctx.stroke();
  }

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 21px monospace';
  ctx.fillText('2.0 µm', 28, 28);
  ctx.fillStyle = '#7dd3fc';
  ctx.font = 'bold 18px monospace';
  ctx.fillText(`ASTM F316 · ${genomeId}`, 290, 38);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowDisc(radius: number): THREE.Mesh {
  const geo = new THREE.CircleGeometry(radius, 48);
  geo.rotateX(-Math.PI / 2);

  let mat: THREE.MeshBasicMaterial;
  if (typeof document !== 'undefined') {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
      grad.addColorStop(0, 'rgba(15, 23, 42, 0.28)');
      grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.12)');
      grad.addColorStop(1, 'rgba(15, 23, 42, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const tex = new THREE.CanvasTexture(canvas);
    mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
    });
  } else {
    mat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
  }

  const disc = new THREE.Mesh(geo, mat);
  disc.position.y = 0.005;
  disc.userData.excludeFromStl = true;
  return disc;
}

/**
 * Helper to create a 2D circular or cutaway-notch sector shape for extruded membrane layers.
 */
function createPatchSectionShape(radius: number, cutawayRatio: number): THREE.Shape {
  const shape = new THREE.Shape();
  const cutAngle = clamp(cutawayRatio, 0, 0.85) * Math.PI * 0.92;
  if (cutAngle < 0.04) {
    shape.absarc(0, 0, radius, 0, Math.PI * 2, false);
    return shape;
  }

  const startAngle = -Math.PI * 0.12 + cutAngle;
  const endAngle = Math.PI * 2 - Math.PI * 0.12;
  shape.moveTo(0, 0);
  shape.lineTo(Math.cos(startAngle) * radius, Math.sin(startAngle) * radius);
  shape.absarc(0, 0, radius, startAngle, endAngle, false);
  shape.lineTo(0, 0);
  return shape;
}

/**
 * Builds Part A: High-Craft Multi-Layer Parametric Membrane Micro-Patch CAD Model.
 * Grounded on y = 0, composite engineering assembly featuring brushed AISI 316L clamping ring,
 * EPDM elastomeric O-ring gasket, socket-head fasteners with washers, Loeb-Sourirajan active skin
 * with chamfered recessed lathe pore craters, phase-inversion macrovoid cavities, non-woven support
 * filaments, and an engraved ASTM F316 datum scale bar.
 */
export function buildMembranePatchCad(
  genome: MembraneGenome,
  options: CadBuildOptions
): THREE.Group {
  const root = new THREE.Group();
  root.name = `MembranePatch_${genome.id}`;

  const visual = MATERIAL_VISUALS[genome.material];
  const textures = createMicroPorousTextures(genome.seed, genome.porosity);
  const metalTex = createBrushedMetalTextures();
  const cutaway = clamp(options.cutawayRatio, 0, 1);
  const wf = options.wireframe;

  const totalHeight = clamp(0.55 + ((genome.thicknessUm - 25) / 155) * 0.9, 0.55, 1.45);
  const skinFraction = clamp(0.11 + ((genome.skinThicknessUm ?? 1.5) / 4.0) * 0.14, 0.11, 0.25);
  const skinH = totalHeight * skinFraction;
  const supportH = totalHeight * 0.3;
  const subH = totalHeight - skinH - supportH;
  const patchRadius = 1.68;

  root.add(createContactShadowDisc(2.65));

  // 1. Brushed AISI 316L Stainless-Steel Specimen Clamp Ring + EPDM O-Ring Gasket
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xaab7c4,
    roughness: 0.26,
    metalness: 0.88,
    bumpMap: metalTex?.bumpMap ?? null,
    bumpScale: 0.008,
    roughnessMap: metalTex?.roughnessMap ?? null,
    wireframe: wf,
  });

  const ringOuterR = patchRadius + 0.36;
  const ringInnerR = patchRadius - 0.02;
  const ringShape = new THREE.Shape();
  const ringCut = cutaway * Math.PI * 0.92;
  if (ringCut < 0.04) {
    ringShape.absarc(0, 0, ringOuterR, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, ringInnerR, 0, Math.PI * 2, true);
    ringShape.holes.push(hole);
  } else {
    const startA = -Math.PI * 0.12 + ringCut;
    const endA = Math.PI * 2 - Math.PI * 0.12;
    ringShape.moveTo(Math.cos(startA) * ringInnerR, Math.sin(startA) * ringInnerR);
    ringShape.lineTo(Math.cos(startA) * ringOuterR, Math.sin(startA) * ringOuterR);
    ringShape.absarc(0, 0, ringOuterR, startA, endA, false);
    ringShape.lineTo(Math.cos(endA) * ringInnerR, Math.sin(endA) * ringInnerR);
    ringShape.absarc(0, 0, ringInnerR, endA, startA, true);
  }

  const clampRingGeo = new THREE.ExtrudeGeometry(ringShape, {
    depth: totalHeight + 0.14,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.036,
    bevelSegments: 3,
    curveSegments: 48,
  });
  clampRingGeo.rotateX(-Math.PI / 2);
  const clampRingMesh = new THREE.Mesh(clampRingGeo, steelMat);
  clampRingMesh.position.y = 0.04;
  clampRingMesh.castShadow = true;
  clampRingMesh.receiveShadow = true;
  clampRingMesh.name = 'AISI316L_Specimen_ClampRing';
  root.add(clampRingMesh);

  // EPDM Elastomeric O-Ring Gasket seated between clamp lip and selective active skin rim
  const oringSweep = ringCut < 0.04 ? Math.PI * 2 : Math.PI * 2 - ringCut;
  const oringStart = ringCut < 0.04 ? 0 : -Math.PI * 0.12 + ringCut;
  const oringGeo = new THREE.TorusGeometry(patchRadius + 0.012, 0.036, 12, 48, oringSweep);
  oringGeo.rotateZ(oringStart);
  oringGeo.rotateX(-Math.PI / 2);
  const epdmMat = new THREE.MeshStandardMaterial({
    color: 0x18181b,
    roughness: 0.88,
    metalness: 0.04,
    wireframe: wf,
  });
  const oringMesh = new THREE.Mesh(oringGeo, epdmMat);
  oringMesh.position.y = totalHeight + 0.11;
  oringMesh.name = 'EPDM_Sealing_ORing';
  root.add(oringMesh);

  // Socket-Head Cap Screws with Washers + Recessed Hex Drive
  const washerGeo = new THREE.CylinderGeometry(0.095, 0.095, 0.018, 16);
  const boltHeadGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.075, 16);
  const hexSocketGeo = new THREE.CylinderGeometry(0.034, 0.034, 0.02, 6);
  const boltMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.28,
    metalness: 0.92,
    wireframe: wf,
  });
  const hexRecessMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.85,
    metalness: 0.2,
    wireframe: wf,
  });
  const boltRadius = (ringOuterR + ringInnerR) * 0.52;
  const boltCount = 8;
  for (let i = 0; i < boltCount; i++) {
    const angle = (i / boltCount) * Math.PI * 2;
    const normAngle = ((angle + Math.PI * 0.12) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    if (ringCut > 0.04 && normAngle < ringCut + 0.14) continue;
    const bx = Math.cos(angle) * boltRadius;
    const bz = -Math.sin(angle) * boltRadius;

    const washer = new THREE.Mesh(washerGeo, steelMat);
    washer.position.set(bx, totalHeight + 0.21, bz);
    root.add(washer);

    const bolt = new THREE.Mesh(boltHeadGeo, boltMat);
    bolt.position.set(bx, totalHeight + 0.252, bz);
    bolt.castShadow = true;
    bolt.name = `ClampBolt_${i + 1}`;
    root.add(bolt);

    const recess = new THREE.Mesh(hexSocketGeo, hexRecessMat);
    recess.position.set(bx, totalHeight + 0.285, bz);
    recess.userData.excludeFromStl = true;
    root.add(recess);
  }

  // 2. Non-woven PET mechanical support backing layer
  const supportShape = createPatchSectionShape(patchRadius, cutaway);
  const supportGeo = new THREE.ExtrudeGeometry(supportShape, {
    depth: supportH,
    bevelEnabled: false,
    curveSegments: 44,
  });
  supportGeo.rotateX(-Math.PI / 2);
  const supportMat = new THREE.MeshStandardMaterial({
    color: visual.supportColor,
    roughness: 0.9,
    metalness: 0.04,
    bumpMap: textures?.bumpMap ?? null,
    bumpScale: 0.032,
    wireframe: wf,
  });
  const supportMesh = new THREE.Mesh(supportGeo, supportMat);
  supportMesh.position.y = 0.05;
  supportMesh.castShadow = true;
  supportMesh.receiveShadow = true;
  supportMesh.name = 'Support_Backing_Layer';
  root.add(supportMesh);

  // 3. Asymmetric phase-inversion sponge sub-layer
  const subShape = createPatchSectionShape(patchRadius, cutaway);
  const subGeo = new THREE.ExtrudeGeometry(subShape, {
    depth: subH,
    bevelEnabled: false,
    curveSegments: 44,
  });
  subGeo.rotateX(-Math.PI / 2);
  const subMat = new THREE.MeshStandardMaterial({
    color: visual.subLayerColor,
    roughness: visual.subRoughness,
    metalness: 0.04,
    bumpMap: textures?.bumpMap ?? null,
    bumpScale: 0.022,
    wireframe: wf,
  });
  const subMesh = new THREE.Mesh(subGeo, subMat);
  subMesh.position.y = 0.05 + supportH;
  subMesh.castShadow = true;
  subMesh.receiveShadow = true;
  subMesh.name = 'Asymmetric_Sponge_SubLayer';
  root.add(subMesh);

  // 4. Selective Loeb-Sourirajan active skin layer (gloss shifts with hydrophilicity)
  const hydroNorm = clamp((92 - genome.surfaceHydrophilicityDeg) / 70, 0, 1);
  const skinBaseColor = new THREE.Color(visual.skinColor).lerp(
    new THREE.Color(0xdcf4ff),
    hydroNorm * 0.28
  );
  const skinShape = createPatchSectionShape(patchRadius, cutaway);
  const skinGeo = new THREE.ExtrudeGeometry(skinShape, {
    depth: skinH,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 44,
  });
  skinGeo.rotateX(-Math.PI / 2);
  const skinMat = new THREE.MeshStandardMaterial({
    color: skinBaseColor,
    roughness: clamp(visual.skinRoughness - hydroNorm * 0.1, 0.18, 0.62),
    metalness: visual.skinMetalness,
    bumpMap: textures?.bumpMap ?? null,
    bumpScale: 0.014,
    roughnessMap: textures?.roughnessMap ?? null,
    wireframe: wf,
  });
  const skinMesh = new THREE.Mesh(skinGeo, skinMat);
  skinMesh.position.y = 0.05 + supportH + subH;
  skinMesh.castShadow = true;
  skinMesh.receiveShadow = true;
  skinMesh.name = 'Selective_Active_Skin';
  root.add(skinMesh);

  // 5. Recessed Chamfered Funnel-Collar Pore Apertures (LatheGeometry InstancedMesh)
  const rng = createRng(genome.seed + 5051);
  const poreVisRadius = clamp(0.034 + ((genome.poreDiameterNm - 12) / 108) * 0.068, 0.034, 0.1);
  const targetSurfacePores = Math.round(clamp(54 + genome.porosity * 135, 56, 155));
  const surfacePorePositions: Array<{ x: number; z: number; scale: number }> = [];
  const poreSigma = clamp(genome.poreSizeSigma ?? 0.18, 0.08, 0.34);

  for (let i = 0; i < targetSurfacePores * 2 && surfacePorePositions.length < targetSurfacePores; i++) {
    const r = Math.sqrt(rng()) * (patchRadius - poreVisRadius * 2.2);
    const theta = rng() * Math.PI * 2;
    const normTheta = ((theta + Math.PI * 0.12) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    if (ringCut > 0.04 && normTheta < ringCut + 0.08) continue;

    const px = Math.cos(theta) * r;
    const pz = -Math.sin(theta) * r;
    let overlaps = false;
    for (let j = 0; j < surfacePorePositions.length; j++) {
      const dx = surfacePorePositions[j].x - px;
      const dz = surfacePorePositions[j].z - pz;
      if (dx * dx + dz * dz < (poreVisRadius * 2.15) ** 2) {
        overlaps = true;
        break;
      }
    }
    if (!overlaps) {
      const u1 = Math.max(rng(), 1e-6);
      const u2 = rng();
      const z = clamp(Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2), -1.6, 1.85);
      const sigmaScale = clamp(Math.exp(z * poreSigma * 1.1), 0.68, 1.58);
      surfacePorePositions.push({ x: px, z: pz, scale: sigmaScale });
    }
  }

  // Chamfered funnel rim profile (LatheGeometry) + dark recessed throat cavity core
  const rimProfile = [
    new THREE.Vector2(poreVisRadius * 0.66, -0.015),
    new THREE.Vector2(poreVisRadius * 0.72, 0.004),
    new THREE.Vector2(poreVisRadius * 0.98, 0.014),
    new THREE.Vector2(poreVisRadius * 1.14, 0.008),
    new THREE.Vector2(poreVisRadius * 1.18, 0.0),
  ];
  const poreRimGeo = new THREE.LatheGeometry(rimProfile, 14);
  const poreRimMat = new THREE.MeshStandardMaterial({
    color: skinBaseColor.clone().multiplyScalar(0.76),
    roughness: 0.34,
    metalness: 0.1,
    wireframe: wf,
  });
  const poreCoreGeo = new THREE.CylinderGeometry(poreVisRadius * 0.72, poreVisRadius * 0.58, 0.022, 12);
  const poreCoreMat = new THREE.MeshStandardMaterial({
    color: 0x0b2239,
    roughness: 0.85,
    metalness: 0.05,
    wireframe: wf,
  });

  const poreCount = Math.max(surfacePorePositions.length, 1);
  const poreRimInst = new THREE.InstancedMesh(poreRimGeo, poreRimMat, poreCount);
  const poreCoreInst = new THREE.InstancedMesh(poreCoreGeo, poreCoreMat, poreCount);
  const dummy = new THREE.Object3D();
  // Active skin extrude uses bevelThickness = 0.016, so its physical top surface is at 0.05 + totalHeight + 0.016
  const topY = 0.05 + totalHeight + 0.017;

  surfacePorePositions.forEach((pos, idx) => {
    dummy.position.set(pos.x, topY, pos.z);
    dummy.rotation.set(0, rng() * Math.PI, 0);
    dummy.scale.set(pos.scale, 1, pos.scale);
    dummy.updateMatrix();
    poreRimInst.setMatrixAt(idx, dummy.matrix);
    dummy.position.set(pos.x, topY + 0.002, pos.z);
    dummy.updateMatrix();
    poreCoreInst.setMatrixAt(idx, dummy.matrix);
  });
  poreRimInst.instanceMatrix.needsUpdate = true;
  poreRimInst.computeBoundingSphere();
  poreRimInst.name = 'Surface_Pore_ChamferRims';
  poreCoreInst.instanceMatrix.needsUpdate = true;
  poreCoreInst.computeBoundingSphere();
  poreCoreInst.name = 'Surface_Pore_Apertures';
  root.add(poreRimInst, poreCoreInst);

  // 6. Exposed 3D Tortuous Channels + Finger-Like Macrovoid Cavities + Non-Woven Support Fibers on Cutaway
  if (cutaway > 0.05) {
    const channelMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      roughness: 0.22,
      metalness: 0.14,
      wireframe: wf,
    });

    const startA = -Math.PI * 0.12 + ringCut;
    const endA = Math.PI * 2 - Math.PI * 0.12;
    const faceAngles = [startA, endA];
    const channelsPerFace = Math.round(clamp(4 + genome.porosity * 7, 4, 9));
    const tortAmp = (genome.tortuosity - 1.0) * 0.13;

    // Instanced phase-inversion teardrop macrovoids in the sponge sub-layer
    const macrovoidPositions: Array<{ pos: THREE.Vector3; rotY: number; sx: number; sy: number }> = [];
    // Instanced non-woven support filaments in the bottom support layer
    const fiberPositions: Array<{ pos: THREE.Vector3; rotY: number; rotZ: number; len: number }> = [];

    faceAngles.forEach((faceA, fIdx) => {
      const dirX = Math.cos(faceA);
      const dirZ = -Math.sin(faceA);
      const normX = -dirZ * (fIdx === 0 ? -1 : 1);
      const normZ = dirX * (fIdx === 0 ? -1 : 1);

      for (let c = 0; c < channelsPerFace; c++) {
        const radialFrac = (c + 0.65) / (channelsPerFace + 0.4);
        const rBase = 0.24 + radialFrac * (patchRadius - 0.38);
        const phase = rng() * Math.PI * 2;
        const pts: THREE.Vector3[] = [];
        const steps = 10;

        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const y = topY - t * (totalHeight - 0.03);
          const wiggle = Math.sin(t * Math.PI * 2.2 + phase) * tortAmp;
          const rLocal = clamp(rBase + wiggle, 0.16, patchRadius - 0.12);
          pts.push(
            new THREE.Vector3(
              dirX * rLocal + normX * 0.012,
              y,
              dirZ * rLocal + normZ * 0.012
            )
          );
        }

        const curve = new THREE.CatmullRomCurve3(pts);
        const tubeRadius = clamp(poreVisRadius * 0.64, 0.022, 0.062);
        const tubeGeo = new THREE.TubeGeometry(curve, 18, tubeRadius, 8, false);
        const tubeMesh = new THREE.Mesh(tubeGeo, channelMat);
        tubeMesh.name = `Internal_TortuousPore_${fIdx}_${c}`;
        root.add(tubeMesh);
      }

      // Finger-like macrovoid cavities in sponge layer (classic asymmetric UF morphology)
      const voidCount = 7;
      for (let v = 0; v < voidCount; v++) {
        const rVoid = 0.26 + ((v + 0.45) / voidCount) * (patchRadius - 0.44);
        const yVoid = 0.05 + supportH + subH * (0.34 + rng() * 0.36);
        macrovoidPositions.push({
          pos: new THREE.Vector3(
            dirX * rVoid + normX * 0.014,
            yVoid,
            dirZ * rVoid + normZ * 0.014
          ),
          rotY: -faceA,
          sx: 0.042 + rng() * 0.026,
          sy: subH * (0.28 + rng() * 0.18),
        });
      }

      // Non-woven PET fiber filaments along the cutaway support zone
      for (let f = 0; f < 10; f++) {
        const rFib = 0.22 + rng() * (patchRadius - 0.42);
        const yFib = 0.08 + rng() * Math.max(supportH - 0.06, 0.05);
        fiberPositions.push({
          pos: new THREE.Vector3(
            dirX * rFib + normX * 0.014,
            yFib,
            dirZ * rFib + normZ * 0.014
          ),
          rotY: -faceA,
          rotZ: (rng() - 0.5) * 0.85,
          len: 0.16 + rng() * 0.16,
        });
      }
    });

    const macrovoidGeo = new THREE.SphereGeometry(1, 10, 8);
    const macrovoidMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.92,
      metalness: 0.04,
      wireframe: wf,
    });
    const macrovoidInst = new THREE.InstancedMesh(
      macrovoidGeo,
      macrovoidMat,
      macrovoidPositions.length
    );
    macrovoidPositions.forEach((m, idx) => {
      dummy.position.copy(m.pos);
      dummy.rotation.set(0, m.rotY, 0);
      dummy.scale.set(m.sx, m.sy, 0.018);
      dummy.updateMatrix();
      macrovoidInst.setMatrixAt(idx, dummy.matrix);
    });
    macrovoidInst.instanceMatrix.needsUpdate = true;
    macrovoidInst.computeBoundingSphere();
    macrovoidInst.name = 'PhaseInversion_Macrovoid_Cavities';
    root.add(macrovoidInst);

    const fiberGeo = new THREE.CylinderGeometry(0.011, 0.011, 1, 6);
    fiberGeo.rotateZ(Math.PI / 2);
    const fiberMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.82,
      metalness: 0.06,
      wireframe: wf,
    });
    const fiberInst = new THREE.InstancedMesh(fiberGeo, fiberMat, fiberPositions.length);
    fiberPositions.forEach((f, idx) => {
      dummy.position.copy(f.pos);
      dummy.rotation.set(0, f.rotY, f.rotZ);
      dummy.scale.set(f.len, 1, 1);
      dummy.updateMatrix();
      fiberInst.setMatrixAt(idx, dummy.matrix);
    });
    fiberInst.instanceMatrix.needsUpdate = true;
    fiberInst.computeBoundingSphere();
    fiberInst.name = 'NonWoven_Support_Filaments';
    root.add(fiberInst);
  }

  // 7. Calibrated Micro-Datum Reference Scale Bar with Engraved ASTM F316 Texture
  const datumBarGeo = new THREE.BoxGeometry(1.56, 0.055, 0.18);
  const datumScaleTex = createDatumScaleTexture(genome.id);
  const datumSideMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.42,
    metalness: 0.35,
    wireframe: wf,
  });
  const datumTopMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: datumScaleTex,
    roughness: 0.35,
    metalness: 0.15,
    wireframe: wf,
  });
  const datumBar = new THREE.Mesh(
    datumBarGeo,
    datumScaleTex
      ? [datumSideMat, datumSideMat, datumTopMat, datumSideMat, datumSideMat, datumSideMat]
      : datumSideMat
  );
  datumBar.position.set(0, 0.03, ringOuterR + 0.44);
  datumBar.name = 'Datum_ScaleBar_2um';
  datumBar.userData.excludeFromStl = true;
  root.add(datumBar);

  // 8. Hydrodynamic Entry Flow Streamlines when Flow Guide is Active
  if (options.showFlowGuide) {
    const arrowGroup = new THREE.Group();
    arrowGroup.userData.excludeFromStl = true;
    const arrowMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      roughness: 0.25,
      metalness: 0.18,
    });
    const tipGeo = new THREE.ConeGeometry(0.055, 0.14, 12);
    const offsets: Array<[number, number, number]> = [
      [-0.58, -0.32, 0.16],
      [0.0, 0.0, 0.0],
      [0.48, -0.48, -0.14],
    ];
    for (const [ox, oz, bend] of offsets) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(ox + bend, topY + 0.68, oz - 0.08),
        new THREE.Vector3(ox + bend * 0.4, topY + 0.42, oz - 0.03),
        new THREE.Vector3(ox, topY + 0.2, oz),
      ]);
      const streamGeo = new THREE.TubeGeometry(curve, 14, 0.018, 8, false);
      arrowGroup.add(new THREE.Mesh(streamGeo, arrowMat));

      const tip = new THREE.Mesh(tipGeo, arrowMat);
      tip.rotation.x = Math.PI;
      tip.position.set(ox, topY + 0.16, oz);
      arrowGroup.add(tip);
    }
    root.add(arrowGroup);
  }

  return root;
}

/**
 * Computes exact parametric 3D radius profile and centerline (x,z) wobble for a single agent-designed pore.
 */
function evaluateSinglePoreProfile(
  t: number, // 0 = top feed inlet, 1 = bottom permeate exit
  genome: MembraneGenome,
  poreHeight: number
): { centerX: number; centerZ: number; radius: number; y: number } {
  const baseR = clamp(0.24 + ((genome.poreDiameterNm - 12) / 108) * 0.46, 0.24, 0.7);
  const taper = genome.taperRatio;

  const skinFrac = clamp(0.14 + ((genome.skinThicknessUm ?? 1.5) / 4.0) * 0.16, 0.14, 0.3);
  let rScale: number;
  if (taper >= 1) {
    const throatTightness = 1 / (1 + 0.26 * (taper - 1));
    const inletFlare = 1 + 0.34 * (taper - 1);
    const outletFlare = 1 + 0.16 * (taper - 1);
    if (t < 0.62) {
      const u = t / 0.62;
      const smooth = u * u * (3 - 2 * u);
      rScale = THREE.MathUtils.lerp(inletFlare, throatTightness, smooth);
    } else {
      const u = (t - 0.62) / 0.38;
      const smooth = u * u * (3 - 2 * u);
      rScale = THREE.MathUtils.lerp(throatTightness, outletFlare, smooth);
    }
  } else {
    const inletTight = 1 - 0.22 * (1 - taper);
    const outletWide = 1.18 + 0.42 * (1 - taper);
    if (t <= skinFrac) {
      const u = t / skinFrac;
      rScale = inletTight + u * u * 0.03;
    } else {
      const u = (t - skinFrac) / Math.max(1 - skinFrac, 0.05);
      const smooth = u * u * (3 - 2 * u);
      rScale = THREE.MathUtils.lerp(inletTight + 0.03, outletWide, smooth);
    }
  }

  const amp = (genome.tortuosity - 1.0) * 0.26;
  const phase = (genome.seed % 360) * (Math.PI / 180);
  const envelope = Math.sin(t * Math.PI);
  const centerX = Math.sin(t * Math.PI * 2 + phase) * amp * envelope;
  const centerZ = Math.cos(t * Math.PI * 2 + phase) * amp * 0.55 * envelope;

  const y = poreHeight * (1 - t);
  return {
    centerX,
    centerZ,
    radius: clamp(baseR * rScale, 0.14, 0.85),
    y,
  };
}

/**
 * Builds a custom lofted thick-walled cutaway solid sleeve enclosing the exact sinuous/tapered
 * internal pore channel with UV mapping AND physically graded vertexColors (Loeb-Sourirajan
 * selective active skin vs. porous sponge sub-layer + subtle inner cavity ambient occlusion).
 */
function buildCutawayPoreSolidGeometry(
  genome: MembraneGenome,
  poreHeight: number,
  outerRadius: number,
  cutawayRatio: number
): THREE.BufferGeometry {
  const heightSegs = 44;
  const radialSegs = 52;

  const visual = MATERIAL_VISUALS[genome.material];
  const hydroNorm = clamp((92 - genome.surfaceHydrophilicityDeg) / 70, 0, 1);
  const skinColor = new THREE.Color(visual.skinColor).lerp(
    new THREE.Color(0xdcf4ff),
    hydroNorm * 0.24
  );
  const spongeColor = new THREE.Color(visual.subLayerColor);
  const supportColor = new THREE.Color(visual.supportColor).lerp(spongeColor, 0.45);
  const skinFrac = clamp(0.14 + ((genome.skinThicknessUm ?? 1.5) / 4.0) * 0.16, 0.14, 0.3);

  const colorAtDepth = (t: number, shadeMul: number): THREE.Color => {
    const c = new THREE.Color();
    if (t <= skinFrac) {
      c.copy(skinColor);
    } else if (t <= 0.78) {
      const blend = clamp((t - skinFrac) / 0.08, 0, 1);
      c.copy(skinColor).lerp(spongeColor, blend);
    } else {
      const blend = clamp((t - 0.78) / 0.22, 0, 1);
      c.copy(spongeColor).lerp(supportColor, blend);
    }
    return c.multiplyScalar(shadeMul);
  };

  const cutAngle = clamp(cutawayRatio, 0, 0.85) * Math.PI * 1.15;
  const isClosedRing = cutAngle < 0.04;
  const cutCenter = Math.PI * 0.25;
  const startTheta = isClosedRing ? 0 : cutCenter + cutAngle * 0.5;
  const sweepTheta = isClosedRing ? Math.PI * 2 : Math.PI * 2 - cutAngle;

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const pushQuad = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    uvA: [number, number],
    uvB: [number, number],
    uvC: [number, number],
    uvD: [number, number],
    colA: THREE.Color,
    colB: THREE.Color,
    colC: THREE.Color,
    colD: THREE.Color
  ) => {
    const base = positions.length / 3;
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
    uvs.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1], uvD[0], uvD[1]);
    colors.push(
      colA.r, colA.g, colA.b,
      colB.r, colB.g, colB.b,
      colC.r, colC.g, colC.b,
      colD.r, colD.g, colD.b
    );
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  const innerGrid: THREE.Vector3[][] = [];
  const outerGrid: THREE.Vector3[][] = [];

  for (let s = 0; s <= heightSegs; s++) {
    const t = s / heightSegs;
    const prof = evaluateSinglePoreProfile(t, genome, poreHeight);
    const iRow: THREE.Vector3[] = [];
    const oRow: THREE.Vector3[] = [];
    for (let r = 0; r <= radialSegs; r++) {
      const frac = r / radialSegs;
      const theta = startTheta + frac * sweepTheta;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      iRow.push(
        new THREE.Vector3(
          prof.centerX + cosT * prof.radius,
          prof.y,
          prof.centerZ + sinT * prof.radius
        )
      );
      oRow.push(new THREE.Vector3(cosT * outerRadius, prof.y, sinT * outerRadius));
    }
    innerGrid.push(iRow);
    outerGrid.push(oRow);
  }

  for (let s = 0; s < heightSegs; s++) {
    const t0 = s / heightSegs;
    const t1 = (s + 1) / heightSegs;
    const cOut0 = colorAtDepth(t0, 1.0);
    const cOut1 = colorAtDepth(t1, 1.0);
    // Subtle cavity ambient occlusion inside the inner pore bore
    const ao0 = 0.78 + 0.18 * Math.abs(t0 - 0.5) * 2;
    const ao1 = 0.78 + 0.18 * Math.abs(t1 - 0.5) * 2;
    const cIn0 = colorAtDepth(t0, ao0);
    const cIn1 = colorAtDepth(t1, ao1);

    for (let r = 0; r < radialSegs; r++) {
      const u0 = (r / radialSegs) * 2.0;
      const u1 = ((r + 1) / radialSegs) * 2.0;

      pushQuad(
        outerGrid[s][r],
        outerGrid[s][r + 1],
        outerGrid[s + 1][r + 1],
        outerGrid[s + 1][r],
        [u0, t0 * 2.0],
        [u1, t0 * 2.0],
        [u1, t1 * 2.0],
        [u0, t1 * 2.0],
        cOut0,
        cOut0,
        cOut1,
        cOut1
      );
      pushQuad(
        innerGrid[s][r],
        innerGrid[s + 1][r],
        innerGrid[s + 1][r + 1],
        innerGrid[s][r + 1],
        [u0, t0 * 2.0],
        [u0, t1 * 2.0],
        [u1, t1 * 2.0],
        [u1, t0 * 2.0],
        cIn0,
        cIn1,
        cIn1,
        cIn0
      );
    }
  }

  // Top & Bottom caps
  const cTop = colorAtDepth(0, 1.03);
  const cBot = colorAtDepth(1, 0.92);
  for (let r = 0; r < radialSegs; r++) {
    const u0 = r / radialSegs;
    const u1 = (r + 1) / radialSegs;
    pushQuad(
      outerGrid[0][r],
      innerGrid[0][r],
      innerGrid[0][r + 1],
      outerGrid[0][r + 1],
      [u0, 0],
      [u0, 1],
      [u1, 1],
      [u1, 0],
      cTop,
      cTop,
      cTop,
      cTop
    );
    pushQuad(
      outerGrid[heightSegs][r],
      outerGrid[heightSegs][r + 1],
      innerGrid[heightSegs][r + 1],
      innerGrid[heightSegs][r],
      [u0, 0],
      [u1, 0],
      [u1, 1],
      [u0, 1],
      cBot,
      cBot,
      cBot,
      cBot
    );
  }

  // Two axial cutaway cross-section walls (slightly crisper tonal contrast to highlight internal layer strata!)
  if (!isClosedRing) {
    for (let s = 0; s < heightSegs; s++) {
      const t0 = s / heightSegs;
      const t1 = (s + 1) / heightSegs;
      const cCut0 = colorAtDepth(t0, 0.95);
      const cCut1 = colorAtDepth(t1, 0.95);
      pushQuad(
        outerGrid[s][0],
        outerGrid[s + 1][0],
        innerGrid[s + 1][0],
        innerGrid[s][0],
        [0, t0 * 2.0],
        [0, t1 * 2.0],
        [1, t1 * 2.0],
        [1, t0 * 2.0],
        cCut0,
        cCut1,
        cCut1,
        cCut0
      );
      pushQuad(
        innerGrid[s][radialSegs],
        innerGrid[s + 1][radialSegs],
        outerGrid[s + 1][radialSegs],
        outerGrid[s][radialSegs],
        [0, t0 * 2.0],
        [0, t1 * 2.0],
        [1, t1 * 2.0],
        [1, t0 * 2.0],
        cCut0,
        cCut1,
        cCut1,
        cCut0
      );
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an Electrostatic Double-Layer (EDL / Zeta Potential) translucent inner halo hugging the
 * cutaway pore throat wall, visually communicating negative antifouling charge repulsion.
 */
function buildEdlZetaHaloGeometry(
  genome: MembraneGenome,
  poreHeight: number,
  cutawayRatio: number
): THREE.BufferGeometry {
  const heightSegs = 28;
  const radialSegs = 32;
  const cutAngle = clamp(cutawayRatio, 0, 0.85) * Math.PI * 1.15;
  const isClosedRing = cutAngle < 0.04;
  const startTheta = isClosedRing ? 0 : Math.PI * 0.25 + cutAngle * 0.5;
  const sweepTheta = isClosedRing ? Math.PI * 2 : Math.PI * 2 - cutAngle;

  const zetaNorm = clamp((Math.abs(genome.zetaPotentialMv ?? -28) - 5) / 50, 0.1, 1);
  const edlInset = 0.018 + zetaNorm * 0.036;

  const positions: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s <= heightSegs; s++) {
    const t = s / heightSegs;
    const prof = evaluateSinglePoreProfile(t, genome, poreHeight);
    const rEdl = Math.max(prof.radius - edlInset, 0.06);
    for (let r = 0; r <= radialSegs; r++) {
      const theta = startTheta + (r / radialSegs) * sweepTheta;
      positions.push(
        prof.centerX + Math.cos(theta) * rEdl,
        prof.y + 0.08,
        prof.centerZ + Math.sin(theta) * rEdl
      );
    }
  }

  const stride = radialSegs + 1;
  for (let s = 0; s < heightSegs; s++) {
    for (let r = 0; r < radialSegs; r++) {
      const a = s * stride + r;
      const b = (s + 1) * stride + r;
      const c = (s + 1) * stride + (r + 1);
      const d = s * stride + (r + 1);
      indices.push(a, b, c, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds Part B: High-Craft Parametric Single-Pore Geometric CAD Model generated directly from the agent's genome.
 * Features multi-zone vertex-shaded cutaway solid block (Loeb-Sourirajan skin -> sponge -> support)
 * with SEM bump micro-texture, Electrostatic Double-Layer (EDL) zeta halo, machined anodized pedestal,
 * physical clearcoat contact-angle sessile droplet with baseline ring, critical throat caliper ring,
 * and a realistic composite flocculated contaminant colloid cluster.
 */
export function buildSinglePoreCad(
  genome: MembraneGenome,
  feed: FeedProfile,
  options: CadBuildOptions
): THREE.Group {
  const root = new THREE.Group();
  root.name = `SinglePoreCAD_${genome.id}`;

  const visual = MATERIAL_VISUALS[genome.material];
  const textures = createMicroPorousTextures(genome.seed, genome.porosity);
  const metalTex = createBrushedMetalTextures();
  const wf = options.wireframe;
  const cutaway = clamp(options.cutawayRatio, 0, 1);

  const poreHeight = clamp(1.85 + ((genome.thicknessUm - 25) / 155) * 1.15, 1.85, 3.0);
  const outerRadius = 1.28;

  root.add(createContactShadowDisc(2.25));

  // 1. Cutaway membrane matrix solid block with layered vertex shading & SEM micro-relief
  const poreSolidGeo = buildCutawayPoreSolidGeometry(genome, poreHeight, outerRadius, cutaway);
  const poreSolidMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: visual.skinRoughness + 0.14,
    metalness: visual.skinMetalness,
    bumpMap: textures?.bumpMap ?? null,
    bumpScale: 0.015,
    roughnessMap: textures?.roughnessMap ?? null,
    wireframe: wf,
  });
  const poreSolidMesh = new THREE.Mesh(poreSolidGeo, poreSolidMat);
  poreSolidMesh.position.y = 0.08;
  poreSolidMesh.castShadow = true;
  poreSolidMesh.receiveShadow = true;
  poreSolidMesh.name = 'Pore_Solid_Matrix_Cutaway';
  root.add(poreSolidMesh);

  // Precision CAD technical edge highlights along cutaway planes (excluded from STL)
  if (!wf) {
    const edgesGeo = new THREE.EdgesGeometry(poreSolidGeo, 28);
    const edgesMat = new THREE.LineBasicMaterial({
      color: 0x475569,
      transparent: true,
      opacity: 0.36,
    });
    const edgeLines = new THREE.LineSegments(edgesGeo, edgesMat);
    edgeLines.position.y = 0.08;
    edgeLines.userData.excludeFromStl = true;
    root.add(edgeLines);
  }

  // 2. Machined Anodized Two-Tier Laboratory Specimen Pedestal with Brushed Chamfer
  const pedestalMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.3,
    metalness: 0.78,
    bumpMap: metalTex?.bumpMap ?? null,
    bumpScale: 0.006,
    wireframe: wf,
  });
  const pedestalLower = new THREE.Mesh(
    new THREE.CylinderGeometry(outerRadius + 0.2, outerRadius + 0.24, 0.055, 48),
    pedestalMat
  );
  pedestalLower.position.y = 0.0275;
  pedestalLower.receiveShadow = true;
  pedestalLower.name = 'UnitCell_Base_Pedestal';
  root.add(pedestalLower);

  const pedestalUpper = new THREE.Mesh(
    new THREE.CylinderGeometry(outerRadius + 0.12, outerRadius + 0.16, 0.035, 48),
    new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.24,
      metalness: 0.88,
      wireframe: wf,
    })
  );
  pedestalUpper.position.y = 0.068;
  pedestalUpper.receiveShadow = true;
  root.add(pedestalUpper);

  // 3. Electrostatic Double-Layer (EDL / Zeta Potential) Translucent Inner Pore Halo
  const zetaIntensity = clamp((Math.abs(genome.zetaPotentialMv ?? -28) - 5) / 50, 0, 1);
  const edlColor = new THREE.Color(0x38bdf8).lerp(new THREE.Color(0x6366f1), zetaIntensity);
  if (!wf && cutaway > 0.04) {
    const edlGeo = buildEdlZetaHaloGeometry(genome, poreHeight, cutaway);
    const edlMat = new THREE.MeshStandardMaterial({
      color: edlColor,
      emissive: edlColor,
      emissiveIntensity: 0.18 + zetaIntensity * 0.24,
      roughness: 0.2,
      metalness: 0.05,
      transparent: true,
      opacity: 0.18 + zetaIntensity * 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const edlMesh = new THREE.Mesh(edlGeo, edlMat);
    edlMesh.name = 'EDL_Zeta_Layer';
    edlMesh.userData.excludeFromStl = true;
    root.add(edlMesh);
  }

  // Compute centerline spine & critical narrowest throat profile
  const hydroNorm = clamp((92 - genome.surfaceHydrophilicityDeg) / 70, 0, 1);
  const linerColor = new THREE.Color(0xd97706).lerp(new THREE.Color(0x0ea5e9), hydroNorm);

  const spinePts: THREE.Vector3[] = [];
  let minThroatProf = evaluateSinglePoreProfile(0, genome, poreHeight);
  for (let s = 0; s <= 32; s++) {
    const t = s / 32;
    const p = evaluateSinglePoreProfile(t, genome, poreHeight);
    spinePts.push(new THREE.Vector3(p.centerX, p.y + 0.08, p.centerZ));
    if (p.radius < minThroatProf.radius) {
      minThroatProf = p;
    }
  }

  if (options.showFlowGuide) {
    const spineCurve = new THREE.CatmullRomCurve3(spinePts);
    const centerlineGeo = new THREE.TubeGeometry(spineCurve, 44, 0.022, 8, false);
    const centerlineMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      roughness: 0.28,
      metalness: 0.18,
    });
    const centerlineMesh = new THREE.Mesh(centerlineGeo, centerlineMat);
    centerlineMesh.name = 'Pore_Centerline_Trajectory';
    centerlineMesh.userData.excludeFromStl = true;
    root.add(centerlineMesh);

    // Directional flow chevron arrow at bottom permeate outlet
    const exitProf = evaluateSinglePoreProfile(1, genome, poreHeight);
    const exitCone = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.16, 12), centerlineMat);
    exitCone.rotation.x = Math.PI;
    exitCone.position.set(exitProf.centerX, 0.14, exitProf.centerZ);
    exitCone.userData.excludeFromStl = true;
    root.add(exitCone);
  }

  // 4. Critical Throat Metrology Caliper Ring (Brushed Brass/Copper)
  const throatRingGeo = new THREE.TorusGeometry(minThroatProf.radius + 0.024, 0.028, 14, 42);
  throatRingGeo.rotateX(Math.PI / 2);
  const throatRingMat = new THREE.MeshStandardMaterial({
    color: 0xd97706,
    roughness: 0.24,
    metalness: 0.78,
    wireframe: wf,
  });
  const throatRing = new THREE.Mesh(throatRingGeo, throatRingMat);
  throatRing.position.set(minThroatProf.centerX, minThroatProf.y + 0.08, minThroatProf.centerZ);
  throatRing.name = 'Critical_Throat_Gauge_Ring';
  throatRing.userData.excludeFromStl = true;
  root.add(throatRing);

  // 4b. Loeb-Sourirajan Active-Skin / Support Interface Band (hugs intact cutaway arc)
  const skinFracVis = clamp(0.14 + ((genome.skinThicknessUm ?? 1.5) / 4.0) * 0.16, 0.14, 0.3);
  const skinY = poreHeight * (1 - skinFracVis) + 0.08;
  const bandCutAngle = clamp(cutaway, 0, 0.85) * Math.PI * 1.15;
  const bandClosed = bandCutAngle < 0.04;
  const bandStartTheta = bandClosed ? 0 : Math.PI * 0.25 + bandCutAngle * 0.5;
  const bandSweepTheta = bandClosed ? Math.PI * 2 : Math.PI * 2 - bandCutAngle;
  const skinBandGeo = new THREE.TorusGeometry(outerRadius + 0.015, 0.017, 10, 48, bandSweepTheta);
  skinBandGeo.rotateX(Math.PI / 2);
  skinBandGeo.rotateY(-bandStartTheta);
  const skinBandMat = new THREE.MeshStandardMaterial({
    color: edlColor,
    roughness: 0.28,
    metalness: 0.45,
    wireframe: wf,
  });
  const skinBand = new THREE.Mesh(skinBandGeo, skinBandMat);
  skinBand.position.y = skinY;
  skinBand.name = 'LoebSourirajan_Skin_Interface_Band';
  skinBand.userData.excludeFromStl = true;
  root.add(skinBand);

  // 5. High-Gloss Physical Clearcoat Contact-Angle Sessile Water Droplet + Baseline Protractor Ring
  const thetaRad = THREE.MathUtils.degToRad(clamp(genome.surfaceHydrophilicityDeg, 20, 95));
  const dropBaseR = 0.23;
  const sphereR = dropBaseR / Math.max(Math.sin(thetaRad), 0.25);
  const dropCapGeo = new THREE.SphereGeometry(sphereR, 28, 18, 0, Math.PI * 2, 0, thetaRad);
  const dropMat = new THREE.MeshPhysicalMaterial({
    color: linerColor,
    roughness: 0.08,
    metalness: 0.02,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    ior: 1.33,
    transparent: true,
    opacity: 0.86,
    wireframe: wf,
  });
  const dropMesh = new THREE.Mesh(dropCapGeo, dropMat);
  const capBaseOffset = sphereR * Math.cos(thetaRad);
  const inletProf = evaluateSinglePoreProfile(0, genome, poreHeight);
  const rimMidR = (inletProf.radius + outerRadius) * 0.52;
  const dropX = -Math.cos(Math.PI * 0.25) * rimMidR;
  const dropZ = -Math.sin(Math.PI * 0.25) * rimMidR;
  dropMesh.position.set(dropX, poreHeight + 0.08 - capBaseOffset, dropZ);
  dropMesh.name = 'ContactAngle_Meniscus_Droplet';
  dropMesh.userData.excludeFromStl = true;
  root.add(dropMesh);

  // Contact-angle base footprint ring on top skin
  const dropFootGeo = new THREE.TorusGeometry(dropBaseR, 0.008, 8, 28);
  dropFootGeo.rotateX(Math.PI / 2);
  const dropFootRing = new THREE.Mesh(dropFootGeo, throatRingMat);
  dropFootRing.position.set(dropX, poreHeight + 0.083, dropZ);
  dropFootRing.userData.excludeFromStl = true;
  root.add(dropFootRing);

  // 6. Realistic Composite Flocculated Contaminant Colloid Cluster above Pore Mouth
  const lambda = clamp(feed.particleMeanNm / Math.max(genome.poreDiameterNm, 1), 0.25, 1.8);
  const colloidRadius = clamp(minThroatProf.radius * lambda * 0.88, 0.12, 0.58);
  const isRejectedSterically = lambda >= 0.92;
  const colloidMat = new THREE.MeshStandardMaterial({
    color: isRejectedSterically ? 0xe11d48 : 0x059669,
    roughness: 0.56,
    metalness: 0.06,
    bumpMap: textures?.bumpMap ?? null,
    bumpScale: 0.02,
    wireframe: wf,
  });
  const colloidAccentMat = new THREE.MeshStandardMaterial({
    color: isRejectedSterically ? 0xbe123c : 0x047857,
    roughness: 0.68,
    metalness: 0.04,
    wireframe: wf,
  });

  const colloidCluster = new THREE.Group();
  colloidCluster.name = 'Reference_Colloid_Cluster';
  colloidCluster.userData.excludeFromStl = true;
  colloidCluster.position.set(
    inletProf.centerX,
    poreHeight + 0.08 + colloidRadius + 0.24,
    inletProf.centerZ
  );

  const coreSphere = new THREE.Mesh(new THREE.SphereGeometry(colloidRadius * 0.82, 24, 18), colloidMat);
  coreSphere.castShadow = true;
  colloidCluster.add(coreSphere);

  // 7 organically clustered floc sub-nodules so it reads as a real wastewater colloid aggregate
  const noduleGeo = new THREE.SphereGeometry(colloidRadius * 0.36, 14, 10);
  const noduleDirs: Array<[number, number, number]> = [
    [0.72, 0.28, 0.32],
    [-0.68, 0.35, 0.26],
    [0.24, 0.74, -0.28],
    [-0.22, -0.62, 0.44],
    [0.42, -0.44, -0.52],
    [-0.52, -0.22, -0.56],
    [0.08, 0.16, 0.76],
  ];
  noduleDirs.forEach(([nx, ny, nz], nIdx) => {
    const nod = new THREE.Mesh(noduleGeo, nIdx % 2 === 0 ? colloidAccentMat : colloidMat);
    nod.position.set(nx * colloidRadius * 0.68, ny * colloidRadius * 0.68, nz * colloidRadius * 0.68);
    nod.scale.setScalar(0.85 + (nIdx % 3) * 0.14);
    nod.castShadow = true;
    colloidCluster.add(nod);
  });
  root.add(colloidCluster);

  return root;
}

/**
 * Exports all structural CAD meshes inside a THREE.Object3D hierarchy to a standards-compliant
 * ASCII STL string (ready for SolidWorks, Fusion 360, OpenFOAM snappyHexMesh, or 3D printing).
 */
export function exportGroupToAsciiStl(root: THREE.Object3D, solidName = 'HidroLab_CAD'): string {
  root.updateMatrixWorld(true);
  const lines: string[] = [`solid ${solidName}`];

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const cb = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const instMatrix = new THREE.Matrix4();
  const combinedMatrix = new THREE.Matrix4();

  const emitTriangle = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    cb.subVectors(c, b);
    ab.subVectors(a, b);
    cb.cross(ab);
    const len = cb.length();
    if (len > 1e-10) {
      cb.divideScalar(len);
    } else {
      cb.set(0, 0, 1);
    }
    lines.push(`  facet normal ${cb.x.toFixed(5)} ${cb.y.toFixed(5)} ${cb.z.toFixed(5)}`);
    lines.push('    outer loop');
    lines.push(`      vertex ${a.x.toFixed(5)} ${a.y.toFixed(5)} ${a.z.toFixed(5)}`);
    lines.push(`      vertex ${b.x.toFixed(5)} ${b.y.toFixed(5)} ${b.z.toFixed(5)}`);
    lines.push(`      vertex ${c.x.toFixed(5)} ${c.y.toFixed(5)} ${c.z.toFixed(5)}`);
    lines.push('    endloop');
    lines.push('  endfacet');
  };

  const emitGeometryWithMatrix = (geo: THREE.BufferGeometry, mat: THREE.Matrix4) => {
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const index = geo.getIndex();
    if (index) {
      for (let i = 0; i < index.count; i += 3) {
        vA.fromBufferAttribute(pos, index.getX(i)).applyMatrix4(mat);
        vB.fromBufferAttribute(pos, index.getX(i + 1)).applyMatrix4(mat);
        vC.fromBufferAttribute(pos, index.getX(i + 2)).applyMatrix4(mat);
        emitTriangle(vA, vB, vC);
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        vA.fromBufferAttribute(pos, i).applyMatrix4(mat);
        vB.fromBufferAttribute(pos, i + 1).applyMatrix4(mat);
        vC.fromBufferAttribute(pos, i + 2).applyMatrix4(mat);
        emitTriangle(vA, vB, vC);
      }
    }
  };

  root.traverse((obj) => {
    if (obj.userData?.excludeFromStl) return;
    if (obj instanceof THREE.InstancedMesh) {
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, instMatrix);
        combinedMatrix.multiplyMatrices(obj.matrixWorld, instMatrix);
        emitGeometryWithMatrix(obj.geometry, combinedMatrix);
      }
    } else if (obj instanceof THREE.Mesh) {
      emitGeometryWithMatrix(obj.geometry, obj.matrixWorld);
    }
  });

  lines.push(`endsolid ${solidName}`);
  return lines.join('\n');
}

/**
 * Recursively disposes geometries, materials, and textures owned by a CAD scene group.
 */
export function disposeCadGroup(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh ||
      obj instanceof THREE.InstancedMesh ||
      obj instanceof THREE.Line ||
      obj instanceof THREE.LineSegments
    ) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        const std = m as THREE.MeshStandardMaterial;
        std.map?.dispose();
        std.bumpMap?.dispose();
        std.roughnessMap?.dispose();
        std.normalMap?.dispose();
        m.dispose();
      }
    }
  });
}
