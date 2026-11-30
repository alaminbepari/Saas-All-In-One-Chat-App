import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Clapperboard,
  Download,
  Image as ImageIcon,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { AIModelRecord, UserProfile } from '../../shared/types';
import { api } from '../lib/api';

interface VideoStudioProps {
  user: UserProfile | null;
  models: AIModelRecord[];
  onCreditsUpdated: (newBalance: number) => void;
  onOpenUpgrade: () => void;
  onOpenAuth: (mode?: 'login' | 'register', reason?: string) => void;
}

interface GeneratedVideoItem {
  id: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration: string;
  resolution: string;
  modelName: string;
  videoDataUrl: string;
  interactionId: string;
  creditsUsed: number;
  createdAt: string;
}

const ASPECT_RATIOS = [
  { id: '16:9', label: '16:9 Landscape' },
  { id: '9:16', label: '9:16 Vertical' },
] as const;

const DURATIONS = ['5s', '8s', '10s', '15s'] as const;
const RESOLUTIONS = ['360p', '720p', '1080p'] as const;

export function VideoStudio({
  user,
  models,
  onCreditsUpdated,
  onOpenUpgrade,
  onOpenAuth,
}: VideoStudioProps) {
  const videoModels = models.filter((m) => m.capabilities.includes('video'));
  const [selectedModelId, setSelectedModelId] = useState(videoModels[0]?.id || '');
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [duration, setDuration] = useState<(typeof DURATIONS)[number]>('5s');
  const [resolution, setResolution] = useState<(typeof RESOLUTIONS)[number]>('720p');
  const [referenceImage, setReferenceImage] = useState<{
    name: string;
    dataBase64: string;
    mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
    previewUrl: string;
  } | null>(null);
  const [extendingClip, setExtendingClip] = useState<GeneratedVideoItem | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gallery, setGallery] = useState<GeneratedVideoItem[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeModel = videoModels.find((m) => m.id === selectedModelId) || videoModels[0] || null;

  const handleImagePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const validMime =
      file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/webp'
        ? (file.type as 'image/png' | 'image/jpeg' | 'image/webp')
        : 'image/png';

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read reference image.'));
      reader.readAsDataURL(file);
    });
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    setReferenceImage({
      name: file.name,
      dataBase64: base64,
      mimeType: validMime,
      previewUrl: dataUrl,
    });
  };

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || loading) return;
    if (!user) {
      onOpenAuth('register', 'Sign up for free or log in to generate videos in Video Studio.');
      return;
    }
    if (!activeModel) return;

    setError(null);
    setLoading(true);
    try {
      const res = await api.generateVideo({
        prompt: prompt.trim(),
        modelId: activeModel.id,
        aspectRatio,
        duration,
        resolution,
        referenceImage: referenceImage
          ? { dataBase64: referenceImage.dataBase64, mimeType: referenceImage.mimeType }
          : undefined,
        previousInteractionId: extendingClip?.interactionId || undefined,
        idempotencyKey: 'vid-' + crypto.randomUUID(),
      });

      setGallery((prev) => [
        {
          id: crypto.randomUUID(),
          prompt: prompt.trim(),
          aspectRatio,
          duration,
          resolution,
          modelName: activeModel.displayName,
          videoDataUrl: res.videoDataUrl,
          interactionId: res.interactionId,
          creditsUsed: res.creditsUsed,
          createdAt: new Date().toLocaleTimeString(),
        },
        ...prev,
      ]);
      onCreditsUpdated(res.creditsBalance);
      setExtendingClip(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Video generation failed.');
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
              Video Generation Studio
            </h1>
            <p className="mt-1 text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
              Create text-to-video scenes, animate starting frames, or extend generated clips with Gemini Omni Video.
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
          {extendingClip && (
            <div className="rounded-2xl border border-[#D4D4D8] dark:border-[#3F3F46] bg-white dark:bg-[#262626] px-4 py-3 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-4 h-4 shrink-0 text-[#4F6BFF]" />
                <span className="truncate text-[#262626] dark:text-[#E5E5E5]">
                  Continuing / editing clip: <strong>{extendingClip.prompt}</strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setExtendingClip(null)}
                aria-label="Cancel video continuation"
                className="p-1 text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label
                htmlFor="vid-model"
                className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5"
              >
                Video Model
              </label>
              <select
                id="vid-model"
                value={activeModel?.id || ''}
                onChange={(e) => setSelectedModelId(e.target.value)}
                className="w-full rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3 py-2 text-sm text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white"
              >
                {videoModels.length === 0 ? (
                  <option value="">No video models active</option>
                ) : (
                  videoModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName} — {m.creditCostBase} cr
                      {user && m.accessibleOnCurrentPlan === false ? ' [Upgrade Required]' : ''}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label
                htmlFor="vid-duration"
                className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5"
              >
                Duration
              </label>
              <select
                id="vid-duration"
                value={duration}
                onChange={(e) => setDuration(e.target.value as (typeof DURATIONS)[number])}
                className="w-full rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3 py-2 text-sm font-mono text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white"
              >
                {DURATIONS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="vid-resolution"
                className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5"
              >
                Resolution
              </label>
              <select
                id="vid-resolution"
                value={resolution}
                onChange={(e) => setResolution(e.target.value as (typeof RESOLUTIONS)[number])}
                className="w-full rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3 py-2 text-sm font-mono text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white"
              >
                {RESOLUTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <span className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5">
                Aspect Ratio
              </span>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#262626] border border-[#DCDCDC] dark:border-[#3A3A3A]">
                {ASPECT_RATIOS.map((ratio) => (
                  <button
                    key={ratio.id}
                    type="button"
                    onClick={() => setAspectRatio(ratio.id)}
                    className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      aspectRatio === ratio.id
                        ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                        : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                    }`}
                  >
                    {ratio.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5">
                Starting Frame (Optional Image-to-Video)
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleImagePick}
                className="hidden"
              />
              {referenceImage ? (
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626]">
                  <div className="flex items-center gap-2 min-w-0">
                    <img
                      src={referenceImage.previewUrl}
                      alt={referenceImage.name}
                      className="w-7 h-7 rounded-md object-cover shrink-0"
                    />
                    <span className="text-xs text-[#262626] dark:text-[#E5E5E5] truncate">
                      {referenceImage.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReferenceImage(null)}
                    aria-label="Remove reference image"
                    className="p-1 text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-2 px-3 rounded-xl border border-dashed border-[#CCCCCC] dark:border-[#424242] bg-white dark:bg-[#262626] text-xs text-[#5C5C5C] dark:text-[#B4B4B4] hover:border-[#0D0D0D] dark:hover:border-white transition-colors inline-flex items-center justify-center gap-2"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload reference image</span>
                </button>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="vid-prompt"
              className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5"
            >
              {extendingClip ? 'Continuation / Edit Instruction' : 'Video Prompt'}
            </label>
            <textarea
              id="vid-prompt"
              rows={3}
              required
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                extendingClip
                  ? 'Describe how the camera or subject should continue or change...'
                  : 'Describe camera motion, subject action, environment, lighting, and cinematic style...'
              }
              className="w-full rounded-2xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-4 py-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-start justify-between gap-3"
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
                ? `Estimated charge: ${activeModel.creditCostBase} credits per clip (${activeModel.providerName})`
                : 'Enable a video-capable model in Admin Console to generate videos.'}
            </p>
            <button
              type="submit"
              disabled={loading || !prompt.trim() || (!activeModel && Boolean(user))}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold text-white bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Clapperboard className="w-4 h-4" />
              )}
              <span>
                {loading
                  ? 'Rendering video...'
                  : extendingClip
                  ? 'Extend / Edit Video'
                  : 'Generate Video'}
              </span>
            </button>
          </div>
        </form>

        {/* Session Video Gallery */}
        <div className="mt-8">
          <h2 className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white mb-4">
            Generated Videos
          </h2>

          {gallery.length === 0 ? (
            <div className="rounded-3xl border border-[#EBEBEB] dark:border-[#323232] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-12 text-center">
              <Clapperboard className="w-8 h-8 mx-auto text-[#8E8E93]" />
              <p className="mt-3 text-sm font-medium text-[#262626] dark:text-[#E5E5E5]">
                No videos rendered in this session yet
              </p>
              <p className="mt-1 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                Write a scene prompt or upload a starting frame above to generate playable MP4 clips.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {gallery.map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl overflow-hidden border border-[#E5E5E5] dark:border-[#323232] bg-white dark:bg-[#1B1B1B]"
                >
                  <video
                    src={item.videoDataUrl}
                    controls
                    playsInline
                    loop
                    className="w-full aspect-video object-cover bg-black"
                  />
                  <div className="p-4">
                    <p className="text-sm text-[#0D0D0D] dark:text-[#ECECEC] line-clamp-2">
                      {item.prompt}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                      <span className="font-mono tabular-nums">
                        {item.aspectRatio} · {item.duration} · {item.resolution} · {item.creditsUsed} cr
                      </span>
                      <div className="flex items-center gap-3">
                        {item.interactionId && (
                          <button
                            type="button"
                            onClick={() => {
                              setExtendingClip(item);
                              setPrompt('Continue the scene smoothly: ');
                            }}
                            className="inline-flex items-center gap-1 text-[#0D0D0D] dark:text-white hover:underline font-medium"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            <span>Extend / Edit</span>
                          </button>
                        )}
                        <a
                          href={item.videoDataUrl}
                          download={`zelora-video-${item.id.slice(0, 8)}.mp4`}
                          className="inline-flex items-center gap-1 text-[#0D0D0D] dark:text-white hover:underline font-medium"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download</span>
                        </a>
                      </div>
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
