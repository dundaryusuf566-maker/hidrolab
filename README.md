# HidroLab — Industrial Wastewater Membrane Design, CFD & Live Machine Simulation Lab

**HidroLab** is an integrated engineering lab for industrial wastewater treatment. It designs porous membrane architectures with AI-driven multi-objective evolutionary optimization, validates them with a high-fidelity **D2Q9-TRT AMR CFD** solver, tests them live in **parametric 3D CAD** and a **3D filtration machine simulation**, and evaluates CapEx/OpEx economics and pore lifetime with a **plant digital twin**.

> **Live demo:** https://dundaryusuf566-maker.github.io/hidrolab/ · **Devpost:** Creators AI Winter Challenge 2026
>
> **Note:** the user interface is currently in Turkish. Tab names: *Evrim Motoru* (Evolution Engine), *CAD Modeli* (CAD Model), *Makine Simülasyonu* (Machine Simulation), *CFD Doğrulama* (CFD Validation), *Pareto Arşivi* (Pareto Archive), *Tesis İkizi* (Plant Twin).

## Summary

**HidroLab** is a browser-based engineering lab for designing porous filtration membranes for **industrial wastewater treatment**. Instead of trial-and-error lab casting, an engineer can explore thousands of membrane designs in minutes and follow a chosen design from the pore scale up to a full treatment plant.

**Problem.** Industrial effluents (textile dye-houses, oily petrochemical streams, electroplating/heavy-metal, municipal MBR, pharma) foul membranes quickly. Choosing material, pore size, porosity and surface chemistry is a multi-objective trade-off between flux, rejection, fouling resistance, energy and lifecycle cost. Today that trade-off is usually explored with slow and expensive experiments.

**How it works.**
1. **Evolution engine.** A memetic NSGA-II (μ+λ survival, Deb constraint-domination, Latin-hypercube start) evolves a 9-gene membrane genome across an **11-material catalogue** (7 polymers, 4 ceramics) with **user-editable material costs**. Designs are scored on flux, rejection (log-passage), fouling, specific energy and lifecycle membrane cost per m³.
2. **2D pore-scale CFD.** A D2Q9 two-relaxation-time Lattice-Boltzmann solver with 2× adaptive mesh refinement and particle tracking checks the analytical model and feeds fouling signals back into the search.
3. **Parametric 3D CAD.** Membrane patch, single pore, print-ready 47 mm / 2510 cartridges (binary STL) and a filtration skid with BOM export.
4. **Live machine simulation.** PLC/HMI logic, Hermia fouling, automatic backwash/CIP cycles and fault injection.
5. **Plant digital twin.** Coagulation + UF + NF/RO train, pore-fatigue lifetime, CapEx/OpEx, NPV and 1-year ROI, all driven by one consistent membrane lifetime.

**Tech.** React 19 + TypeScript, Vite, Tailwind CSS v4, Three.js. Runs fully client-side (no backend, no API keys). 32 automated tests (`npm test`) cover the physics, optimizer, economics and session I/O, and run on every push via GitHub Actions.

**Scope & limitations.** HidroLab is a **screening / decision-support tool**. Its analytical models are calibrated engineering correlations, material properties and default prices are indicative (and editable), and the "ISO/ASTM" panels are model-based proxy checks, **not certification**. Designs should be validated experimentally before manufacture.

### Development history & AI assistance (originality disclosure)

- HidroLab is a **recent project** by the author, started shortly before this submission.
- Concept, domain scope, requirements and testing direction: **project author**.
- The application code was generated iteratively with help from **Google AI Studio's coding agent**, under the author's direction.
- Review and extension with **Claude (Anthropic)** during the challenge: bug fixes (constraint handling in the optimizer, one consistent membrane lifetime across the economics panels, React state-update side effects), μ+λ NSGA-II survival, calibrated soft-saturating scoring, the 11-material catalogue with user-editable costs, additional tests and the CI / GitHub Pages deployment.

