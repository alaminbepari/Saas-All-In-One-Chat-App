import { isChatCapableModel } from './billingLogic';
import type { AIModelRecord } from './types';

export type AIProviderFamilyId = 'chatgpt' | 'gemini' | 'claude' | 'grok';
export type AdminModelGroupId = AIProviderFamilyId | 'image' | 'video';

export type ProviderFamilyVisibilityMap = Record<AIProviderFamilyId, boolean>;

export interface AIProviderFamilyMeta {
  id: AIProviderFamilyId;
  label: string;
  shortLabel: string;
  subtitle: string;
}

export interface AdminModelGroupSection {
  id: AdminModelGroupId;
  label: string;
  subtitle: string;
  isChatProviderFamily: boolean;
  models: AIModelRecord[];
  activeCount: number;
  totalCount: number;
}

export const DEFAULT_PROVIDER_FAMILY: AIProviderFamilyId = 'chatgpt';

export const DEFAULT_PROVIDER_FAMILY_VISIBILITY: ProviderFamilyVisibilityMap = {
  chatgpt: true,
  gemini: true,
  claude: true,
  grok: true,
};

export const AI_PROVIDER_FAMILIES: readonly AIProviderFamilyMeta[] = [
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    shortLabel: 'ChatGPT',
    subtitle: 'OpenAI GPT models via OpenRouter',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    shortLabel: 'Gemini',
    subtitle: 'Google Gemini models via OpenRouter',
  },
  {
    id: 'claude',
    label: 'Claude',
    shortLabel: 'Claude',
    subtitle: 'Anthropic Claude models via OpenRouter',
  },
  {
    id: 'grok',
    label: 'Grok',
    shortLabel: 'Grok',
    subtitle: 'xAI Grok models via OpenRouter',
  },
] as const;

export function isProviderFamilyId(value: string): value is AIProviderFamilyId {
  return value === 'chatgpt' || value === 'gemini' || value === 'claude' || value === 'grok';
}

export function isAdminModelGroupId(value: string): value is AdminModelGroupId {
  return isProviderFamilyId(value) || value === 'image' || value === 'video';
}

export function getProviderFamilyMeta(familyId: AIProviderFamilyId): AIProviderFamilyMeta {
  return AI_PROVIDER_FAMILIES.find((f) => f.id === familyId) || AI_PROVIDER_FAMILIES[0];
}

/**
 * Safely parses persisted JSON (or partial object) into a complete 4-family visibility map.
 * Missing or invalid entries default to enabled (true).
 */
export function parseProviderFamilyVisibility(
  raw: string | Partial<ProviderFamilyVisibilityMap> | null | undefined
): ProviderFamilyVisibilityMap {
  const base: ProviderFamilyVisibilityMap = { ...DEFAULT_PROVIDER_FAMILY_VISIBILITY };
  if (!raw) return base;

  let parsed: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj as Record<string, unknown>;
      }
    } catch {
      return base;
    }
  } else if (typeof raw === 'object') {
    parsed = raw as Record<string, unknown>;
  }

  if (!parsed) return base;

  for (const family of AI_PROVIDER_FAMILIES) {
    if (typeof parsed[family.id] === 'boolean') {
      base[family.id] = parsed[family.id] as boolean;
    }
  }
  return base;
}

/**
 * Classifies a chat model into one of the 4 top-level provider families:
 * - 'chatgpt': OpenAI GPT models (via OpenRouter or direct)
 * - 'gemini': Google Gemini models (via OpenRouter or direct)
 * - 'claude': Anthropic Claude models (via OpenRouter or direct)
 * - 'grok': xAI Grok models (via OpenRouter)
 */
