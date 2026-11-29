import * as THREE from 'three';
import { createRng } from '../physics/geneticAgent';
import { clamp } from '../physics/lowFidelity';
import type { MaterialClassId } from '../physics/materialStressAnalysis';
import type { MembraneGenome } from '../physics/types';

export interface MicrostructureDescriptor {
  materialClass: MaterialClassId;
  classLabel: string;
  morphologyTitle: string;
  surfaceRoughnessRaNm: number;
  rmsRoughnessRqNm: number;
  poreDensityPerUm2: number;
  visiblePoreCount: number;
  grainOrFibrilSizeNm: number;
  nanoFillerVolPct: number;
  bumpScale: number;
  baseRoughness: number;
  primaryTintHex: number;
  accentTintHex: number;
  poreContrastHex: number;
  legendSummary: string;
}

export interface MicrostructureHeightfield {
  size: number;
  height: Float32Array; // 0..1 normalized surface elevation
  poreMask: Float32Array; // 0..1 pore throat cavity intensity (1 = deep pore)
  accentMask: Float32Array; // 0..1 grain boundary (ceramic) / nano-nodule (composite) / fibril ridge (polymer)
  meanRaNorm: number; // dimensionless average deviation |h - h_mean|
}

export interface MicrostructureTextureSet {
  colorMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * Pure deterministic physics calculator for material-class microstructural surface metrics:
 * - Polymer (NIPS/TIPS): smooth-to-nodular interconnected polymer chains, moderate Ra (12–52 nm)
 * - Ceramic (α-Al2O3 sintered): faceted polycrystalline grain boundaries, high Ra (55–185 nm)
 * - Composite (Polymer + 18 vol% Nano-Al2O3 + PET backing): nano-particle ridge peaks + woven micro-lattice, intermediate Ra (28–96 nm)
 */
export function computeMicrostructureDescriptor(
  genome: MembraneGenome,
  materialClass: MaterialClassId
): MicrostructureDescriptor {
  const eps = clamp(genome.porosity, 0.15, 0.78);
  const dpNm = clamp(genome.poreDiameterNm, 10, 120);
  const taper = genome.taperRatio;
  const inletFactor = taper >= 1 ? 1 + 0.32 * (taper - 1) : 1 - 0.22 * (1 - taper);
  const inletDiameterNm = dpNm * inletFactor;
  const sigmaP = clamp(genome.poreSizeSigma ?? 0.18, 0.08, 0.35);
  const radiusUm = (inletDiameterNm * 0.5) / 1000;
  const singlePoreAreaUm2 = Math.PI * radiusUm * radiusUm;
  const poreDensityPerUm2 = Math.round(eps / Math.max(singlePoreAreaUm2, 1e-6));
  const visiblePoreCount = Math.round(clamp(70 + eps * 260 + (60 / Math.max(dpNm, 14)) * 42, 85, 360));

  if (materialClass === 'ceramic') {
    // Sintered α-Al2O3 polycrystalline grain structure: Ra scales with grain size & pore dispersion
    const grainOrFibrilSizeNm = Math.round(140 + dpNm * 2.4 + sigmaP * 180);
    const ra = Number(clamp(54 + dpNm * 0.62 + eps * 52 + sigmaP * 110, 58, 195).toFixed(1));
    const rq = Number((ra * 1.28).toFixed(1));
    return {
      materialClass: 'ceramic',
      classLabel: 'Ceramic',
      morphologyTitle: 'Sintered Polycrystalline α-Al₂O₃ Grains',
      surfaceRoughnessRaNm: ra,
      rmsRoughnessRqNm: rq,
      poreDensityPerUm2,
      visiblePoreCount,
      grainOrFibrilSizeNm,
      nanoFillerVolPct: 0,
      bumpScale: Number(clamp(0.036 + (ra / 195) * 0.044, 0.036, 0.082).toFixed(4)),
      baseRoughness: Number(clamp(0.58 + eps * 0.28, 0.58, 0.88).toFixed(2)),
      primaryTintHex: 0xefe2cf,
      accentTintHex: 0xc2783a,
      poreContrastHex: 0x5c2d0e,
      legendSummary: `Polycrystalline grain boundaries (${grainOrFibrilSizeNm} nm) · high surface relief`,
    };
  }

  if (materialClass === 'composite') {
    // Hybrid polymer + 18 vol% nano-Al2O3 particles + woven PET micro-support
    const grainOrFibrilSizeNm = Math.round(42 + dpNm * 0.85);
    const ra = Number(clamp(26 + dpNm * 0.34 + eps * 34 + sigmaP * 58, 28, 102).toFixed(1));
    const rq = Number((ra * 1.24).toFixed(1));
    return {
      materialClass: 'composite',
      classLabel: 'Composite',
      morphologyTitle: 'Nano-Al₂O₃ Reinforced Mixed Matrix + PET Mesh',
      surfaceRoughnessRaNm: ra,
      rmsRoughnessRqNm: rq,
      poreDensityPerUm2,
      visiblePoreCount,
      grainOrFibrilSizeNm,
      nanoFillerVolPct: 18,
      bumpScale: Number(clamp(0.026 + (ra / 120) * 0.032, 0.026, 0.062).toFixed(4)),
      baseRoughness: Number(clamp(0.42 + eps * 0.22, 0.42, 0.72).toFixed(2)),
      primaryTintHex: 0xd9f2ec,
      accentTintHex: 0x0f766e,
      poreContrastHex: 0x064e3b,
      legendSummary: `18% nano-Al₂O₃ nodules (${grainOrFibrilSizeNm} nm) · dual-phase non-woven lattice`,
    };
  }

  // Polymer (NIPS/TIPS asymmetric sponge/nodular phase-inversion matrix)
  const grainOrFibrilSizeNm = Math.round(28 + dpNm * 0.65);
  const ra = Number(clamp(11 + dpNm * 0.18 + eps * 22 + sigmaP * 38, 12, 56).toFixed(1));
  const rq = Number((ra * 1.21).toFixed(1));
  return {
    materialClass: 'polymer',
    classLabel: 'Polymer',
    morphologyTitle: 'NIPS/TIPS Asymmetric Sponge & Fibril Network',
    surfaceRoughnessRaNm: ra,
    rmsRoughnessRqNm: rq,
    poreDensityPerUm2,
    visiblePoreCount,
    grainOrFibrilSizeNm,
    nanoFillerVolPct: 0,
    bumpScale: Number(clamp(0.016 + (ra / 75) * 0.024, 0.016, 0.044).toFixed(4)),
    baseRoughness: Number(clamp(0.32 + eps * 0.24, 0.32, 0.64).toFixed(2)),
    primaryTintHex: 0xe0f2fe,
    accentTintHex: 0x0284c7,
    poreContrastHex: 0x0c4a6e,
    legendSummary: `Asymmetric phase-inversion nodules (${grainOrFibrilSizeNm} nm) · smooth active skin`,
  };
}

/**
 * Pure deterministic 2D microstructural height, pore-cavity, and feature-accent generator.
 * Produces distinct physical topographies for Polymer, Ceramic, and Composite without DOM dependencies
 * so it can be unit-tested in Node and rasterized directly into Three.js CanvasTextures in the browser.
 */
export function buildMicrostructureHeightfield(
  genome: MembraneGenome,
  materialClass: MaterialClassId,
  size = 128
): MicrostructureHeightfield {
  const height = new Float32Array(size * size);
  const poreMask = new Float32Array(size * size);
  const accentMask = new Float32Array(size * size);

  const eps = clamp(genome.porosity, 0.15, 0.78);
  const dpNorm = clamp((genome.poreDiameterNm - 12) / 108, 0, 1);
  const sigmaP = clamp(genome.poreSizeSigma ?? 0.18, 0.08, 0.35);
  const rng = createRng(
    genome.seed + (materialClass === 'ceramic' ? 7717 : materialClass === 'composite' ? 4421 : 1907)
  );

  if (materialClass === 'ceramic') {
    // Voronoi polycrystalline sintered alumina grains with faceted height terraces & intergranular valleys
    const grainCount = Math.round(clamp(28 + (1 - dpNorm) * 24, 24, 54));
    const gx: number[] = [];
    const gy: number[] = [];
    const gh: number[] = [];
    for (let i = 0; i < grainCount; i++) {
      gx.push(rng() * size);
      gy.push(rng() * size);
      gh.push(0.56 + rng() * 0.42);
    }

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let d1 = 1e9;
        let d2 = 1e9;
        let bestH = 0.75;
        for (let i = 0; i < grainCount; i++) {
          // Toroidal wrap distance for seamless tiling
          let dx = Math.abs(x - gx[i]);
          let dy = Math.abs(y - gy[i]);
          if (dx > size * 0.5) dx = size - dx;
          if (dy > size * 0.5) dy = size - dy;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < d1) {
            d2 = d1;
            d1 = d;
            bestH = gh[i];
          } else if (d < d2) {
            d2 = d;
          }
        }
        const edgeGap = clamp((d2 - d1) / (size * 0.045), 0, 1);
        const microGrain = (Math.sin(x * 0.45 + y * 0.31) * 0.5 + 0.5) * 0.08;
        const idx = y * size + x;
        // Sharp dark grain boundaries between elevated sintered crystals
        height[idx] = clamp(bestH * (0.42 + 0.58 * edgeGap) + microGrain, 0.06, 1.0);
        accentMask[idx] = clamp(1 - edgeGap, 0, 1); // highlight sintered grain boundaries
      }
    }
  } else if (materialClass === 'composite') {
    // Diagonal woven PET/PP carrier mesh + dispersed stiff nano-Al2O3 ceramic nodules
    const freq = (Math.PI * 2 * 6) / size;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x + y;
        const v = x - y;
        const warp = Math.pow(0.5 + 0.5 * Math.cos(u * freq), 2.0);
        const weft = Math.pow(0.5 + 0.5 * Math.cos(v * freq), 2.0);
        const weave = Math.max(warp, weft) * 0.34 + warp * weft * 0.14;
        const idx = y * size + x;
        height[idx] = clamp(0.46 + weave, 0.25, 0.92);
        accentMask[idx] = clamp((warp * 0.55 + weft * 0.55) * 0.5, 0, 1);
      }
    }
    // Dispersed bright nano-Al2O3 ceramic reinforcement nodules
    const noduleCount = Math.round(48 + eps * 45);
    for (let n = 0; n < noduleCount; n++) {
      const nx = rng() * size;
      const ny = rng() * size;
      const rad = (size / 128) * (1.8 + rng() * 2.4);
      const rCeil = Math.ceil(rad);
      for (let dy = -rCeil; dy <= rCeil; dy++) {
        for (let dx = -rCeil; dx <= rCeil; dx++) {
          const dist = Math.hypot(dx, dy);
          if (dist > rad) continue;
          const px = (Math.floor(nx + dx) + size) % size;
          const py = (Math.floor(ny + dy) + size) % size;
          const falloff = 1 - dist / rad;
          const idx = py * size + px;
          height[idx] = clamp(height[idx] + falloff * 0.36, 0, 1);
          accentMask[idx] = clamp(Math.max(accentMask[idx], falloff * 0.95), 0, 1);
        }
      }
    }
  } else {
    // Polymer: smooth NIPS phase-inversion nodular ripples & polymer chains
    const f1 = (Math.PI * 2 * 4) / size;
    const f2 = (Math.PI * 2 * 9) / size;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const waveA = Math.sin(x * f1 + Math.cos(y * f1) * 1.2) * 0.5 + 0.5;
        const waveB = Math.cos(y * f2 - Math.sin(x * f1) * 1.4) * 0.5 + 0.5;
        const idx = y * size + x;
        height[idx] = clamp(0.62 + waveA * 0.16 + waveB * 0.11, 0.35, 0.94);
        accentMask[idx] = clamp(waveA * 0.6 + waveB * 0.35, 0, 1);
      }
    }
  }

  // Stamp parametric membrane surface pores (strictly driven by porosity, poreDiameterNm, and sigmaP)
  const poreCount = Math.round(clamp(40 + eps * 190, 48, 220));
  const basePoreRad = (size / 128) * (1.5 + dpNorm * 2.8);
  for (let p = 0; p < poreCount; p++) {
    const px0 = rng() * size;
    const py0 = rng() * size;
    const disp = 1 + (rng() - 0.5) * 2 * sigmaP * 1.4;
    const rad = clamp(basePoreRad * disp, 1.1, size * 0.07);
    const rimRad = rad * 1.38;
    const rCeil = Math.ceil(rimRad);
    for (let dy = -rCeil; dy <= rCeil; dy++) {
      for (let dx = -rCeil; dx <= rCeil; dx++) {
        const dist = Math.hypot(dx, dy);
        if (dist > rimRad) continue;
        const px = (Math.floor(px0 + dx) + size) % size;
        const py = (Math.floor(py0 + dy) + size) % size;
        const idx = py * size + px;
        if (dist <= rad) {
          const depth = 1 - (dist / rad) * 0.72;
          poreMask[idx] = Math.max(poreMask[idx], depth);
          height[idx] = clamp(height[idx] * (1 - depth * 0.78), 0.02, 1);
        } else {
          // Subtle raised pore lip rim
          const lip = 1 - (dist - rad) / Math.max(rimRad - rad, 0.01);
          height[idx] = clamp(height[idx] + lip * 0.09, 0, 1);
        }
      }
    }
  }

  let sum = 0;
  for (let i = 0; i < height.length; i++) sum += height[i];
  const mean = sum / height.length;
  let absDev = 0;
  for (let i = 0; i < height.length; i++) absDev += Math.abs(height[i] - mean);
  const meanRaNorm = Number((absDev / height.length).toFixed(4));

  return { size, height, poreMask, accentMask, meanRaNorm };
}

