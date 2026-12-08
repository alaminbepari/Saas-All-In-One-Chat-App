import { GoogleGenAI } from '@google/genai';
import type {
  AttachmentPayload,
  ImageAspectRatio,
  ImageResolution,
  ProviderSlug,
  WorkspaceMode,
} from '../shared/types';
import {
  estimateTokenCount,
  extractOpenRouterImageUrl,
  getImageModelCapabilities,
  normalizeImageGenerationParams,
  parseFriendlyProviderError,
  parseOpenRouterAffordableTokens,
  resolveEffectiveOpenRouterMaxTokens,
  shouldUseOpenRouterCacheControl,
} from '../shared/billingLogic';

export interface RouterMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  attachments?: AttachmentPayload[];
}

export interface StreamCompletionParams {
  providerSlug: ProviderSlug;
  baseUrl: string;
  envKeyName: string;
  modelKey: string;
  messages: RouterMessage[];
  systemInstruction: string;
  maxOutputTokens: number;
  maxRetries: number;
  signal: AbortSignal;
  onChunk: (deltaText: string) => void;
}

export interface StreamCompletionResult {
  fullText: string;
  inputTokens: number;
  outputTokens: number;
  providerCostUsd?: number;
}

const PROVIDER_ENV_ALIASES: Record<string, string[]> = {
  OPENROUTER_API_KEY: [
    'OPENROUTER_API_KEY',
    'Open_Router',
    'OPEN_ROUTER',
    'OPEN_ROUTER_API_KEY',
    'OPENROUTER_KEY',
    'OPENROUTER',
  ],
  GEMINI_API_KEY: [
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'GOOGLE_GEMINI_API_KEY',
    'GEMINI_KEY',
    'Gemini_Api',
    'GEMINI_API',
  ],
  OPENAI_API_KEY: [
    'OPENAI_API_KEY',
    'GPT_Api',
    'GPT_API',
    'GPT_API_KEY',
    'CHATGPT_API_KEY',
    'OPENAI_KEY',
    'OPEN_AI_API_KEY',
    'Open_AI',
    'OPENAI',
  ],
  ANTHROPIC_API_KEY: [
    'ANTHROPIC_API_KEY',
    'CLAUDE_API_KEY',
    'ANTHROPIC_KEY',
    'CLAUDE_KEY',
    'Claude_Api',
    'ANTHROPIC',
  ],
  DEEPSEEK_API_KEY: ['DEEPSEEK_API_KEY', 'DEEPSEEK_KEY', 'DEEPSEEK'],
  XAI_API_KEY: ['XAI_API_KEY', 'GROK_API_KEY', 'X_AI_API_KEY', 'XAI_KEY'],
  MISTRAL_API_KEY: ['MISTRAL_API_KEY', 'MISTRAL_KEY'],
  GROQ_API_KEY: ['GROQ_API_KEY', 'GROQ_KEY'],
  TOGETHER_API_KEY: ['TOGETHER_API_KEY', 'TOGETHER_KEY'],
  PERPLEXITY_API_KEY: ['PERPLEXITY_API_KEY', 'PPLX_API_KEY'],
};

function cleanApiKeyValue(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw.trim();
  // Strip accidental surrounding quotes from .env or Secrets paste
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  // Strip accidental "Bearer " prefix
  if (/^bearer\s+/i.test(cleaned)) {
    cleaned = cleaned.replace(/^bearer\s+/i, '').trim();
  }
  if (!cleaned || cleaned.length <= 6 || cleaned.startsWith('MY_')) {
    return undefined;
  }
  return cleaned;
}

export function resolveProviderApiKey(
  envKeyName: string,
  envSource: Record<string, string | undefined> = process.env
): string | undefined {
  const candidates = PROVIDER_ENV_ALIASES[envKeyName] ?? [envKeyName];
  const matchedValues: string[] = [];

  for (const name of candidates) {
    const val = cleanApiKeyValue(envSource[name]);
    if (val) matchedValues.push(val);
  }
  const lowerCandidates = new Set(candidates.map((c) => c.toLowerCase()));
  for (const [k, rawVal] of Object.entries(envSource)) {
    if (lowerCandidates.has(k.toLowerCase())) {
      const val = cleanApiKeyValue(rawVal);
      if (val && !matchedValues.includes(val)) {
        matchedValues.push(val);
      }
    }
  }

  if (matchedValues.length === 0) return undefined;

  // For OpenRouter, always prioritize a genuine sk-or- key if multiple aliases exist
  if (envKeyName === 'OPENROUTER_API_KEY') {
    const openRouterKey = matchedValues.find((v) => v.startsWith('sk-or-'));
    if (openRouterKey) return openRouterKey;
  }

  return matchedValues[0];
}

export function isProviderEnvConfigured(envKeyName: string): boolean {
  return Boolean(resolveProviderApiKey(envKeyName));
}