export function classifyModelProviderFamily(
  model: Pick<AIModelRecord, 'id' | 'modelKey' | 'displayName' | 'capabilities'> & {
    providerSlug?: string;
  }
): AIProviderFamilyId | null {
  if (!isChatCapableModel(model)) return null;

  const key = (model.modelKey || '').trim().toLowerCase();
  const slug = (model.providerSlug || '').trim().toLowerCase();
  const name = (model.displayName || '').trim().toLowerCase();

  if (
    slug === 'openai' ||
    key.startsWith('openai/') ||
    key.startsWith('gpt-') ||
    /\bgpt\b|\bchatgpt\b/.test(name)
  ) {
    return 'chatgpt';
  }

  if (
    slug === 'google' ||
    key.startsWith('google/gemini') ||
    key.startsWith('gemini-') ||
    /\bgemini\b/.test(name)
  ) {
    return 'gemini';
  }

  if (
    slug === 'anthropic' ||
    key.startsWith('anthropic/') ||
    key.startsWith('claude-') ||
    /\bclaude\b/.test(name)
  ) {
    return 'claude';
  }

  if (
    slug === 'xai' ||
    slug === 'x-ai' ||
    key.startsWith('x-ai/') ||
    key.startsWith('grok-') ||
    /\bgrok\b/.test(name)
  ) {
    return 'grok';
  }

  return null;
}

/**
 * Returns every admin catalog group a model belongs to.
 * - Chat models map to their provider family (chatgpt, gemini, claude, grok).
 * - Image-capable models (including hybrid GPT/Gemini chat+image models) also appear in 'image'.
 * - Video-capable models (including any hybrid Claude/Gemini chat+video models) also appear in 'video'.
 */
export function getModelAdminGroupIds(
  model: Pick<AIModelRecord, 'id' | 'modelKey' | 'displayName' | 'capabilities'> & {
    providerSlug?: string;
  }
): AdminModelGroupId[] {
  const groups: AdminModelGroupId[] = [];
  const family = classifyModelProviderFamily(model);
  if (family) {
    groups.push(family);
  }
  const caps = Array.isArray(model.capabilities) ? model.capabilities : [];
  if (caps.includes('image')) {
    groups.push('image');
  }
  if (caps.includes('video')) {
    groups.push('video');
  }
  return groups;
}

/**
 * Returns true if the model should be visible to end-users given the admin's
 * provider-family visibility toggles. Non-chat studio models (image/video) are
 * governed by their own studio toggles and model isActive flag.
 */
export function isModelVisibleForFamilySettings(
  model: Pick<AIModelRecord, 'id' | 'modelKey' | 'displayName' | 'capabilities'> & {
    providerSlug?: string;
  },
  visibility?: Partial<ProviderFamilyVisibilityMap> | null
): boolean {
  const family = classifyModelProviderFamily(model);
  if (!family) return true;
  const resolved = parseProviderFamilyVisibility(visibility);
  return resolved[family] !== false;
}

function sortFamilyModels(models: AIModelRecord[]): AIModelRecord[] {
  return [...models].sort((a, b) => {
    if (a.minPlanTier !== b.minPlanTier) return a.minPlanTier - b.minPlanTier;
    if (a.creditCostPer1kTokens !== b.creditCostPer1kTokens) {
      return a.creditCostPer1kTokens - b.creditCostPer1kTokens;
    }
    if (a.creditCostBase !== b.creditCostBase) {
      return a.creditCostBase - b.creditCostBase;
    }
    return a.displayName.localeCompare(b.displayName);
  });
}

/**
 * Returns only the chat-capable models belonging to the selected top-level provider family.
 */
export function filterModelsByProviderFamily(
  models: AIModelRecord[],
  family: AIProviderFamilyId
): AIModelRecord[] {
  const filtered = models.filter((m) => classifyModelProviderFamily(m) === family);
  return sortFamilyModels(filtered);
}

/**
 * Returns only provider families that are enabled by the admin AND have at least
 * one active chat model available for users, in strict ChatGPT -> Gemini -> Claude -> Grok order.
 */
export function getVisibleProviderFamilies(
  chatModels: AIModelRecord[],
  visibility?: Partial<ProviderFamilyVisibilityMap> | null
): AIProviderFamilyMeta[] {
  const resolved = parseProviderFamilyVisibility(visibility);
  return AI_PROVIDER_FAMILIES.filter((family) => {
    if (!resolved[family.id]) return false;
    return filterModelsByProviderFamily(chatModels, family.id).length > 0;
  });
}

export const AUTO_MODEL_OPTION_ID = '__auto__';

/**
 * Picks the most economical (lowest credit cost) active & accessible model
 * within the chosen provider family. When `requireVision` is true (e.g. user
 * attached an image), prefers the lowest-cost model that supports vision.
 */
