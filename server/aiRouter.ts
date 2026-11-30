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
};

export function resolveProviderApiKey(
  envKeyName: string,
  envSource: Record<string, string | undefined> = process.env
): string | undefined {
  const candidates = PROVIDER_ENV_ALIASES[envKeyName] ?? [envKeyName];
  for (const name of candidates) {
    const val = envSource[name]?.trim();
    if (val && val.length > 6 && !val.startsWith('MY_')) {
      return val;
    }
  }
  const lowerCandidates = new Set(candidates.map((c) => c.toLowerCase()));
  for (const [k, rawVal] of Object.entries(envSource)) {
    if (lowerCandidates.has(k.toLowerCase())) {
      const val = rawVal?.trim();
      if (val && val.length > 6 && !val.startsWith('MY_')) {
        return val;
      }
    }
  }
  return undefined;
}

export function isProviderEnvConfigured(envKeyName: string): boolean {
  return Boolean(resolveProviderApiKey(envKeyName));
}

export function buildModeSystemInstruction(
  mode: WorkspaceMode,
  modeOptions?: Record<string, string>
): string {
  const base =
    'You are Zelora AI, a precise, helpful, and structured assistant. Format code in fenced Markdown blocks with language identifiers. Be direct, thorough, and clear.';
  if (mode === 'writing') {
    const tone = modeOptions?.tone || 'Executive & Clear';
    const format = modeOptions?.format || 'Article / Essay';
    const audience = modeOptions?.audience || 'General Professionals';
    return `${base} You are operating in AI Writing mode. Adopt a "${tone}" tone, structure the output as a "${format}", and tailor clarity and vocabulary for "${audience}".`;
  }
  if (mode === 'coding') {
    const language = modeOptions?.language || 'TypeScript';
    const task = modeOptions?.task || 'Build & Architect';
    return `${base} You are operating in AI Coding mode. Primary language/stack: ${language}. Focus task: ${task}. Write clean, production-grade code with concise architectural explanations and edge-case handling.`;
  }
  if (mode === 'file') {
    return `${base} You are operating in File Assistant mode. Analyze attached documents, source code, CSV/JSON datasets, and images with high factual precision, citing specific lines, fields, or observations from the uploaded content.`;
  }
  return base;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.startsWith('MY_')) {
    throw new Error(
      'Google Gemini API key is not configured on the server. Configure GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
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
  const formattedMessages = [
    { role: 'system', content: params.systemInstruction },
    ...params.messages.map((m) => {
      const textAttachments = (m.attachments ?? [])
        .filter((a) => a.kind === 'text' && a.textContent)
        .map((a) => `[Attached file: ${a.name}]\n${a.textContent?.slice(0, 40000)}`)
        .join('\n\n');
      const combinedText = [textAttachments, m.content].filter(Boolean).join('\n\n');
      const imageAttachments = (m.attachments ?? []).filter((a) => a.kind === 'image' && a.dataBase64);

      if (imageAttachments.length > 0 && (params.providerSlug === 'openai' || params.providerSlug === 'openrouter')) {
        return {
          role: m.role,
          content: [
            ...imageAttachments.map((img) => ({
              type: 'image_url',
              image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
            })),
            { type: 'text', text: combinedText },
          ],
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
    requestHeaders['X-Title'] = 'Zelora AI';
  }

  const initialMaxTokens =
    params.providerSlug === 'openrouter'
      ? resolveEffectiveOpenRouterMaxTokens(params.maxOutputTokens)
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
    if (params.providerSlug === 'openai') {
      payload.stream_options = { include_usage: true };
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
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const delta = parsed.choices?.[0]?.delta?.content ?? '';
        if (delta) {
          fullText += delta;
          params.onChunk(delta);
        }
        if (parsed.usage) {
          inputTokens = parsed.usage.prompt_tokens ?? inputTokens;
          outputTokens = parsed.usage.completion_tokens ?? outputTokens;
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

  return { fullText, inputTokens, outputTokens };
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
  const apiKey = resolveProviderApiKey(params.envKeyName);
  if (!apiKey) {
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
}): Promise<{ imageDataUrl: string; revisedPrompt?: string }> {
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
        'X-Title': 'Zelora AI',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(parseFriendlyProviderError(txt || `OpenRouter Image error (${res.status})`, 'image'));
    }

    const json = (await res.json()) as unknown;
    const extracted = extractOpenRouterImageUrl(json);
    if (!extracted.imageUrl) {
      throw new Error(
        'OpenRouter model did not return image bytes. Verify that your OpenRouter account has credit balance and the selected model supports image output.'
      );
    }
    return {
      imageDataUrl: extracted.imageUrl,
      revisedPrompt: extracted.revisedPrompt,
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
  modelKey: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration: '5s' | '8s' | '10s' | '15s';
  resolution: '360p' | '720p' | '1080p';
  referenceImage?: { dataBase64: string; mimeType: string };
  previousInteractionId?: string;
}): Promise<{ videoDataUrl: string; mimeType: string; interactionId: string }> {
  if (params.providerSlug !== 'google') {
    throw new Error(`Provider ${params.providerSlug} does not support video generation.`);
  }

  const ai = getGeminiClient();

  const inputPayload = params.referenceImage
    ? [
        {
          type: 'image' as const,
          mime_type: params.referenceImage.mimeType,
          data: params.referenceImage.dataBase64,
        },
        {
          type: 'text' as const,
          text: params.prompt,
        },
      ]
    : params.prompt;

  try {
    const requestParams: Record<string, unknown> = {
      model: params.modelKey || 'gemini-omni-1.2-flash',
      input: inputPayload,
      background: false,
      store: true,
      stream: false,
      response_format: {
        type: 'video',
        aspect_ratio: params.aspectRatio,
        duration: params.duration,
        resolution: params.resolution,
      },
    };
    if (params.previousInteractionId) {
      requestParams.previous_interaction_id = params.previousInteractionId;
    }

    const interaction = (await ai.interactions.create(
      requestParams as Parameters<typeof ai.interactions.create>[0],
      { timeout: 300000 }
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
      };
    }

    if (videoPart?.uri) {
      const apiKey = process.env.GEMINI_API_KEY || '';
      const dlRes = await fetch(videoPart.uri, {
        headers: { 'x-goog-api-key': apiKey },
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
      };
    }

    throw new Error(
      'Video model completed without returning video bytes. Ensure a billing-enabled GEMINI_API_KEY is selected in Settings > Secrets.'
    );
  } catch (err) {
    throw new Error(formatProviderError(err));
  }
}

