import { normalizePromptForCache } from '../shared/smartBrain';

export interface CachedSmartBrainResponse {
  fullText: string;
  inputTokens: number;
  outputTokens: number;
  modelId: string;
  modelName: string;
  cachedAt: number;
}

const MAX_CACHE_ENTRIES = 500;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

const cacheStore = new Map<string, CachedSmartBrainResponse>();

function buildCacheKey(params: {
  modelId: string;
  mode: string;
  prompt: string;
}): string {
  const norm = normalizePromptForCache(params.prompt);
  return `${params.modelId}|${params.mode}|${norm}`;
}

export function getSmartBrainCachedReply(params: {
  modelId: string;
  mode: string;
  prompt: string;
  nowMs?: number;
}): CachedSmartBrainResponse | null {
  const key = buildCacheKey(params);
  const entry = cacheStore.get(key);
  if (!entry) return null;

  const now = params.nowMs ?? Date.now();
  if (now - entry.cachedAt > CACHE_TTL_MS) {
    cacheStore.delete(key);
    return null;
  }

  // Refresh LRU recency
  cacheStore.delete(key);
  cacheStore.set(key, entry);
  return entry;
}

export function setSmartBrainCachedReply(params: {
  modelId: string;
  modelName: string;
  mode: string;
  prompt: string;
  fullText: string;
  inputTokens: number;
  outputTokens: number;
  nowMs?: number;
}): void {
  const text = (params.fullText || '').trim();
  if (!text || text.length > 4000) return;

  const key = buildCacheKey(params);
  if (cacheStore.has(key)) {
    cacheStore.delete(key);
  }
  cacheStore.set(key, {
    fullText: text,
    inputTokens: Math.max(0, Math.round(params.inputTokens)),
    outputTokens: Math.max(0, Math.round(params.outputTokens)),
    modelId: params.modelId,
    modelName: params.modelName,
    cachedAt: params.nowMs ?? Date.now(),
  });

  // Evict oldest LRU entry if over capacity
  if (cacheStore.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cacheStore.keys().next().value;
    if (oldestKey) {
      cacheStore.delete(oldestKey);
    }
  }
}

export function clearSmartBrainCache(): void {
  cacheStore.clear();
}
