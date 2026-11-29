import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  buildFiltrationMachineCad,
  computeMachineCadSpecs,
  updateMachineHmiScreen,
  updateMachinePressureGauges,
  type CabinetInteractAction,
  type InteractiveCabinetControl,
  type MachineAnimationRig,
  type MachineCadSpecs,
} from '../cad/filtrationMachineCad';
import { disposeCadGroup, exportGroupToAsciiStl } from '../cad/membraneCad';
import type { PlcComputedTelemetry, PlcControlState } from '../physics/machinePlc';
import type { FeedProfile, LowFidelityResult, MembraneGenome } from '../physics/types';

export type MachineCameraPreset = 'isometric' | 'vessel' | 'pump' | 'plc' | 'top';

export interface MachineCadViewportHandle {
  applyCameraPreset: (preset: MachineCameraPreset) => void;
  exportStl: () => string;
}

interface MachineCadViewport3DProps {
  genome: MembraneGenome;
  lowFi: LowFidelityResult;
  feed: FeedProfile;
  plcState: PlcControlState;
  plcTelemetry: PlcComputedTelemetry;
  foulingIndexPct: number; // 0..100 live dynamic membrane cake/internal fouling
  cipTankLevelPct: number; // 15..100 live 650 L buffer tank sight-glass level
  permeabilityPct: number; // 18..100 live hydraulic permeability
  cumulativePermeateM3: number; // total treated water produced
  vesselCutaway: boolean;
  wireframe: boolean;
  explodeFactor: number; // 0..1
  isPlaying: boolean;
  onCabinetInteract: (action: CabinetInteractAction) => void;
  onSpecsComputed?: (specs: MachineCadSpecs) => void;
}

// Module-scope reusable scratch objects (Zero GC inside render/animation loop)
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _mat4 = new THREE.Matrix4();
const _color = new THREE.Color();
const _baseFiberColor = new THREE.Color();
const _fouledFiberColor = new THREE.Color(0x854d0e);
const _feedColor = new THREE.Color(0xd97706);
const _permColor = new THREE.Color(0x10b981);
const _bwColor = new THREE.Color(0x0ea5e9);
const _rejectColor = new THREE.Color(0xe11d48);
const _cipColor = new THREE.Color(0xf59e0b);
const _pointerNdc = new THREE.Vector2();
const _raycaster = new THREE.Raycaster();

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

const CAMERA_PRESETS: Record<
  MachineCameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  isometric: { pos: [2.75, 2.08, 3.25], target: [-0.04, 1.04, 0.0] },
  vessel: { pos: [-0.95, 1.48, 1.68], target: [-0.36, 1.18, -0.08] },
  pump: { pos: [-2.45, 1.18, 1.75], target: [-1.15, 0.55, 0.05] },
  plc: { pos: [2.35, 1.58, 2.12], target: [1.12, 1.38, 0.06] },
  top: { pos: [0.02, 5.2, 0.62], target: [0.0, 0.85, 0.0] },
};

function resolveHitControl(
  hitObject: THREE.Object3D,
  controls: InteractiveCabinetControl[]
): InteractiveCabinetControl | null {
  let curr: THREE.Object3D | null = hitObject;
  while (curr) {
    const action = curr.userData?.plcAction as CabinetInteractAction | undefined;
    if (action) {
      const match = controls.find((c) => c.action === action);
      if (match) return match;
    }
    curr = curr.parent;
  }
  return null;
}

function applyMaxTextureAnisotropy(root: THREE.Object3D, maxAniso: number): void {
  if (maxAniso <= 1) return;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
          if (m.map) m.map.anisotropy = maxAniso;
          if (m.bumpMap) m.bumpMap.anisotropy = maxAniso;
          if (m.roughnessMap) m.roughnessMap.anisotropy = maxAniso;
        }
      }
    }
  });
}

export const MachineCadViewport3D = React.forwardRef<
  MachineCadViewportHandle,
  MachineCadViewport3DProps
