import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  buildMembranePatchCad,
  buildSinglePoreCad,
  computeCadMetrics,
  disposeCadGroup,
  exportGroupToAsciiStl,
  type CadMetrics,
  type CadViewMode,
} from '../cad/membraneCad';
import {
  applyMicrostructureOverlayToCadGroup,
  computeMicrostructureDescriptor,
} from '../cad/microstructureLayer';
import {
  buildPrintableMembraneModuleCad,
  exportGroupToBinaryStl,
  type PrintableModuleFormat,
} from '../cad/printableMembraneCad';
import { isCeramicMaterial } from '../physics/lowFidelity';
import type { MaterialClassId } from '../physics/materialStressAnalysis';
import type { FeedProfile, MembraneGenome } from '../physics/types';

export type CadCameraPreset = 'isometric' | 'section' | 'top' | 'throat';

export interface CadViewportHandle {
  applyCameraPreset: (preset: CadCameraPreset) => void;
  exportStl: (targetMode?: CadViewMode) => string;
  exportBinaryStl: (format?: PrintableModuleFormat) => ArrayBuffer;
}

interface CadViewport3DProps {
  mode: CadViewMode;
  printableFormat?: PrintableModuleFormat;
  genome: MembraneGenome;
  feed: FeedProfile;
  materialClass?: MaterialClassId;
  showMicrostructure?: boolean;
  cutawayRatio: number;
  wireframe: boolean;
  showFlowGuide: boolean;
  onMetricsComputed?: (metrics: CadMetrics) => void;
}

function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = (probeCanvas.getContext('webgl2') ||
      probeCanvas.getContext('webgl')) as WebGLRenderingContext | WebGL2RenderingContext | null;
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const rendererStr = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

function getCameraPresetSpec(
  preset: CadCameraPreset,
  targetMode: CadViewMode,
  printableFormat: PrintableModuleFormat = 'cassette_47mm'
): { pos: [number, number, number]; target: [number, number, number] } {
  if (targetMode === 'printable') {
    if (printableFormat === 'cartridge_2510') {
      if (preset === 'isometric') return { pos: [4.2, 3.15, 4.2], target: [0, 1.58, 0] };
      if (preset === 'section') return { pos: [3.85, 1.9, 2.55], target: [0, 1.58, 0] };
      if (preset === 'top') return { pos: [0.01, 5.8, 0.4], target: [0, 1.55, 0] };
      return { pos: [2.45, 2.55, 2.35], target: [0, 2.1, 0] };
    }
    // cassette_47mm
    if (preset === 'isometric') return { pos: [3.65, 2.6, 3.65], target: [0, 0.45, 0] };
    if (preset === 'section') return { pos: [3.3, 1.25, 2.35], target: [0, 0.45, 0] };
    if (preset === 'top') return { pos: [0.01, 5.1, 0.25], target: [0, 0.4, 0] };
    return { pos: [2.35, 1.4, 2.25], target: [0, 0.45, 0] };
  }
  if (targetMode === 'patch') {
    if (preset === 'isometric') return { pos: [3.85, 2.75, 3.85], target: [0, 0.55, 0] };
    if (preset === 'section') return { pos: [3.35, 1.35, 2.9], target: [0.1, 0.52, 0.1] };
    if (preset === 'top') return { pos: [0.01, 5.2, 0.35], target: [0, 0.5, 0] };
    return { pos: [2.45, 1.85, 2.35], target: [0.15, 0.55, 0.15] };
  }
  if (preset === 'isometric') return { pos: [3.55, 2.85, 3.65], target: [0, 1.25, 0] };
  if (preset === 'section') return { pos: [3.2, 1.45, 2.35], target: [0, 1.2, 0] };
  if (preset === 'top') return { pos: [0.01, 5.4, 0.45], target: [0, 1.15, 0] };
  return { pos: [2.1, 1.38, 1.95], target: [0, 1.08, 0] };
}

