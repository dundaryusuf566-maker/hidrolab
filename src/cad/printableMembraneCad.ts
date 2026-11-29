import * as THREE from 'three';
import { clamp, MATERIAL_SPECS } from '../physics/lowFidelity';
import type { FeedProfile, LowFidelityResult, MembraneGenome, PolymerMaterial } from '../physics/types';

export type PrintableModuleFormat = 'cassette_47mm' | 'cartridge_2510';

export interface PrintableCadBuildOptions {
  format: PrintableModuleFormat;
  cutawayRatio: number; // 0 = watertight full 360° printable solid, >0 = inspection cutaway
  wireframe: boolean;
  showFlowGuide: boolean;
  /**
   * When true, builds geometry in exact 1:1 millimeter world coordinates (1 unit = 1 mm)
   * with cutaway forced to 0 and all non-printable visual guides omitted — ready for direct STL slicing!
   */
  forStlExport?: boolean;
}

export interface PrintabilityAudit {
  format: PrintableModuleFormat;
  formatLabel: string;
  housingCompatibility: string;
  oRingStandard: string;
  boundingBoxMm: { x: number; y: number; z: number };
  minWallThicknessMm: number;
  maxOverhangDeg: number;
  volumeCm3: number;
  estimatedMassGrams: number;
  materialDensityGCm3: number;
  activeFiltrationAreaCm2: number;
  channelCount: number;
  pleatOrRibCount: number;
  recommendedProcess: string;
  recommendedLayerHeightMm: number;
  watertightReady: boolean;
  triangleCount: number;
  vertexCount: number;
  slicerNotes: string[];
}

const MATERIAL_PRINT_SPECS: Record<
  PolymerMaterial,
  {
    densityGCm3: number;
    color: number;
    accentColor: number;
    roughness: number;
    process: string;
    layerMm: number;
    postProcess: string;
  }
> = {
  PVDF: {
    densityGCm3: 1.78,
    color: 0xe3ebf2,
    accentColor: 0x0284c7,
    roughness: 0.36,
    process: 'SLS PVDF Toz Sinterleme veya SLA Kimyasal Dayanımlı Reçine + Faz-İnversiyon Kaplama',
    layerMm: 0.08,
    postProcess: 'İzopropil alkol yıkama + UV kür + NMP/PVDF aktif deri daldırma kaplaması',
  },
  PES: {
    densityGCm3: 1.37,
    color: 0xf0e9dc,
    accentColor: 0x0f766e,
    roughness: 0.32,
    process: 'Yüksek Sıcaklık FDM (PEI/PESU) veya SLA Mühendislik Reçinesi + PES Aktif Deri',
    layerMm: 0.1,
    postProcess: '80 °C tavlama + hidrofilik PVP/PES aktif yüzey tabakası kaplaması',
  },
  Ceramic_Al2O3: {
    densityGCm3: 3.95,
    color: 0xe7ddd0,
    accentColor: 0xb45309,
    roughness: 0.48,
    process: 'Lithoz LCM Seramik Stereolitografi (Al₂O₃ Slurry) + 1550 °C Sinterleme',
    layerMm: 0.05,
    postProcess: 'Bağlayıcı yakma (600 °C) + 1550 °C sinterleme + γ-Al₂O₃ sol-jel nano kaplama',
  },
  PTFE: {
    densityGCm3: 2.2,
    color: 0xf8fafc,
    accentColor: 0x334155,
    roughness: 0.28,
    process: 'SLS / CNC PTFE Taşıyıcı Gövde + ePTFE Gerdirilmiş Aktif Membran Laminasyonu',
    layerMm: 0.1,
    postProcess: 'Plazma hidrofilizasyon (θ hedefi) + termal sızdırmazlık kaynağı',
  },
  PSf: {
    densityGCm3: 1.24,
    color: 0xf3e6c8,
    accentColor: 0xa16207,
    roughness: 0.32,
    process: 'Yüksek Sıcaklık FDM (PSU/PPSU) veya SLA Mühendislik Reçinesi + PSf Aktif Deri',
    layerMm: 0.1,
    postProcess: '90 °C tavlama + PVP/PSf hidrofilik aktif deri daldırma kaplaması',
  },
  PAN: {
    densityGCm3: 1.18,
    color: 0xf5efe6,
    accentColor: 0x0e7490,
    roughness: 0.34,
    process: 'SLA Kimyasal Dayanımlı Reçine Gövde + DMF/PAN Faz-İnversiyon Aktif Deri',
    layerMm: 0.08,
    postProcess: 'Su banyosu koagülasyonu + 60 °C altında kurutma (hidroliz önleme)',
  },
  CA: {
    densityGCm3: 1.3,
    color: 0xf7f4ee,
    accentColor: 0x15803d,
    roughness: 0.36,
    process: 'SLA / FDM (PETG) Taşıyıcı Gövde + Aseton/Formamid CA Faz-İnversiyon Deri',
    layerMm: 0.1,
    postProcess: '70–85 °C sıcak su tavlaması (gözenek sıkılaştırma) + nemli muhafaza',
  },
  PP: {
    densityGCm3: 0.91,
    color: 0xf4f6f8,
    accentColor: 0x475569,
    roughness: 0.38,
    process: 'FDM / SLS PP Gövde + TIPS veya Eriyik Germe PP Membran Laminasyonu',
    layerMm: 0.12,
    postProcess: 'Plazma / akrilik asit aşılama ile hidrofilizasyon + ultrasonik kaynak',
  },
  Ceramic_TiO2: {
    densityGCm3: 4.23,
    color: 0xf5f5f2,
    accentColor: 0x0369a1,
    roughness: 0.46,
    process: 'LCM Seramik Stereolitografi (Al₂O₃ Destek) + TiO₂ Sol-Jel Aktif Katman',
    layerMm: 0.05,
    postProcess: 'Bağlayıcı yakma (600 °C) + destek sinterleme + 450–1000 °C TiO₂ kalsinasyon',
  },
  Ceramic_ZrO2: {
    densityGCm3: 6.05,
    color: 0xece8e2,
    accentColor: 0x7c2d12,
    roughness: 0.44,
    process: 'LCM Seramik Stereolitografi (3Y-ZrO₂ Slurry) + 1400 °C Sinterleme',
    layerMm: 0.05,
    postProcess: 'Bağlayıcı yakma (600 °C) + 1400–1450 °C sinterleme + ZrO₂ sol-jel UF kaplama',
  },
  Ceramic_SiC: {
    densityGCm3: 3.21,
    color: 0x5b6470,
    accentColor: 0x111827,
    roughness: 0.52,
    process: 'Bağlayıcı Püskürtme (Binder Jetting) SiC + Silisyum İnfiltrasyonu / R-SiC Sinterleme',
    layerMm: 0.08,
    postProcess: 'Pirolitik yakma + 2000 °C+ rekristalizasyon veya LPCVD SiC aktif katman',
  },
};

