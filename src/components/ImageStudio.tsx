import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Download,
  Globe,
  Image as ImageIcon,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AIModelRecord,
  ImageAspectRatio,
  ImageResolution,
  UserProfile,
} from '../../shared/types';
import {
  getImageModelCapabilities,
  normalizeImageGenerationParams,
} from '../../shared/billingLogic';
import { api } from '../lib/api';
import { auth } from '../lib/firebase';
import { saveFirestoreImageRecord } from '../lib/firestoreSync';

interface ImageStudioProps {
  user: UserProfile | null;
  models: AIModelRecord[];
  onCreditsUpdated: (newBalance: number) => void;
  onOpenUpgrade: () => void;
  onOpenAuth: (mode?: 'login' | 'register', reason?: string) => void;
}

interface GeneratedImageItem {
  id: string;
  prompt: string;
  aspectRatio: string;
  imageSize?: string;
  modelName: string;
  imageDataUrl: string;
  revisedPrompt?: string;
  creditsUsed: number;
  createdAt: string;
}

interface ReferenceImageState {
  name: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  dataBase64: string;
  previewUrl: string;
}

export function ImageStudio({
  user,
  models,
  onCreditsUpdated,
  onOpenUpgrade,
  onOpenAuth,
}: ImageStudioProps) {
  const imageModels = models.filter((m) => m.capabilities.includes('image'));
  const [selectedModelId, setSelectedModelId] = useState(imageModels[0]?.id || '');
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<ImageAspectRatio>('16:9');
  const [imageSize, setImageSize] = useState<ImageResolution>('1K');
  const [useGoogleSearch, setUseGoogleSearch] = useState(false);
  const [referenceImage, setReferenceImage] = useState<ReferenceImageState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gallery, setGallery] = useState<GeneratedImageItem[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeModel = imageModels.find((m) => m.id === selectedModelId) || imageModels[0] || null;
  const capabilities = getImageModelCapabilities(activeModel?.modelKey || 'gemini-3.1-flash-lite-image');

  useEffect(() => {
    if (imageModels.length > 0 && !imageModels.some((m) => m.id === selectedModelId)) {
      setSelectedModelId(imageModels[0].id);
    }
  }, [imageModels, selectedModelId]);

  useEffect(() => {
    if (!activeModel) return;
    const normalized = normalizeImageGenerationParams(activeModel.modelKey, aspectRatio, imageSize);
    if (normalized.aspectRatio !== aspectRatio) {
      setAspectRatio(normalized.aspectRatio);
    }
    if (!capabilities.supportsGoogleSearch && useGoogleSearch) {
      setUseGoogleSearch(false);
    }
  }, [activeModel, aspectRatio, imageSize, capabilities.supportsGoogleSearch, useGoogleSearch]);

  const handleReferenceFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const allowed: Array<'image/png' | 'image/jpeg' | 'image/webp'> = [
      'image/png',
      'image/jpeg',
      'image/webp',
    ];
    if (!allowed.includes(file.type as 'image/png' | 'image/jpeg' | 'image/webp')) {
      setError('Upload a PNG, JPEG, or WebP image for image editing.');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setError('Reference image must be 6 MB or smaller.');
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      if (!base64) return;
      setReferenceImage({
        name: file.name,
        mimeType: file.type as 'image/png' | 'image/jpeg' | 'image/webp',
        dataBase64: base64,
        previewUrl: dataUrl,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || loading) return;
    if (!user) {
      onOpenAuth('register', 'Sign up for free or log in to generate images in Image Studio.');
      return;
    }
    if (!activeModel) return;
    setError(null);
    setLoading(true);
    try {
      const normalized = normalizeImageGenerationParams(activeModel.modelKey, aspectRatio, imageSize);
      const res = await api.generateImage({
        prompt: prompt.trim(),
        modelId: activeModel.id,
        aspectRatio: normalized.aspectRatio,
        imageSize: capabilities.supportsImageSize ? normalized.imageSize : undefined,
        referenceImage: referenceImage
          ? {
              dataBase64: referenceImage.dataBase64,
              mimeType: referenceImage.mimeType,
            }
          : undefined,
        useGoogleSearch: capabilities.supportsGoogleSearch ? useGoogleSearch : undefined,
        idempotencyKey: 'img-' + crypto.randomUUID(),
      });
      const itemId = 'img-' + crypto.randomUUID();
      setGallery((prev) => [
        {
          id: itemId,
          prompt: prompt.trim(),
          aspectRatio: normalized.aspectRatio,
          imageSize: capabilities.supportsImageSize ? normalized.imageSize : undefined,
          modelName: activeModel.displayName,
          imageDataUrl: res.imageDataUrl,
          revisedPrompt: res.revisedPrompt,
          creditsUsed: res.creditsUsed,
          createdAt: new Date().toLocaleTimeString(),
        },
        ...prev,
      ]);
      if (auth.currentUser?.uid && auth.currentUser.emailVerified) {
        void saveFirestoreImageRecord(auth.currentUser.uid, {
          id: itemId,
          prompt: prompt.trim(),
          revisedPrompt: res.revisedPrompt,
          modelId: activeModel.id,
          aspectRatio: normalized.aspectRatio,
          imageSize: capabilities.supportsImageSize ? normalized.imageSize : '1K',
          creditsUsed: res.creditsUsed,
        }).catch(() => {});
      }
      onCreditsUpdated(res.creditsBalance);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image generation failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-8 bg-white dark:bg-[#212121]">
      <div className="max-w-4xl mx-auto">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#EBEBEB] dark:border-[#2E2E2E]">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#0D0D0D] dark:text-white">
              Image Generation Studio
            </h1>
            <p className="mt-1 text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
              Generate and edit studio visuals across Google Gemini and OpenRouter image models—from fast drafts to 4K resolution.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-[#5C5C5C] dark:text-[#A1A1AA]">
            {user ? `Balance: ${user.creditsBalance.toLocaleString()} credits` : 'Sign in to generate'}
          </div>
        </div>

        <form
          onSubmit={handleGenerate}
          className="mt-6 rounded-3xl border border-[#E5E5E5] dark:border-[#343434] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-6 space-y-5"
        >
          {/* Model & Resolution Row */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className={capabilities.supportsImageSize ? 'md:col-span-8' : 'md:col-span-12'}>
              <label
                htmlFor="img-model"
                className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5"
              >
                Image Model ({imageModels.length} available)
              </label>
              <select
                id="img-model"
                value={activeModel?.id || ''}
                onChange={(e) => setSelectedModelId(e.target.value)}
                className="w-full rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3 py-2.5 text-sm text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white"
              >
                {imageModels.length === 0 ? (
                  <option value="">No image models active</option>
                ) : (
                  imageModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName} ({m.modelKey}) — {m.creditCostBase} cr
                      {user && m.accessibleOnCurrentPlan === false ? ' [Upgrade Required]' : ''}
                    </option>
                  ))
                )}
              </select>
              {activeModel && (
                <p className="mt-1.5 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                  {activeModel.description}
                </p>
              )}
            </div>

            {capabilities.supportsImageSize && (
              <div className="md:col-span-4">
                <span className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5">
                  Resolution
                </span>
                <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#262626] border border-[#DCDCDC] dark:border-[#3A3A3A]">
                  {capabilities.resolutions.map((size) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => setImageSize(size)}
                      className={`flex-1 py-2 rounded-lg text-xs font-mono transition-colors ${
                        imageSize === size
                          ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                          : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                      }`}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Aspect Ratio Row */}
          <div>
            <span className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5">
              Aspect Ratio
            </span>
            <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-white dark:bg-[#262626] border border-[#DCDCDC] dark:border-[#3A3A3A]">
              {capabilities.aspectRatios.map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => setAspectRatio(ratio)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono transition-colors ${
                    aspectRatio === ratio
                      ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                      : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                  }`}
                >
                  {ratio}
                </button>
              ))}
            </div>
          </div>

          {/* Optional Reference Image (Edit) + Google Search Grounding */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleReferenceFile}
                className="hidden"
                aria-label="Upload reference image for editing"
              />
              {referenceImage ? (
                <div className="inline-flex items-center gap-2.5 pl-1.5 pr-3 py-1 rounded-full border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626]">
                  <img
                    src={referenceImage.previewUrl}
                    alt={referenceImage.name}
                    className="w-7 h-7 rounded-full object-cover"
                  />
                  <span className="text-xs text-[#262626] dark:text-[#E5E5E5] max-w-[160px] truncate">
                    Editing: {referenceImage.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReferenceImage(null)}
                    aria-label="Remove reference image"
                    className="p-0.5 rounded-full text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] hover:bg-[#F3F3F3] dark:hover:bg-[#303030] text-xs font-medium text-[#262626] dark:text-[#E5E5E5] transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload image to edit (optional)</span>
                </button>
              )}
            </div>

            {capabilities.supportsGoogleSearch && (
              <label className="inline-flex items-center gap-2 text-xs text-[#3D3D3D] dark:text-[#D4D4D8] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useGoogleSearch}
                  onChange={(e) => setUseGoogleSearch(e.target.checked)}
                  className="rounded border-[#CCCCCC] dark:border-[#4A4A4A] accent-[#0D0D0D] dark:accent-white"
                />
                <Globe className="w-3.5 h-3.5 text-[#6B6B6B] dark:text-[#A1A1AA]" />
                <span>
                  {capabilities.supportsImageSearch
                    ? 'Google Web + Image Search grounding'
                    : 'Google Web Search grounding'}
                </span>
              </label>
            )}
          </div>

          <div>
            <label
              htmlFor="img-prompt"
              className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5"
            >
              {referenceImage ? 'Edit Instructions' : 'Visual Prompt'}
            </label>
            <textarea
              id="img-prompt"
              rows={3}
              required
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                referenceImage
                  ? 'Describe what to add, change, restyle, or remove in the uploaded image...'
                  : 'Describe subject, material textures, camera angle, lighting, and mood...'
              }
              className="w-full rounded-2xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-4 py-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-start justify-between gap-3 leading-relaxed"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              {error.toLowerCase().includes('upgrade') && (
                <button
                  type="button"
                  onClick={onOpenUpgrade}
                  className="underline font-medium whitespace-nowrap shrink-0"
                >
                  Upgrade Plan
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
              {activeModel
                ? `Estimated charge: ${activeModel.creditCostBase} credits per image (${activeModel.displayName})`
                : 'Enable an image-capable model in Admin Console to generate visuals.'}
            </p>
            <button
              type="submit"
              disabled={loading || !prompt.trim() || (!activeModel && Boolean(user))}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold text-white bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}
              <span>
                {loading
                  ? 'Generating...'
                  : referenceImage
                  ? 'Edit Image'
                  : 'Generate Image'}
              </span>
            </button>
          </div>
        </form>

        {/* Gallery */}
        <div className="mt-8">
          <h2 className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white mb-4">
            Session Output Gallery
          </h2>

          {gallery.length === 0 ? (
            <div className="rounded-3xl border border-[#EBEBEB] dark:border-[#323232] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-12 text-center">
              <ImageIcon className="w-8 h-8 mx-auto text-[#8E8E93]" />
              <p className="mt-3 text-sm font-medium text-[#262626] dark:text-[#E5E5E5]">
                No images generated in this session yet
              </p>
              <p className="mt-1 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                Choose any of the 3 Gemini image models above to generate or edit visuals here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {gallery.map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl overflow-hidden border border-[#E5E5E5] dark:border-[#323232] bg-white dark:bg-[#1B1B1B]"
                >
                  <img
                    src={item.imageDataUrl}
                    alt={item.prompt}
                    className="w-full aspect-video object-cover bg-[#171717]"
                  />
                  <div className="p-4">
                    <p className="text-sm text-[#0D0D0D] dark:text-[#ECECEC] line-clamp-2">
                      {item.prompt}
                    </p>
                    <div className="mt-3 flex items-center justify-between text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                      <span className="font-mono tabular-nums">
                        {item.modelName} · {item.aspectRatio}
                        {item.imageSize ? ` · ${item.imageSize}` : ''} · {item.creditsUsed} cr
                      </span>
                      <a
                        href={item.imageDataUrl}
                        download={`zelora-${item.id.slice(0, 8)}.png`}
                        className="inline-flex items-center gap-1 text-[#0D0D0D] dark:text-white hover:underline font-medium"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </a>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
