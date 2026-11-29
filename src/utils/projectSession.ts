import {
  ALL_MATERIALS,
  FEED_PROFILES,
  sanitizeAllowedMaterials,
  sanitizeCustomFeed,
  sanitizeMaterialCostOverrides,
} from '../physics/lowFidelity';
import type {
  AmrSensitivity,
  CollisionScheme,
  EvaluatedCandidate,
  FeedProfile,
  FeedScenarioId,
  GenerationSummary,
  MaterialCostOverrides,
  OptimizationWeights,
  PolymerMaterial,
} from '../physics/types';

export const SESSION_STORAGE_KEY = 'hidrolab_workspace_session_v1';
export const PROJECT_SCHEMA_VERSION = 'hidrolab-project-v1';

export interface HidroLabProjectSession {
  schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  savedAtIso: string;
  feedId: FeedScenarioId;
  customFeed: FeedProfile;
  weights: OptimizationWeights;
  populationSize: number;
  mutationRate: number;
  autoCfdEvery: number;
  generation: number;
  nextSeed: number;
  selectedId: string;
  amrEnabled: boolean;
  amrSensitivity: AmrSensitivity;
  collisionScheme: CollisionScheme;
  population: EvaluatedCandidate[];
  history: GenerationSummary[];
  /** User-specified material costs ($/m²). Optional for files saved before the 11-material catalogue. */
  materialCostOverrides?: MaterialCostOverrides;
  /** Materials the GA agent explores. Optional (defaults to the full catalogue). */
  allowedMaterials?: PolymerMaterial[];
}

const VALID_FEED_IDS = new Set<FeedScenarioId>([
  'textile',
  'oily',
  'municipal_mbr',
  'pharma',
  'heavy_metal',
  'custom',
]);

/**
 * Serializes the active HidroLab research workspace to pretty-printed JSON.
 */
export function serializeProjectSession(
  session: Omit<HidroLabProjectSession, 'schemaVersion' | 'savedAtIso'>
): string {
  const payload: HidroLabProjectSession = {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    savedAtIso: new Date().toISOString(),
    ...session,
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Strictly parses and validates a HidroLab project JSON string (from file import or localStorage).
 * Returns null if the payload is malformed or incompatible.
 */
export function parseProjectSession(rawJson: string): HidroLabProjectSession | null {
  try {
    const parsed = JSON.parse(rawJson) as Partial<HidroLabProjectSession> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.schemaVersion !== PROJECT_SCHEMA_VERSION) return null;
    if (!parsed.feedId || !VALID_FEED_IDS.has(parsed.feedId)) return null;
    if (!Array.isArray(parsed.population) || parsed.population.length < 4) return null;
    if (!Array.isArray(parsed.history) || parsed.history.length < 1) return null;

    // Every candidate must reference a material known to this build (guards MATERIAL_SPECS lookups)
    const knownMaterials = new Set<string>(ALL_MATERIALS);
    if (!parsed.population.every((c) => knownMaterials.has(c?.genome?.material as string))) return null;

    // Validate critical candidate structure
    const first = parsed.population[0];
    if (
      !first?.genome?.id ||
      typeof first.genome.poreDiameterNm !== 'number' ||
      typeof first.lowFi?.fitness !== 'number'
    ) {
      return null;
    }

    const customFeed = sanitizeCustomFeed(parsed.customFeed ?? FEED_PROFILES.custom);
    const weights: OptimizationWeights = {
      flux: typeof parsed.weights?.flux === 'number' ? parsed.weights.flux : 0.3,
      rejection: typeof parsed.weights?.rejection === 'number' ? parsed.weights.rejection : 0.35,
      antiFouling:
        typeof parsed.weights?.antiFouling === 'number' ? parsed.weights.antiFouling : 0.2,
      efficiency: typeof parsed.weights?.efficiency === 'number' ? parsed.weights.efficiency : 0.15,
    };

    const selectedExists = parsed.population.some((c) => c.genome.id === parsed.selectedId);

    return {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      savedAtIso: typeof parsed.savedAtIso === 'string' ? parsed.savedAtIso : new Date().toISOString(),
      feedId: parsed.feedId,
      customFeed,
      weights,
      populationSize:
        typeof parsed.populationSize === 'number' && parsed.populationSize >= 12
          ? parsed.populationSize
          : parsed.population.length,
      mutationRate: typeof parsed.mutationRate === 'number' ? parsed.mutationRate : 0.25,
      autoCfdEvery: typeof parsed.autoCfdEvery === 'number' ? parsed.autoCfdEvery : 3,
      generation: typeof parsed.generation === 'number' && parsed.generation >= 1 ? parsed.generation : 1,
      nextSeed: typeof parsed.nextSeed === 'number' ? parsed.nextSeed : 202604,
      selectedId: selectedExists ? (parsed.selectedId as string) : first.genome.id,
      amrEnabled: typeof parsed.amrEnabled === 'boolean' ? parsed.amrEnabled : true,
      amrSensitivity:
        parsed.amrSensitivity === 'low' ||
        parsed.amrSensitivity === 'balanced' ||
        parsed.amrSensitivity === 'high'
          ? parsed.amrSensitivity
          : 'balanced',
      collisionScheme: parsed.collisionScheme === 'BGK' ? 'BGK' : 'TRT',
      population: parsed.population,
      history: parsed.history,
      materialCostOverrides: sanitizeMaterialCostOverrides(parsed.materialCostOverrides),
      allowedMaterials: sanitizeAllowedMaterials(parsed.allowedMaterials),
    };
  } catch {
    return null;
  }
}

export function saveSessionToStorage(
  session: Omit<HidroLabProjectSession, 'schemaVersion' | 'savedAtIso'>
): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, serializeProjectSession(session));
    return true;
  } catch {
    return false;
  }
}

export function loadSessionFromStorage(): HidroLabProjectSession | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    return parseProjectSession(raw);
  } catch {
    return null;
  }
}