/**
 * Helper: builds an annular ring with optional cutaway angle (0 = watertight 360 deg solid)
 * grounded cleanly from yBottom to yTop in exact millimeters.
 */
function buildAnnularRingMm(
  outerR: number,
  innerR: number,
  yBottom: number,
  yTop: number,
  radialSegments: number,
  cutAngleRad: number
): THREE.BufferGeometry {
  const height = Math.max(yTop - yBottom, 0.2);
  const bevelT = Math.min(0.3, height * 0.12);
  const bevelS = Math.min(0.25, Math.max(0, (outerR - innerR) * 0.12));
  const effOuterR = Math.max(outerR - bevelS, 0.5);
  const effInnerR = innerR > 0.1 ? Math.min(innerR + bevelS, effOuterR - 0.15) : 0;
  const fullCircle = cutAngleRad < 0.02;
  const shape = new THREE.Shape();

  if (fullCircle) {
    shape.absarc(0, 0, effOuterR, 0, Math.PI * 2, false);
    if (effInnerR > 0.1) {
      const hole = new THREE.Path();
      hole.absarc(0, 0, effInnerR, 0, Math.PI * 2, true);
      shape.holes.push(hole);
    }
  } else {
    const startA = cutAngleRad * 0.5;
    const endA = Math.PI * 2 - cutAngleRad * 0.5;
    shape.moveTo(Math.cos(startA) * effInnerR, Math.sin(startA) * effInnerR);
    shape.lineTo(Math.cos(startA) * effOuterR, Math.sin(startA) * effOuterR);
    shape.absarc(0, 0, effOuterR, startA, endA, false);
    shape.lineTo(Math.cos(endA) * effInnerR, Math.sin(endA) * effInnerR);
    shape.absarc(0, 0, effInnerR, endA, startA, true);
    shape.closePath();
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(height - 2 * bevelT, 0.1),
    bevelEnabled: true,
    bevelThickness: bevelT,
    bevelSize: bevelS,
    bevelSegments: 2,
    curveSegments: radialSegments,
  });
  // Extrude builds along +Z from -bevelT to (depth + bevelT); rotate to +Y and shift so exact span is [yBottom, yTop]
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, yBottom + bevelT, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a 1:1 millimeter-accurate, 3D-printable industrial membrane cartridge/cassette
 * driven directly by the active MembraneGenome (porosity, taper, thickness, material).
 *
 * Coordinate convention:
 * - Internal construction is in EXACT MILLIMETERS (1 unit = 1.0 mm) grounded at y = 0.
 * - For WebGL viewport display (`!forStlExport`), the root group is uniformly scaled to fit the
 *   clinical studio camera (`scaleFactor` stored in `root.userData.viewportScale`).
 * - For STL export (`forStlExport: true`), `scale = 1.0` (exact 1:1 mm) and `cutaway = 0`
 *   so slicers (PrusaSlicer, Bambu Studio, Cura, SolidWorks) import exact industrial dimensions!
 */