export function buildModeSystemInstruction(
  mode: WorkspaceMode,
  modeOptions?: Record<string, string>,
  isVoiceMode = false
): string {
  const multilingualRule =
    'AUTOMATIC LANGUAGE MATCHING: Always detect the exact language, dialect, and script of the user\'s latest message (such as English, বাংলা/Bangla, Banglish/Romanized Bengali, हिन्दी/Hindi, Hinglish, اردو/Urdu, العربية/Arabic, Español, Français, etc.) and respond naturally and fluently in that exact same language and script—unless the user explicitly asks you to translate or respond in a different language. Never ask the user to switch languages manually.';

  const voiceRule = isVoiceMode
    ? ' LIVE VOICE MODE: You are in a real-time spoken voice conversation. Keep your reply warm, natural, direct, and easy to listen to aloud (typically 1 to 4 concise spoken sentences unless the user asks for a detailed explanation). Avoid raw Markdown symbols, bullet characters, tables, or code fences unless specifically requested, and speak natively in the user\'s detected language.'
    : '';

  const base = `You are SostaAI, a precise, helpful, and structured assistant. ${multilingualRule}${voiceRule} ${
    isVoiceMode
      ? ''
      : 'Format code in fenced Markdown blocks with language identifiers. Be direct, thorough, and clear.'
  }`.trim();

  if (mode === 'writing') {
    const tone = modeOptions?.tone || 'Executive & Clear';
    const format = modeOptions?.format || 'Article / Essay';
    const audience = modeOptions?.audience || 'General Professionals';
    return `${base} You are operating in AI Writing mode. Adopt a "${tone}" tone, structure the output as a "${format}", and tailor clarity and vocabulary for "${audience}".`;
  }
  if (mode === 'coding') {
    return `${base} You are operating in SostaAI Interactive Artifact Studio (AI Coding mode).
When the user asks to build, design, prototype, or modify any app, website, dashboard, calculator, tool, portfolio, form, visualization, chart, or interactive game:
1. Begin with a brief, clear 1-3 line summary (in the user's language) describing what you built or changed.
2. Output ONE complete, self-contained, immediately runnable \`\`\`html code block starting with \`<!DOCTYPE html>\` that includes clean semantic HTML5, polished responsive CSS inside \`<style>\` (mobile + desktop ready, strong contrast, crisp typography, smooth micro-interactions), and working JavaScript inside \`<script>\`.
3. Never use external image URLs that can fail (use clean inline SVG, CSS gradients, or Canvas graphics instead). Never use alert()/prompt() popups—use clean in-app UI states.
4. When the user asks for edits or improvements in a follow-up message, ALWAYS return the COMPLETE updated \`\`\`html code block from \`<!DOCTYPE html>\` to \`</html>\`—never omit sections with placeholders like "// rest of code".
5. Only output a non-HTML language block (such as Python, SQL, or a backend snippet) if the user explicitly asks for a backend script, algorithm, or database query with no visual UI.`;
  }
  if (mode === 'file') {
    return `${base} You are operating in File Assistant mode. Analyze attached documents, source code, CSV/JSON datasets, and images with high factual precision, citing specific lines, fields, or observations from the uploaded content.`;
  }
  return base;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function getGeminiClient(apiVersion?: 'v1' | 'v1beta'): GoogleGenAI {
  const apiKey = resolveProviderApiKey('GEMINI_API_KEY');
  if (!apiKey) {
    throw new Error(
      'Google Gemini API key is not configured on the server. Configure GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const GEMINI_TEXT_FALLBACK_ORDER = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
];

function formatProviderError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const outer = JSON.parse(raw) as { error?: { message?: string; code?: number; status?: string } };
    const innerMsg = outer.error?.message;
    if (innerMsg) {
      try {
        const inner = JSON.parse(innerMsg) as { error?: { message?: string } };
        if (inner.error?.message) {
          return inner.error.message.split('\n')[0].trim();
        }
      } catch {
        return innerMsg.split('\n')[0].trim();
      }
    }
  } catch {
    // Not raw JSON
  }
  return raw;
}

async function streamGoogleGeminiOnce(
  ai: GoogleGenAI,
  modelKey: string,
  contents: Array<{
    role: string;
    parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
  }>,
  params: StreamCompletionParams
): Promise<StreamCompletionResult> {
  const stream = await ai.models.generateContentStream({
    model: modelKey,
    contents,
    config: {
      systemInstruction: params.systemInstruction,
      ...(Number.isFinite(params.maxOutputTokens) && params.maxOutputTokens > 0
        ? { maxOutputTokens: Math.floor(params.maxOutputTokens) }
        : {}),
    },
  });

  let fullText = '';
  let inputTokens = 0;
  let outputTokens = 0;

  for await (const chunk of stream) {
    if (params.signal.aborted) {
      break;
    }
    const text = chunk.text ?? '';
    if (text) {
      fullText += text;
      params.onChunk(text);
    }
    const usage = chunk.usageMetadata;
    if (usage) {
      if (typeof usage.promptTokenCount === 'number') inputTokens = usage.promptTokenCount;
      if (typeof usage.candidatesTokenCount === 'number') outputTokens = usage.candidatesTokenCount;
    }
  }

  if (inputTokens === 0) {
    inputTokens = estimateTokenCount(
      params.systemInstruction + params.messages.map((m) => m.content).join('\n')
    );
  }
  if (outputTokens === 0) {
    outputTokens = estimateTokenCount(fullText);
  }

  return { fullText, inputTokens, outputTokens };
}

async function streamGoogleGemini(params: StreamCompletionParams): Promise<StreamCompletionResult> {
  const ai = getGeminiClient();

  const contents = params.messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
      if (m.attachments && m.attachments.length > 0) {
        for (const att of m.attachments) {
          if (att.kind === 'image' && att.dataBase64) {
            parts.push({
              inlineData: {
                mimeType: att.mimeType,
                data: att.dataBase64,
              },
            });
          } else if (att.kind === 'text' && att.textContent) {
            parts.push({
              text: `[Attached file: ${att.name} (${att.mimeType})]\n${att.textContent.slice(0, 60000)}`,
            });
          }
        }
      }
      if (m.content) {
        parts.push({ text: m.content });
      }
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: parts.length > 0 ? parts : [{ text: '' }],
      };
    });

  const candidateModels = [
    params.modelKey,
    ...GEMINI_TEXT_FALLBACK_ORDER.filter((m) => m !== params.modelKey),
  ];

  let lastErr: unknown;
  for (let i = 0; i < candidateModels.length; i++) {
    const modelToTry = candidateModels[i];
    try {
      return await streamGoogleGeminiOnce(ai, modelToTry, contents, params);
    } catch (err) {
      lastErr = err;
      if (params.signal.aborted) {
        throw err;
      }
      const raw = err instanceof Error ? err.message : String(err);
      const isQuotaOrUnavailable =
        raw.includes('429') ||
        raw.includes('RESOURCE_EXHAUSTED') ||
        raw.includes('503') ||
        raw.includes('404');
      if (!isQuotaOrUnavailable || i === candidateModels.length - 1) {
        throw new Error(formatProviderError(err));
      }
    }
  }

  throw new Error(formatProviderError(lastErr));
}

