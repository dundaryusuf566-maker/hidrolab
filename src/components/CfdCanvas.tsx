import React, { useEffect, useRef, useState } from 'react';
import type { LbmSolverState } from '../physics/cfdSolver';
import { isCeramicMaterial } from '../physics/lowFidelity';
import type { CfdFieldMode } from '../physics/types';

interface CfdCanvasProps {
  solver: LbmSolverState;
  renderTick: number;
  fieldMode: CfdFieldMode;
  showParticles: boolean;
  showVectors: boolean;
  showAmrGrid?: boolean;
}

interface ProbeReading {
  xUm: number;
  yUm: number;
  isSolid: boolean;
  velocityMmS: number;
  pressureBar: number;
  vorticity: number;
  meshLevel: 'L0 (1×)' | 'L1 (2× AMR)';
  patchReason?: 'pore_throat' | 'high_shear';
}

function sampleVelocityColor(t: number): [number, number, number] {
  // Scientific calibrated deep-navy -> cobalt -> cyan -> amber ramp (high legibility)
  const v = Math.max(0, Math.min(1, t));
  if (v < 0.33) {
    const k = v / 0.33;
    return [
      Math.round(15 + k * (14 - 15)),
      Math.round(23 + k * (116 - 23)),
      Math.round(42 + k * (144 - 42)),
    ];
  }
  if (v < 0.68) {
    const k = (v - 0.33) / 0.35;
    return [
      Math.round(14 + k * (56 - 14)),
      Math.round(116 + k * (189 - 116)),
      Math.round(144 + k * (248 - 144)),
    ];
  }
  const k = (v - 0.68) / 0.32;
  return [
    Math.round(56 + k * (245 - 56)),
    Math.round(189 + k * (158 - 189)),
    Math.round(248 + k * (11 - 248)),
  ];
}

function samplePressureColor(t: number): [number, number, number] {
  // Cool slate-blue (low outlet P) -> sky -> warm cobalt-amber (high feed P)
  const v = Math.max(0, Math.min(1, t));
  if (v < 0.5) {
    const k = v / 0.5;
    return [
      Math.round(30 + k * (14 - 30)),
      Math.round(58 + k * (165 - 58)),
      Math.round(138 + k * (233 - 138)),
    ];
  }
  const k = (v - 0.5) / 0.5;
  return [
    Math.round(14 + k * (234 - 14)),
    Math.round(165 + k * (88 - 165)),
    Math.round(233 + k * (12 - 233)),
  ];
}

function sampleVorticityColor(t: number): [number, number, number] {
  // Diverging blue (-omega) -> neutral slate (0) -> crimson/amber (+omega)
  const v = Math.max(0, Math.min(1, t));
  if (v < 0.5) {
    const k = v / 0.5;
    return [
      Math.round(3 + k * (226 - 3)),
      Math.round(105 + k * (232 - 105)),
      Math.round(161 + k * (240 - 161)),
    ];
  }
  const k = (v - 0.5) / 0.5;
  return [
    Math.round(226 + k * (225 - 226)),
    Math.round(232 + k * (29 - 232)),
    Math.round(240 + k * (72 - 240)),
  ];
}