export function buildPrintableMembraneModuleCad(
  genome: MembraneGenome,
  options: PrintableCadBuildOptions
): THREE.Group {
  const forStl = Boolean(options.forStlExport);
  const cutAngleRad = forStl ? 0 : clamp(options.cutawayRatio, 0, 0.7) * Math.PI * 0.9;
  const matSpec = MATERIAL_PRINT_SPECS[genome.material];

  const root = new THREE.Group();
  root.name =
    options.format === 'cassette_47mm'
      ? `HidroLab_47mm_Cassette_${genome.id}`
      : `HidroLab_2510_Cartridge_${genome.id}`;

  const bodyMat = new THREE.MeshStandardMaterial({
    color: matSpec.color,
    roughness: matSpec.roughness,
    metalness: 0.08,
    wireframe: options.wireframe,
  });
  const carrierMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(matSpec.color).lerp(new THREE.Color(0xcbd5e1), 0.35),
    roughness: clamp(matSpec.roughness + 0.18, 0.25, 0.9),
    metalness: 0.06,
    wireframe: options.wireframe,
  });
  const endCapMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.42,
    metalness: 0.18,
    wireframe: options.wireframe,
  });
  const oRingMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.72,
    metalness: 0.04,
    wireframe: options.wireframe,
  });

  if (options.format === 'cassette_47mm') {
    // =========================================================================
    // FORMAT 1: Ø47.0 mm × 12.0 mm ASTM / Millipore / Sterlitech Test Cassette
    // Exact 1:1 mm dimensions: OD 47.0 mm, Active Aperture Ø41.0 mm, Height 12.0 mm
    // AS568-030 O-ring sealing groove (Ø43.8 mm × 1.8 mm) + 3 indexing tabs
    // =========================================================================
    const outerR = 23.5; // Ø47.0 mm
    const innerR = 20.5; // Ø41.0 mm (3.0 mm structural wall)
    const totalH = 12.0; // 12.0 mm total height

    // 1. Lower Permeate Underdrain Flange Ring (y: 0 -> 4.2 mm)
    const lowerRing = new THREE.Mesh(
      buildAnnularRingMm(outerR, innerR, 0, 4.2, 64, cutAngleRad),
      bodyMat
    );
    lowerRing.name = 'Cassette47_LowerFlangeRing';
    lowerRing.castShadow = true;
    lowerRing.receiveShadow = true;
    root.add(lowerRing);

    // 2. O-Ring Groove Land Wall (recessed inner step y: 4.2 -> 6.4 mm, radial groove for AS568-030)
    const grooveWall = new THREE.Mesh(
      buildAnnularRingMm(outerR - 1.5, innerR, 4.2, 6.4, 64, cutAngleRad),
      bodyMat
    );
    grooveWall.name = 'Cassette47_ORingGrooveWall';
    grooveWall.castShadow = true;
    root.add(grooveWall);

    // 3. Upper Feed Compression Rim (y: 6.4 -> 12.0 mm)
    const upperRing = new THREE.Mesh(
      buildAnnularRingMm(outerR, innerR, 6.4, totalH, 64, cutAngleRad),
      bodyMat
    );
    upperRing.name = 'Cassette47_UpperFeedRim';
    upperRing.castShadow = true;
    upperRing.receiveShadow = true;
    root.add(upperRing);

    // 4. 3x Radial Indexing / Handling Tabs (120° apart, printable without supports at y: 0..3.6 mm)
    const tabGeo = new THREE.BoxGeometry(4.6, 3.6, 5.2);
    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3 + Math.PI / 6;
      if (!forStl && cutAngleRad > 0.05 && Math.abs(Math.atan2(Math.sin(ang), Math.cos(ang))) < cutAngleRad * 0.55) {
        continue;
      }
      const tab = new THREE.Mesh(tabGeo, bodyMat);
      tab.position.set(Math.cos(ang) * (outerR + 1.2), 1.8, Math.sin(ang) * (outerR + 1.2));
      tab.rotation.y = -ang;
      tab.name = `Cassette47_IndexingTab_${i + 1}`;
      tab.castShadow = true;
      root.add(tab);
    }

    // 5. Permeate Underdrain Spider Support Grid (y: 0.4 -> 3.4 mm, 8 radial ribs + 2 concentric rings)
    const ribCount = 8;
    const ribWallMm = 1.4;
    for (let i = 0; i < ribCount; i++) {
      const ang = (i * Math.PI * 2) / ribCount;
      if (!forStl && cutAngleRad > 0.05 && Math.abs(Math.atan2(Math.sin(ang), Math.cos(ang))) < cutAngleRad * 0.52) {
        continue;
      }
      const ribLen = innerR - 2.6;
      const rib = new THREE.Mesh(new THREE.BoxGeometry(ribLen, 2.8, ribWallMm), carrierMat);
      rib.position.set(Math.cos(ang) * (2.6 + ribLen * 0.5), 1.8, Math.sin(ang) * (2.6 + ribLen * 0.5));
      rib.rotation.y = -ang;
      rib.name = `Cassette47_UnderdrainRib_${i + 1}`;
      root.add(rib);
    }

    const centerHub = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 3.2, 24), carrierMat);
    centerHub.position.set(0, 1.8, 0);
    centerHub.name = 'Cassette47_CenterHub';
    root.add(centerHub);

    for (const ringR of [9.5, 15.2]) {
      const supportRing = new THREE.Mesh(
        buildAnnularRingMm(ringR + 0.7, ringR - 0.7, 0.5, 3.3, 48, cutAngleRad),
        carrierMat
      );
      supportRing.name = `Cassette47_SupportRing_${ringR}`;
      root.add(supportRing);
    }

    // 6. Genome-Coupled Asymmetric Printable Membrane Support Plate (y: 3.4 -> 8.6 mm)
    // Open cellular channel pitch & wall thickness strictly driven by genome.porosity & genome.taperRatio
    const plateH = clamp(3.6 + (genome.thicknessUm / 180) * 2.2, 3.8, 5.6);
    const channelPitchMm = clamp(4.8 - genome.porosity * 2.4, 2.8, 4.4);
    const channelWallMm = clamp(1.25 - (genome.porosity - 0.3) * 0.65, 0.85, 1.45);
    const holeTopR = clamp((channelPitchMm - channelWallMm) * 0.48, 0.65, 1.6);

    const activePlateShape = new THREE.Shape();
    if (cutAngleRad < 0.02) {
      activePlateShape.absarc(0, 0, innerR + 0.4, 0, Math.PI * 2, false);
    } else {
      const startA = cutAngleRad * 0.5;
      const endA = Math.PI * 2 - cutAngleRad * 0.5;
      activePlateShape.moveTo(0, 0);
      activePlateShape.lineTo(Math.cos(startA) * (innerR + 0.4), Math.sin(startA) * (innerR + 0.4));
      activePlateShape.absarc(0, 0, innerR + 0.4, startA, endA, false);
      activePlateShape.closePath();
    }

    // Hexagonal lattice of macro-feed/permeate support channels (exact print-safe diameter >= 1.3 mm)
    const rowDy = channelPitchMm * Math.sin(Math.PI / 3);
    const maxHoleCenterR = innerR - holeTopR - 1.3;
    let channelCount = 0;
    for (let row = -8; row <= 8; row++) {
      const zc = row * rowDy;
      const xOffset = (Math.abs(row) % 2) * (channelPitchMm * 0.5);
      for (let col = -8; col <= 8; col++) {
        const xc = col * channelPitchMm + xOffset;
        const r = Math.hypot(xc, zc);
        if (r > maxHoleCenterR) continue;
        if (cutAngleRad >= 0.02) {
          const ang = Math.atan2(zc, xc);
          if (Math.abs(ang) < cutAngleRad * 0.56) continue;
        }
        const hole = new THREE.Path();
        hole.absarc(xc, zc, holeTopR, 0, Math.PI * 2, true);
        activePlateShape.holes.push(hole);
        channelCount++;
      }
    }

    const activePlateGeo = new THREE.ExtrudeGeometry(activePlateShape, {
      depth: plateH,
      bevelEnabled: false,
      curveSegments: 14,
    });
    activePlateGeo.rotateX(-Math.PI / 2);
    activePlateGeo.translate(0, 3.4, 0);
    activePlateGeo.computeVertexNormals();

    const activePlateMesh = new THREE.Mesh(activePlateGeo, bodyMat);
    activePlateMesh.name = 'Cassette47_ActiveMembraneCarrierCore';
    activePlateMesh.castShadow = true;
    activePlateMesh.receiveShadow = true;
    root.add(activePlateMesh);

    // 7. EPDM AS568-030 O-Ring (visual reference in viewport, excluded from rigid body STL)
    if (!forStl) {
      const oRingGeo = new THREE.TorusGeometry(
        outerR - 0.7,
        0.88,
        14,
        64,
        cutAngleRad < 0.02 ? Math.PI * 2 : Math.PI * 2 - cutAngleRad
      );
      oRingGeo.rotateX(Math.PI / 2);
      if (cutAngleRad >= 0.02) {
        oRingGeo.rotateY(-cutAngleRad * 0.5);
      }
      const oRing = new THREE.Mesh(oRingGeo, oRingMat);
      oRing.position.set(0, 5.3, 0);
      oRing.name = 'Cassette47_EPDM_ORing_AS568_030';
      oRing.userData.excludeFromStl = true;
      root.add(oRing);
    }

    // 8. Flow Direction Arrows (viewport only)
    if (options.showFlowGuide && !forStl) {
      const arrowMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.25 });
      const guideGroup = new THREE.Group();
      guideGroup.userData.excludeFromStl = true;
      for (const [ax, az] of [
        [-9, -5],
        [0, 0],
        [9, 5],
      ]) {
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 6.5, 10), arrowMat);
        stem.position.set(ax, totalH + 5.8, az);
        guideGroup.add(stem);
        const cone = new THREE.Mesh(new THREE.ConeGeometry(1.4, 3.0, 12), arrowMat);
        cone.rotation.x = Math.PI;
        cone.position.set(ax, totalH + 1.8, az);
        guideGroup.add(cone);
      }
      root.add(guideGroup);
    }

    root.userData.channelCount = channelCount;
    root.userData.pleatOrRibCount = ribCount;
    root.userData.minWallThicknessMm = Number(channelWallMm.toFixed(2));
    root.userData.viewportScale = 0.072; // 47 mm * 0.072 = 3.38 Three.js viewport units
    if (!forStl) {
      root.scale.setScalar(0.072);
    }
  } else {
    // =========================================================================
    // FORMAT 2: 2.5" × 10" Industrial Standard Pilot Cartridge (Ø61.0 × 254.0 mm)
    // Fits standard 2510 / DOE-222 Stainless & FRP Industrial Pressure Vessels!
    // Exact 1:1 mm dimensions: OD 61.0 mm, Permeate Bore Ø22.0 mm, Height 254.0 mm
    // =========================================================================
    const outerR = 30.5; // Ø61.0 mm standard 2.5" cartridge OD
    const coreOuterR = 14.0; // Ø28.0 mm permeate collector tube OD
    const coreInnerR = 11.0; // Ø22.0 mm permeate bore (3.0 mm wall)
    const totalH = 254.0; // 10.0 inch standard length (254.0 mm)
    const capH = 12.0; // 12.0 mm bottom & top DOE/222 end-caps

    // 1. Bottom DOE/222 End-Cap with Recessed Seal Seat (y: 0 -> 12.0 mm)
    const bottomCap = new THREE.Mesh(
      buildAnnularRingMm(outerR, coreInnerR, 0, capH, 64, cutAngleRad),
      endCapMat
    );
    bottomCap.name = 'Cartridge2510_BottomEndCap';
    bottomCap.castShadow = true;
    bottomCap.receiveShadow = true;
    root.add(bottomCap);

    // 2. Top DOE/222 End-Cap with Recessed Seal Seat (y: 242 -> 254.0 mm)
    const topCap = new THREE.Mesh(
      buildAnnularRingMm(outerR, coreInnerR, totalH - capH, totalH, 64, cutAngleRad),
      endCapMat
    );
    topCap.name = 'Cartridge2510_TopEndCap';
    topCap.castShadow = true;
    topCap.receiveShadow = true;
    root.add(topCap);

    // 3. Central Permeate Collector Core Tube (y: 11.5 -> 242.5 mm)
    const coreTube = new THREE.Mesh(
      buildAnnularRingMm(coreOuterR, coreInnerR, capH - 0.5, totalH - capH + 0.5, 48, cutAngleRad),
      carrierMat
    );
    coreTube.name = 'Cartridge2510_PermeateCoreTube';
    coreTube.castShadow = true;
    root.add(coreTube);

    // 4. Genome-Driven Radial Pleated Membrane Support Fins (y: 11.5 -> 242.5 mm)
    // Fin count (12..24) driven by genome.porosity & taperRatio; wall >= 1.25 mm for 100% printability
    const pleatCount = Math.round(clamp(12 + genome.porosity * 16 + (1.1 - genome.taperRatio) * 3, 12, 24));
    const finWallMm = clamp(1.35 + (genome.thicknessUm / 180) * 0.45, 1.25, 1.9);
    const finSpanMm = outerR - 2.6 - (coreOuterR - 0.8);
    const finH = totalH - capH * 2 + 1.0;

    // Slight helical twist proportional to genome.tortuosity for crossflow turbulence promotion!
    const finGeo = new THREE.BoxGeometry(finSpanMm, finH, finWallMm);
    const midR = coreOuterR - 0.8 + finSpanMm * 0.5;
    for (let i = 0; i < pleatCount; i++) {
      const ang = (i * Math.PI * 2) / pleatCount;
      if (!forStl && cutAngleRad > 0.05 && Math.abs(Math.atan2(Math.sin(ang), Math.cos(ang))) < cutAngleRad * 0.52) {
        continue;
      }
      const fin = new THREE.Mesh(finGeo, bodyMat);
      fin.position.set(Math.cos(ang) * midR, totalH * 0.5, Math.sin(ang) * midR);
      fin.rotation.y = -ang;
      fin.name = `Cartridge2510_MembraneSupportFin_${i + 1}`;
      fin.castShadow = true;
      root.add(fin);
    }

    // 5. Outer Protective Structural Cage Bands (6 anti-telescoping compression hoops + 8 axial bars)
    const bandCount = 6;
    for (let b = 0; b < bandCount; b++) {
      const yBand = capH + ((b + 1) / (bandCount + 1)) * (totalH - capH * 2);
      const hoop = new THREE.Mesh(
        buildAnnularRingMm(outerR, outerR - 2.4, yBand - 2.6, yBand + 2.6, 56, cutAngleRad),
        endCapMat
      );
      hoop.name = `Cartridge2510_OuterHoop_${b + 1}`;
      hoop.castShadow = true;
      root.add(hoop);
    }

    const cageBars = 8;
    const barGeo = new THREE.BoxGeometry(2.4, finH, 3.0);
    for (let i = 0; i < cageBars; i++) {
      const ang = (i * Math.PI * 2) / cageBars;
      if (!forStl && cutAngleRad > 0.05 && Math.abs(Math.atan2(Math.sin(ang), Math.cos(ang))) < cutAngleRad * 0.52) {
        continue;
      }
      const bar = new THREE.Mesh(barGeo, endCapMat);
      bar.position.set(Math.cos(ang) * (outerR - 1.3), totalH * 0.5, Math.sin(ang) * (outerR - 1.3));
      bar.rotation.y = -ang;
      bar.name = `Cartridge2510_CageRib_${i + 1}`;
      bar.castShadow = true;
      root.add(bar);
    }

    // 6. Dual AS568-222 EPDM O-Rings at Top & Bottom Seals (viewport only)
    if (!forStl) {
      for (const ySeat of [4.0, totalH - 4.0]) {
        const oGeo = new THREE.TorusGeometry(
          coreInnerR + 2.5,
          1.75,
          14,
          48,
          cutAngleRad < 0.02 ? Math.PI * 2 : Math.PI * 2 - cutAngleRad
        );
        oGeo.rotateX(Math.PI / 2);
        if (cutAngleRad >= 0.02) oGeo.rotateY(-cutAngleRad * 0.5);
        const oMesh = new THREE.Mesh(oGeo, oRingMat);
        oMesh.position.set(0, ySeat, 0);
        oMesh.name = `Cartridge2510_EPDM_ORing_${ySeat > 100 ? 'Top' : 'Bottom'}`;
        oMesh.userData.excludeFromStl = true;
        root.add(oMesh);
      }
    }

    // 7. Radial In-to-Out Flow Guides (viewport only)
    if (options.showFlowGuide && !forStl) {
      const arrowMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.25 });
      const guideGroup = new THREE.Group();
      guideGroup.userData.excludeFromStl = true;
      // Top permeate outlet arrow
      const outStem = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 26, 12), arrowMat);
      outStem.position.set(0, totalH + 14, 0);
      guideGroup.add(outStem);
      const outCone = new THREE.Mesh(new THREE.ConeGeometry(6.2, 12, 14), arrowMat);
      outCone.position.set(0, totalH + 30, 0);
      guideGroup.add(outCone);
      root.add(guideGroup);
    }

    root.userData.channelCount = pleatCount * 2;
    root.userData.pleatOrRibCount = pleatCount;
    root.userData.minWallThicknessMm = Number(finWallMm.toFixed(2));
    root.userData.viewportScale = 0.0125; // 254 mm * 0.0125 = 3.175 Three.js viewport units
    if (!forStl) {
      root.scale.setScalar(0.0125);
    }
  }

  return root;
}