/**
 * Generates high-contrast procedural PBR textures (colorMap in SRGBColorSpace, linear bumpMap, linear roughnessMap)
 * visualizing the selected material class's microstructure (pore density & surface roughness) directly on 3D CAD meshes.
 */
export function createMicrostructureTextureSet(
  genome: MembraneGenome,
  materialClass: MaterialClassId,
  repeat = 2.5
): MicrostructureTextureSet | null {
  if (typeof document === 'undefined') return null;

  const size = 256;
  const hf = buildMicrostructureHeightfield(genome, materialClass, size);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  if (!cCtx || !bCtx || !rCtx) return null;

  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  // Distinct scientific microstructural palettes per material class
  const baseRgb =
    materialClass === 'ceramic'
      ? [235, 214, 186]
      : materialClass === 'composite'
        ? [206, 238, 229]
        : [218, 236, 250];
  const accentRgb =
    materialClass === 'ceramic'
      ? [180, 92, 28] // warm amber sintered grain edges
      : materialClass === 'composite'
        ? [13, 148, 136] // vibrant teal nano-Al2O3 & woven carrier
        : [2, 132, 199]; // technical sky-blue NIPS fibril web
  const poreRgb =
    materialClass === 'ceramic'
      ? [58, 26, 12]
      : materialClass === 'composite'
        ? [9, 64, 56]
        : [12, 48, 86];

  for (let i = 0; i < size * size; i++) {
    const h = hf.height[i];
    const p = hf.poreMask[i];
    const a = hf.accentMask[i];

    // Blend surface relief, material signature accent, and high-contrast pore cavities
    const shade = 0.72 + h * 0.34;
    let r = baseRgb[0] * shade;
    let g = baseRgb[1] * shade;
    let b = baseRgb[2] * shade;

    const accentBlend = materialClass === 'ceramic' ? a * 0.56 : materialClass === 'composite' ? a * 0.48 : a * 0.28;
    r = r * (1 - accentBlend) + accentRgb[0] * accentBlend;
    g = g * (1 - accentBlend) + accentRgb[1] * accentBlend;
    b = b * (1 - accentBlend) + accentRgb[2] * accentBlend;

    if (p > 0.02) {
      const pBlend = clamp(p * 0.92, 0, 0.94);
      r = r * (1 - pBlend) + poreRgb[0] * pBlend;
      g = g * (1 - pBlend) + poreRgb[1] * pBlend;
      b = b * (1 - pBlend) + poreRgb[2] * pBlend;
    }

    const px = i * 4;
    cImg.data[px] = clamp(Math.round(r), 0, 255);
    cImg.data[px + 1] = clamp(Math.round(g), 0, 255);
    cImg.data[px + 2] = clamp(Math.round(b), 0, 255);
    cImg.data[px + 3] = 255;

    const bVal = clamp(Math.round(h * 255), 0, 255);
    bImg.data[px] = bVal;
    bImg.data[px + 1] = bVal;
    bImg.data[px + 2] = bVal;
    bImg.data[px + 3] = 255;

    // Pores and grain valleys are matte (high roughness), intact tops are smoother
    const rBase = materialClass === 'ceramic' ? 0.62 : materialClass === 'composite' ? 0.48 : 0.36;
    const rVal = clamp(Math.round((rBase + p * 0.42 + (1 - h) * 0.26) * 255), 40, 250);
    rImg.data[px] = rVal;
    rImg.data[px + 1] = rVal;
    rImg.data[px + 2] = rVal;
    rImg.data[px + 3] = 255;
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.wrapS = THREE.RepeatWrapping;
  colorMap.wrapT = THREE.RepeatWrapping;
  colorMap.repeat.set(repeat, repeat);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(repeat, repeat);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(repeat, repeat);

  return { colorMap, bumpMap, roughnessMap };
}

/**
 * Enhances an already-built Three.js CAD group with the selected material class's
 * microstructural visual highlight layer (surface roughness relief, pore density markers,
 * and material-specific 3D surface morphology accents) without modifying STL-exportable solids.
 */
export function applyMicrostructureOverlayToCadGroup(
  root: THREE.Group,
  genome: MembraneGenome,
  materialClass: MaterialClassId,
  mode: 'printable' | 'patch' | 'pore',
  options: { cutawayRatio: number; wireframe: boolean; printableFormat?: 'cassette_47mm' | 'cartridge_2510' }
): MicrostructureDescriptor {
  const desc = computeMicrostructureDescriptor(genome, materialClass);
  const repeat = mode === 'printable' ? 1.8 : mode === 'patch' ? 2.6 : 2.2;
  const texSet = createMicrostructureTextureSet(genome, materialClass, repeat);

  // 1. Upgrade PBR material maps on the primary membrane surfaces so microstructural pore density & roughness pop clearly
  const targetNames =
    mode === 'printable'
      ? ['Cassette47_ActiveMembraneCarrierCore', 'Cartridge2510_MembraneSupportFin_', 'Cassette47_UpperFeedRim']
      : mode === 'patch'
        ? ['Selective_Active_Skin', 'Asymmetric_Sponge_SubLayer']
        : ['Pore_Solid_Matrix_Cutaway'];

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const matched = targetNames.some((prefix) => obj.name.startsWith(prefix));
    if (!matched) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!(m instanceof THREE.MeshStandardMaterial)) continue;
      if (texSet) {
        // Dispose any previous procedural bump/roughness maps before replacing to avoid GPU leaks
        m.map?.dispose();
        m.bumpMap?.dispose();
        m.roughnessMap?.dispose();
        m.map = texSet.colorMap;
        m.bumpMap = texSet.bumpMap;
        m.roughnessMap = texSet.roughnessMap;
      }
      if (!m.vertexColors) {
        m.color.setHex(0xffffff);
      }
      m.bumpScale = mode === 'printable' ? desc.bumpScale * 22 : desc.bumpScale * 1.45;
      m.roughness = desc.baseRoughness;
      m.needsUpdate = true;
    }
  });

  // 2. Add dedicated non-STL 3D Microstructure Relief & Pore-Density Accent Layer (`Microstructure_Highlight_Layer`)
  //    Strictly tagged `excludeFromStl = true` so 1:1 printable STL output stays 100% pure!
  const overlayGroup = new THREE.Group();
  overlayGroup.name = 'Microstructure_Highlight_Layer';
  overlayGroup.userData.excludeFromStl = true;
  overlayGroup.userData.materialClass = materialClass;

  const rng = createRng(genome.seed + (materialClass === 'ceramic' ? 911 : materialClass === 'composite' ? 613 : 317));
  const cutaway = clamp(options.cutawayRatio, 0, 0.85);
  const eps = clamp(genome.porosity, 0.15, 0.78);

  if (!options.wireframe) {
    const accentMat = new THREE.MeshStandardMaterial({
      color: desc.accentTintHex,
      roughness: materialClass === 'ceramic' ? 0.72 : materialClass === 'composite' ? 0.34 : 0.42,
      metalness: materialClass === 'composite' ? 0.22 : 0.06,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const poreRingMat = new THREE.MeshStandardMaterial({
      color: desc.poreContrastHex,
      emissive: desc.accentTintHex,
      emissiveIntensity: 0.22,
      roughness: 0.55,
      metalness: 0.08,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    if (mode === 'patch') {
      // Micro-Patch top surface: instanced 3D surface roughness peaks / sintered grain facets / nano-Al2O3 nodules
      const totalHeight = clamp(0.55 + ((genome.thicknessUm - 25) / 155) * 0.9, 0.55, 1.45);
      const topY = 0.05 + totalHeight + 0.02;
      const patchRadius = 1.62;
      const ringCut = cutaway * Math.PI * 0.92;

      const featureCount = Math.round(clamp(70 + eps * 150, 75, 210));
      const featureGeo =
        materialClass === 'ceramic'
          ? new THREE.CylinderGeometry(0.032, 0.044, 0.026, 6) // faceted hexagonal sintered alumina crystal
          : materialClass === 'composite'
            ? new THREE.OctahedronGeometry(0.026, 0) // sharp nano-Al2O3 reinforcement particle
            : new THREE.SphereGeometry(0.024, 8, 6); // smooth polymeric NIPS nodule

      const featInst = new THREE.InstancedMesh(featureGeo, accentMat, featureCount);
      featInst.name = 'Microstructure_SurfaceRoughness_Features';
      featInst.userData.excludeFromStl = true;

      const dummy = new THREE.Object3D();
      const color = new THREE.Color();
      let placed = 0;
      for (let i = 0; i < featureCount * 2 && placed < featureCount; i++) {
        const r = Math.sqrt(rng()) * (patchRadius - 0.08);
        const theta = rng() * Math.PI * 2;
        const normTheta = ((theta + Math.PI * 0.12) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
        if (ringCut > 0.04 && normTheta < ringCut + 0.08) continue;

        const scaleXZ = 0.65 + rng() * 0.95;
        const raFactor = clamp(desc.surfaceRoughnessRaNm / 95, 0.45, 2.0);
        const scaleY = (0.5 + rng() * 0.95) * raFactor;

        dummy.position.set(Math.cos(theta) * r, topY + 0.004, -Math.sin(theta) * r);
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        dummy.scale.set(scaleXZ, scaleY, scaleXZ);
        dummy.updateMatrix();
        featInst.setMatrixAt(placed, dummy.matrix);

        // Subtle natural mineral/polymer tint variation without pushing ochre into harsh red
        color
          .setHex(desc.accentTintHex)
          .offsetHSL((rng() - 0.5) * 0.012, (rng() - 0.5) * 0.08, (rng() - 0.5) * 0.14);
        featInst.setColorAt(placed, color);
        placed++;
      }
      featInst.count = Math.max(placed, 1);
      featInst.instanceMatrix.needsUpdate = true;
      if (featInst.instanceColor) featInst.instanceColor.needsUpdate = true;
      featInst.computeBoundingSphere();
      overlayGroup.add(featInst);

      // Composite woven PET micro-fiber lattice bands hugging the active skin rim
      if (materialClass === 'composite') {
        const latticeSweep = ringCut < 0.04 ? Math.PI * 2 : Math.PI * 2 - ringCut;
        const latticeStart = ringCut < 0.04 ? 0 : -Math.PI * 0.12 + ringCut;
        for (const rFrac of [0.38, 0.66, 0.92]) {
          const ringGeo = new THREE.TorusGeometry(patchRadius * rFrac, 0.011, 8, 44, latticeSweep);
          ringGeo.rotateZ(latticeStart);
          ringGeo.rotateX(-Math.PI / 2);
          const ringMesh = new THREE.Mesh(ringGeo, poreRingMat);
          ringMesh.position.y = topY + 0.008;
          ringMesh.name = `Microstructure_Composite_ReinforceRing_${Math.round(rFrac * 100)}`;
          ringMesh.userData.excludeFromStl = true;
          overlayGroup.add(ringMesh);
        }
      }
    } else if (mode === 'pore') {
      // Single Pore CAD: microstructural roughness & grain markers on the top active-skin collar
      const poreHeight = clamp(1.85 + ((genome.thicknessUm - 25) / 155) * 1.15, 1.85, 3.0);
      const topY = poreHeight + 0.088;
      const outerR = 1.24;
      const innerR = 0.68;
      const cutAngle = cutaway * Math.PI * 1.15;
      const isClosed = cutAngle < 0.04;
      const startTheta = isClosed ? 0 : Math.PI * 0.25 + cutAngle * 0.5;
      const sweepTheta = isClosed ? Math.PI * 2 : Math.PI * 2 - cutAngle;

      const count = Math.round(clamp(55 + eps * 95, 55, 145));
      const featGeo =
        materialClass === 'ceramic'
          ? new THREE.CylinderGeometry(0.028, 0.038, 0.024, 6)
          : materialClass === 'composite'
            ? new THREE.OctahedronGeometry(0.022, 0)
            : new THREE.SphereGeometry(0.02, 8, 6);

      const featInst = new THREE.InstancedMesh(featGeo, accentMat, count);
      featInst.name = 'Microstructure_PoreCollar_Roughness';
      featInst.userData.excludeFromStl = true;

      const dummy = new THREE.Object3D();
      const raFactor = clamp(desc.surfaceRoughnessRaNm / 90, 0.5, 1.9);
      for (let i = 0; i < count; i++) {
        const theta = startTheta + rng() * sweepTheta;
        const r = innerR + Math.sqrt(rng()) * (outerR - innerR);
        dummy.position.set(Math.cos(theta) * r, topY, Math.sin(theta) * r);
        dummy.rotation.set(0, rng() * Math.PI, 0);
        dummy.scale.set(0.75 + rng() * 0.7, (0.55 + rng() * 0.85) * raFactor, 0.75 + rng() * 0.7);
        dummy.updateMatrix();
        featInst.setMatrixAt(i, dummy.matrix);
      }
      featInst.instanceMatrix.needsUpdate = true;
      featInst.computeBoundingSphere();
      overlayGroup.add(featInst);
    } else {
      // Printable 1:1 Cartridge / Cassette (note: root is in mm coordinates & uniformly scaled via root.scale)
      const isCassette = (options.printableFormat ?? 'cassette_47mm') === 'cassette_47mm';
      if (isCassette) {
        // Highlight ring & micro-roughness density markers directly on the Ø41 mm active membrane disk top
        const plateH = clamp(3.6 + (genome.thicknessUm / 180) * 2.2, 3.8, 5.6);
        const topPlateY = 3.4 + plateH + 0.12;
        const cutRad = clamp(cutaway, 0, 0.7) * Math.PI * 0.9;
        const sweep = cutRad < 0.02 ? Math.PI * 2 : Math.PI * 2 - cutRad;

        const collarGeo = new THREE.TorusGeometry(20.1, 0.36, 10, 56, sweep);
        collarGeo.rotateX(Math.PI / 2);
        if (cutRad >= 0.02) collarGeo.rotateY(-cutRad * 0.5);
        const collarMesh = new THREE.Mesh(collarGeo, poreRingMat);
        collarMesh.position.y = topPlateY + 0.15;
        collarMesh.name = 'Microstructure_Cassette_DensityBand';
        collarMesh.userData.excludeFromStl = true;
        overlayGroup.add(collarMesh);

        const count = Math.round(clamp(68 + eps * 120, 72, 180));
        const featGeo =
          materialClass === 'ceramic'
            ? new THREE.CylinderGeometry(0.26, 0.34, 0.22, 6)
            : materialClass === 'composite'
              ? new THREE.OctahedronGeometry(0.24, 0)
              : new THREE.SphereGeometry(0.22, 8, 6);
        const featInst = new THREE.InstancedMesh(featGeo, accentMat, count);
        featInst.name = 'Microstructure_Cassette_SurfaceRelief';
        featInst.userData.excludeFromStl = true;

        // Place micro-relief grains cleanly along the solid inter-channel webs (avoiding open circular holes!)
        const channelPitchMm = clamp(4.8 - eps * 2.4, 2.8, 4.4);
        const channelWallMm = clamp(1.25 - (eps - 0.3) * 0.65, 0.85, 1.45);
        const holeTopR = clamp((channelPitchMm - channelWallMm) * 0.48, 0.65, 1.6);
        const rowDy = channelPitchMm * Math.sin(Math.PI / 3);
        const dummy = new THREE.Object3D();
        const raScale = clamp(desc.surfaceRoughnessRaNm / 95, 0.5, 1.65);
        let placed = 0;
        for (let i = 0; i < count * 5 && placed < count; i++) {
          const r = 1.8 + Math.sqrt(rng()) * 17.8;
          const ang = rng() * Math.PI * 2;
          if (cutRad >= 0.02 && Math.abs(Math.atan2(Math.sin(ang), Math.cos(ang))) < cutRad * 0.58) continue;
          const x = Math.cos(ang) * r;
          const z = Math.sin(ang) * r;
          // Reject points falling inside any hexagonal macro-channel hole
          const approxRow = Math.round(z / rowDy);
          const xOff = (Math.abs(approxRow) % 2) * (channelPitchMm * 0.5);
          const approxCol = Math.round((x - xOff) / channelPitchMm);
          const hx = approxCol * channelPitchMm + xOff;
          const hz = approxRow * rowDy;
          if (Math.hypot(x - hx, z - hz) < holeTopR + 0.22) continue;

          dummy.position.set(x, topPlateY + 0.04, z);
          dummy.rotation.set(0, rng() * Math.PI, 0);
          dummy.scale.set(0.75 + rng() * 0.55, (0.6 + rng() * 0.7) * raScale, 0.75 + rng() * 0.55);
          dummy.updateMatrix();
          featInst.setMatrixAt(placed, dummy.matrix);
          placed++;
        }
        featInst.count = Math.max(placed, 1);
        featInst.instanceMatrix.needsUpdate = true;
        featInst.computeBoundingSphere();
        overlayGroup.add(featInst);
      } else {
        // 2510 Industrial Cartridge (Ø61 × 254 mm): translucent microstructure highlight sleeve + axial density rings
        const cutRad = clamp(cutaway, 0, 0.7) * Math.PI * 0.9;
        const sweep = cutRad < 0.02 ? Math.PI * 2 : Math.PI * 2 - cutRad;
        const sleeveGeo = new THREE.CylinderGeometry(
          28.6,
          28.6,
          228,
          48,
          1,
          true,
          cutRad < 0.02 ? 0 : cutRad * 0.5,
          sweep
        );
        const sleeveMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: texSet?.colorMap ?? null,
          bumpMap: texSet?.bumpMap ?? null,
          bumpScale: desc.bumpScale * 24,
          roughnessMap: texSet?.roughnessMap ?? null,
          roughness: desc.baseRoughness,
          transparent: true,
          opacity: 0.62,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const sleeve = new THREE.Mesh(sleeveGeo, sleeveMat);
        sleeve.position.y = 127;
        sleeve.name = 'Microstructure_Cartridge2510_SkinOverlay';
        sleeve.userData.excludeFromStl = true;
        overlayGroup.add(sleeve);

        // Accent rings signaling surface roughness bands along cartridge height
        for (const yBand of [52, 127, 202]) {
          const bandGeo = new THREE.TorusGeometry(28.9, 0.55, 10, 48, sweep);
          bandGeo.rotateX(Math.PI / 2);
          if (cutRad >= 0.02) bandGeo.rotateY(-cutRad * 0.5);
          const band = new THREE.Mesh(bandGeo, poreRingMat);
          band.position.y = yBand;
          band.name = `Microstructure_Cartridge2510_Band_${yBand}`;
          band.userData.excludeFromStl = true;
          overlayGroup.add(band);
        }
      }
    }
  }

  root.add(overlayGroup);
  return desc;
}