async function streamOpenAICompatible(
  params: StreamCompletionParams,
  apiKey: string
): Promise<StreamCompletionResult> {
  const endpoint = `${params.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const useCacheControl =
    params.providerSlug === 'openrouter' && shouldUseOpenRouterCacheControl(params.modelKey);
  const cacheBreakpointIdx =
    useCacheControl && params.messages.length >= 3 ? params.messages.length - 2 : -1;

  const formattedMessages = [
    useCacheControl && params.systemInstruction
      ? {
          role: 'system',
          content: [
            {
              type: 'text',
              text: params.systemInstruction,
              cache_control: { type: 'ephemeral' },
            },
          ],
        }
      : { role: 'system', content: params.systemInstruction },
    ...params.messages.map((m, idx) => {
      const textAttachments = (m.attachments ?? [])
        .filter((a) => a.kind === 'text' && a.textContent)
        .map((a) => `[Attached file: ${a.name}]\n${a.textContent?.slice(0, 40000)}`)
        .join('\n\n');
      const combinedText = [textAttachments, m.content].filter(Boolean).join('\n\n');
      const imageAttachments = (m.attachments ?? []).filter((a) => a.kind === 'image' && a.dataBase64);
      const isBreakpoint = idx === cacheBreakpointIdx && combinedText.length > 0;

      if (imageAttachments.length > 0 && (params.providerSlug === 'openai' || params.providerSlug === 'openrouter')) {
        return {
          role: m.role,
          content: [
            ...imageAttachments.map((img) => ({
              type: 'image_url',
              image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
            })),
            isBreakpoint
              ? { type: 'text', text: combinedText, cache_control: { type: 'ephemeral' } }
              : { type: 'text', text: combinedText },
          ],
        };
      }
      if (isBreakpoint) {
        return {
          role: m.role,
          content: [{ type: 'text', text: combinedText, cache_control: { type: 'ephemeral' } }],
        };
      }
      return { role: m.role, content: combinedText };
    }),
  ];

  const requestHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (params.providerSlug === 'openrouter') {
    requestHeaders['HTTP-Referer'] = process.env.APP_URL || 'http://localhost:3000';
    requestHeaders['X-Title'] = 'SostaAI';
  }

  const initialMaxTokens =
    params.providerSlug === 'openrouter'
      ? resolveEffectiveOpenRouterMaxTokens(
          params.maxOutputTokens,
          Math.min(4096, Math.max(1024, params.maxOutputTokens))
        )
      : params.maxOutputTokens;

  const usesCompletionTokensParam =
    params.providerSlug === 'openai' &&
    /^(o1|o3|o4|gpt-5)/i.test(params.modelKey);

  const sendCompletionRequest = async (maxTokens: number) => {
    const payload: Record<string, unknown> = {
      model: params.modelKey,
      messages: formattedMessages,
      stream: true,
    };
    if (usesCompletionTokensParam) {
      payload.max_completion_tokens = maxTokens;
    } else {
      payload.max_tokens = maxTokens;
    }
    if (params.providerSlug === 'openai' || params.providerSlug === 'openrouter') {
      payload.stream_options = { include_usage: true };
    }
    if (params.providerSlug === 'openrouter') {
      payload.usage = { include: true };
    }
    return fetch(endpoint, {
      method: 'POST',
      headers: requestHeaders,
      body: JSON.stringify(payload),
      signal: params.signal,
    });
  };

  let currentMaxTokens = initialMaxTokens;
  let response = await sendCompletionRequest(currentMaxTokens);

  // If OpenRouter rejects with 402 due to max_tokens exceeding remaining credit budget,
  // automatically retry once with the safe affordable token budget.
  if (!response.ok && response.status === 402 && params.providerSlug === 'openrouter') {
    const errText = await response.text().catch(() => '');
    const affordableBudget = parseOpenRouterAffordableTokens(errText);
    if (affordableBudget && affordableBudget < currentMaxTokens) {
      currentMaxTokens = affordableBudget;
      response = await sendCompletionRequest(currentMaxTokens);
    } else {
      throw new Error(parseFriendlyProviderError(errText, 'chat'));
    }
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const friendly = parseFriendlyProviderError(errText, 'chat');
    throw new Error(
      friendly && friendly !== errText
        ? friendly
        : `Upstream ${params.providerSlug} error (${response.status}): ${errText.slice(0, 260)}`
    );
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('Provider did not return a readable stream.');

  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let inputTokens = 0;
  let outputTokens = 0;
  let providerCostUsd: number | undefined;

  while (true) {
    const { done, value } = await reader.read();
    if (done || params.signal.aborted) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const dataStr = trimmed.slice(5).trim();
      if (dataStr === '[DONE]') continue;
      try {
        const parsed = JSON.parse(dataStr) as {
          choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
        };
        const delta = parsed.choices?.[0]?.delta?.content ?? '';
        if (delta) {
          fullText += delta;
          params.onChunk(delta);
        }
        if (parsed.usage) {
          inputTokens = parsed.usage.prompt_tokens ?? inputTokens;
          outputTokens = parsed.usage.completion_tokens ?? outputTokens;
          if (typeof parsed.usage.cost === 'number' && Number.isFinite(parsed.usage.cost) && parsed.usage.cost > 0) {
            providerCostUsd = parsed.usage.cost;
          }
        }
      } catch {
        // Ignore partial keepalive frames
      }
    }
  }

  if (inputTokens === 0) {
    inputTokens = estimateTokenCount(
      params.systemInstruction + params.messages.map((m) => m.content).join('\n')
    );
  }
  if (outputTokens === 0) {
    outputTokens = estimateTokenCount(fullText);
  }

  return { fullText, inputTokens, outputTokens, providerCostUsd };
}

async function streamAnthropic(
  params: StreamCompletionParams,
  apiKey: string
): Promise<StreamCompletionResult> {
  const endpoint = `${params.baseUrl.replace(/\/$/, '')}/messages`;
  const formattedMessages = params.messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      const textAttachments = (m.attachments ?? [])
        .filter((a) => a.kind === 'text' && a.textContent)
        .map((a) => `[Attached file: ${a.name}]\n${a.textContent?.slice(0, 40000)}`)
        .join('\n\n');
      return {
        role: m.role,
        content: [textAttachments, m.content].filter(Boolean).join('\n\n'),
      };
    });

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: params.modelKey,
      system: params.systemInstruction,
      messages: formattedMessages,
      max_tokens: params.maxOutputTokens,
      stream: true,
    }),
    signal: params.signal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Anthropic API error (${response.status}): ${errText.slice(0, 260)}`);
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('Anthropic did not return a readable stream.');

  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let inputTokens = 0;
  let outputTokens = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done || params.signal.aborted) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const dataStr = trimmed.slice(5).trim();
      try {
        const parsed = JSON.parse(dataStr) as {
          type?: string;
          delta?: { type?: string; text?: string };
          message?: { usage?: { input_tokens?: number } };
          usage?: { output_tokens?: number };
        };
        if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
          fullText += parsed.delta.text;
          params.onChunk(parsed.delta.text);
        }
        if (parsed.message?.usage?.input_tokens) {
          inputTokens = parsed.message.usage.input_tokens;
        }
        if (parsed.usage?.output_tokens) {
          outputTokens = parsed.usage.output_tokens;
        }
      } catch {
        // Ignore non-JSON SSE control lines
      }
    }
  }

  if (inputTokens === 0) {
    inputTokens = estimateTokenCount(
      params.systemInstruction + params.messages.map((m) => m.content).join('\n')
    );
  }
  if (outputTokens === 0) {
    outputTokens = estimateTokenCount(fullText);
  }

  return { fullText, inputTokens, outputTokens };
}