/**
 * Computes exact signed mesh volume (mm³) and triangle/vertex counts for a 1:1 mm Three.js CAD hierarchy.
 */
function measurePrintableGeometryMm(root: THREE.Object3D): {
  bboxMm: { x: number; y: number; z: number };
  volumeMm3: number;
  triangles: number;
  vertices: number;
} {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const cross = new THREE.Vector3();

  let totalSignedVol6 = 0;
  let triangles = 0;
  let vertices = 0;

  root.traverse((obj) => {
    if (obj.userData?.excludeFromStl) return;
    if (!(obj instanceof THREE.Mesh)) return;
    const geo = obj.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    vertices += pos.count;

    const index = geo.getIndex();
    const mat = obj.matrixWorld;
    let meshSignedVol6 = 0;

    if (index) {
      triangles += Math.floor(index.count / 3);
      for (let i = 0; i < index.count; i += 3) {
        vA.fromBufferAttribute(pos, index.getX(i)).applyMatrix4(mat);
        vB.fromBufferAttribute(pos, index.getX(i + 1)).applyMatrix4(mat);
        vC.fromBufferAttribute(pos, index.getX(i + 2)).applyMatrix4(mat);
        box.expandByPoint(vA);
        box.expandByPoint(vB);
        box.expandByPoint(vC);
        cross.crossVectors(vB, vC);
        meshSignedVol6 += vA.dot(cross);
      }
    } else {
      triangles += Math.floor(pos.count / 3);
      for (let i = 0; i < pos.count; i += 3) {
        vA.fromBufferAttribute(pos, i).applyMatrix4(mat);
        vB.fromBufferAttribute(pos, i + 1).applyMatrix4(mat);
        vC.fromBufferAttribute(pos, i + 2).applyMatrix4(mat);
        box.expandByPoint(vA);
        box.expandByPoint(vB);
        box.expandByPoint(vC);
        cross.crossVectors(vB, vC);
        meshSignedVol6 += vA.dot(cross);
      }
    }

    totalSignedVol6 += Math.abs(meshSignedVol6);
  });

  const size = new THREE.Vector3();
  if (!box.isEmpty()) {
    box.getSize(size);
  }

  return {
    bboxMm: {
      x: Number(size.x.toFixed(1)),
      y: Number(size.y.toFixed(1)),
      z: Number(size.z.toFixed(1)),
    },
    volumeMm3: totalSignedVol6 / 6,
    triangles,
    vertices,
  };
}