### Quick start

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # physics, optimizer, economics & session tests
npm run build      # production build
```

---

## Core Modules

### 1. Evolution Engine — Memetic NSGA-II + LHS + Closed-Loop CFD-Guided Agent (`Evrim Motoru`)
- **9-dimensional membrane genome**: material (11-material catalogue — polymers: `PVDF`, `PES`, `PSf`, `PAN`, `CA`, `PP`, `PTFE`; ceramics: `α-Al₂O₃`, `TiO₂`, `ZrO₂`, `SiC`), pore diameter (`d_p`), porosity (`ε`), active thickness (`δ`), tortuosity (`τ`), taper (asymmetry) ratio, active skin thickness (`δ_skin`), ASTM pore-size spread (`σ_p`), water contact angle (`θ`) and surface zeta potential (`ζ`).
- **Stratified Latin Hypercube Sampling (LHS)** for the initial population covers every allowed material and the full physical design space evenly.
- **Memetic NSGA-II (μ+λ) + local coordinate polishing**: parents and offspring compete in one pool. Survivors are selected from Pareto fronts with Deb constraint-domination (a feasible design always dominates an infeasible one) over 5 objectives (flux, rejection, fouling resistance, specific energy, lifecycle membrane cost per m³), then by crowding distance. The user-weighted champion is always preserved. Hypervolume, population diversity and a stagnation-aware adaptive mutation (`σ`) speed up convergence.
- **Material catalogue & user-defined costs**: mechanical (E, tensile/flexural strength, K_IC), chemical (CIP/chlorine budget), max. TMP, max. operating temperature, service life and module area for every material are kept in one table (`MATERIAL_SPECS`). `$/m²` prices are indicative and can be changed per material in the "Malzeme Kataloğu & Maliyet" (Material Catalogue & Cost) panel (`setMaterialCostOverrides`). The materials the agent explores are selected in the same panel. Prices and the material set are saved in the project `.json` file. The cost objective is the membrane replacement cost per m³ of permeate over the material's service life. The best design of each material is kept as a niche in the population (at most 1/3 of it), so alternative materials stay comparable in the Pareto Archive.
- **Calibrated fitness score**: all objectives are normalized to their targets and scored with soft-saturating curves (`1 − e^(−1.897·r)`, 85 points at target). Rejection is scored in log-passage (LRV-like) space; surface hydration and zeta (Donnan) exclusion reduce steric passage multiplicatively; cost is measured as lifecycle cost per m³ rather than raw $/m². Designs therefore no longer tie at the 100-point ceiling, and the objective weights genuinely steer the search.
- **Closed-loop CFD feedback**: internal-fouling and flux-deviation signals from the D2Q9-TRT solver steer the mutation direction of the next generations toward a surface-sieving architecture.
- **5 built-in + custom plant/lab wastewater profiles**: textile dye-house, petrochemical oily emulsion, heavy metal & electroplating, municipal MBR bioreactor, pharma & chemical fine colloids, plus a user-defined lab profile (`TSS`, `COD`, heavy metals, `TDS`, temperature, `TMP`, particle size).
- **Project session save / load (`.json`)**: the full evolution history, active genome, wastewater scenario, CFD results and plant configuration are saved and restored as a single file (`projectSession.ts`).
- **Industrial standards proxy audit**: model-based checks for ASTM F316 pore uniformity, EPA log removal value (LRV), Loeb-Sourirajan skin resistance and an ISO/ASTM "Class A" (5/5) gate. These are screening proxies, not certification.

### 2. Parametric 3D Membrane, Print-Ready Cartridge & Microstructure CAD Studio (`CAD Modeli`)
- **Print-ready membrane cartridge CAD (`printableMembraneCad.ts`)**: a **47 mm lab cassette** and a **2510 industrial spiral-style cartridge** that can be 3D printed for lab or plant filtration lines; Z-up **binary STL** export, a 3D-printability audit and a manufacturing spec sheet (`.txt`).
- **Membrane cross-section patch & single-pore CAD (`membraneCad.ts`)**: active skin, sponge-like sublayer, phase-inversion macrovoids (`PhaseInversion_Macrovoid_Cavities`), non-woven support fibers, surface pore chamfer rings, EPDM sealing O-ring, a vertex-colored Loeb-Sourirajan single-pore section, an electrical double-layer zeta halo (`EDL_Zeta_Layer`) and a reference colloid cluster.
- **Manufacturability & mechanical stress analysis by material class (`materialStressAnalysis.ts`, `CadMaterialStressCard.tsx`)**: for **polymer** (Gibson-Ashby), **ceramic** (Rice-Duckworth + Weibull brittleness) and **composite** (Halpin-Tsai fiber / nano-Al₂O₃ reinforcement) classes, it computes a manufacturability score (0–100), effective tensile/flexural strength, operating von Mises stress, burst pressure, safety factor and a side-by-side comparison of the three classes, using each material's own properties.
- **3D microstructure texture & surface roughness layer (`microstructureLayer.ts`)**: highlights the selected material class's pore density (`pores/µm²`) and surface roughness (`Ra / Rq nm`) with procedural height/normal maps and 3D surface relief in every CAD mode, without changing the triangles or bytes of the structural STL export.
- **Real-time section & export**: live cut-away ratio, wireframe view, flow guides, microstructure toggle and **ASCII / binary STL** export.

### 3. Live 3D Filtration Machine Simulation & Hybrid PLC/HMI (`Makine Simülasyonu`)
- **3D filtration skid CAD (`HL-UF8060-4V`)**: AISI 304 frame, lifting eyebolts (`Skid_Lifting_Eyebolts`), 4 vertical 8" ASME UF pressure vessels (V-01 with a live cut-away window), VFD feed pump, 5 pneumatic butterfly valves (`XV-101`..`XV-105`), 650 L CIP tank, analog pressure gauges, rotameter, 4-tier stack light and an IP65 PLC cabinet (`PLC_CableGland_Row`).
- **Hybrid 3D panel & PLC/HMI interaction**: the 12" HMI screen, emergency stop (E-Stop) button and main switch in the 3D scene are directly clickable; VFD affinity laws (`25–50 Hz`), manual valve interlocks (*dead-head* over-pressure alarm `ALM-HH-TMP`), E-Stop safety cut-off (`ALM-ESTP`) and an event log run live.
- **Membrane-coupled dynamic simulation engine & field fault injection (`machineSim.ts`)**:
  - **Hermia reversible cake + irreversible internal clogging** kinetics, driven by the active membrane's pore diameter, porosity, taper and hydrophilicity.
  - **Vogel-Fulcher-Tammann (VFT)** temperature-dependent water viscosity `μ(T)`, instantaneous TMP rise, permeability decline, cumulative treated water (`m³`), energy (`kWh`), effluent quality (`TSS / COD / removal %`) and the 650 L CIP tank level.
  - An autonomous **Filtration → Backwash (BW) → Chemical CIP** PLC cycle triggered by TMP and permeability thresholds, and live **field fault injection** (fiber break, pollution shock, pump cavitation, etc.).
- **Side-by-side live cockpit & in-machine parameter interface**:
  - Left: the live 3D machine. Membrane fibers in the V-01 cut-away change color/roughness as fouling grows, a semi-transparent `ActiveMembrane_FoulingCakeSleeve` cake layer builds up and is cleared during BW/CIP, and the 3D HMI screen, gauges, rotameter and CIP tank level update in sync.
  - Right: simulation speed (`1× / 10× / 60×`), `+30 min` step, a live dual-axis sensor chart (`TMP · Permeability · Fouling`) and a two-tab control interface: **Process & Automation**, and **Membrane Cartridge**, which swaps the cartridge while the machine runs.
- **Production outputs**: one-click machine **STL** and a 9-subassembly **bill of materials (BOM `.csv`)** export.

### 4. High-Fidelity 2D Pore CFD Validation (`CFD Doğrulama`)
- **D2Q9-TRT + 2× AMR LBM solver**: viscosity-independent wall accuracy with the magic parameter $\Lambda = 3/16$, 2× adaptive mesh refinement with acoustic viscosity scaling (AMR L1 throat blocks), `velocity |u|`, `pressure ΔP` and `vorticity` field views, velocity vectors and colloid particle tracking.
- **Pollutant accumulation chart**: plots, live, the number of particles forming the surface cake vs. clogging pores internally, the pore clogging ratio (%) and the specific pollutant mass (`mg/m²`).
- **Full flow-field CSV export**: 17-column physical data for every L0 + 2× AMR L1 cell (`ux`, `uy`, `speed_mm_s`, `pressure_bar`, `vorticity_lat`, `wall_shear_pa`, `zone`, etc.), V&V metadata, Excel-friendly delimiter (`;` + UTF-8 BOM) and a particle/fouling time-series CSV.

### 5. Pareto Archive (`Pareto Arşivi`)
- Compares the whole Pareto front of the evolved population by flux, rejection, fouling resistance, specific energy (SEC), safety factor (SF) and ISO/ASTM Class-A status, with an A/B benchmark (NPV, LWC, payback, lifetime) and one-click CFD validation.

### 6. Industrial Plant Digital Twin & Financial Projection (`Tesis İkizi`)
- **Full-train process simulation**: in-line coagulation (`PAC / FeCl₃`), UF membrane stage, NF/RO heavy-metal polishing stage, backwash and CIP cycles; discharge-limit (SKKY, Turkish water pollution control regulation) and process-reuse checks.
- **Pore fatigue analysis (expected lifetime in days)**: a Palmgren-Miner cumulative damage model combines fouling, chemical CIP wear and mechanical/pressure fatigue to estimate the selected membrane's lifetime in days; it offers 3 pollution-load scenarios (`0.7×`, `1.0×`, `2.2×`) and an integrity degradation curve.
- **Financial projection — 1-year OPEX & return on investment (ROI) (`financialProjection.ts`, `FinancialProjectionCard.tsx`)**: combines the fatigue-based membrane lifetime (annual membrane replacement reserve) with live specific energy consumption (kWh/m³) to compute total 1-year OPEX, monthly/unit cost (`$/m³`), estimated payback (years/months), first-year ROI %, a 12-month cumulative OPEX vs. water-benefit chart, and a sensitivity matrix for an electricity tariff increase (`+25%`) and a heavy pollution shock.
- **Single source of membrane lifetime**: the lifetime from the pore fatigue analysis (Palmgren-Miner) is shared by CapEx/OpEx, NPV, capacity scaling, the Pareto benchmark and the 1-year financial projection (`PlantEconomicsInputs.membraneLifetimeYearsOverride`).
- **Non-linear capacity scaling & multi-year CapEx/OpEx**: a slider for daily capacity (`500 – 10,000 m³/day`), **six-tenths rule** economy-of-scale curves and 5/10/15-year NPV/amortization analysis; all plant data exports as a `.json` report in one click.

---

## Project Structure

```text
├── index.html
├── metadata.json
├── package.json
├── vite.config.ts
├── .github/workflows/ci-pages.yml          # Type-check, tests and GitHub Pages deployment
└── src/
    ├── App.tsx                                 # App shell and the 6 lab tabs
    ├── main.tsx                                # React entry point
    ├── index.css                               # Tailwind CSS v4 configuration
    ├── utils/
    │   └── projectSession.ts                   # Project session JSON save / load validator
    ├── cad/
    │   ├── membraneCad.ts                      # Parametric 3D membrane patch & single-pore CAD + STL
    │   ├── printableMembraneCad.ts             # Print-ready 47 mm cassette & 2510 cartridge CAD + binary STL
    │   ├── microstructureLayer.ts              # Polymer/ceramic/composite 3D microstructure & roughness layer
    │   └── filtrationMachineCad.ts             # 3D filtration machine CAD + 3D HMI + BOM CSV
    ├── physics/
    │   ├── types.ts                            # Shared engineering & simulation data types
    │   ├── lowFidelity.ts                      # Material catalogue, Darcy/Loeb-Sourirajan, Ferry rejection, ASTM/EPA proxies
    │   ├── geneticAgent.ts                     # Memetic NSGA-II (μ+λ) + LHS + CFD-guided evolution engine
    │   ├── cfdSolver.ts                        # D2Q9-TRT + 2× AMR LBM CFD solver + CSV export
    │   ├── materialStressAnalysis.ts           # Polymer/ceramic/composite manufacturability & stress analysis
    │   ├── machinePlc.ts                       # IP65 PLC/HMI, VFD affinity laws & valve interlock logic
    │   ├── machineSim.ts                       # Membrane-coupled dynamic machine simulation & fault injection
    │   ├── plantTwin.ts                        # Plant twin, CapEx/OpEx scaling & pore fatigue
    │   ├── financialProjection.ts              # Lifetime & energy based 1-year OPEX and ROI projection engine
    │   └── physics.test.ts                     # 32 physics, math, CFD, CAD, finance and machine tests
    └── components/
        ├── LabControlPanel.tsx                 # Wastewater profile, custom lab input, session, material catalogue & 9D genome controls
        ├── EvolutionCharts.tsx                 # Evolutionary convergence and Pareto front charts
        ├── CadStudioView.tsx                   # 3D membrane, cartridge, microstructure & material CAD studio
        ├── CadViewport3D.tsx                   # Three.js membrane CAD + 3D microstructure scene
        ├── CadMaterialStressCard.tsx           # Material-class manufacturability & stress analysis card
        ├── MachineCadStudioView.tsx            # Side-by-side live 3D machine simulation cockpit
        ├── MachineCadViewport3D.tsx            # Three.js live machine + raycast 3D panel + cake effect
        ├── MachineSimControlPanel.tsx          # In-machine process/membrane/fault UI & live sensor chart
        ├── MachinePlcHmiConsole.tsx            # Hybrid 12" IP65 PLC/HMI operator console
        ├── CfdCanvas.tsx                       # 2D CFD flow field, vectors, AMR grid & particle canvas
        ├── CfdValidationView.tsx               # CFD validation, V&V audit & CSV export UI
        ├── PollutantAccumulationChart.tsx      # Pollutant accumulation & clogging over time chart
        ├── ParetoArchiveView.tsx               # Population and Pareto archive table
        ├── PlantDigitalTwinView.tsx            # Plant digital twin main view
        ├── PoreFatigueCard.tsx                 # Pore fatigue analysis & lifetime-in-days card
        ├── FinancialProjectionCard.tsx         # 1-year OPEX, ROI payback & sensitivity card
        ├── CapacityScalingChart.tsx            # Non-linear daily capacity vs CapEx/OpEx chart
        └── CapexOpexPanel.tsx                  # Multi-year CapEx/OpEx, NPV & energy projection panel