export async function routeStreamingCompletion(
  params: StreamCompletionParams
): Promise<StreamCompletionResult> {
  const isOpenRouterGeminiModel =
    params.providerSlug === 'openrouter' &&
    params.modelKey.trim().toLowerCase().startsWith('google/gemini');
  const hasDirectGeminiKey = Boolean(resolveProviderApiKey('GEMINI_API_KEY'));

  const apiKey = resolveProviderApiKey(params.envKeyName);
  if (!apiKey) {
    if (isOpenRouterGeminiModel && hasDirectGeminiKey) {
      return await streamGoogleGemini({
        ...params,
        providerSlug: 'google',
        modelKey: params.modelKey.replace(/^google\//i, ''),
      });
    }
    throw new Error(
      `${params.providerSlug.toUpperCase()} provider is not configured on this server (${params.envKeyName} is unset). Switch to an active provider such as Google Gemini or configure ${params.envKeyName} in your server environment.`
    );
  }

  let attempt = 0;
  let lastError: unknown;
  const maxAttempts = Math.max(1, Math.min(3, params.maxRetries + 1));

  while (attempt < maxAttempts) {
    try {
      if (params.providerSlug === 'google') {
        return await streamGoogleGemini(params);
      }
      if (params.providerSlug === 'anthropic') {
        return await streamAnthropic(params, apiKey);
      }
      return await streamOpenAICompatible(params, apiKey);
    } catch (err) {
      lastError = err;
      if (params.signal.aborted) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      const isOpenRouterAuthOrLimit =
        isOpenRouterGeminiModel &&
        hasDirectGeminiKey &&
        (msg.includes('(401)') ||
          msg.toLowerCase().includes('invalid, revoked, or expired') ||
          msg.toLowerCase().includes('user not found') ||
          msg.toLowerCase().includes('credit or monthly spending limit'));
      if (isOpenRouterAuthOrLimit) {
        return await streamGoogleGemini({
          ...params,
          providerSlug: 'google',
          modelKey: params.modelKey.replace(/^google\//i, ''),
        });
      }
      const isTransient = msg.includes('429') || msg.includes('503') || msg.includes('502');
      attempt += 1;
      if (!isTransient || attempt >= maxAttempts) {
        throw err;
      }
      await sleep(500 * Math.pow(2, attempt - 1));
    }
  }

  throw lastError instanceof Error ? lastError : new Error('AI request failed.');
}

export async function routeImageGeneration(params: {
  providerSlug: ProviderSlug;
  baseUrl?: string;
  modelKey: string;
  prompt: string;
  aspectRatio: ImageAspectRatio;
  imageSize?: ImageResolution;
  referenceImage?: { dataBase64: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' };
  useGoogleSearch?: boolean;
}): Promise<{ imageDataUrl: string; revisedPrompt?: string; providerCostUsd?: number }> {
  if (params.providerSlug === 'openrouter') {
    const apiKey = resolveProviderApiKey('OPENROUTER_API_KEY');
    if (!apiKey) {
      throw new Error(
        'OPENROUTER_API_KEY is not configured on this server. Add your OpenRouter API key in Settings > Secrets to generate images with OpenRouter models.'
      );
    }
    const baseUrl = (params.baseUrl || 'https://openrouter.ai/api/v1').replace(/\/$/, '');
    const normalized = normalizeImageGenerationParams(
      params.modelKey,
      params.aspectRatio,
      params.imageSize
    );
    const caps = getImageModelCapabilities(params.modelKey);

    const contentParts: Array<
      { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
    > = [];
    if (params.referenceImage) {
      contentParts.push({
        type: 'image_url',
        image_url: {
          url: `data:${params.referenceImage.mimeType};base64,${params.referenceImage.dataBase64}`,
        },
      });
    }
    contentParts.push({ type: 'text', text: params.prompt });

    const body: Record<string, unknown> = {
      model: params.modelKey,
      modalities: ['image', 'text'],
      usage: { include: true },
      messages: [
        {
          role: 'user',
          content: params.referenceImage ? contentParts : params.prompt,
        },
      ],
      image_config: {
        aspect_ratio: normalized.aspectRatio,
        ...(caps.supportsImageSize && normalized.imageSize ? { image_size: normalized.imageSize } : {}),
      },
    };

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
        'X-Title': 'SostaAI',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(parseFriendlyProviderError(txt || `OpenRouter Image error (${res.status})`, 'image'));
    }

    const json = (await res.json()) as { usage?: { cost?: number } };
    const extracted = extractOpenRouterImageUrl(json);
    if (!extracted.imageUrl) {
      throw new Error(
        'OpenRouter model did not return image bytes. Verify that your OpenRouter account has credit balance and the selected model supports image output.'
      );
    }
    const rawCost = json?.usage?.cost;
    const providerCostUsd =
      typeof rawCost === 'number' && Number.isFinite(rawCost) && rawCost > 0 ? rawCost : undefined;
    return {
      imageDataUrl: extracted.imageUrl,
      revisedPrompt: extracted.revisedPrompt,
      providerCostUsd,
    };
  }

  if (params.providerSlug === 'google') {
    const ai = getGeminiClient();
    const caps = getImageModelCapabilities(params.modelKey);
    const normalized = normalizeImageGenerationParams(
      params.modelKey,
      params.aspectRatio,
      params.imageSize
    );

    const parts: Array<{ text?: string; inlineData?: { data: string; mimeType: string } }> = [];
    if (params.referenceImage) {
      parts.push({
        inlineData: {
          data: params.referenceImage.dataBase64,
          mimeType: params.referenceImage.mimeType,
        },
      });
    }
    parts.push({ text: params.prompt });

    const imageConfig: Record<string, string> = {
      aspectRatio: normalized.aspectRatio,
    };
    if (caps.supportsImageSize && normalized.imageSize) {
      imageConfig.imageSize = normalized.imageSize;
    }

    const config: Record<string, unknown> = { imageConfig };
    if (params.useGoogleSearch && caps.supportsGoogleSearch) {
      if (caps.supportsImageSearch) {
        config.tools = [
          {
            googleSearch: {
              searchTypes: {
                webSearch: {},
                imageSearch: {},
              },
            },
          },
        ];
      } else {
        config.tools = [{ googleSearch: {} }];
      }
    }

    try {
      const response = await ai.models.generateContent({
        model: params.modelKey,
        contents: { parts },
        config: config as Parameters<typeof ai.models.generateContent>[0]['config'],
      });

      let imageDataUrl = '';
      let revisedPrompt = '';
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType ?? 'image/png';
          imageDataUrl = `data:${mime};base64,${part.inlineData.data}`;
        } else if (part.text) {
          revisedPrompt += part.text;
        }
      }
      if (!imageDataUrl) {
        throw new Error(
          'The selected Gemini image model did not return image bytes. Verify a billing-enabled GEMINI_API_KEY is configured in Settings > Secrets.'
        );
      }
      return { imageDataUrl, revisedPrompt: revisedPrompt || undefined };
    } catch (err) {
      throw new Error(parseFriendlyProviderError(err, 'image'));
    }
  }

  if (params.providerSlug === 'openai') {
    const apiKey = resolveProviderApiKey('OPENAI_API_KEY');
    if (!apiKey) {
      throw new Error('OPENAI_API_KEY is not configured on the server.');
    }
    const sizeMap: Record<string, string> = {
      '1:1': '1024x1024',
      '16:9': '1792x1024',
      '9:16': '1024x1792',
      '4:3': '1024x1024',
      '3:4': '1024x1024',
    };
    const res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'dall-e-3',
        prompt: params.prompt,
        n: 1,
        size: sizeMap[params.aspectRatio] || '1024x1024',
        response_format: 'b64_json',
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`OpenAI Image error (${res.status}): ${txt.slice(0, 220)}`);
    }
    const json = (await res.json()) as {
      data?: Array<{ b64_json?: string; revised_prompt?: string }>;
    };
    const b64 = json.data?.[0]?.b64_json;
    if (!b64) throw new Error('OpenAI did not return image data.');
    return {
      imageDataUrl: `data:image/png;base64,${b64}`,
      revisedPrompt: json.data?.[0]?.revised_prompt,
    };
  }

  throw new Error(`Provider ${params.providerSlug} does not support image generation.`);
}