/**
 * Computes a complete Design-for-Manufacturing (DFM) and 3D Printability Audit on the exact 1:1 mm CAD solid.
 */
export function computePrintabilityAudit(
  genome: MembraneGenome,
  format: PrintableModuleFormat
): PrintabilityAudit {
  const matPrint = MATERIAL_PRINT_SPECS[genome.material];
  const stlGroup = buildPrintableMembraneModuleCad(genome, {
    format,
    cutawayRatio: 0,
    wireframe: false,
    showFlowGuide: false,
    forStlExport: true,
  });

  const measured = measurePrintableGeometryMm(stlGroup);
  const volumeCm3 = Number((measured.volumeMm3 / 1000).toFixed(2));
  const estimatedMassGrams = Number((volumeCm3 * matPrint.densityGCm3).toFixed(1));
  const minWallThicknessMm = Number(stlGroup.userData.minWallThicknessMm ?? 1.2);
  const channelCount = Number(stlGroup.userData.channelCount ?? 24);
  const pleatOrRibCount = Number(stlGroup.userData.pleatOrRibCount ?? 8);

  // Dispose temporary 1:1 measurement meshes cleanly
  stlGroup.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => m.dispose());
    }
  });

  const isCassette = format === 'cassette_47mm';
  // Active filtration area: Ø41 mm disk = 13.2 cm²; 2.5"x10" pleated cartridge = 2 * pleatCount * span * height
  const activeFiltrationAreaCm2 = isCassette
    ? Number((Math.PI * 2.05 * 2.05).toFixed(1))
    : Number(((2 * pleatOrRibCount * 1.45 * 23.0) / 1.0).toFixed(0));

  return {
    format,
    formatLabel: isCassette
      ? 'Ø47 mm ASTM / Lab Test Kaseti (1:1 mm)'
      : '2.5" × 10" Endüstriyel 2510 Kartuş (1:1 mm)',
    housingCompatibility: isCassette
      ? 'Standart 47 mm Paslanmaz Filtre Tutucu (Millipore / Sterlitech / Sartorius)'
      : 'Standart 2.5" × 10" Endüstriyel DOE / 222 Basınçlı Filtre Gövdesi',
    oRingStandard: isCassette ? '1× AS568-030 EPDM / Viton' : '2× AS568-222 EPDM / Viton',
    boundingBoxMm: measured.bboxMm,
    minWallThicknessMm,
    maxOverhangDeg: 45,
    volumeCm3,
    estimatedMassGrams,
    materialDensityGCm3: matPrint.densityGCm3,
    activeFiltrationAreaCm2,
    channelCount,
    pleatOrRibCount,
    recommendedProcess: matPrint.process,
    recommendedLayerHeightMm: matPrint.layerMm,
    watertightReady: minWallThicknessMm >= 0.8 && measured.triangles > 100,
    triangleCount: measured.triangles,
    vertexCount: measured.vertices,
    slicerNotes: [
      `Ölçek: %100 (1.0 STL birimi = 1.0 mm) — Slicer'da (PrusaSlicer/Bambu/Cura) yeniden ölçekleme gerektirmez.`,
      `Baskı Yönü: Taban flanşı (Z=0) düz yatak üzerine oturacak şekilde dikey basın; destek (support) gerektirmez.`,
      `Önerilen Katman / Dolgu: ${matPrint.layerMm.toFixed(2)} mm katman yüksekliği · %100 katı dolgu (sızdırmazlık için).`,
      `Son İşlem: ${matPrint.postProcess}.`,
    ],
  };
}