>(
  (
    {
      genome,
      lowFi,
      feed,
      plcState,
      plcTelemetry,
      foulingIndexPct,
      cipTankLevelPct,
      permeabilityPct,
      cumulativePermeateM3,
      vesselCutaway,
      wireframe,
      explodeFactor,
      isPlaying,
      onCabinetInteract,
      onSpecsComputed,
    },
    ref
  ) => {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [contextLost, setContextLost] = useState(false);
    const [hoveredControl, setHoveredControl] = useState<{
      action: CabinetInteractAction;
      label: string;
    } | null>(null);

    const sceneRef = useRef<THREE.Scene | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const controlsRef = useRef<OrbitControls | null>(null);
    const machineContainerRef = useRef<THREE.Group | null>(null);
    const rigRef = useRef<MachineAnimationRig | null>(null);
    const isSoftwareGlRef = useRef<boolean>(false);
    const maxAnisoRef = useRef<number>(1);
    const hoveredControlRef = useRef<InteractiveCabinetControl | null>(null);

    const onCabinetInteractRef = useRef(onCabinetInteract);
    onCabinetInteractRef.current = onCabinetInteract;

    // Smooth camera preset transition target (cancelled on manual user orbit)
    const camTransitionRef = useRef<{
      active: boolean;
      pos: THREE.Vector3;
      target: THREE.Vector3;
    }>({
      active: false,
      pos: new THREE.Vector3(),
      target: new THREE.Vector3(),
    });

    // Live simulation parameters stored in ref so animation loop never restarts WebGL
    const simStateRef = useRef({
      plcState,
      plcTelemetry,
      foulingTarget: foulingIndexPct / 100,
      foulingCurrent: foulingIndexPct / 100,
      cipTankLevelPct,
      permeabilityPct,
      cumulativePermeateM3,
      explodeTarget: explodeFactor,
      explodeCurrent: explodeFactor,
      isPlaying,
      genome,
      lowFi,
      feed,
      vesselCutaway,
    });
    simStateRef.current.plcState = plcState;
    simStateRef.current.plcTelemetry = plcTelemetry;
    simStateRef.current.foulingTarget = Math.min(Math.max(foulingIndexPct / 100, 0), 1);
    simStateRef.current.cipTankLevelPct = cipTankLevelPct;
    simStateRef.current.permeabilityPct = permeabilityPct;
    simStateRef.current.cumulativePermeateM3 = cumulativePermeateM3;
    simStateRef.current.explodeTarget = explodeFactor;
    simStateRef.current.isPlaying = isPlaying;
    simStateRef.current.genome = genome;
    simStateRef.current.lowFi = lowFi;
    simStateRef.current.feed = feed;
    simStateRef.current.vesselCutaway = vesselCutaway;

    const wakeLoopRef = useRef<() => void>(() => {});

    useImperativeHandle(ref, () => ({
      applyCameraPreset: (preset: MachineCameraPreset) => {
        const spec = CAMERA_PRESETS[preset];
        camTransitionRef.current.pos.set(spec.pos[0], spec.pos[1], spec.pos[2]);
        camTransitionRef.current.target.set(spec.target[0], spec.target[1], spec.target[2]);
        camTransitionRef.current.active = true;
        wakeLoopRef.current();
      },
      exportStl: () => {
        const s = simStateRef.current;
        const tempRig = buildFiltrationMachineCad(s.genome, s.lowFi, s.feed, {
          vesselCutaway: s.vesselCutaway,
          wireframe: false,
          operatingMode: s.plcState.operatingMode,
          isSoftwareGl: isSoftwareGlRef.current,
        });
        const stl = exportGroupToAsciiStl(
          tempRig.root,
          `HidroLab_UFSkidMachine_${s.genome.id}`
        );
        disposeCadGroup(tempRig.root);
        return stl;
      },
    }));

    // 1. Mount Three.js Scene, Lights, RoomEnvironment, Grounded Floor, Raycaster & Paced Animation Loop
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareWebGL();
      isSoftwareGlRef.current = isSoftwareGl;

      const width = Math.max(container.clientWidth, 320);
      const height = Math.max(container.clientHeight, 320);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0xeaf0f6);
      scene.fog = new THREE.Fog(0xeaf0f6, 10.5, 24);
      sceneRef.current = scene;

      const camera = new THREE.PerspectiveCamera(38, width / height, 0.08, 45);
      camera.position.set(...CAMERA_PRESETS.isometric.pos);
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
      maxAnisoRef.current = isSoftwareGl
        ? 1
        : Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

      // Studio PBR Environment Map via RoomEnvironment (identical across GPU & software WebGL)
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new RoomEnvironment();
      const envRT = pmrem.fromScene(envScene, 0.04);
      scene.environment = envRT.texture;
      envScene.dispose();
      pmrem.dispose();

      // Warm/Cool 3-Point Industrial Studio Lighting
      const hemi = new THREE.HemisphereLight(0xf0f7ff, 0x94a3b8, 0.88);
      hemi.position.set(0, 12, 0);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff6ea, 2.0);
      keyLight.position.set(6.5, 9.5, 5.5);
      if (!isSoftwareGl) {
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.camera.near = 1.0;
        keyLight.shadow.camera.far = 22;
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
      rimLight.position.set(-6.0, 5.0, -5.0);
      scene.add(rimLight);

      // Industrial Epoxy Plant Studio Floor + 1-Meter Engineering Metric Grid
      const floorGeo = new THREE.CircleGeometry(18, 48);
      floorGeo.rotateX(-Math.PI / 2);
      const floorMat = new THREE.MeshStandardMaterial({
        color: 0xe2eaf2,
        roughness: 0.9,
        metalness: 0.04,
      });
      const floorMesh = new THREE.Mesh(floorGeo, floorMat);
      floorMesh.position.y = -0.002;
      floorMesh.receiveShadow = true;
      scene.add(floorMesh);

      const gridHelper = new THREE.GridHelper(12, 24, 0x94a3b8, 0xcbd5e1);
      gridHelper.position.y = 0.001;
      scene.add(gridHelper);

      const machineContainer = new THREE.Group();
      scene.add(machineContainer);
      machineContainerRef.current = machineContainer;

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.08;
      controls.enablePan = true;
      controls.minDistance = 1.15;
      controls.maxDistance = 10.5;
      controls.maxPolarAngle = Math.PI * 0.488;
      controls.target.set(...CAMERA_PRESETS.isometric.target);
      controls.update();
      controlsRef.current = controls;

      // Cancel camera preset animation whenever user grabs OrbitControls
      const onControlStart = () => {
        camTransitionRef.current.active = false;
      };
      const onControlChange = () => {
        wakeLoopRef.current();
      };
      controls.addEventListener('start', onControlStart);
      controls.addEventListener('change', onControlChange);

      // Direct 3D Cabinet Raycasting (throttled hover + orbit-safe click guard)
      let pointerDownX = 0;
      let pointerDownY = 0;
      let lastHoverCheckMs = 0;

      const applyHoverHighlight = (nextCtrl: InteractiveCabinetControl | null) => {
        const prev = hoveredControlRef.current;
        if (prev === nextCtrl) return;

        if (prev && prev.highlightMat) {
          prev.highlightMat.emissive.setHex(prev.baseEmissiveHex ?? 0x000000);
          if (prev.action !== 'hmi') {
            prev.highlightMat.emissiveIntensity = prev.action === 'estop' ? 0.12 : 0.0;
          }
        }

        hoveredControlRef.current = nextCtrl;

        if (nextCtrl) {
          if (nextCtrl.highlightMat) {
            if (nextCtrl.action === 'hmi') {
              nextCtrl.highlightMat.emissive.setHex(0x38bdf8);
            } else if (nextCtrl.action === 'estop') {
              nextCtrl.highlightMat.emissive.setHex(0xff3b30);
              nextCtrl.highlightMat.emissiveIntensity = 0.45;
            } else {
              nextCtrl.highlightMat.emissive.setHex(0xf59e0b);
              nextCtrl.highlightMat.emissiveIntensity = 0.35;
            }
          }
          renderer.domElement.style.cursor = 'pointer';
          setHoveredControl({ action: nextCtrl.action, label: nextCtrl.label });
        } else {
          renderer.domElement.style.cursor = 'grab';
          setHoveredControl(null);
        }
        wakeLoopRef.current();
      };

      const raycastCabinetControl = (clientX: number, clientY: number): InteractiveCabinetControl | null => {
        const rig = rigRef.current;
        if (!rig || rig.interactiveControls.length === 0) return null;

        const rect = renderer.domElement.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;

        _pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        _pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        _raycaster.setFromCamera(_pointerNdc, camera);

        const targets = rig.interactiveControls.map((c) => c.mesh);
        const hits = _raycaster.intersectObjects(targets, true);
        if (hits.length === 0) return null;
        return resolveHitControl(hits[0].object, rig.interactiveControls);
      };

      const onPointerDown = (e: PointerEvent) => {
        pointerDownX = e.clientX;
        pointerDownY = e.clientY;
      };

      const onPointerUp = (e: PointerEvent) => {
        // Ignore drags / camera orbits (> 6 px travel) or non-primary mouse buttons
        if (e.button !== 0) return;
        const travel = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
        if (travel >= 6) return;

        const hit = raycastCabinetControl(e.clientX, e.clientY);
        if (hit) {
          onCabinetInteractRef.current(hit.action);
          wakeLoopRef.current();
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        const now = performance.now();
        if (now - lastHoverCheckMs < 55) return;
        lastHoverCheckMs = now;
        const hit = raycastCabinetControl(e.clientX, e.clientY);
        applyHoverHighlight(hit);
      };

      const onPointerLeave = () => {
        applyHoverHighlight(null);
      };

      renderer.domElement.style.cursor = 'grab';
      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointerup', onPointerUp);
      renderer.domElement.addEventListener('pointermove', onPointerMove);
      renderer.domElement.addEventListener('pointerleave', onPointerLeave);

      // Software-WebGL-safe paced animation loop (fenceSync + 80ms cooldown on SwiftShader)
      let disposed = false;
      let frameId = 0;
      let timerId: number | null = null;
      let loopRunning = false;
      let lastTimeMs = performance.now();
      let simClock = 0;
      let lastKinematicsBusy = false;

      const afterDraw = (cb: () => void) => {
        if (!isSoftwareGl) {
          cb();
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
              const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
              if (status === gl.UNSIGNALED) {
                timerId = window.setTimeout(poll, 8);
              } else {
                gl.deleteSync(sync);
                timerId = window.setTimeout(cb, 80);
              }
            };
            timerId = window.setTimeout(poll, 8);
            return;
          }
        }
        timerId = window.setTimeout(cb, 80);
      };

      const updateSceneKinematics = (dt: number): boolean => {
        const rig = rigRef.current;
        const s = simStateRef.current;
        const plc = s.plcState;
        const tel = s.plcTelemetry;

        // 1. Smooth damped camera preset transitions
        const ct = camTransitionRef.current;
        let animatingCamera = false;
        if (ct.active) {
          const lambda = 7.0;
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
            animatingCamera = true;
          }
          controls.update();
        } else if (controls.enableDamping) {
          controls.update();
        }

        if (!rig) return animatingCamera;

        let animatingHardware = false;

        // 2. Smooth damped Exploded-View sub-assembly separation
        const prevExp = s.explodeCurrent;
        s.explodeCurrent = THREE.MathUtils.damp(s.explodeCurrent, s.explodeTarget, 6.5, dt);
        const animatingExplode = Math.abs(s.explodeCurrent - s.explodeTarget) > 0.002;
        if (!animatingExplode) s.explodeCurrent = s.explodeTarget;
        if (Math.abs(s.explodeCurrent - prevExp) > 1e-4 || animatingExplode) {
          for (let i = 0; i < rig.explodableParts.length; i++) {
            const p = rig.explodableParts[i];
            p.object.position
              .copy(p.basePos)
              .addScaledVector(p.explodeOffset, s.explodeCurrent);
          }
        }

        // 3. 4-Tier Stack Light Tower synchronized to PLC telemetry
        const sl = tel.stackLightState;
        rig.stackLights.green.emissiveIntensity = sl === 'filtration' ? 1.15 : sl === 'off' ? 0.01 : 0.08;
        rig.stackLights.blue.emissiveIntensity = sl === 'backwash' ? 1.2 : sl === 'off' ? 0.01 : 0.08;
        rig.stackLights.amber.emissiveIntensity =
          sl === 'cip' || sl === 'alarm_warning' ? 1.2 : sl === 'off' ? 0.01 : 0.08;
        rig.stackLights.red.emissiveIntensity = sl === 'alarm_critical' ? 1.45 : sl === 'off' ? 0.01 : 0.06;

        // 4. Physical E-Stop mushroom plunge & Main Disconnect rotary handle damping
        if (rig.estopButtonMesh) {
          const targetZ = plc.eStopActive ? rig.estopBaseZ - 0.013 : rig.estopBaseZ;
          rig.estopButtonMesh.position.z = THREE.MathUtils.damp(
            rig.estopButtonMesh.position.z,
            targetZ,
            12.0,
            dt
          );
          if (Math.abs(rig.estopButtonMesh.position.z - targetZ) > 0.0004) {
            animatingHardware = true;
          }
        }

        if (rig.disconnectHandleGroup) {
          const targetRotZ = plc.powerOn ? 0 : Math.PI * 0.5;
          rig.disconnectHandleGroup.rotation.z = THREE.MathUtils.damp(
            rig.disconnectHandleGroup.rotation.z,
            targetRotZ,
            10.0,
            dt
          );
          if (Math.abs(rig.disconnectHandleGroup.rotation.z - targetRotZ) > 0.005) {
            animatingHardware = true;
          }
        }

        // 5. Pneumatic valve actuator indicator positions driven by PLC effectiveValves
        for (let i = 0; i < rig.valveActuatorIndicators.length; i++) {
          const v = rig.valveActuatorIndicators[i];
          const isOpen = Boolean(tel.effectiveValves[v.role]);
          const targetRot = isOpen ? 0 : Math.PI * 0.5;
          v.mesh.rotation.y = THREE.MathUtils.damp(v.mesh.rotation.y, targetRot, 8.5, dt);
          if (Math.abs(v.mesh.rotation.y - targetRot) > 0.006) {
            animatingHardware = true;
          }
        }

        // 6. Advance live fluid simulation clock proportional to PLC flow speed factor
        const isFlowing = tel.flowSpeedFactor > 0.01;
        if (isFlowing) {
          simClock += dt * tel.flowSpeedFactor;
        }

        // 7. VFD Pump shaft rotation proportional to live pump RPM
        if (rig.pumpShaft && tel.pumpRunning && tel.pumpRpm > 0) {
          const rpmRate = (tel.pumpRpm / 2500) * 9.0;
          rig.pumpShaft.rotation.x += dt * rpmRate;
        }

        // 8. Acrylic Rotameter float height driven by live PLC rotameterNorm
        if (rig.rotameterFloat) {
          const bob = isFlowing ? Math.sin(simClock * 5.2) * 0.006 : 0;
          const targetFloatY = -0.15 + tel.rotameterNorm * 0.28 + bob;
          rig.rotameterFloat.position.y = THREE.MathUtils.damp(
            rig.rotameterFloat.position.y,
            targetFloatY,
            6.5,
            dt
          );
          if (Math.abs(rig.rotameterFloat.position.y - targetFloatY) > 0.002) {
            animatingHardware = true;
          }
        }

        // 9. CIP/Backwash Buffer Tank live liquid sight level driven by dynamic simulation
        if (rig.tankLiquidMesh) {
          const baseLevel = Math.min(Math.max(s.cipTankLevelPct / 100, 0.15), 1.0);
          const wave =
            plc.powerOn && !plc.eStopActive && plc.operatingMode !== 'filtration'
              ? Math.sin(simClock * 2.0) * 0.025
              : 0;
          const targetLevel = Math.min(Math.max(baseLevel + wave, 0.15), 1.0);
          rig.tankLiquidMesh.scale.y = THREE.MathUtils.damp(
            rig.tankLiquidMesh.scale.y,
            targetLevel,
            4.5,
            dt
          );
          if (Math.abs(rig.tankLiquidMesh.scale.y - targetLevel) > 0.004) {
            animatingHardware = true;
          }
          const lMat = rig.tankLiquidMesh.material as THREE.MeshStandardMaterial;
          lMat.color.copy(plc.operatingMode === 'cip' ? _cipColor : _bwColor);
        }

        // 9b. Live Cutaway Membrane Cartridge Fouling & Backwash Cleaning Visuals (Zero GC)
        s.foulingCurrent = THREE.MathUtils.damp(s.foulingCurrent, s.foulingTarget, 4.2, dt);
        if (Math.abs(s.foulingCurrent - s.foulingTarget) > 0.004) {
          animatingHardware = true;
        }
        const f = Math.min(Math.max(s.foulingCurrent, 0), 1);
        _baseFiberColor.setHex(rig.membraneBaseColorHex);
        rig.membraneFiberMat.color.copy(_baseFiberColor).lerp(_fouledFiberColor, f * 0.68);
        rig.membraneFiberMat.roughness = 0.52 + f * 0.36;
        if (rig.membraneCakeMat) {
          rig.membraneCakeMat.opacity = f > 0.03 ? f * 0.52 : 0.0;
        }

        // 10. Live Instanced Fluid Flow Tracers along exact 3D pipe & cutaway membrane paths
        rig.flowParticles.visible = plc.powerOn && !plc.eStopActive;
        if (rig.flowParticles.visible) {
          const tracks =
            plc.operatingMode === 'filtration'
              ? [...rig.flowTracks.filtrationFeed, ...rig.flowTracks.filtrationPermeate]
              : plc.operatingMode === 'backwash'
                ? [...rig.flowTracks.backwashSupply, ...rig.flowTracks.backwashReject]
                : rig.flowTracks.cipLoop;

          const count = rig.flowParticleCount;
          for (let i = 0; i < count; i++) {
            const track = tracks[i % tracks.length];
            const phaseOffset = Math.floor(i / tracks.length) / Math.ceil(count / tracks.length);
            const speed = track.kind === 'membrane_core' ? 0.34 : 0.42;
            const u = (simClock * speed + phaseOffset) % 1;
            track.curve.getPointAt(u, _pos);

            if (track.kind === 'membrane_core') {
              const angle = i * 2.39996 + simClock * 1.4;
              const spreadR = 0.02 + (i % 5) * 0.012;
              _pos.x += Math.cos(angle) * spreadR;
              _pos.z += Math.sin(angle) * spreadR * 0.5;
            }

            const sc = track.kind === 'membrane_core' ? 0.85 : 1.0;
            _scale.set(sc, sc, sc);
            _mat4.compose(_pos, _quat, _scale);
            rig.flowParticles.setMatrixAt(i, _mat4);

            if (plc.operatingMode === 'filtration') {
              _color.copy(
                track.kind === 'permeate'
                  ? _permColor
                  : track.kind === 'membrane_core' && u > 0.6
                    ? _permColor
                    : _feedColor
              );
            } else if (plc.operatingMode === 'backwash') {
              _color.copy(track.kind === 'reject' ? _rejectColor : _bwColor);
            } else {
              _color.copy(_cipColor);
            }
            rig.flowParticles.setColorAt(i, _color);
          }
          rig.flowParticles.instanceMatrix.needsUpdate = true;
          if (rig.flowParticles.instanceColor) {
            rig.flowParticles.instanceColor.needsUpdate = true;
          }
        }

        return animatingCamera || animatingExplode || animatingHardware || tel.pumpRunning;
      };

      const scheduleNext = () => {
        if (disposed) return;
        const needsMore =
          lastKinematicsBusy ||
          simStateRef.current.plcTelemetry.pumpRunning ||
          camTransitionRef.current.active ||
          Math.abs(simStateRef.current.explodeCurrent - simStateRef.current.explodeTarget) > 0.002;

        if (isSoftwareGl) {
          afterDraw(() => {
            if (disposed) return;
            if (needsMore) {
              tick();
            } else {
              loopRunning = false;
            }
          });
        } else {
          if (needsMore) {
            frameId = window.requestAnimationFrame(tick);
          } else {
            loopRunning = false;
          }
        }
      };

      const tick = () => {
        if (disposed) return;
        const now = performance.now();
        const dt = Math.min((now - lastTimeMs) / 1000, 0.08);
        lastTimeMs = now;
        lastKinematicsBusy = updateSceneKinematics(dt);
        renderer.render(scene, camera);
        scheduleNext();
      };

      const wakeLoop = () => {
        if (disposed || loopRunning) return;
        loopRunning = true;
        lastTimeMs = performance.now();
        frameId = window.requestAnimationFrame(tick);
      };
      wakeLoopRef.current = wakeLoop;

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
        wakeLoop();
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
        wakeLoop();
      });
      resizeObserver.observe(container);

      wakeLoop();

      return () => {
        disposed = true;
        window.cancelAnimationFrame(frameId);
        if (timerId !== null) window.clearTimeout(timerId);
        resizeObserver.disconnect();
        controls.removeEventListener('start', onControlStart);
        controls.removeEventListener('change', onControlChange);
        controls.dispose();
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('pointermove', onPointerMove);
        renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

        if (machineContainerRef.current) {
          disposeCadGroup(machineContainerRef.current);
          machineContainerRef.current.clear();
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
        machineContainerRef.current = null;
        rigRef.current = null;
        hoveredControlRef.current = null;
      };
    }, []);

    // 2. Rebuild 3D Machine CAD ONLY on geometry-changing props (zero rebuild on VFD/Valve/Mode/E-Stop!)
    useEffect(() => {
      const container = machineContainerRef.current;
      if (!container) return;

      hoveredControlRef.current = null;
      setHoveredControl(null);
      disposeCadGroup(container);
      container.clear();

      const rig = buildFiltrationMachineCad(genome, lowFi, feed, {
        vesselCutaway,
        wireframe,
        operatingMode: simStateRef.current.plcState.operatingMode,
        isSoftwareGl: isSoftwareGlRef.current,
      });

      // Immediately preserve current exploded-view separation across rebuilds
      const exp = simStateRef.current.explodeCurrent;
      if (exp > 0.001) {
        for (const p of rig.explodableParts) {
          p.object.position.copy(p.basePos).addScaledVector(p.explodeOffset, exp);
        }
      }

      // Immediately sync live HMI touchscreen & analog pressure gauge dials on freshly built rig
      updateMachineHmiScreen(
        rig,
        genome,
        lowFi,
        feed,
        simStateRef.current.plcState,
        simStateRef.current.plcTelemetry,
        {
          permeabilityPct: simStateRef.current.permeabilityPct,
          cumulativePermeateM3: simStateRef.current.cumulativePermeateM3,
          foulingIndexPct: simStateRef.current.foulingTarget * 100,
        }
      );
      updateMachinePressureGauges(
        rig,
        simStateRef.current.plcTelemetry.inletPressureBar,
        simStateRef.current.plcTelemetry.tmpBar,
        simStateRef.current.plcTelemetry.permeatePressureBar
      );

      applyMaxTextureAnisotropy(rig.root, maxAnisoRef.current);
      container.add(rig.root);
      rigRef.current = rig;

      if (onSpecsComputed) {
        onSpecsComputed(computeMachineCadSpecs(genome, lowFi, feed, rig.root));
      }

      wakeLoopRef.current();
    }, [genome, lowFi, feed, vesselCutaway, wireframe, onSpecsComputed]);

    // 3. Fast in-place 3D HMI touchscreen + analog pressure gauge updates (zero geometry rebuild)
    useEffect(() => {
      const rig = rigRef.current;
      if (rig) {
        updateMachineHmiScreen(rig, genome, lowFi, feed, plcState, plcTelemetry, {
          permeabilityPct,
          cumulativePermeateM3,
          foulingIndexPct,
        });
        updateMachinePressureGauges(
          rig,
          plcTelemetry.inletPressureBar,
          plcTelemetry.tmpBar,
          plcTelemetry.permeatePressureBar
        );
      }
      wakeLoopRef.current();
    }, [
      plcState,
      plcTelemetry,
      foulingIndexPct,
      cipTankLevelPct,
      permeabilityPct,
      cumulativePermeateM3,
      genome,
      lowFi,
      feed,
      isPlaying,
      explodeFactor,
    ]);

    return (
      <div className="relative w-full h-[460px] lg:h-[510px] border border-slate-200 bg-[#eaf0f6] overflow-hidden">
        {/* Dedicated isolated WebGL mount node (zero React siblings inside) */}
        <div ref={mountRef} className="w-full h-full" data-testid="machine-cad-webgl-mount" />

        {/* Minimal solid bottom-left interactive hover prompt (no backdrop-blur over WebGL) */}
        {hoveredControl && (
          <div
            data-testid="machine-cabinet-hover-tip"
            className="pointer-events-none absolute bottom-3 left-3 px-3 py-1.5 bg-slate-900/95 border border-slate-700 text-[11px] font-mono text-slate-100"
          >
            [Tıkla] {hoveredControl.label}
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

MachineCadViewport3D.displayName = 'MachineCadViewport3D';