export async function routeVideoGeneration(params: {
  providerSlug: ProviderSlug;
  baseUrl?: string;
  modelKey: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration: '5s' | '8s' | '10s' | '15s';
  resolution: '360p' | '720p' | '1080p';
  referenceImage?: { dataBase64: string; mimeType: string };
  endFrameImage?: { dataBase64: string; mimeType: string };
  previousInteractionId?: string;
  signal?: AbortSignal;
}): Promise<{
  videoDataUrl: string;
  mimeType: string;
  interactionId: string;
  duration: '5s' | '8s' | '10s' | '15s';
  providerCostUsd?: number;
}> {
  if (params.providerSlug !== 'google' && params.providerSlug !== 'openrouter') {
    throw new Error(`Provider ${params.providerSlug} does not support video generation.`);
  }

  const hasStart = Boolean(params.referenceImage);
  const hasEnd = Boolean(params.endFrameImage);
  // Keyframe interpolation (start + end frame) supports durations up to 10s
  const effectiveDuration: '5s' | '8s' | '10s' | '15s' =
    hasStart && hasEnd && params.duration === '15s' ? '10s' : params.duration;

  if (params.providerSlug === 'openrouter') {
    const openRouterKey = resolveProviderApiKey('OPENROUTER_API_KEY');
    const geminiKey = resolveProviderApiKey('GEMINI_API_KEY');
    const baseUrl = (params.baseUrl || 'https://openrouter.ai/api/v1').replace(/\/$/, '');

    if (openRouterKey) {
      const contentParts: Array<
        { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
      > = [];
      if (params.referenceImage) {
        contentParts.push({
          type: 'image_url',
          image_url: {
            url: `data:${params.referenceImage.mimeType};base64,${params.referenceImage.dataBase64}`,
          },
        });
      }
      if (params.endFrameImage) {
        contentParts.push({
          type: 'image_url',
          image_url: {
            url: `data:${params.endFrameImage.mimeType};base64,${params.endFrameImage.dataBase64}`,
          },
        });
      }
      const frameGuidance =
        hasStart && hasEnd
          ? 'Use the first image as the opening frame and smoothly transition to the second image as the final frame. '
          : hasEnd
          ? 'Build the motion smoothly so the clip finishes on the provided ending frame. '
          : '';
      const promptText = `${frameGuidance}${params.prompt}`.trim();
      contentParts.push({
        type: 'text',
        text: promptText,
      });

      try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openRouterKey}`,
            'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
            'X-Title': 'SostaAI',
          },
          body: JSON.stringify({
            model: params.modelKey,
            modalities: ['video', 'text'],
            usage: { include: true },
            messages: [
              {
                role: 'user',
                content: contentParts.length > 1 ? contentParts : promptText,
              },
            ],
            video_config: {
              aspect_ratio: params.aspectRatio,
              duration: effectiveDuration,
              resolution: params.resolution,
            },
          }),
          signal: params.signal,
        });

        if (res.ok) {
          const json = (await res.json()) as {
            id?: string;
            usage?: { cost?: number };
            choices?: Array<{
              message?: {
                videos?: Array<{ video_url?: { url?: string } | string; url?: string; data?: string; mime_type?: string }>;
                content?:
                  | string
                  | Array<{
                      type?: string;
                      video_url?: { url?: string } | string;
                      inline_data?: { mime_type?: string; data?: string };
                    }>;
              };
            }>;
          };
          const msg = json.choices?.[0]?.message;
          let videoUrl: string | null = null;
          let mimeType = 'video/mp4';

          if (Array.isArray(msg?.videos)) {
            for (const v of msg.videos) {
              if (v.data) {
                mimeType = v.mime_type || 'video/mp4';
                videoUrl = `data:${mimeType};base64,${v.data}`;
                break;
              }
              const rawUrl =
                typeof v.video_url === 'string' ? v.video_url : v.video_url?.url || v.url;
              if (rawUrl) {
                videoUrl = rawUrl;
                break;
              }
            }
          }

          if (!videoUrl && Array.isArray(msg?.content)) {
            for (const part of msg.content) {
              if (part.inline_data?.data) {
                mimeType = part.inline_data.mime_type || 'video/mp4';
                videoUrl = `data:${mimeType};base64,${part.inline_data.data}`;
                break;
              }
              const rawUrl =
                typeof part.video_url === 'string' ? part.video_url : part.video_url?.url;
              if (rawUrl) {
                videoUrl = rawUrl;
                break;
              }
            }
          }

          if (videoUrl) {
            if (videoUrl.startsWith('http://') || videoUrl.startsWith('https://')) {
              const dlRes = await fetch(videoUrl, { signal: params.signal });
              if (dlRes.ok) {
                const buf = Buffer.from(await dlRes.arrayBuffer());
                mimeType = dlRes.headers.get('content-type') || 'video/mp4';
                videoUrl = `data:${mimeType};base64,${buf.toString('base64')}`;
              }
            }
            const rawCost = json?.usage?.cost;
            const providerCostUsd =
              typeof rawCost === 'number' && Number.isFinite(rawCost) && rawCost > 0
                ? rawCost
                : undefined;
            return {
              videoDataUrl: videoUrl,
              mimeType,
              interactionId: json.id || '',
              duration: effectiveDuration,
              providerCostUsd,
            };
          }
        } else if (!geminiKey) {
          const txt = await res.text().catch(() => '');
          throw new Error(parseFriendlyProviderError(txt || `OpenRouter Video error (${res.status})`, 'video'));
        }
      } catch (err) {
        if (!geminiKey || params.signal?.aborted) {
          throw err instanceof Error ? err : new Error(formatProviderError(err));
        }
      }
    }

    if (!geminiKey) {
      throw new Error(
        openRouterKey
          ? 'OpenRouter video model did not return video bytes. Verify your OpenRouter account credits or configure GEMINI_API_KEY as a fallback.'
          : 'OPENROUTER_API_KEY is not configured on this server. Add your OpenRouter API key in Settings > Secrets.'
      );
    }
  }

  const ai = getGeminiClient();

  let inputPayload:
    | string
    | Array<{ type: 'image'; mime_type: string; data: string } | { type: 'text'; text: string }>;

  if (hasStart || hasEnd) {
    const parts: Array<
      { type: 'image'; mime_type: string; data: string } | { type: 'text'; text: string }
    > = [];
    if (params.referenceImage) {
      parts.push({
        type: 'image',
        mime_type: params.referenceImage.mimeType,
        data: params.referenceImage.dataBase64,
      });
    }
    if (params.endFrameImage) {
      parts.push({
        type: 'image',
        mime_type: params.endFrameImage.mimeType,
        data: params.endFrameImage.dataBase64,
      });
    }
    const frameGuidance =
      hasStart && hasEnd
        ? 'Use the first image as the opening frame and smoothly transition to the second image as the final frame. '
        : hasEnd
        ? 'Build the motion smoothly so the clip finishes on the provided ending frame. '
        : '';
    parts.push({
      type: 'text',
      text: `${frameGuidance}${params.prompt}`.trim(),
    });
    inputPayload = parts;
  } else {
    inputPayload = params.prompt;
  }

  const normalizedGeminiModelKey = (params.modelKey || 'gemini-omni-1.2-flash').replace(/^google\//, '');

  try {
    const requestParams: Record<string, unknown> = {
      model: normalizedGeminiModelKey,
      input: inputPayload,
      background: false,
      store: true,
      stream: false,
      response_format: {
        type: 'video',
        aspect_ratio: params.aspectRatio,
        duration: effectiveDuration,
        resolution: params.resolution,
      },
    };
    if (params.previousInteractionId) {
      requestParams.previous_interaction_id = params.previousInteractionId;
    }

    const interaction = (await ai.interactions.create(
      requestParams as Parameters<typeof ai.interactions.create>[0],
      { timeout: 300000, signal: params.signal }
    )) as unknown as {
      id?: string;
      output_video?: { data?: string; uri?: string; mime_type?: string } | null;
      steps?: Array<{
        type?: string;
        content?: Array<{ type?: string; data?: string; uri?: string; mime_type?: string }>;
      }>;
    };

    let videoPart = interaction.output_video ?? null;
    if (!videoPart && Array.isArray(interaction.steps)) {
      for (const step of interaction.steps) {
        if (step.type === 'model_output' && Array.isArray(step.content)) {
          const found = step.content.find((c) => c.type === 'video' && (c.data || c.uri));
          if (found) {
            videoPart = found;
            break;
          }
        }
      }
    }

    if (videoPart?.data) {
      const mimeType = videoPart.mime_type || 'video/mp4';
      return {
        videoDataUrl: `data:${mimeType};base64,${videoPart.data}`,
        mimeType,
        interactionId: interaction.id || '',
        duration: effectiveDuration,
      };
    }

    if (videoPart?.uri) {
      const apiKey = process.env.GEMINI_API_KEY || '';
      const dlRes = await fetch(videoPart.uri, {
        headers: { 'x-goog-api-key': apiKey },
        signal: params.signal,
      });
      if (!dlRes.ok) {
        throw new Error(`Failed to fetch generated video asset (${dlRes.status}).`);
      }
      const buf = Buffer.from(await dlRes.arrayBuffer());
      const mimeType = videoPart.mime_type || dlRes.headers.get('content-type') || 'video/mp4';
      return {
        videoDataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
        mimeType,
        interactionId: interaction.id || '',
        duration: effectiveDuration,
      };
    }

    throw new Error(
      'Video model completed without returning video bytes. Ensure a billing-enabled API key is configured in Settings > Secrets.'
    );
  } catch (err) {
    throw new Error(formatProviderError(err));
  }
}

export async function enhanceVideoPromptWithGemini(params: {
  prompt: string;
  style?: string;
  camera?: string;
  motionIntensity?: 'subtle' | 'normal' | 'dynamic';
  aspectRatio?: '16:9' | '9:16';
}): Promise<{ enhancedPrompt: string }> {
  const ai = getGeminiClient();
  const hints = [
    params.style ? `Style preference: ${params.style}` : null,
    params.camera ? `Camera motion preference: ${params.camera}` : null,
    params.motionIntensity ? `Motion intensity: ${params.motionIntensity}` : null,
    params.aspectRatio ? `Aspect ratio framing: ${params.aspectRatio}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const instruction = [
    'You are an award-winning cinematography director specializing in AI video generation prompts.',
    'Rewrite the user idea (which may be in Bangla, Banglish, or English) into ONE rich, vivid, production-ready English video prompt (2-4 sentences, max 450 characters).',
    'Include specific subject action, camera movement, lens/framing, lighting, atmosphere, and natural audio mood.',
    'Output ONLY the final enhanced prompt text with no quotes, markdown, labels, or explanation.',
    hints ? `\nUser studio controls:\n${hints}` : '',
    `\nUser idea: ${params.prompt.trim()}`,
  ].join('\n');

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: instruction,
    });
    const cleaned = (response.text ?? '')
      .trim()
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/\s+/g, ' ')
      .slice(0, 1200);
    if (!cleaned) {
      throw new Error('Could not enhance prompt right now.');
    }
    return { enhancedPrompt: cleaned };
  } catch (err) {
    throw new Error(formatProviderError(err));
  }
}