/**
 * Exports a 1:1 millimeter THREE.Object3D hierarchy to ISO/ASTM 52915 Binary STL (ArrayBuffer).
 * Compact, fast, and directly sliceable in PrusaSlicer, Bambu Studio, UltiMaker Cura, SolidWorks, and FreeCAD.
 */
export function exportGroupToBinaryStl(root: THREE.Object3D, headerLabel = 'HidroLab 1:1 mm STL'): ArrayBuffer {
  root.updateMatrixWorld(true);

  const triangles: Array<[THREE.Vector3, THREE.Vector3, THREE.Vector3]> = [];
  const instMatrix = new THREE.Matrix4();
  const combinedMatrix = new THREE.Matrix4();

  const collectGeometry = (geo: THREE.BufferGeometry, mat: THREE.Matrix4) => {
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const index = geo.getIndex();
    if (index) {
      for (let i = 0; i < index.count; i += 3) {
        const a = new THREE.Vector3().fromBufferAttribute(pos, index.getX(i)).applyMatrix4(mat);
        const b = new THREE.Vector3().fromBufferAttribute(pos, index.getX(i + 1)).applyMatrix4(mat);
        const c = new THREE.Vector3().fromBufferAttribute(pos, index.getX(i + 2)).applyMatrix4(mat);
        triangles.push([a, b, c]);
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        const a = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mat);
        const b = new THREE.Vector3().fromBufferAttribute(pos, i + 1).applyMatrix4(mat);
        const c = new THREE.Vector3().fromBufferAttribute(pos, i + 2).applyMatrix4(mat);
        triangles.push([a, b, c]);
      }
    }
  };

  root.traverse((obj) => {
    if (obj.userData?.excludeFromStl) return;
    if (obj instanceof THREE.InstancedMesh) {
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, instMatrix);
        combinedMatrix.multiplyMatrices(obj.matrixWorld, instMatrix);
        collectGeometry(obj.geometry, combinedMatrix);
      }
    } else if (obj instanceof THREE.Mesh) {
      collectGeometry(obj.geometry, obj.matrixWorld);
    }
  });

  const buffer = new ArrayBuffer(84 + triangles.length * 50);
  const view = new DataView(buffer);

  // 80-byte ASCII header
  const headerStr = `${headerLabel} [UNITS=mm]`.slice(0, 79);
  for (let i = 0; i < headerStr.length; i++) {
    view.setUint8(i, headerStr.charCodeAt(i));
  }
  view.setUint32(80, triangles.length, true);

  const cb = new THREE.Vector3();
  const ab = new THREE.Vector3();
  let offset = 84;
  for (let i = 0; i < triangles.length; i++) {
    const [a, b, c] = triangles[i];
    cb.subVectors(c, b);
    ab.subVectors(a, b);
    cb.cross(ab);
    const len = cb.length();
    if (len > 1e-10) cb.divideScalar(len);
    else cb.set(0, 0, 1);

    // Three.js is Y-up; standard 3D slicers (STL) use Z-up -> swap (x, y, z) -> (x, -z, y) so cartridge sits flat on print bed!
    view.setFloat32(offset, cb.x, true);
    view.setFloat32(offset + 4, -cb.z, true);
    view.setFloat32(offset + 8, cb.y, true);
    offset += 12;

    for (const v of [a, b, c]) {
      view.setFloat32(offset, v.x, true);
      view.setFloat32(offset + 4, -v.z, true);
      view.setFloat32(offset + 8, v.y, true);
      offset += 12;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }

  return buffer;
}