function applyMaxTextureAnisotropy(root: THREE.Object3D, maxAniso: number): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial | undefined;
      if (!std) continue;
      if (std.map) std.map.anisotropy = maxAniso;
      if (std.bumpMap) std.bumpMap.anisotropy = maxAniso;
      if (std.roughnessMap) std.roughnessMap.anisotropy = maxAniso;
    }
  });
}

export const CadViewport3D = React.forwardRef<CadViewportHandle, CadViewport3DProps>(
  (
    {
      mode,
      printableFormat = 'cassette_47mm',
      genome,
      feed,
      materialClass = isCeramicMaterial(genome.material) ? 'ceramic' : 'polymer',
      showMicrostructure = true,
      cutawayRatio,
      wireframe,
      showFlowGuide,
      onMetricsComputed,
    },
    ref
  ) => {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [contextLost, setContextLost] = useState(false);

    const sceneRef = useRef<THREE.Scene | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const controlsRef = useRef<OrbitControls | null>(null);
    const cadContainerRef = useRef<THREE.Group | null>(null);
    const isSoftwareGlRef = useRef<boolean>(false);
    const maxAnisoRef = useRef<number>(4);
    const requestRenderRef = useRef<() => void>(() => {});
    const latestPropsRef = useRef({
      mode,
      printableFormat,
      genome,
      feed,
      cutawayRatio,
      wireframe,
      showFlowGuide,
    });
    latestPropsRef.current = {
      mode,
      printableFormat,
      genome,
      feed,
      cutawayRatio,
      wireframe,
      showFlowGuide,
    };

    // Smooth damped camera preset transitions (cancelled on user OrbitControls 'start')
    const camTransitionRef = useRef<{
      active: boolean;
      pos: THREE.Vector3;
      target: THREE.Vector3;
    }>({
      active: false,
      pos: new THREE.Vector3(),
      target: new THREE.Vector3(),
    });

    const startPresetTransition = (
      preset: CadCameraPreset,
      targetMode: CadViewMode,
      immediate = false,
      targetPrintableFormat: PrintableModuleFormat = latestPropsRef.current.printableFormat
    ) => {
      const spec = getCameraPresetSpec(preset, targetMode, targetPrintableFormat);
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      if (immediate && camera && controls) {
        camTransitionRef.current.active = false;
        camera.position.set(...spec.pos);
        controls.target.set(...spec.target);
        controls.update();
        requestRenderRef.current();
        return;
      }
      camTransitionRef.current.pos.set(...spec.pos);
      camTransitionRef.current.target.set(...spec.target);
      camTransitionRef.current.active = true;
      requestRenderRef.current();
    };

    useImperativeHandle(ref, () => ({
      applyCameraPreset: (preset: CadCameraPreset) => {
        startPresetTransition(
          preset,
          latestPropsRef.current.mode,
          false,
          latestPropsRef.current.printableFormat
        );
      },
      exportStl: (targetMode?: CadViewMode) => {
        const {
          mode: currentMode,
          printableFormat: fmt,
          genome: g,
          feed: f,
          cutawayRatio: c,
        } = latestPropsRef.current;
        const effectiveMode = targetMode ?? currentMode;
        const tempGroup =
          effectiveMode === 'printable'
            ? buildPrintableMembraneModuleCad(g, {
                format: fmt,
                cutawayRatio: 0,
                wireframe: false,
                showFlowGuide: false,
                forStlExport: true,
              })
            : effectiveMode === 'patch'
              ? buildMembranePatchCad(g, {
                  cutawayRatio: c,
                  wireframe: false,
                  showFlowGuide: false,
                  isSoftwareGl: isSoftwareGlRef.current,
                })
              : buildSinglePoreCad(g, f, {
                  cutawayRatio: c,
                  wireframe: false,
                  showFlowGuide: false,
                  isSoftwareGl: isSoftwareGlRef.current,
                });
        const solidName =
          effectiveMode === 'printable'
            ? `HidroLab_1to1mm_${fmt}_${g.id}`
            : effectiveMode === 'patch'
              ? `HidroLab_Patch_${g.id}`
              : `HidroLab_Pore_${g.id}`;
        const stl = exportGroupToAsciiStl(tempGroup, solidName);
        disposeCadGroup(tempGroup);
        return stl;
      },
      exportBinaryStl: (targetFormat?: PrintableModuleFormat) => {
        const { genome: g, printableFormat: fmt } = latestPropsRef.current;
        const useFmt = targetFormat ?? fmt;
        const tempGroup = buildPrintableMembraneModuleCad(g, {
          format: useFmt,
          cutawayRatio: 0,
          wireframe: false,
          showFlowGuide: false,
          forStlExport: true,
        });
        const buf = exportGroupToBinaryStl(tempGroup, `HidroLab_${useFmt}_${g.id}`);
        disposeCadGroup(tempGroup);
        return buf;
      },
    }));

    // 1. Mount WebGLRenderer, Lights, RoomEnvironment PMREM, Studio Floor, and damped on-demand scheduler
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareWebGL();
      isSoftwareGlRef.current = isSoftwareGl;

      const width = Math.max(container.clientWidth, 320);
      const height = Math.max(container.clientHeight, 320);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0xedf2f7);
      scene.fog = new THREE.Fog(0xedf2f7, 10.5, 24);
      sceneRef.current = scene;

      const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 60);
      camera.position.set(3.85, 2.75, 3.85);
      cameraRef.current = camera;

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
      });
      renderer.setSize(width, height);
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      container.appendChild(renderer.domElement);

      maxAnisoRef.current = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

      // Procedural PBR IBL environment via RoomEnvironment (identical across GPU & Software WebGL)
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new RoomEnvironment();
      const envRT = pmrem.fromScene(envScene, 0.04);
      scene.environment = envRT.texture;
      envScene.dispose();
      pmrem.dispose();

      // Grounded Three-Point Laboratory Lighting: Warm key + Cool Hemisphere + Crisp Rim
      const hemiLight = new THREE.HemisphereLight(0xf0f7ff, 0x94a3b8, 0.88);
      hemiLight.position.set(0, 12, 0);
      scene.add(hemiLight);

      const keyLight = new THREE.DirectionalLight(0xfff6ea, 2.0);
      keyLight.position.set(5.5, 8.5, 4.5);
      if (!isSoftwareGl) {
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.camera.near = 1;
        keyLight.shadow.camera.far = 24;
        const d = 4.2;
        keyLight.shadow.camera.left = -d;
        keyLight.shadow.camera.right = d;
        keyLight.shadow.camera.top = d;
        keyLight.shadow.camera.bottom = -d;
        keyLight.shadow.bias = -0.0005;
        keyLight.shadow.normalBias = 0.02;
      }
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.9);
      rimLight.position.set(-5.0, 4.5, -4.5);
      scene.add(rimLight);

      // Clean clinical metrology studio floor + subtle technical grid
      const floorGeo = new THREE.CircleGeometry(15, 48);
      floorGeo.rotateX(-Math.PI / 2);
      const floorMat = new THREE.MeshStandardMaterial({
        color: 0xe6edf4,
        roughness: 0.92,
        metalness: 0.02,
      });
      const floorMesh = new THREE.Mesh(floorGeo, floorMat);
      floorMesh.position.y = -0.002;
      floorMesh.receiveShadow = true;
      scene.add(floorMesh);

      const gridHelper = new THREE.GridHelper(10, 20, 0xb8c7d9, 0xd4dfe9);
      gridHelper.position.y = 0.001;
      scene.add(gridHelper);

      const cadContainer = new THREE.Group();
      scene.add(cadContainer);
      cadContainerRef.current = cadContainer;

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.08;
      controls.enablePan = true;
      controls.minDistance = 1.85;
      controls.maxDistance = 11.5;
      controls.maxPolarAngle = Math.PI * 0.485;
      controls.target.set(0, 0.55, 0);
      controls.update();
      controlsRef.current = controls;

      let disposed = false;
      let renderScheduled = false;
      let dirty = false;
      let rafId = 0;
      let cooldownTimer: number | null = null;
      let lastFrameMs = performance.now();

      const afterDraw = (done: () => void) => {
        if (!isSoftwareGl) {
          done();
          return;
        }
        const gl = renderer.getContext();
        if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          if (sync) {
            gl.flush();
            const poll = () => {
              if (disposed) {
                gl.deleteSync(sync);
                return;
              }
              const status = gl.clientWaitSync(sync, 0, 0);
              if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
                gl.deleteSync(sync);
                cooldownTimer = window.setTimeout(done, 80);
              } else {
                cooldownTimer = window.setTimeout(poll, 16);
              }
            };
            poll();
            return;
          }
        }
        cooldownTimer = window.setTimeout(done, 80);
      };

      const renderFrame = () => {
        if (disposed) return;
        renderScheduled = false;
        dirty = false;

        const now = performance.now();
        const dt = Math.min((now - lastFrameMs) / 1000, 0.08);
        lastFrameMs = now;

        // Smooth damped camera preset transition
        const ct = camTransitionRef.current;
        if (ct.active) {
          const lambda = 7.5;
          camera.position.x = THREE.MathUtils.damp(camera.position.x, ct.pos.x, lambda, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, ct.pos.y, lambda, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, ct.pos.z, lambda, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, ct.target.x, lambda, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, ct.target.y, lambda, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, ct.target.z, lambda, dt);
          if (
            camera.position.distanceTo(ct.pos) < 0.015 &&
            controls.target.distanceTo(ct.target) < 0.015
          ) {
            camera.position.copy(ct.pos);
            controls.target.copy(ct.target);
            ct.active = false;
          } else {
            dirty = true;
          }
          controls.update();
        } else if (controls.enableDamping) {
          controls.update();
        }

        renderer.render(scene, camera);
        afterDraw(() => {
          if (disposed) return;
          if (dirty || camTransitionRef.current.active) {
            scheduleRender();
          }
        });
      };

      const scheduleRender = () => {
        if (disposed) return;
        if (renderScheduled) {
          dirty = true;
          return;
        }
        renderScheduled = true;
        lastFrameMs = performance.now();
        rafId = window.requestAnimationFrame(renderFrame);
      };

      requestRenderRef.current = scheduleRender;

      const onControlStart = () => {
        camTransitionRef.current.active = false;
      };
      const onControlChange = () => scheduleRender();
      controls.addEventListener('start', onControlStart);
      controls.addEventListener('change', onControlChange);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
        scheduleRender();
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost, false);
      renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored, false);

      const resizeObserver = new ResizeObserver((entries) => {
        if (disposed) return;
        const entry = entries[0];
        if (!entry) return;
        const w = Math.max(Math.floor(entry.contentRect.width), 240);
        const h = Math.max(Math.floor(entry.contentRect.height), 240);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        scheduleRender();
      });
      resizeObserver.observe(container);

      scheduleRender();

      return () => {
        disposed = true;
        window.cancelAnimationFrame(rafId);
        if (cooldownTimer !== null) window.clearTimeout(cooldownTimer);
        resizeObserver.disconnect();
        controls.removeEventListener('start', onControlStart);
        controls.removeEventListener('change', onControlChange);
        controls.dispose();
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

        if (cadContainerRef.current) {
          disposeCadGroup(cadContainerRef.current);
          cadContainerRef.current.clear();
        }
        floorGeo.dispose();
        floorMat.dispose();
        gridHelper.geometry.dispose();
        if (Array.isArray(gridHelper.material)) {
          gridHelper.material.forEach((m) => m.dispose());
        } else {
          gridHelper.material.dispose();
        }
        envRT.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
        sceneRef.current = null;
        cameraRef.current = null;
        controlsRef.current = null;
        cadContainerRef.current = null;
      };
    }, []);

    // 2. Rebuild parametric CAD model whenever mode, genome, feed, cutaway, wireframe, or flowGuide changes
    useEffect(() => {
      const cadContainer = cadContainerRef.current;
      if (!cadContainer) return;

      disposeCadGroup(cadContainer);
      cadContainer.clear();

      const builtGroup =
        mode === 'printable'
          ? buildPrintableMembraneModuleCad(genome, {
              format: printableFormat,
              cutawayRatio,
              wireframe,
              showFlowGuide,
              forStlExport: false,
            })
          : mode === 'patch'
            ? buildMembranePatchCad(genome, {
                cutawayRatio,
                wireframe,
                showFlowGuide,
                isSoftwareGl: isSoftwareGlRef.current,
              })
            : buildSinglePoreCad(genome, feed, {
                cutawayRatio,
                wireframe,
                showFlowGuide,
                isSoftwareGl: isSoftwareGlRef.current,
              });

      if (showMicrostructure) {
        applyMicrostructureOverlayToCadGroup(builtGroup, genome, materialClass, mode, {
          cutawayRatio,
          wireframe,
          printableFormat,
        });
      }

      applyMaxTextureAnisotropy(builtGroup, maxAnisoRef.current);
      cadContainer.add(builtGroup);

      if (onMetricsComputed) {
        onMetricsComputed(computeCadMetrics(genome, feed, builtGroup));
      }

      requestRenderRef.current();
    }, [
      mode,
      printableFormat,
      genome,
      feed,
      materialClass,
      showMicrostructure,
      cutawayRatio,
      wireframe,
      showFlowGuide,
      onMetricsComputed,
    ]);

    // 3. Re-frame camera cleanly when switching between Patch CAD, Single Pore CAD, and Printable Cartridge
    useEffect(() => {
      startPresetTransition('isometric', mode, true, printableFormat);
    }, [mode, printableFormat]);

    const microDesc = showMicrostructure
      ? computeMicrostructureDescriptor(genome, materialClass)
      : null;

    const accentSwatchStyle =
      materialClass === 'ceramic'
        ? 'bg-amber-700'
        : materialClass === 'composite'
          ? 'bg-teal-600'
          : 'bg-sky-600';
    const poreSwatchStyle =
      materialClass === 'ceramic'
        ? 'bg-amber-950'
        : materialClass === 'composite'
          ? 'bg-emerald-950'
          : 'bg-sky-950';

    return (
      <div className="relative w-full h-[460px] lg:h-[520px] border border-slate-200 bg-[#edf2f7] overflow-hidden">
        <div ref={mountRef} className="w-full h-full" data-testid="cad-webgl-mount" />

        {microDesc && (
          <div
            data-testid="cad-microstructure-hud"
            className="pointer-events-none absolute top-3 left-3 max-w-[360px] bg-white/95 border border-slate-300 px-3 py-2 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${accentSwatchStyle}`} />
                Mikroyapı Katmanı: {microDesc.classLabel}
              </span>
              <span
                data-testid="cad-microstructure-ra"
                className="font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap"
              >
                Rₐ {microDesc.surfaceRoughnessRaNm} nm
              </span>
            </div>
            <div
              data-testid="cad-microstructure-morphology"
              className="text-[10.5px] text-slate-600 mt-0.5 truncate"
            >
              {microDesc.morphologyTitle}
            </div>
            <div className="mt-1.5 pt-1 border-t border-slate-200 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-mono tabular-nums text-slate-600">
              <span className="inline-flex items-center gap-1">
                <span className={`w-2 h-2 rounded-full ${poreSwatchStyle}`} />
                Gözenek: {microDesc.poreDensityPerUm2.toLocaleString('tr-TR')}/µm²
              </span>
              <span className="inline-flex items-center gap-1">
                <span className={`w-2 h-2 rounded-xs ${accentSwatchStyle}`} />
                Tane/Doku: {microDesc.grainOrFibrilSizeNm} nm
              </span>
              <span>Rq {microDesc.rmsRoughnessRqNm} nm</span>
            </div>
          </div>
        )}

        {contextLost && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-100 text-xs text-slate-700 font-medium">
            WebGL bağlamı yeniden başlatılıyor...
          </div>
        )}
      </div>
    );
  }
);

CadViewport3D.displayName = 'CadViewport3D';