```

---

## Local Setup

The app runs entirely client-side; it needs no API key, database or external server.

### Requirements
- **Node.js 20.19+** (or **22+**)
- **npm** (or **bun**, which uses the committed `bun.lock`)

### Commands

```bash
# Install dependencies
npm install

# Start the dev server (http://localhost:3000)
npm run dev

# TypeScript type check
npm run lint

# Production build (Vite)
npm run build

# 32-test physics, math, CFD, CAD, finance and machine suite
npm test
```

---

## Verification & Tests

- **Unit tests (`src/physics/physics.test.ts`)**: 32 tests covering the 11-material catalogue, user cost overrides, the operating-temperature gate, GA material subsets, session round-trips, calibrated soft-saturating scoring, μ+λ NSGA-II environmental selection, feasibility-first ranking with Deb constraint-domination, consistency of the fatigue-based membrane lifetime between CapEx/OpEx and the financial projection, Ferry steric rejection, Darcy/Loeb-Sourirajan physics, memetic NSGA-II + LHS + CFD feedback, D2Q9-TRT 2× AMR CFD and CSV export, 3D membrane / print-ready cartridge / machine CAD, STL and BOM, the 3D microstructure layer and STL invariance, polymer/ceramic/composite manufacturability and stress analysis, hybrid PLC/HMI safety interlocks, field fault injection, a mathematical/dimensional verification audit, non-linear CapEx/OpEx scaling, pore fatigue analysis and the 1-year OPEX & ROI projection.
- **Continuous integration**: every push to `main` runs `npm run lint` and `npm test` and deploys the production build to GitHub Pages (`.github/workflows/ci-pages.yml`).