export function resolveEconomicalModelForFamily(
  models: AIModelRecord[],
  family: AIProviderFamilyId,
  options?: {
    isGuest?: boolean;
    requireVision?: boolean;
  }
): AIModelRecord | null {
  const familyModels = filterModelsByProviderFamily(models, family);
  if (familyModels.length === 0) return null;

  const accessiblePool = options?.isGuest
    ? familyModels.filter((m) => m.minPlanTier === 0)
    : familyModels.filter((m) => m.accessibleOnCurrentPlan !== false);
  const basePool = accessiblePool.length > 0 ? accessiblePool : familyModels;

  const capabilityPool = options?.requireVision
    ? basePool.filter((m) => m.capabilities.includes('vision'))
    : basePool;
  const finalPool = capabilityPool.length > 0 ? capabilityPool : basePool;

  const sortedByLowestCost = [...finalPool].sort((a, b) => {
    const usdA = Math.max(0, a.providerInputCostPer1m) + Math.max(0, a.providerOutputCostPer1m);
    const usdB = Math.max(0, b.providerInputCostPer1m) + Math.max(0, b.providerOutputCostPer1m);
    if (usdA !== usdB) return usdA - usdB;
    const costA = Math.max(0, a.creditCostPer1kTokens) + Math.max(0, a.creditCostBase);
    const costB = Math.max(0, b.creditCostPer1kTokens) + Math.max(0, b.creditCostBase);
    if (costA !== costB) return costA - costB;
    if (a.minPlanTier !== b.minPlanTier) return a.minPlanTier - b.minPlanTier;
    return a.displayName.localeCompare(b.displayName);
  });

  return sortedByLowestCost[0] || null;
}

/**
 * Picks the best default model when switching to a provider family (keeps currentModelId if
 * it already belongs to the chosen family, otherwise prefers the lowest-credit accessible model).
 */
export function resolveDefaultModelForFamily(
  models: AIModelRecord[],
  family: AIProviderFamilyId,
  currentModelId?: string
): AIModelRecord | null {
  const familyModels = filterModelsByProviderFamily(models, family);
  if (familyModels.length === 0) return null;

  if (currentModelId) {
    const existing = familyModels.find((m) => m.id === currentModelId);
    if (existing) return existing;
  }

  return resolveEconomicalModelForFamily(models, family) || familyModels[0];
}

/**
 * Groups the complete admin model catalog into 6 distinct sections:
 * ChatGPT, Gemini, Claude, Grok, Image Models, and Video Models.
 * Any chat model that also supports image or video generation is automatically
 * cross-listed in the Image Models or Video Models section as well.
 */
export function groupModelsForAdminCatalog(models: AIModelRecord[]): AdminModelGroupSection[] {
  const buckets: Record<AdminModelGroupId, AIModelRecord[]> = {
    chatgpt: [],
    gemini: [],
    claude: [],
    grok: [],
    image: [],
    video: [],
  };

  for (const model of models) {
    const groupIds = getModelAdminGroupIds(model);
    for (const groupId of groupIds) {
      buckets[groupId].push(model);
    }
  }

  const sections: AdminModelGroupSection[] = AI_PROVIDER_FAMILIES.map((family) => {
    const list = sortFamilyModels(buckets[family.id]);
    return {
      id: family.id,
      label: family.label,
      subtitle: family.subtitle,
      isChatProviderFamily: true,
      models: list,
      activeCount: list.filter((m) => m.isActive).length,
      totalCount: list.length,
    };
  });

  const imageList = sortFamilyModels(buckets.image);
  sections.push({
    id: 'image',
    label: 'Image Models',
    subtitle: 'GPT Image, Gemini Nano Banana & image-capable models',
    isChatProviderFamily: false,
    models: imageList,
    activeCount: imageList.filter((m) => m.isActive).length,
    totalCount: imageList.length,
  });

  const videoList = sortFamilyModels(buckets.video);
  sections.push({
    id: 'video',
    label: 'Video Models',
    subtitle: 'Gemini Omni Video & video-capable generation models',
    isChatProviderFamily: false,
    models: videoList,
    activeCount: videoList.filter((m) => m.isActive).length,
    totalCount: videoList.length,
  });

  return sections;
}