export async function enhanceVideoPromptWithOpenRouter(params: {
  prompt: string;
  style?: string;
  camera?: string;
  motionIntensity?: 'subtle' | 'normal' | 'dynamic';
  aspectRatio?: '16:9' | '9:16';
}): Promise<{ enhancedPrompt: string }> {
  const apiKey = resolveProviderApiKey('OPENROUTER_API_KEY');
  if (!apiKey) {
    throw new Error(
      'OPENROUTER_API_KEY is not configured on this server. Add your OpenRouter API key to enhance prompts.'
    );
  }

  const hints = [
    params.style ? `Style preference: ${params.style}` : null,
    params.camera ? `Camera motion preference: ${params.camera}` : null,
    params.motionIntensity ? `Motion intensity: ${params.motionIntensity}` : null,
    params.aspectRatio ? `Aspect ratio framing: ${params.aspectRatio}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const instruction = [
    'You are an award-winning cinematography director specializing in AI video generation prompts.',
    'Rewrite the user idea (which may be in Bangla, Banglish, or English) into ONE rich, vivid, production-ready English video prompt (2-4 sentences, max 450 characters).',
    'Include specific subject action, camera movement, lens/framing, lighting, atmosphere, and natural audio mood.',
    'Output ONLY the final enhanced prompt text with no quotes, markdown, labels, or explanation.',
    hints ? `\nUser studio controls:\n${hints}` : '',
    `\nUser idea: ${params.prompt.trim()}`,
  ].join('\n');

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': process.env.APP_URL || 'https://sosta-ai.ai.studio',
      'X-Title': 'SostaAI',
    },
    body: JSON.stringify({
      model: 'openai/gpt-6-luna',
      messages: [{ role: 'user', content: instruction }],
      max_tokens: 300,
    }),
  });

  if (!response.ok) {
    const rawErr = await response.text().catch(() => '');
    throw new Error(parseFriendlyProviderError(rawErr || `OpenRouter HTTP ${response.status}`, 'chat'));
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const cleaned = (payload.choices?.[0]?.message?.content ?? '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 1200);
  if (!cleaned) {
    throw new Error('Could not enhance prompt right now.');
  }
  return { enhancedPrompt: cleaned };
}


export type GeminiVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export async function transcribeAudioWithGemini(params: {
  audioBase64: string;
  mimeType: string;
}): Promise<{ transcript: string }> {
  const audioPart = {
    inlineData: {
      mimeType: params.mimeType,
      data: params.audioBase64,
    },
  };

  const transcribePrompt =
    'Automatically detect the spoken language(s) and transcribe this audio verbatim in its exact original language without translating or adding commentary. Output only the spoken transcript. If there is only silence or background noise with no speech, output an empty string.';

  const attempts: Array<{ model: string; apiVersion: 'v1beta' | 'v1' }> = [
    { model: 'gemini-3.5-transcribe', apiVersion: 'v1beta' },
    { model: 'gemini-4-hydrogen', apiVersion: 'v1beta' },
    { model: 'gemini-4-hydrogen', apiVersion: 'v1' },
  ];

  let lastError: unknown = null;

  for (const attempt of attempts) {
    try {
      const ai = getGeminiClient(attempt.apiVersion);
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: {
          parts: [audioPart, { text: transcribePrompt }],
        },
      });

      const raw = (response.text ?? '').trim();
      // Guard against models echoing silence placeholders
      const cleaned = /^(?:\[?(?:silence|no speech|inaudible|blank_audio|background noise)\]?|\.{2,})$/i.test(
        raw
      )
        ? ''
        : raw;

      return { transcript: cleaned };
    } catch (err) {
      lastError = err;
      const msg = formatProviderError(err).toLowerCase();
      // Stop immediately on invalid API key; retry next candidate on 404/unsupported/model errors
      if (msg.includes('api key not valid') || msg.includes('api_key_invalid')) {
        break;
      }
    }
  }

  throw new Error(formatProviderError(lastError));
}

export async function synthesizeSpeechWithGemini(params: {
  text: string;
  voiceName?: GeminiVoiceName;
}): Promise<{ audioBase64: string; mimeType: 'audio/wav' }> {
  const ai = getGeminiClient('v1beta');
  const voiceName: GeminiVoiceName = params.voiceName || 'Kore';

  const runTts = async (includeSpeechConfig: boolean) => {
    const config: Record<string, unknown> = {
      responseModalities: ['AUDIO'],
    };
    if (includeSpeechConfig) {
      config.speechConfig = {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      };
    }
    return ai.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [{ text: params.text }],
        },
      ],
      config: config as Parameters<typeof ai.models.generateContent>[0]['config'],
    });
  };

  try {
    let response;
    try {
      response = await runTts(true);
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      if (msg.includes('speechConfig') || msg.includes('Cannot find field')) {
        response = await runTts(false);
      } else {
        throw firstErr;
      }
    }

    const base64Audio =
      response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

    if (!base64Audio) {
      throw new Error('Speech synthesis did not return audio data.');
    }

    return {
      audioBase64: base64Audio,
      mimeType: 'audio/wav',
    };
  } catch (err) {
    throw new Error(formatProviderError(err));
  }
}