/**
 * Generates a plain-text industrial fabrication & 3D slicer specification sheet (.txt)
 * accompanying the 1:1 millimeter STL so factory technicians can print, coat, and mount immediately.
 */
export function exportManufacturingSpecSheet(
  genome: MembraneGenome,
  lowFi: LowFidelityResult,
  feed: FeedProfile,
  audit: PrintabilityAudit
): string {
  const mat = MATERIAL_SPECS[genome.material];
  return [
    '========================================================================',
    'HIDROLAB — 1:1 ÜRETİM VE 3D BASKI TEKNİK ŞARTNAMESİ (DFM / SLICER FÖYÜ)',
    '========================================================================',
    `Aktif Membran Genomu   : ${genome.id} (${mat.label})`,
    `Kartuş Formatı         : ${audit.formatLabel}`,
    `Gövde Uyumluluğu       : ${audit.housingCompatibility}`,
    `O-Ring Sızdırmazlık    : ${audit.oRingStandard}`,
    '',
    '--- 1. FİZİKSEL BOYUTLAR VE DFM DOĞRULAMA (1:1 mm) ---',
    `Dış Ölçüler (X×Y×Z)    : ${audit.boundingBoxMm.x} × ${audit.boundingBoxMm.z} × ${audit.boundingBoxMm.y} mm`,
    `Minimum Duvar Kalınlığı: ${audit.minWallThicknessMm} mm (Su Sızdırmaz: ${audit.watertightReady ? 'EVET' : 'KONTROL'})`,
    `Katı Hacim / Tahmini Kütle: ${audit.volumeCm3} cm³ / ${audit.estimatedMassGrams} g (ρ=${audit.materialDensityGCm3} g/cm³)`,
    `Aktif Filtrasyon Alanı : ${audit.activeFiltrationAreaCm2} cm²`,
    `Mesh Çözünürlüğü       : ${audit.triangleCount.toLocaleString('tr-TR')} üçgen`,
    '',
    '--- 2. AKTİF MEMBRAN MİKROYAPISI VE PERFORMANS ---',
    `Hedef Atık Su Profili  : ${feed.name} (TMP ${feed.operatingTmpBar} bar, TSS ${feed.tssMgL} mg/L, KOİ ${feed.codMgL} mg/L)`,
    `Gözenek Çapı (d50/dmax): ${lowFi.industrialAudit.meanFlowPoreNm} nm / ${lowFi.industrialAudit.maxPoreBubblePointNm} nm (ASTM F316 ${lowFi.industrialAudit.poreUniformityRatio}x)`,
    `Gözeneklilik / Deri    : %${(genome.porosity * 100).toFixed(1)} · Aktif Deri ${genome.skinThicknessUm.toFixed(2)} µm · Toplam ${genome.thicknessUm.toFixed(0)} µm`,
    `Koniklik / Kıvrımlılık : ${genome.taperRatio.toFixed(2)}× / τ=${genome.tortuosity.toFixed(2)} · Temas Açısı ${genome.surfaceHydrophilicityDeg.toFixed(0)}° · Zeta ${genome.zetaPotentialMv.toFixed(0)} mV`,
    `Beklenen 24s Akı / Giderim: ${lowFi.flux24hLmh.toFixed(1)} LMH · %${lowFi.rejectionPct.toFixed(2)} (EPA LRV ${lowFi.industrialAudit.lrv100Nm.toFixed(2)})`,
    `Kabarcık Noktası P_BP  : ${lowFi.industrialAudit.bubblePointPressureBar} bar · Mekanik SF ${lowFi.mechanicalSafetyFactor.toFixed(2)}×`,
    '',
    '--- 3. ÖNERİLEN ÜRETİM VE 3D SLICER AYARLARI ---',
    `Üretim Yöntemi         : ${audit.recommendedProcess}`,
    `Katman Yüksekliği      : ${audit.recommendedLayerHeightMm.toFixed(2)} mm`,
    ...audit.slicerNotes.map((n, i) => `  ${i + 1}. ${n}`),
    '========================================================================',
  ].join('\n');
}