export const CfdCanvas: React.FC<CfdCanvasProps> = ({
  solver,
  renderTick,
  fieldMode,
  showParticles,
  showVectors,
  showAmrGrid = true,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [probe, setProbe] = useState<ProbeReading | null>(null);
  const [fieldMaxVel, setFieldMaxVel] = useState<number>(1.8);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { nx, ny, solid, ux, uy, rho, speed, vorticity, particles, membraneStartX, membraneEndX } =
      solver;

    const width = canvas.width;
    const height = canvas.height;
    const cellW = width / nx;
    const cellH = height / ny;

    // Determine dynamic range for velocity & vorticity
    let maxSpeed = 0.015;
    let maxVort = 0.012;
    for (let i = 0; i < nx * ny; i++) {
      if (solid[i] === 0) {
        if (speed[i] > maxSpeed) maxSpeed = speed[i];
        const av = Math.abs(vorticity[i]);
        if (av > maxVort) maxVort = av;
      }
    }
    setFieldMaxVel(Number((maxSpeed * 18.5).toFixed(2)));

    // 1. Render smooth fluid field into offscreen ImageData
    const offscreen = document.createElement('canvas');
    offscreen.width = nx;
    offscreen.height = ny;
    const offCtx = offscreen.getContext('2d');
    if (!offCtx) return;
    const img = offCtx.createImageData(nx, ny);
    const data = img.data;
    const rhoSpan = Math.max(solver.rhoIn - solver.rhoOut, 1e-6);

    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const idx = y * nx + x;
        const pIdx = idx * 4;

        let rgb: [number, number, number];
        if (fieldMode === 'velocity') {
          const norm = solid[idx] === 1 ? 0 : Math.pow(Math.min(1, speed[idx] / maxSpeed), 0.7);
          rgb = sampleVelocityColor(norm);
        } else if (fieldMode === 'pressure') {
          const norm = (rho[idx] - solver.rhoOut) / rhoSpan;
          rgb = samplePressureColor(norm);
        } else {
          const norm = solid[idx] === 1 ? 0.5 : 0.5 + (vorticity[idx] / (maxVort * 1.35)) * 0.5;
          rgb = sampleVorticityColor(norm);
        }
        data[pIdx] = rgb[0];
        data[pIdx + 1] = rgb[1];
        data[pIdx + 2] = rgb[2];
        data[pIdx + 3] = 255;
      }
    }

    offCtx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(offscreen, 0, 0, width, height);

    // 2. Overlay true 2x High-Resolution Level-1 AMR fluid fields inside active pore-throat patches
    if (solver.amrEnabled && solver.amrPatches.length > 0) {
      const fineCellW = cellW / 2;
      const fineCellH = cellH / 2;

      for (let pIdx = 0; pIdx < solver.amrPatches.length; pIdx++) {
        const patch = solver.amrPatches[pIdx];
        const iw = patch.cw * 2;
        const ih = patch.ch * 2;
        const pOff = document.createElement('canvas');
        pOff.width = iw;
        pOff.height = ih;
        const pCtx = pOff.getContext('2d');
        if (!pCtx) continue;
        const pImg = pCtx.createImageData(iw, ih);
        const pData = pImg.data;

        for (let dy = 0; dy < ih; dy++) {
          const fy = patch.halo + dy;
          for (let dx = 0; dx < iw; dx++) {
            const fx = patch.halo + dx;
            const fIdx = fy * patch.fnx + fx;
            const dIdx = (dy * iw + dx) * 4;
            let rgb: [number, number, number];
            if (fieldMode === 'velocity') {
              const norm =
                patch.solid[fIdx] === 1
                  ? 0
                  : Math.pow(Math.min(1, patch.speed[fIdx] / maxSpeed), 0.7);
              rgb = sampleVelocityColor(norm);
            } else if (fieldMode === 'pressure') {
              const norm = (patch.rho[fIdx] - solver.rhoOut) / rhoSpan;
              rgb = samplePressureColor(norm);
            } else {
              const norm =
                patch.solid[fIdx] === 1
                  ? 0.5
                  : 0.5 + (patch.vorticity[fIdx] / (maxVort * 1.35)) * 0.5;
              rgb = sampleVorticityColor(norm);
            }
            pData[dIdx] = rgb[0];
            pData[dIdx + 1] = rgb[1];
            pData[dIdx + 2] = rgb[2];
            pData[dIdx + 3] = 255;
          }
        }
        pCtx.putImageData(pImg, 0, 0);
        ctx.drawImage(
          pOff,
          patch.cx0 * cellW,
          patch.cy0 * cellH,
          patch.cw * cellW,
          patch.ch * cellH
        );
      }

      // Track coarse cells covered by AMR so solid walls render at 2x fine resolution there
      const isCeramic = isCeramicMaterial(solver.genome.material);
      const isPtfe = solver.genome.material === 'PTFE';
      const fillBase = isCeramic ? '#e2e8f0' : isPtfe ? '#cbd5e1' : '#334155';
      const fillEdge = isCeramic ? '#94a3b8' : isPtfe ? '#64748b' : '#64748b';
      const wallStroke = isCeramic ? '#475569' : '#0f172a';

      const covered = new Uint8Array(nx * ny);
      for (const patch of solver.amrPatches) {
        for (let dy = 0; dy < patch.ch; dy++) {
          for (let dx = 0; dx < patch.cw; dx++) {
            covered[(patch.cy0 + dy) * nx + (patch.cx0 + dx)] = 1;
          }
        }
      }

      // Draw coarse solid walls outside AMR patches
      for (let y = 0; y < ny; y++) {
        for (let x = membraneStartX; x < membraneEndX; x++) {
          const idx = y * nx + x;
          if (solid[idx] !== 1 || covered[idx] === 1) continue;
          const leftOpen = x > 0 && solid[idx - 1] === 0;
          const rightOpen = x < nx - 1 && solid[idx + 1] === 0;
          const upOpen = solid[((y - 1 + ny) % ny) * nx + x] === 0;
          const dnOpen = solid[((y + 1) % ny) * nx + x] === 0;
          const isEdge = leftOpen || rightOpen || upOpen || dnOpen;
          const rx = x * cellW;
          const ry = y * cellH;
          ctx.fillStyle = isEdge ? fillEdge : fillBase;
          ctx.fillRect(rx, ry, cellW + 0.4, cellH + 0.4);
          if (isEdge) {
            ctx.fillStyle = wallStroke;
            if (leftOpen) ctx.fillRect(rx, ry, 1.2, cellH + 0.4);
            if (rightOpen) ctx.fillRect(rx + cellW - 1.2, ry, 1.2, cellH + 0.4);
            if (upOpen) ctx.fillRect(rx, ry, cellW + 0.4, 1.2);
            if (dnOpen) ctx.fillRect(rx, ry + cellH - 1.2, cellW + 0.4, 1.2);
          }
        }
      }

      // Draw high-resolution 2x fine solid pore walls inside active AMR patches
      for (const patch of solver.amrPatches) {
        const iw = patch.cw * 2;
        const ih = patch.ch * 2;
        for (let dy = 0; dy < ih; dy++) {
          const fy = patch.halo + dy;
          for (let dx = 0; dx < iw; dx++) {
            const fx = patch.halo + dx;
            const fIdx = fy * patch.fnx + fx;
            if (patch.solid[fIdx] !== 1) continue;
            const leftOpen = patch.solid[fIdx - 1] === 0;
            const rightOpen = patch.solid[fIdx + 1] === 0;
            const upOpen = patch.solid[(fy - 1) * patch.fnx + fx] === 0;
            const dnOpen = patch.solid[(fy + 1) * patch.fnx + fx] === 0;
            const isEdge = leftOpen || rightOpen || upOpen || dnOpen;
            const rx = patch.cx0 * cellW + dx * fineCellW;
            const ry = patch.cy0 * cellH + dy * fineCellH;
            ctx.fillStyle = isEdge ? fillEdge : fillBase;
            ctx.fillRect(rx, ry, fineCellW + 0.35, fineCellH + 0.35);
            if (isEdge) {
              ctx.fillStyle = wallStroke;
              if (leftOpen) ctx.fillRect(rx, ry, 1, fineCellH + 0.35);
              if (rightOpen) ctx.fillRect(rx + fineCellW - 1, ry, 1, fineCellH + 0.35);
              if (upOpen) ctx.fillRect(rx, ry, fineCellW + 0.35, 1);
              if (dnOpen) ctx.fillRect(rx, ry + fineCellH - 1, fineCellW + 0.35, 1);
            }
          }
        }
      }
    } else {
      // Standard uniform Level-0 solid porous membrane matrix
      const isCeramic = isCeramicMaterial(solver.genome.material);
      const isPtfe = solver.genome.material === 'PTFE';
      const fillBase = isCeramic ? '#e2e8f0' : isPtfe ? '#cbd5e1' : '#334155';
      const fillEdge = isCeramic ? '#94a3b8' : isPtfe ? '#64748b' : '#64748b';
      const wallStroke = isCeramic ? '#475569' : '#0f172a';

      for (let y = 0; y < ny; y++) {
        for (let x = membraneStartX; x < membraneEndX; x++) {
          const idx = y * nx + x;
          if (solid[idx] !== 1) continue;

          const leftOpen = x > 0 && solid[idx - 1] === 0;
          const rightOpen = x < nx - 1 && solid[idx + 1] === 0;
          const upOpen = solid[((y - 1 + ny) % ny) * nx + x] === 0;
          const dnOpen = solid[((y + 1) % ny) * nx + x] === 0;
          const isEdge = leftOpen || rightOpen || upOpen || dnOpen;

          const rx = x * cellW;
          const ry = y * cellH;
          ctx.fillStyle = isEdge ? fillEdge : fillBase;
          ctx.fillRect(rx, ry, cellW + 0.4, cellH + 0.4);

          if (isEdge) {
            ctx.fillStyle = wallStroke;
            if (leftOpen) ctx.fillRect(rx, ry, 1.2, cellH + 0.4);
            if (rightOpen) ctx.fillRect(rx + cellW - 1.2, ry, 1.2, cellH + 0.4);
            if (upOpen) ctx.fillRect(rx, ry, cellW + 0.4, 1.2);
            if (dnOpen) ctx.fillRect(rx, ry + cellH - 1.2, cellW + 0.4, 1.2);
          }
        }
      }
    }

    // 3. Draw Adaptive Mesh Refinement (AMR) Level-1 Patch Grid Overlay
    if (solver.amrEnabled && showAmrGrid && solver.amrPatches.length > 0) {
      ctx.save();
      for (const patch of solver.amrPatches) {
        const px = patch.cx0 * cellW;
        const py = patch.cy0 * cellH;
        const pw = patch.cw * cellW;
        const ph = patch.ch * cellH;

        // Subtle internal 2x fine mesh ticks inside refined pore-throat patch
        ctx.strokeStyle =
          patch.reason === 'pore_throat'
            ? 'rgba(251, 191, 36, 0.22)'
            : 'rgba(56, 189, 248, 0.24)';
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        for (let sx = 1; sx < 4; sx++) {
          const lx = px + (pw * sx) / 4;
          ctx.moveTo(lx, py);
          ctx.lineTo(lx, py + ph);
        }
        for (let sy = 1; sy < 4; sy++) {
          const ly = py + (ph * sy) / 4;
          ctx.moveTo(px, ly);
          ctx.lineTo(px + pw, ly);
        }
        ctx.stroke();

        // Crisp Level-1 patch perimeter outline
        ctx.strokeStyle =
          patch.reason === 'pore_throat'
            ? 'rgba(251, 191, 36, 0.85)'
            : 'rgba(56, 189, 248, 0.85)';
        ctx.lineWidth = 1.1;
        ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
      }
      ctx.restore();
    }

    // Draw subtle membrane slab boundary guide lines
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    const startPx = membraneStartX * cellW;
    const endPx = membraneEndX * cellW;
    ctx.beginPath();
    ctx.moveTo(startPx, 0);
    ctx.lineTo(startPx, height);
    ctx.moveTo(endPx, 0);
    ctx.lineTo(endPx, height);
    ctx.stroke();
    ctx.restore();

    // Draw sparse calibrated velocity vectors in fluid cells
    if (showVectors) {
      ctx.save();
      ctx.strokeStyle =
        fieldMode === 'vorticity' ? 'rgba(15, 23, 42, 0.55)' : 'rgba(248, 250, 252, 0.6)';
      ctx.lineWidth = 1.1;
      const stepX = 5;
      const stepY = 4;
      for (let y = 2; y < ny - 1; y += stepY) {
        for (let x = 2; x < nx - 1; x += stepX) {
          const idx = y * nx + x;
          if (solid[idx] === 1) continue;
          const vx = ux[idx];
          const vy = uy[idx];
          const mag = Math.hypot(vx, vy);
          if (mag < 0.0008) continue;

          const cx = (x + 0.5) * cellW;
          const cy = (y + 0.5) * cellH;
          const len = Math.min(13, (mag / maxSpeed) * 14 + 2.5);
          const dx = (vx / mag) * len;
          const dy = (vy / mag) * len;

          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + dx, cy + dy);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Draw Lagrangian contaminant particles
    if (showParticles) {
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const px = p.x * cellW;
        const py = p.y * cellH;
        const r = Math.max(2.2, Math.min(4.8, (p.diameterNm / 95) * 3.8));

        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        if (p.status === 'fouled') {
          ctx.fillStyle = '#f43f5e'; // rose-500 fouled/deposited
          ctx.strokeStyle = '#881337';
        } else if (p.status === 'rejected') {
          ctx.fillStyle = '#f59e0b'; // amber-500 sterically rejected
          ctx.strokeStyle = '#78350f';
        } else if (p.status === 'permeated') {
          ctx.fillStyle = '#10b981'; // emerald-500 permeated small solute
          ctx.strokeStyle = '#064e3b';
        } else {
          ctx.fillStyle = '#f8fafc'; // flowing feed colloid
          ctx.strokeStyle = '#0f172a';
        }
        ctx.lineWidth = 1;
        ctx.fill();
        ctx.stroke();
      }
    }

    // Zone labels directly inside canvas top strip
    ctx.save();
    ctx.font = '600 11px "IBM Plex Mono", monospace';
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(8, 8, 122, 22);
    ctx.fillRect(startPx + 6, 8, Math.max(122, endPx - startPx - 12), 22);
    ctx.fillRect(width - 134, 8, 126, 22);

    ctx.fillStyle = '#f8fafc';
    ctx.fillText('FEED (P_in)', 14, 23);
    ctx.fillText(`MEMBRANE (${solver.genome.thicknessUm.toFixed(0)} µm)`, startPx + 12, 23);
    ctx.fillText('PERMEATE (P_out)', width - 126, 23);
    ctx.restore();
  }, [solver, renderTick, fieldMode, showParticles, showVectors, showAmrGrid]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    const relY = (e.clientY - rect.top) / rect.height;
    const gxFloat = Math.max(0, Math.min(solver.nx - 0.001, relX * solver.nx));
    const gyFloat = Math.max(0, Math.min(solver.ny - 0.001, relY * solver.ny));
    const gx = Math.floor(gxFloat);
    const gy = Math.floor(gyFloat);

    const totalLenUm =
      solver.genome.thicknessUm * (solver.nx / Math.max(solver.membraneEndX - solver.membraneStartX, 1));
    const rhoSpan = Math.max(solver.rhoIn - solver.rhoOut, 1e-6);

    // Sample directly from 2x Level-1 AMR fine sub-grid if cursor lies inside a refined patch
    if (solver.amrEnabled && solver.amrPatches.length > 0) {
      const hitPatch = solver.amrPatches.find(
        (p) => gx >= p.cx0 && gx < p.cx0 + p.cw && gy >= p.cy0 && gy < p.cy0 + p.ch
      );
      if (hitPatch) {
        const fx = hitPatch.halo + Math.min(hitPatch.cw * 2 - 1, Math.floor((gxFloat - hitPatch.cx0) * 2));
        const fy = hitPatch.halo + Math.min(hitPatch.ch * 2 - 1, Math.floor((gyFloat - hitPatch.cy0) * 2));
        const fIdx = fy * hitPatch.fnx + fx;
        const normP = Math.max(0, Math.min(1, (hitPatch.rho[fIdx] - solver.rhoOut) / rhoSpan));
        setProbe({
          xUm: Number(((gxFloat / solver.nx) * totalLenUm).toFixed(1)),
          yUm: Number(((gyFloat / solver.ny) * totalLenUm * (solver.ny / solver.nx)).toFixed(1)),
          isSolid: hitPatch.solid[fIdx] === 1,
          velocityMmS: Number((hitPatch.speed[fIdx] * 18.5).toFixed(2)),
          pressureBar: Number((normP * solver.feed.operatingTmpBar).toFixed(2)),
          vorticity: Number((hitPatch.vorticity[fIdx] * 100).toFixed(2)),
          meshLevel: 'L1 (2× AMR)',
          patchReason: hitPatch.reason,
        });
        return;
      }
    }

    const idx = gy * solver.nx + gx;
    const normP = Math.max(0, Math.min(1, (solver.rho[idx] - solver.rhoOut) / rhoSpan));

    setProbe({
      xUm: Number(((gxFloat / solver.nx) * totalLenUm).toFixed(1)),
      yUm: Number(((gyFloat / solver.ny) * totalLenUm * (solver.ny / solver.nx)).toFixed(1)),
      isSolid: solver.solid[idx] === 1,
      velocityMmS: Number((solver.speed[idx] * 18.5).toFixed(2)),
      pressureBar: Number((normP * solver.feed.operatingTmpBar).toFixed(2)),
      vorticity: Number((solver.vorticity[idx] * 100).toFixed(2)),
      meshLevel: 'L0 (1×)',
    });
  };

  const legendLabels =
    fieldMode === 'velocity'
      ? {
          title: 'Velocity |u| (mm/s)',
          min: '0.00',
          mid: (fieldMaxVel * 0.5).toFixed(2),
          max: fieldMaxVel.toFixed(2),
        }
      : fieldMode === 'pressure'
        ? {
            title: 'Pressure (bar)',
            min: '0.00',
            mid: (solver.feed.operatingTmpBar * 0.5).toFixed(2),
            max: solver.feed.operatingTmpBar.toFixed(2),
          }
        : { title: 'Vorticity ω (s⁻¹)', min: '-Max', mid: '0.0', max: '+Max' };

  const legendGradient =
    fieldMode === 'velocity'
      ? 'linear-gradient(90deg, #0f172a 0%, #0e7490 35%, #38bdf8 68%, #f59e0b 100%)'
      : fieldMode === 'pressure'
        ? 'linear-gradient(90deg, #1e3a8a 0%, #0ea5e9 50%, #ea580c 100%)'
        : 'linear-gradient(90deg, #0369a1 0%, #e2e8f0 50%, #e11d48 100%)';

  return (
    <div className="relative flex flex-col">
      <div className="relative w-full overflow-hidden border border-slate-200 bg-slate-900">
        <canvas
          ref={canvasRef}
          width={832}
          height={392}
          data-testid="cfd-canvas"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setProbe(null)}
          className="block w-full h-auto cursor-crosshair"
        />

        {probe && (
          <div className="pointer-events-none absolute bottom-2.5 left-2.5 bg-slate-950/90 px-3 py-1.5 text-[11px] font-mono tabular-nums text-slate-100 border border-slate-700">
            <span className={probe.meshLevel === 'L1 (2× AMR)' ? 'text-amber-300 font-semibold' : 'text-slate-400'}>
              {probe.meshLevel}
            </span>
            <span className="mx-2 text-slate-500">|</span>
            <span>
              x={probe.xUm} µm · y={probe.yUm} µm
            </span>
            <span className="mx-2 text-slate-500">|</span>
            {probe.isSolid ? (
              <span className="text-slate-300">Solid Matrix ({solver.genome.material})</span>
            ) : (
              <span>
                |u|={probe.velocityMmS} mm/s · P={probe.pressureBar} bar · ω={probe.vorticity}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Calibrated Scale Legend & Particle / AMR Key */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600">
        <div className="flex items-center gap-3">
          <span className="font-mono text-[11px] text-slate-500">{legendLabels.title}</span>
          <div className="flex flex-col w-40">
            <div className="h-2 w-full border border-slate-300" style={{ background: legendGradient }} />
            <div className="flex items-center justify-between mt-0.5 font-mono text-[10px] tabular-nums text-slate-500">
              <span>{legendLabels.min}</span>
              <span>{legendLabels.mid}</span>
              <span>{legendLabels.max}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3.5 text-[11px] text-slate-600">
          {solver.amrEnabled && showAmrGrid && (
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-amber-800">
              <span className="inline-block h-2.5 w-2.5 border border-amber-500 bg-amber-100/50" />
              L1 2× Throat Grid ({solver.amrPatches.length} blocks)
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-slate-50 border border-slate-900" />
            In flow
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-500 border border-amber-900" />
            Retained
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-rose-500 border border-rose-900" />
            Fouled (Cake)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500 border border-emerald-900" />
            Passed
          </span>
        </div>
      </div>
    </div>
  );
};
