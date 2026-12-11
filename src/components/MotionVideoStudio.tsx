import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Cpu,
  Download,
  Film,
  ImagePlus,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Type,
  Video,
  Volume2,
  VolumeX,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  MOTION_ASPECT_RATIOS,
  MOTION_DURATIONS,
  MOTION_MAX_FOOTAGE_FILE_BYTES,
  MOTION_MAX_FOOTAGE_FRAMES,
  MOTION_MAX_REFERENCE_IMAGES,
  MOTION_VISUAL_STYLES,
  getDefaultThemeForStyle,
  type MotionAspectRatio,
  type MotionDurationSec,
  type MotionStoryboard,
  type MotionStoryboardScene,
  type MotionVisualStyle,
} from '../../shared/motionVideo';
import { motion } from 'motion/react';
import { api } from '../lib/api';
import { NATIVE_SPRING } from '../lib/motionConfig';
import { buildMotionPlayerSrcDoc } from '../lib/motionVideoRuntime';

interface MotionVideoStudioProps {
  onBack?: () => void;
}

type StudioStep = 1 | 2 | 3;

interface UploadedRefImage {
  id: string;
  dataUrl: string;
  name: string;
  sizeBytes: number;
}

interface UploadedVideoFootage {
  file: File;
  previewUrl: string;
  name: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  thumbnailDataUrl: string;
  sampleFrames: string[];
}

const VOICEOVER_EXAMPLES: ReadonlyArray<{ label: string; text: string; style: MotionVisualStyle }> = [
  {
    label: 'Product Launch',
    style: 'Tech Explainer',
    text: 'Meet the next generation of smart workspaces. Automate your daily workflow, connect every tool in one place, and launch projects three times faster.',
  },
  {
    label: 'Stats Explainer',
    style: 'Infographic',
    text: 'In 2026, over 78 percent of creative teams ship faster with AI automation, cutting production time in half and saving eleven hours every week.',
  },
  {
    label: 'Bangla Promo',
    style: 'Dark Neon',
    text: 'আধুনিক AI অটোমেশন দিয়ে মাত্র কয়েক মিনিটেই বানান প্রফেশনাল মোশন ভিডিও, কনটেন্ট এবং ডিজিটাল প্রোডাক্ট — আপনার কাজ হবে তিন গুণ দ্রুত।',
  },
];

function formatTimeSec(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function readAndCompressReferenceImage(file: File): Promise<UploadedRefImage> {
  const allowed = ['image/png', 'image/jpeg', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new Error('Only PNG, JPEG, or WebP images are supported.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error(`${file.name} exceeds the 10 MB limit.`);
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });

  const compressed = await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1440;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      if (scale === 1 && rawDataUrl.length < 1_400_000) {
        resolve(rawDataUrl);
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      const outUrl = canvas.toDataURL(outMime, 0.85);
      resolve(outUrl.length < rawDataUrl.length ? outUrl : rawDataUrl);
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });

  return {
    id: `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    dataUrl: compressed,
    name: file.name,
    sizeBytes: Math.round((compressed.length * 3) / 4),
  };
}

function detectAspectRatioFromDimensions(width: number, height: number): MotionAspectRatio {
  if (!width || !height) return '16:9';
  const ratio = width / height;
  if (ratio < 0.8) return '9:16';
  if (ratio <= 1.2) return '1:1';
  return '16:9';
}

function pickNearestDuration(sec: number, maxAllowed: MotionDurationSec): MotionDurationSec {
  const allowed = MOTION_DURATIONS.filter((d) => d <= maxAllowed);
  if (allowed.length === 0) return 15;
  let best = allowed[0];
  let bestDiff = Math.abs(sec - best);
  for (const d of allowed) {
    const diff = Math.abs(sec - d);
    if (diff < bestDiff) {
      best = d;
      bestDiff = diff;
    }
  }
  return best;
}

async function inspectAndSampleVideoFootage(file: File): Promise<UploadedVideoFootage> {
  const allowedMimes = ['video/mp4', 'video/webm', 'video/quicktime'];
  const lowerName = file.name.toLowerCase();
  const hasValidExt =
    lowerName.endsWith('.mp4') || lowerName.endsWith('.webm') || lowerName.endsWith('.mov');
  if (!allowedMimes.includes(file.type) && !hasValidExt) {
    throw new Error('Only MP4, WebM, or MOV video clips are supported.');
  }
  if (file.size > MOTION_MAX_FOOTAGE_FILE_BYTES) {
    throw new Error(`Video clip exceeds the ${formatBytes(MOTION_MAX_FOOTAGE_FILE_BYTES)} limit.`);
  }

  const previewUrl = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = previewUrl;

    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Timed out reading video metadata.')), 12000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('Unable to decode this video file in your browser. Try an MP4 (H.264) clip.'));
      };
      video.load();
    });

    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 15;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    // Extract up to 3 lightweight JPEG keyframes for AI vision context + thumbnail preview
    const sampleFractions = [0.12, 0.5, 0.82].slice(0, MOTION_MAX_FOOTAGE_FRAMES);
    const sampleFrames: string[] = [];
    const maxDim = 640;
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');

    if (ctx) {
      for (const frac of sampleFractions) {
        const targetTime = Math.min(Math.max(0.1, durationSec * frac), Math.max(0.1, durationSec - 0.15));
        try {
          await new Promise<void>((resolve) => {
            let done = false;
            const finish = () => {
              if (!done) {
                done = true;
                resolve();
              }
            };
            video.onseeked = finish;
            window.setTimeout(finish, 1800);
            video.currentTime = targetTime;
          });
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          if (dataUrl.startsWith('data:image/jpeg;base64,')) {
            sampleFrames.push(dataUrl);
          }
        } catch {
          // Ignore individual frame capture error
        }
      }
    }

    return {
      file,
      previewUrl,
      name: file.name,
      sizeBytes: file.size,
      durationSec,
      width,
      height,
      thumbnailDataUrl: sampleFrames[0] || '',
      sampleFrames,
    };
  } catch (err) {
    URL.revokeObjectURL(previewUrl);
    throw err;
  }
}

/**
 * Custom visual preview thumbnail + icon for each Motion Visual Style
 */
function VisualStyleArtwork({ styleId }: { styleId: MotionVisualStyle }) {
  if (styleId === 'Kinetic Typography') {
    return (
      <svg viewBox="0 0 160 68" className="w-full h-14 rounded-lg block" aria-hidden="true">
        <rect width="160" height="68" rx="8" fill="#0D0E12" />
        <line x1="120" y1="0" x2="96" y2="68" stroke="#FF5A36" strokeOpacity="0.25" strokeWidth="2" />
        <line x1="144" y1="0" x2="120" y2="68" stroke="#FF5A36" strokeOpacity="0.16" strokeWidth="2" />
        <rect x="14" y="14" width="28" height="3.5" rx="1.75" fill="#FF5A36" />
        <text x="14" y="42" fill="#FFFFFF" fontSize="22" fontWeight="800" fontFamily="system-ui, sans-serif">
          Aa
        </text>
        <rect x="48" y="27" width="62" height="6" rx="3" fill="#F8FAFC" fillOpacity="0.9" />
        <rect x="48" y="38" width="44" height="4.5" rx="2.25" fill="#94A3B8" fillOpacity="0.7" />
        <rect x="14" y="55" width="132" height="2.5" rx="1.25" fill="#27272A" />
        <rect x="14" y="55" width="76" height="2.5" rx="1.25" fill="#FF5A36" />
      </svg>
    );
  }

  if (styleId === 'Tech Explainer') {
    return (
      <svg viewBox="0 0 160 68" className="w-full h-14 rounded-lg block" aria-hidden="true">
        <rect width="160" height="68" rx="8" fill="#090D16" />
        <g stroke="#38BDF8" strokeOpacity="0.14" strokeWidth="1">
          <line x1="32" y1="0" x2="32" y2="68" />
          <line x1="64" y1="0" x2="64" y2="68" />
          <line x1="96" y1="0" x2="96" y2="68" />
          <line x1="128" y1="0" x2="128" y2="68" />
          <line x1="0" y1="22" x2="160" y2="22" />
          <line x1="0" y1="46" x2="160" y2="46" />
        </g>
        <rect x="14" y="16" width="54" height="7" rx="3.5" fill="#F8FAFC" />
        <rect x="14" y="28" width="42" height="4.5" rx="2.25" fill="#94A3B8" fillOpacity="0.7" />
        <rect x="92" y="14" width="54" height="40" rx="8" fill="#131B2E" stroke="#38BDF8" strokeOpacity="0.5" strokeWidth="1.2" />
        <circle cx="108" cy="34" r="5" fill="#38BDF8" />
        <circle cx="131" cy="26" r="4" fill="#6366F1" />
        <circle cx="131" cy="43" r="4" fill="#38BDF8" fillOpacity="0.7" />
        <line x1="113" y1="32" x2="127" y2="27" stroke="#38BDF8" strokeWidth="1.4" />
        <line x1="113" y1="36" x2="127" y2="41" stroke="#6366F1" strokeWidth="1.4" />
      </svg>
    );
  }

  if (styleId === 'Infographic') {
    return (
      <svg viewBox="0 0 160 68" className="w-full h-14 rounded-lg block" aria-hidden="true">
        <rect width="160" height="68" rx="8" fill="#F1F5F9" />
        <rect x="12" y="12" width="56" height="6.5" rx="3" fill="#0F172A" />
        <rect x="12" y="23" width="44" height="4" rx="2" fill="#64748B" />
        <rect x="12" y="34" width="38" height="16" rx="5" fill="#2563EB" fillOpacity="0.12" />
        <text x="19" y="46" fill="#2563EB" fontSize="11" fontWeight="800" fontFamily="system-ui, sans-serif">
          +94%
        </text>
        <rect x="82" y="12" width="66" height="44" rx="8" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="1" />
        <rect x="92" y="36" width="8" height="14" rx="2.5" fill="#CBD5E1" />
        <rect x="104" y="29" width="8" height="21" rx="2.5" fill="#93C5FD" />
        <rect x="116" y="24" width="8" height="26" rx="2.5" fill="#60A5FA" />
        <rect x="128" y="18" width="10" height="32" rx="2.5" fill="#2563EB" />
      </svg>
    );
  }

  // Dark Neon
  return (
    <svg viewBox="0 0 160 68" className="w-full h-14 rounded-lg block" aria-hidden="true">
      <rect width="160" height="68" rx="8" fill="#07070D" />
      <circle cx="122" cy="34" r="22" fill="#F43F5E" fillOpacity="0.18" />
      <circle cx="122" cy="34" r="14" fill="none" stroke="#22D3EE" strokeWidth="2" />
      <circle cx="122" cy="34" r="7" fill="none" stroke="#F43F5E" strokeWidth="1.8" />
      <rect x="14" y="16" width="58" height="6.5" rx="3" fill="#22D3EE" />
      <rect x="14" y="28" width="70" height="5" rx="2.5" fill="#F8FAFC" />
      <rect x="14" y="39" width="46" height="4" rx="2" fill="#A1A1AA" />
      <path d="M14 55 L42 55 L50 49 L58 58 L66 53 L88 53" fill="none" stroke="#F43F5E" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function getStyleIcon(styleId: MotionVisualStyle) {
  switch (styleId) {
    case 'Kinetic Typography':
      return <Type className="w-3.5 h-3.5 shrink-0" />;
    case 'Tech Explainer':
      return <Cpu className="w-3.5 h-3.5 shrink-0" />;
    case 'Infographic':
      return <BarChart3 className="w-3.5 h-3.5 shrink-0" />;
    case 'Dark Neon':
      return <Zap className="w-3.5 h-3.5 shrink-0" />;
  }
}

export function MotionVideoStudio({ onBack: _onBack }: MotionVideoStudioProps) {
  const [step, setStepState] = useState<StudioStep>(1);
  const [stepDirection, setStepDirection] = useState<1 | -1>(1);
  const [hasStepChanged, setHasStepChanged] = useState(false);
  const setStep = useCallback((next: StudioStep) => {
    setStepState((prev) => {
      if (prev !== next) {
        setStepDirection(next > prev ? 1 : -1);
        setHasStepChanged(true);
      }
      return next;
    });
  }, []);
  const [maxAllowedDuration, setMaxAllowedDuration] = useState<MotionDurationSec>(120);

  // Step 1: Direct Voiceover + Optional Video Footage + Multi-Image + Visual Style + Compact Dropdowns
  const [voiceoverText, setVoiceoverText] = useState('');
  const [visualStyle, setVisualStyle] = useState<MotionVisualStyle>('Tech Explainer');
  const [aspectRatio, setAspectRatio] = useState<MotionAspectRatio>('16:9');
  const [durationSec, setDurationSec] = useState<MotionDurationSec>(15);
  const [referenceImages, setReferenceImages] = useState<UploadedRefImage[]>([]);
  const [videoFootage, setVideoFootage] = useState<UploadedVideoFootage | null>(null);
  const [loadingFootage, setLoadingFootage] = useState(false);
  const [keepFootageAudio, setKeepFootageAudio] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const footageInputRef = useRef<HTMLInputElement | null>(null);
  const videoFootageRef = useRef<UploadedVideoFootage | null>(null);
  const keepFootageAudioRef = useRef<boolean>(true);
  videoFootageRef.current = videoFootage;
  keepFootageAudioRef.current = keepFootageAudio;

  // Step 2: Full Storyboard & Live Synced Preview
  const [storyboard, setStoryboard] = useState<MotionStoryboard | null>(null);
  const [renderCode, setRenderCode] = useState<string>('');
  const [storyboardRevisionPrompt, setStoryboardRevisionPrompt] = useState('');
  const [storyboardDirty, setStoryboardDirty] = useState(false);

  // Step 3: Final Rendered MP4 Video inside Dashboard
  const [finalVideo, setFinalVideo] = useState<{
    url: string;
    mimeType: string;
    extension: 'mp4' | 'webm';
    sizeBytes: number;
    hasAudio: boolean;
    fileName: string;
  } | null>(null);
  const finalVideoUrlRef = useRef<string | null>(null);

  // Loading & feedback states
  const [draftingVoiceover, setDraftingVoiceover] = useState(false);
  const [producingVideo, setProducingVideo] = useState(false);
  const [revisingAnimation, setRevisingAnimation] = useState(false);
  const [resyncingCanvas, setResyncingCanvas] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [showCodeDrawer, setShowCodeDrawer] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Live Preview Player & Export states
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState<number>(15);
  const [activeSceneIndex, setActiveSceneIndex] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api
      .getMotionVideoConfig()
      .then((cfg) => {
        if (cancelled) return;
        setMaxAllowedDuration(cfg.maxDurationSec);
        setDurationSec((prev) => (prev > cfg.maxDurationSec ? cfg.maxDurationSec : prev));
      })
      .catch(() => {
        // Keep safe defaults
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (finalVideoUrlRef.current) {
        URL.revokeObjectURL(finalVideoUrlRef.current);
      }
      if (videoFootageRef.current?.previewUrl) {
        URL.revokeObjectURL(videoFootageRef.current.previewUrl);
      }
    };
  }, []);

  const clearFinalVideo = useCallback(() => {
    if (finalVideoUrlRef.current) {
      URL.revokeObjectURL(finalVideoUrlRef.current);
      finalVideoUrlRef.current = null;
    }
    setFinalVideo(null);
  }, []);

  const clearVideoFootage = useCallback(() => {
    setVideoFootage((prev) => {
      if (prev?.previewUrl) {
        URL.revokeObjectURL(prev.previewUrl);
      }
      return null;
    });
  }, []);

  const referenceImageDataUrls = useMemo(
    () => referenceImages.map((img) => img.dataUrl),
    [referenceImages]
  );

  const hasPreviewReady = Boolean(storyboard);
  const hasVoiceoverAudio = Boolean(storyboard?.scenes.some((s) => Boolean(s.audioDataUrl)));
  const hasAnyPreviewAudio = hasVoiceoverAudio || Boolean(videoFootage && keepFootageAudio);

  const playerSrcDoc = useMemo(() => {
    if (!storyboard) return '';
    return buildMotionPlayerSrcDoc({
      storyboard,
      renderCode,
      referenceImages: referenceImageDataUrls,
      hasVideoFootage: Boolean(videoFootage || storyboard.hasVideoFootage),
    });
  }, [storyboard, renderCode, referenceImageDataUrls, videoFootage]);

  const sceneBoundaries = useMemo(() => {
    if (!storyboard) return [];
    let cursor = 0;
    return storyboard.scenes.map((s) => {
      const start = cursor;
      cursor += Math.max(1, Number(s.durationSec) || 1);
      return {
        id: s.id,
        title: s.title,
        sceneNumber: s.sceneNumber,
        start,
        end: cursor,
        duration: Number(s.durationSec) || 1,
        hasAudio: Boolean(s.audioDataUrl),
      };
    });
  }, [storyboard]);

  const postToPlayer = useCallback((message: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(message, '*');
  }, []);

  // Strict message listener for sandboxed preview iframe
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;

      if (data.type === 'MOTION_READY') {
        if (videoFootageRef.current) {
          postToPlayer({
            type: 'MOTION_SET_FOOTAGE',
            file: videoFootageRef.current.file,
            keepOriginalAudio: keepFootageAudioRef.current,
          });
        }
      } else if (data.type === 'MOTION_TIME_UPDATE') {
        if (typeof data.currentTime === 'number' && Number.isFinite(data.currentTime)) {
          setCurrentTime(data.currentTime);
        }
        if (typeof data.duration === 'number' && Number.isFinite(data.duration) && data.duration > 0) {
          setTotalDuration(data.duration);
        }
        if (typeof data.sceneIndex === 'number' && Number.isFinite(data.sceneIndex)) {
          setActiveSceneIndex(data.sceneIndex);
        }
        if (typeof data.isPlaying === 'boolean') {
          setIsPlaying(data.isPlaying);
        }
      } else if (data.type === 'MOTION_EXPORT_PROGRESS') {
        if (typeof data.progress === 'number' && Number.isFinite(data.progress)) {
          setExportProgress(Math.max(0, Math.min(100, Math.round(data.progress))));
        }
      } else if (data.type === 'MOTION_EXPORT_DONE') {
        setExporting(false);
        setExportProgress(100);
        const buf = data.buffer;
        if (buf instanceof ArrayBuffer) {
          const mimeType =
            typeof data.mimeType === 'string' && data.mimeType ? data.mimeType : 'video/mp4';
          const ext: 'mp4' | 'webm' =
            typeof data.extension === 'string' && data.extension === 'mp4' ? 'mp4' : 'webm';
          const hasAudio = Boolean(data.hasAudio);
          const blob = new Blob([buf], { type: mimeType });
          const url = URL.createObjectURL(blob);

          if (finalVideoUrlRef.current) {
            URL.revokeObjectURL(finalVideoUrlRef.current);
          }
          finalVideoUrlRef.current = url;

          const safeName =
            (storyboard?.videoTitle || 'ai-motion-video')
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '')
              .slice(0, 48) || 'ai-motion-video';

          setFinalVideo({
            url,
            mimeType,
            extension: ext,
            sizeBytes: blob.size,
            hasAudio,
            fileName: `${safeName}.${ext}`,
          });
          setStep(3);
          setStatusNotice(
            `Final video rendered (${ext.toUpperCase()}). Watch it in the player or download below.`
          );
        }
      } else if (data.type === 'MOTION_EXPORT_ERROR') {
        setExporting(false);
        setExportProgress(0);
        setErrorMsg(
          typeof data.error === 'string' ? data.error : 'Video encoding failed in this browser.'
        );
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [storyboard, postToPlayer]);

  // Keep sandboxed player synced if user swaps or removes footage while preview is active
  useEffect(() => {
    if (!hasPreviewReady) return;
    postToPlayer({
      type: 'MOTION_SET_FOOTAGE',
      file: videoFootage?.file || null,
      keepOriginalAudio: keepFootageAudioRef.current,
    });
  }, [videoFootage, hasPreviewReady, postToPlayer]);

  // Keep sandboxed player synced if user toggles original footage audio live
  useEffect(() => {
    if (!hasPreviewReady || !videoFootage) return;
    postToPlayer({
      type: 'MOTION_SET_FOOTAGE_AUDIO',
      keepOriginalAudio: keepFootageAudio,
    });
  }, [keepFootageAudio, hasPreviewReady, videoFootage, postToPlayer]);

  // =========================================================================
  // HANDLERS: MULTIPLE IMAGES + DIRECT VOICEOVER -> STORYBOARD -> FINAL MP4
  // =========================================================================

  const handleReferenceImagesSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (fileList.length === 0) return;

    const remainingSlots = MOTION_MAX_REFERENCE_IMAGES - referenceImages.length;
    if (remainingSlots <= 0) {
      setErrorMsg(`You can add up to ${MOTION_MAX_REFERENCE_IMAGES} images.`);
      return;
    }

    setErrorMsg(null);
    const filesToProcess = fileList.slice(0, remainingSlots);
    const added: UploadedRefImage[] = [];
    for (const file of filesToProcess) {
      try {
        const processed = await readAndCompressReferenceImage(file);
        added.push(processed);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load selected image.');
      }
    }
    if (added.length > 0) {
      setReferenceImages((prev) => [...prev, ...added].slice(0, MOTION_MAX_REFERENCE_IMAGES));
    }
  };

  const handleRemoveReferenceImage = (id: string) => {
    setReferenceImages((prev) => prev.filter((img) => img.id !== id));
  };

  const handleVideoFootageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    setStatusNotice(null);
    setLoadingFootage(true);
    try {
      const inspected = await inspectAndSampleVideoFootage(file);
      setVideoFootage((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return inspected;
      });
      const detectedRatio = detectAspectRatioFromDimensions(inspected.width, inspected.height);
      const suggestedDuration = pickNearestDuration(inspected.durationSec, maxAllowedDuration);
      setAspectRatio(detectedRatio);
      setDurationSec(suggestedDuration);
      setStatusNotice(
        `Video footage attached (${Math.round(inspected.durationSec)}s · ${detectedRatio}). AI will add synced motion overlays directly over your footage.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load video footage.');
    } finally {
      setLoadingFootage(false);
    }
  };

  // Optional quick inline AI helper to expand/polish voiceover right inside the box
  const handleQuickWriteVoiceover = async () => {
    const cleanInput = voiceoverText.trim();
    if (cleanInput.length < 4) {
      setErrorMsg('Type a short topic or idea first, then click AI Write.');
      return;
    }
    setErrorMsg(null);
    setStatusNotice(null);
    setDraftingVoiceover(true);
    try {
      const res = await api.generateMotionVoiceoverScript({
        topic: cleanInput,
        visualStyle,
        aspectRatio,
        durationSec,
        voiceName: 'Kore',
        includeVoiceover: true,
        referenceImages: referenceImageDataUrls.length > 0 ? referenceImageDataUrls : undefined,
        hasVideoFootage: Boolean(videoFootage),
        footageDurationSec: videoFootage?.durationSec,
        footageFrames: videoFootage?.sampleFrames.length ? videoFootage.sampleFrames : undefined,
      });
      const combinedNarration = res.script.scenes.map((s) => s.voiceoverText).join(' ');
      if (combinedNarration) {
        setVoiceoverText(combinedNarration);
        setStatusNotice('Voiceover script drafted. Edit freely or click Generate Video.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to write voiceover script.');
    } finally {
      setDraftingVoiceover(false);
    }
  };

  // Step 1 -> Step 2: Direct fast production (silent background voiceover + synced Storyboard & Animation)
  const handleDirectGenerateVideo = async () => {
    const cleanInput = voiceoverText.trim();
    if (cleanInput.length < 4) {
      setErrorMsg('Please write your voiceover script or video topic (at least 4 characters).');
      return;
    }
    setErrorMsg(null);
    setStatusNotice(null);
    setProducingVideo(true);
    try {
      const res = await api.directProduceMotionVideo({
        voiceoverInput: cleanInput,
        visualStyle,
        aspectRatio,
        durationSec,
        referenceImages: referenceImageDataUrls.length > 0 ? referenceImageDataUrls : undefined,
        hasVideoFootage: Boolean(videoFootage),
        footageDurationSec: videoFootage?.durationSec,
        footageFrames: videoFootage?.sampleFrames.length ? videoFootage.sampleFrames : undefined,
      });
      setStoryboard(res.storyboard);
      setRenderCode(res.renderCode || '');
      setStoryboardDirty(false);
      setTotalDuration(res.storyboard.totalDurationSec);
      setCurrentTime(0);
      setIsPlaying(true);
      clearFinalVideo();
      setStep(2);
      setStatusNotice(
        videoFootage
          ? 'Video footage & synced motion overlays ready. Review scenes or approve to render your final MP4.'
          : 'Storyboard & synced animation ready. Review scenes or approve to render your final MP4.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate motion video.');
    } finally {
      setProducingVideo(false);
    }
  };

  // Step 2: Revise Storyboard & regenerate synced Canvas Animation (audio stays synced)
  const handleReviseStoryboardAndAnimation = async () => {
    if (!storyboard) return;
    const prompt = storyboardRevisionPrompt.trim();
    if (prompt.length < 3) {
      setErrorMsg('Describe what changes you want in the storyboard or animation.');
      return;
    }
    setErrorMsg(null);
    setStatusNotice(null);
    setRevisingAnimation(true);
    try {
      const res = await api.reviseMotionStoryboardAndAnimation({
        storyboard,
        revisionPrompt: prompt,
        referenceImages: referenceImageDataUrls.length > 0 ? referenceImageDataUrls : undefined,
        hasVideoFootage: Boolean(videoFootage || storyboard.hasVideoFootage),
        footageFrames: videoFootage?.sampleFrames.length ? videoFootage.sampleFrames : undefined,
      });
      setStoryboard(res.storyboard);
      setRenderCode(res.renderCode || '');
      setStoryboardRevisionPrompt('');
      setStoryboardDirty(false);
      setTotalDuration(res.storyboard.totalDurationSec);
      setCurrentTime(0);
      setIsPlaying(true);
      clearFinalVideo();
      setStatusNotice('Storyboard & animation updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to revise storyboard.');
    } finally {
      setRevisingAnimation(false);
    }
  };

  // Step 2: Re-sync Canvas after manual edits
  const handleResyncManualEdits = async () => {
    if (!storyboard) return;
    setErrorMsg(null);
    setStatusNotice(null);
    setResyncingCanvas(true);
    try {
      const res = await api.renderMotionVideoCode({
        storyboard,
        referenceImages: referenceImageDataUrls.length > 0 ? referenceImageDataUrls : undefined,
        hasVideoFootage: Boolean(videoFootage || storyboard.hasVideoFootage),
      });
      setRenderCode(res.renderCode || '');
      setStoryboardDirty(false);
      setCurrentTime(0);
      setIsPlaying(true);
      clearFinalVideo();
      setStatusNotice('Preview updated with your edits.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update preview.');
    } finally {
      setResyncingCanvas(false);
    }
  };

  // Step 2 -> Step 3: Approve & Render Combined Audio + Video MP4 inside Dashboard
  const handleApproveAndRenderFinalMp4 = () => {
    if (!storyboard || exporting) return;
    setErrorMsg(null);
    setStatusNotice(null);
    setExporting(true);
    setExportProgress(1);
    setStep(3);
    window.setTimeout(() => {
      postToPlayer({ type: 'MOTION_EXPORT' });
    }, 80);
  };

  const handleDownloadFinalVideo = () => {
    if (!finalVideo) return;
    const anchor = document.createElement('a');
    anchor.href = finalVideo.url;
    anchor.download = finalVideo.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const updateStoryboardScene = (sceneId: string, patch: Partial<MotionStoryboardScene>) => {
    setStoryboard((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        scenes: prev.scenes.map((s) => (s.id === sceneId ? { ...s, ...patch } : s)),
      };
    });
    setStoryboardDirty(true);
  };

  const handleThemeColorChange = (key: 'background' | 'primary' | 'accent', value: string) => {
    setStoryboard((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        colorTheme: {
          ...prev.colorTheme,
          [key]: value,
        },
      };
    });
    setStoryboardDirty(true);
  };

  // Live Preview controls
  const handleTogglePlay = () => {
    if (!hasPreviewReady || exporting) return;
    if (isPlaying) {
      postToPlayer({ type: 'MOTION_PAUSE' });
      setIsPlaying(false);
    } else {
      postToPlayer({ type: 'MOTION_PLAY' });
      setIsPlaying(true);
    }
  };

  const handleToggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    postToPlayer({ type: 'MOTION_SET_MUTED', muted: nextMuted });
  };

  const handleSeek = (timeSec: number) => {
    if (!hasPreviewReady || exporting) return;
    setCurrentTime(timeSec);
    postToPlayer({ type: 'MOTION_SEEK', time: timeSec });
  };

  const handleRestart = () => {
    if (!hasPreviewReady || exporting) return;
    setCurrentTime(0);
    setIsPlaying(true);
    postToPlayer({ type: 'MOTION_RESTART' });
  };

  const handleCopyCode = async () => {
    if (!renderCode) return;
    try {
      await navigator.clipboard.writeText(renderCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleStartNewVideo = () => {
    setStep(1);
    setStoryboard(null);
    setRenderCode('');
    setStoryboardDirty(false);
    clearFinalVideo();
    clearVideoFootage();
    setErrorMsg(null);
    setStatusNotice(null);
  };

  const activeRatio = storyboard?.aspectRatio || aspectRatio;
  const previewStageAspectClass =
    activeRatio === '9:16'
      ? 'w-full max-w-[230px] sm:max-w-[280px] aspect-[9/16] mx-auto'
      : activeRatio === '1:1'
      ? 'w-full max-w-[320px] sm:max-w-[420px] aspect-square mx-auto'
      : 'w-full max-w-[760px] aspect-video mx-auto';

  const previewTheme = storyboard?.colorTheme || getDefaultThemeForStyle(visualStyle);

  return (
    <div className="h-full min-h-0 flex flex-col bg-white dark:bg-[#191919] text-[#0D0D0D] dark:text-[#F4F4F6]">
      {/* Compact Studio Header & 3-Step Tabs (Direct Voiceover -> Storyboard -> Final MP4) */}
      <div className="shrink-0 border-b border-[#EBEBEB] dark:border-[#2B2B2B] px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Film className="w-4 h-4 text-[#0D0D0D] dark:text-white shrink-0" />
          <span className="text-xs sm:text-[13px] font-semibold text-[#0D0D0D] dark:text-white whitespace-nowrap">
            AI Motion Video Studio
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Motion video workflow steps"
          className="flex items-center gap-1 p-1 rounded-xl bg-[#F4F4F5] dark:bg-[#232325]"
        >
          {(
            [
              { id: 1, label: '01. Voiceover' },
              { id: 2, label: '02. Storyboard' },
              { id: 3, label: '03. Final MP4' },
            ] as const
          ).map((item) => {
            const disabled =
              (item.id === 2 && !storyboard) || (item.id === 3 && !finalVideo && !exporting);
            const active = step === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={disabled}
                onClick={() => !disabled && setStep(item.id)}
                className={`relative z-10 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'text-[#0D0D0D] dark:text-white'
                    : disabled
                    ? 'text-[#A1A1AA] dark:text-[#55555C] cursor-not-allowed'
                    : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="motion-studio-step-pill"
                    transition={NATIVE_SPRING}
                    className="absolute inset-0 -z-10 rounded-lg bg-white dark:bg-[#323236] shadow-xs"
                  />
                )}
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Responsive Split Workspace: vertical stack on mobile, 2-column split on desktop */}
      <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden flex flex-col lg:grid lg:grid-cols-[minmax(360px,455px)_1fr]">
        {/* LEFT PANE */}
        <div className="shrink-0 lg:shrink lg:min-h-0 lg:overflow-y-auto border-b lg:border-b-0 lg:border-r border-[#EBEBEB] dark:border-[#2B2B2B] p-4 sm:p-5 space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {statusNotice && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
              <Check className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{statusNotice}</span>
            </div>
          )}

          <motion.div
            key={`motion-step-${step}`}
            initial={hasStepChanged ? { opacity: 0, x: stepDirection * 22 } : false}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
          >
          {/* =============================================================== */}
          {/* STEP 1: COMPACT DIRECT VOICEOVER + MULTI-IMAGE + VISUAL CARDS   */}
          {/* =============================================================== */}
          {step === 1 && (
            <div className="space-y-4">
              {/* Voiceover Script Input */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="motion-voiceover-input"
                    className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7]"
                  >
                    Voiceover Script
                  </label>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      disabled={draftingVoiceover || producingVideo || voiceoverText.trim().length < 4}
                      onClick={() => void handleQuickWriteVoiceover()}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline disabled:opacity-40"
                    >
                      {draftingVoiceover ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}
                      <span>{draftingVoiceover ? 'Writing...' : 'AI Write'}</span>
                    </button>
                    <span className="text-[11px] text-[#71717A] tabular-nums">
                      {voiceoverText.length}/3000
                    </span>
                  </div>
                </div>

                <textarea
                  id="motion-voiceover-input"
                  rows={4}
                  maxLength={3000}
                  value={voiceoverText}
                  onChange={(e) => setVoiceoverText(e.target.value)}
                  placeholder="Write your voiceover script or video topic in English or বাংলা..."
                  className="w-full rounded-2xl border border-[#E2E2E6] dark:border-[#333338] bg-[#FAFAFB] dark:bg-[#222225] px-3.5 py-2.5 text-sm text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white resize-y transition-colors"
                />

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[#71717A]">Examples:</span>
                  {VOICEOVER_EXAMPLES.map((ex) => (
                    <button
                      key={ex.label}
                      type="button"
                      onClick={() => {
                        setVoiceoverText(ex.text);
                        setVisualStyle(ex.style);
                      }}
                      className="text-[11px] font-medium text-[#3F3F46] dark:text-[#D4D4D8] hover:text-[#0D0D0D] dark:hover:text-white underline underline-offset-4 decoration-[#D4D4D8] dark:decoration-[#52525B] px-1"
                    >
                      {ex.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Video Footage Clip (A-Roll / B-Roll + Synced Motion Overlays) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7]">
                    Video Footage{' '}
                    <span className="font-normal text-[#71717A]">(optional · motion overlays)</span>
                  </span>
                  {videoFootage && (
                    <button
                      type="button"
                      onClick={clearVideoFootage}
                      className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>

                <input
                  ref={footageInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                  onChange={handleVideoFootageSelect}
                  className="hidden"
                />

                {!videoFootage ? (
                  <button
                    type="button"
                    disabled={loadingFootage}
                    onClick={() => footageInputRef.current?.click()}
                    className="w-full rounded-xl border border-dashed border-[#D4D4D8] dark:border-[#3A3A40] hover:border-[#0D0D0D] dark:hover:border-white bg-[#FAFAFB] dark:bg-[#202024] px-3.5 py-2.5 text-left flex items-center gap-3 transition-colors disabled:opacity-60"
                  >
                    <div className="w-8 h-8 rounded-lg bg-white dark:bg-[#2B2B30] border border-[#E5E5E8] dark:border-[#38383E] flex items-center justify-center shrink-0">
                      {loadingFootage ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#52525B] dark:text-[#A1A1AA]" />
                      ) : (
                        <Video className="w-4 h-4 text-[#52525B] dark:text-[#A1A1AA]" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#0D0D0D] dark:text-white">
                        {loadingFootage ? 'Analyzing video clip...' : 'Upload your video clip'}
                      </p>
                      <p className="text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                        MP4, WebM, MOV (up to 2 GB) · AI adds synced captions &amp; overlays
                      </p>
                    </div>
                  </button>
                ) : (
                  <div className="rounded-xl border border-[#E2E2E6] dark:border-[#34343A] bg-[#FAFAFB] dark:bg-[#202024] p-2.5 flex items-center gap-3">
                    <div className="relative w-20 h-12 rounded-lg overflow-hidden bg-black shrink-0 border border-black/15">
                      {videoFootage.thumbnailDataUrl ? (
                        <img
                          src={videoFootage.thumbnailDataUrl}
                          alt="Uploaded video footage frame"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-white/70">
                          <Video className="w-4 h-4" />
                        </div>
                      )}
                      <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/75 text-[9.5px] font-mono text-white leading-none">
                        {Math.round(videoFootage.durationSec)}s
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#0D0D0D] dark:text-white truncate">
                        {videoFootage.name}
                      </p>
                      <p className="text-[11px] text-[#71717A] dark:text-[#A1A1AA] tabular-nums">
                        {videoFootage.width}×{videoFootage.height} · {formatBytes(videoFootage.sizeBytes)}
                      </p>
                      <div className="mt-1 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setKeepFootageAudio((prev) => !prev)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline"
                        >
                          {keepFootageAudio ? (
                            <>
                              <Volume2 className="w-3 h-3" />
                              <span>Clip audio: Ducked</span>
                            </>
                          ) : (
                            <>
                              <VolumeX className="w-3 h-3" />
                              <span>Clip audio: Muted</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      aria-label="Remove video footage"
                      onClick={clearVideoFootage}
                      className="w-6 h-6 rounded-lg text-[#71717A] hover:text-red-600 dark:hover:text-red-400 hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center shrink-0 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Multiple Reference Images (Up to 5) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7]">
                    Reference Images{' '}
                    <span className="font-normal text-[#71717A]">
                      ({referenceImages.length}/{MOTION_MAX_REFERENCE_IMAGES} optional)
                    </span>
                  </span>
                  {referenceImages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setReferenceImages([])}
                      className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline"
                    >
                      Clear all
                    </button>
                  )}
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  onChange={handleReferenceImagesSelect}
                  className="hidden"
                />

                {referenceImages.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full rounded-xl border border-dashed border-[#D4D4D8] dark:border-[#3A3A40] hover:border-[#0D0D0D] dark:hover:border-white bg-[#FAFAFB] dark:bg-[#202024] px-3.5 py-2.5 text-left flex items-center gap-3 transition-colors"
                  >
                    <div className="w-8 h-8 rounded-lg bg-white dark:bg-[#2B2B30] border border-[#E5E5E8] dark:border-[#38383E] flex items-center justify-center shrink-0">
                      <ImagePlus className="w-4 h-4 text-[#52525B] dark:text-[#A1A1AA]" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#0D0D0D] dark:text-white">
                        Add one or multiple images
                      </p>
                      <p className="text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                        Product photos, logos, or slides (up to {MOTION_MAX_REFERENCE_IMAGES})
                      </p>
                    </div>
                  </button>
                ) : (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {referenceImages.map((img, idx) => (
                      <div
                        key={img.id}
                        className="relative w-16 h-16 rounded-xl overflow-hidden border border-[#E2E2E6] dark:border-[#34343A] shrink-0 group"
                      >
                        <img
                          src={img.dataUrl}
                          alt={`Reference ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          aria-label={`Remove image ${idx + 1}`}
                          onClick={() => handleRemoveReferenceImage(img.id)}
                          className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-white flex items-center justify-center hover:bg-red-600 transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}

                    {referenceImages.length < MOTION_MAX_REFERENCE_IMAGES && (
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        aria-label="Add more images"
                        className="w-16 h-16 rounded-xl border border-dashed border-[#D4D4D8] dark:border-[#3F3F46] hover:border-[#0D0D0D] dark:hover:border-white bg-[#FAFAFB] dark:bg-[#202024] flex flex-col items-center justify-center gap-0.5 text-[#52525B] dark:text-[#A1A1AA] shrink-0 transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                        <span className="text-[10px] font-medium">Add</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Visual Style Cards with Custom Visual Artwork Previews & Icons */}
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7] block">
                  Visual Style
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {MOTION_VISUAL_STYLES.map((item) => {
                    const selected = visualStyle === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setVisualStyle(item.id)}
                        className={`text-left rounded-xl border p-2 transition-all ${
                          selected
                            ? 'border-[#0D0D0D] dark:border-white bg-[#F4F4F6] dark:bg-[#28282D] ring-1 ring-[#0D0D0D] dark:ring-white'
                            : 'border-[#E5E5E8] dark:border-[#303035] bg-white dark:bg-[#1E1E21] hover:border-[#BDBDC4] dark:hover:border-[#4A4A52]'
                        }`}
                      >
                        <VisualStyleArtwork styleId={item.id} />
                        <div className="mt-1.5 px-0.5 flex items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[#0D0D0D] dark:text-white truncate">
                            {getStyleIcon(item.id)}
                            <span className="truncate">{item.id}</span>
                          </span>
                          {selected && (
                            <Check className="w-3.5 h-3.5 text-[#0D0D0D] dark:text-white shrink-0" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Compact Side-by-Side Dropdowns: Duration & Aspect Ratio */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label
                    htmlFor="motion-duration-select"
                    className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7] block"
                  >
                    Duration
                  </label>
                  <select
                    id="motion-duration-select"
                    value={durationSec}
                    onChange={(e) => setDurationSec(Number(e.target.value) as MotionDurationSec)}
                    className="w-full h-9 rounded-xl border border-[#E2E2E6] dark:border-[#34343A] bg-[#FAFAFB] dark:bg-[#222225] px-3 text-xs font-medium text-[#0D0D0D] dark:text-white focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                  >
                    {MOTION_DURATIONS.map((dur) => (
                      <option key={dur} value={dur} disabled={dur > maxAllowedDuration}>
                        {dur} seconds{dur > maxAllowedDuration ? ' (Locked)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="motion-ratio-select"
                    className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7] block"
                  >
                    Aspect Ratio
                  </label>
                  <select
                    id="motion-ratio-select"
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value as MotionAspectRatio)}
                    className="w-full h-9 rounded-xl border border-[#E2E2E6] dark:border-[#34343A] bg-[#FAFAFB] dark:bg-[#222225] px-3 text-xs font-medium text-[#0D0D0D] dark:text-white focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                  >
                    {MOTION_ASPECT_RATIOS.map((ar) => (
                      <option key={ar.id} value={ar.id}>
                        {ar.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Primary CTA */}
              <button
                type="button"
                disabled={producingVideo || draftingVoiceover}
                onClick={() => void handleDirectGenerateVideo()}
                className="w-full h-11 rounded-xl bg-[#0D0D0D] hover:bg-[#242426] dark:bg-white dark:hover:bg-[#E4E4E7] text-white dark:text-[#0D0D0D] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                {producingVideo ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Creating Motion Video...</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="w-4 h-4" />
                    <span>Generate Video</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* =============================================================== */}
          {/* STEP 2: FULL STORYBOARD REVIEW, EDIT, REVISION & APPROVE        */}
          {/* =============================================================== */}
          {step === 2 && storyboard && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-white">
                    Review Storyboard &amp; Animation
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                    {storyboard.visualStyle} · {storyboard.aspectRatio} · {storyboard.totalDurationSec.toFixed(1)}s ·{' '}
                    {storyboard.scenes.length} scenes{videoFootage ? ' · Footage Overlay' : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white whitespace-nowrap"
                >
                  Edit voiceover
                </button>
              </div>

              {videoFootage && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E5E5E8] dark:border-[#2E2E34] bg-[#FAFAFB] dark:bg-[#202024] px-3 py-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Video className="w-3.5 h-3.5 text-[#52525B] dark:text-[#A1A1AA] shrink-0" />
                    <span className="text-[11.5px] font-medium text-[#18181B] dark:text-[#E4E4E7] truncate">
                      {videoFootage.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setKeepFootageAudio((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline shrink-0"
                  >
                    {keepFootageAudio ? (
                      <>
                        <Volume2 className="w-3 h-3" />
                        <span>Clip Audio: On</span>
                      </>
                    ) : (
                      <>
                        <VolumeX className="w-3 h-3" />
                        <span>Clip Audio: Muted</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* Color Theme Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EBEBEB] dark:border-[#2C2C30]">
                <span className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                  Theme:{' '}
                  <strong className="text-[#0D0D0D] dark:text-white">
                    {storyboard.colorTheme.themeName}
                  </strong>
                </span>
                <div className="flex items-center gap-3">
                  {(
                    [
                      { key: 'background', label: 'BG' },
                      { key: 'primary', label: 'Primary' },
                      { key: 'accent', label: 'Accent' },
                    ] as const
                  ).map((swatch) => (
                    <label
                      key={swatch.key}
                      className="inline-flex items-center gap-1.5 text-[11px] text-[#52525B] dark:text-[#A1A1AA] cursor-pointer"
                    >
                      <span>{swatch.label}</span>
                      <input
                        type="color"
                        value={storyboard.colorTheme[swatch.key]}
                        onChange={(e) => handleThemeColorChange(swatch.key, e.target.value)}
                        className="w-5 h-5 rounded cursor-pointer border border-black/15 bg-transparent p-0"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Editable Synced Storyboard Cards */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7]">
                    Scenes (tap time to jump)
                  </span>
                  {storyboardDirty && (
                    <button
                      type="button"
                      disabled={resyncingCanvas}
                      onClick={() => void handleResyncManualEdits()}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${resyncingCanvas ? 'animate-spin' : ''}`} />
                      <span>{resyncingCanvas ? 'Updating...' : 'Apply edits'}</span>
                    </button>
                  )}
                </div>

                <div className="divide-y divide-[#EBEBEB] dark:divide-[#2C2C30] border border-[#E5E5E8] dark:border-[#303035] rounded-2xl overflow-hidden bg-white dark:bg-[#1E1E21]">
                  {storyboard.scenes.map((scene, idx) => {
                    const bound = sceneBoundaries[idx];
                    const isCurrent = idx === activeSceneIndex;
                    return (
                      <div
                        key={scene.id}
                        className={`p-3 space-y-2 transition-colors ${
                          isCurrent ? 'bg-[#F8F8FA] dark:bg-[#25252B]' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => bound && handleSeek(bound.start + 0.04)}
                            className="text-xs font-semibold text-[#0D0D0D] dark:text-white hover:underline inline-flex items-center gap-1.5 tabular-nums"
                          >
                            <span>Scene {String(idx + 1).padStart(2, '0')}</span>
                            {bound && (
                              <span className="font-mono text-[10.5px] font-normal text-[#71717A]">
                                {formatTimeSec(bound.start)} – {formatTimeSec(bound.end)}
                              </span>
                            )}
                          </button>

                          <div className="flex items-center gap-2">
                            {scene.audioDataUrl && (
                              <span className="text-[10.5px] font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                                <Volume2 className="w-3 h-3" />
                                <span>{scene.durationSec.toFixed(1)}s</span>
                              </span>
                            )}
                            <input
                              type="color"
                              aria-label={`Scene ${idx + 1} accent color`}
                              value={scene.accentColor}
                              onChange={(e) =>
                                updateStoryboardScene(scene.id, { accentColor: e.target.value })
                              }
                              className="w-5 h-5 rounded cursor-pointer border border-black/15 bg-transparent p-0"
                            />
                          </div>
                        </div>

                        <input
                          type="text"
                          value={scene.title}
                          onChange={(e) =>
                            updateStoryboardScene(scene.id, { title: e.target.value })
                          }
                          placeholder="On-screen headline"
                          className="w-full rounded-lg border border-[#E5E5E8] dark:border-[#34343A] bg-[#FAFAFB] dark:bg-[#252529] px-2.5 py-1.5 text-[13px] font-semibold text-[#0D0D0D] dark:text-white focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                        />

                        <textarea
                          rows={2}
                          value={scene.subtitle}
                          onChange={(e) =>
                            updateStoryboardScene(scene.id, { subtitle: e.target.value })
                          }
                          placeholder="On-screen subtitle"
                          className="w-full rounded-lg border border-[#E5E5E8] dark:border-[#34343A] bg-[#FAFAFB] dark:bg-[#252529] px-2.5 py-1.5 text-xs text-[#3F3F46] dark:text-[#D4D4D8] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white resize-none"
                        />

                        {scene.voiceoverText && (
                          <p className="text-[11px] italic text-[#52525B] dark:text-[#A1A1AA] px-1">
                            “{scene.voiceoverText}”
                          </p>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_105px] gap-2">
                          <input
                            type="text"
                            value={scene.visualAnimation}
                            onChange={(e) =>
                              updateStoryboardScene(scene.id, { visualAnimation: e.target.value })
                            }
                            placeholder="Animation notes"
                            className="w-full rounded-lg border border-[#E5E5E8] dark:border-[#34343A] bg-transparent px-2.5 py-1.5 text-[11.5px] text-[#52525B] dark:text-[#A1A1AA] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                          />
                          <input
                            type="text"
                            value={scene.metricHighlight || ''}
                            onChange={(e) =>
                              updateStoryboardScene(scene.id, {
                                metricHighlight: e.target.value.trim() ? e.target.value : undefined,
                              })
                            }
                            placeholder="Stat (e.g. 3x)"
                            className="w-full rounded-lg border border-[#E5E5E8] dark:border-[#34343A] bg-transparent px-2.5 py-1.5 text-[11.5px] font-mono text-[#52525B] dark:text-[#A1A1AA] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Request Revision */}
              <div className="space-y-1.5">
                <label
                  htmlFor="motion-storyboard-revision-input"
                  className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7] block"
                >
                  Request Revision
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="motion-storyboard-revision-input"
                    type="text"
                    value={storyboardRevisionPrompt}
                    onChange={(e) => setStoryboardRevisionPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !revisingAnimation) {
                        e.preventDefault();
                        void handleReviseStoryboardAndAnimation();
                      }
                    }}
                    placeholder="e.g. Make colors warmer, zoom image in Scene 2..."
                    className="flex-1 min-w-0 rounded-xl border border-[#E2E2E6] dark:border-[#333338] bg-[#FAFAFB] dark:bg-[#222225] px-3 py-2 text-xs text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                  />
                  <button
                    type="button"
                    disabled={revisingAnimation || !storyboardRevisionPrompt.trim()}
                    onClick={() => void handleReviseStoryboardAndAnimation()}
                    className="h-9 px-3.5 rounded-xl border border-[#DCDCE0] dark:border-[#3A3A40] bg-white dark:bg-[#26262A] text-xs font-semibold text-[#0D0D0D] dark:text-white hover:bg-[#F4F4F5] dark:hover:bg-[#323238] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                  >
                    {revisingAnimation ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>Revise</span>
                  </button>
                </div>
              </div>

              {/* Approve & Render Final MP4 */}
              <button
                type="button"
                disabled={exporting || revisingAnimation || resyncingCanvas}
                onClick={handleApproveAndRenderFinalMp4}
                className="w-full h-11 rounded-xl bg-[#0D0D0D] hover:bg-[#242426] dark:bg-white dark:hover:bg-[#E4E4E7] text-white dark:text-[#0D0D0D] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                <Download className="w-4 h-4" />
                <span>Approve &amp; Render MP4</span>
              </button>
            </div>
          )}

          {/* =============================================================== */}
          {/* STEP 3: FINAL MP4 VIDEO SUMMARY & DOWNLOAD CONTROLS             */}
          {/* =============================================================== */}
          {step === 3 && storyboard && (
            <div className="space-y-4">
              <div>
                <h2 className="font-display text-base font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-white">
                  {exporting ? 'Rendering Final Video...' : 'Final Video Ready'}
                </h2>
                <p className="mt-0.5 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                  {exporting
                    ? 'Combining animation and audio track into your downloadable video...'
                    : `${storyboard.videoTitle} · ${storyboard.aspectRatio} · ${storyboard.totalDurationSec.toFixed(1)}s`}
                </p>
              </div>

              {exporting ? (
                <div className="rounded-2xl border border-[#E5E5E8] dark:border-[#303035] bg-[#FAFAFB] dark:bg-[#202024] p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Encoding Video</span>
                    </span>
                    <span className="font-mono tabular-nums">{exportProgress}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[#E4E4E7] dark:bg-[#323238] overflow-hidden">
                    <div
                      className="h-full bg-[#0D0D0D] dark:bg-white transition-all duration-150"
                      style={{ width: `${exportProgress}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                    Keep this tab open while your {storyboard.totalDurationSec.toFixed(0)}s video finishes encoding.
                  </p>
                </div>
              ) : finalVideo ? (
                <div className="space-y-3.5">
                  <div className="rounded-2xl border border-[#E5E5E8] dark:border-[#303035] bg-[#FAFAFB] dark:bg-[#202024] p-3.5 grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <p className="text-[11px] text-[#71717A]">Format</p>
                      <p className="font-semibold text-[#0D0D0D] dark:text-white uppercase mt-0.5">
                        {finalVideo.extension}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#71717A]">File Size</p>
                      <p className="font-semibold text-[#0D0D0D] dark:text-white tabular-nums mt-0.5">
                        {formatBytes(finalVideo.sizeBytes)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#71717A]">Audio Track</p>
                      <p className="font-semibold text-[#0D0D0D] dark:text-white mt-0.5">
                        {finalVideo.hasAudio ? 'Voiceover Included' : 'Visual Only'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#71717A]">Duration</p>
                      <p className="font-semibold text-[#0D0D0D] dark:text-white tabular-nums mt-0.5">
                        {storyboard.totalDurationSec.toFixed(1)}s
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleDownloadFinalVideo}
                    className="w-full h-11 rounded-xl bg-[#0D0D0D] hover:bg-[#242426] dark:bg-white dark:hover:bg-[#E4E4E7] text-white dark:text-[#0D0D0D] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download {finalVideo.extension.toUpperCase()}</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="h-9 rounded-xl border border-[#E2E2E6] dark:border-[#34343A] bg-white dark:bg-[#222226] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F4F4F5] dark:hover:bg-[#2B2B30] inline-flex items-center justify-center gap-1.5"
                    >
                      <span>Edit Storyboard</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleApproveAndRenderFinalMp4}
                      className="h-9 rounded-xl border border-[#E2E2E6] dark:border-[#34343A] bg-white dark:bg-[#222226] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F4F4F5] dark:hover:bg-[#2B2B30] inline-flex items-center justify-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Re-render</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleStartNewVideo}
                    className="w-full h-9 rounded-xl border border-[#E2E2E6] dark:border-[#34343A] bg-transparent text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white inline-flex items-center justify-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Video</span>
                  </button>
                </div>
              ) : null}

              {/* Optional Collapsible Generated Animation Code Inspector */}
              {renderCode && (
                <div className="border border-[#E5E5E8] dark:border-[#303035] rounded-2xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowCodeDrawer((prev) => !prev)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-medium text-[#3F3F46] dark:text-[#D4D4D8] hover:bg-[#FAFAFB] dark:hover:bg-[#232327]"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Code2 className="w-3.5 h-3.5" />
                      <span>Animation Code</span>
                    </span>
                    {showCodeDrawer ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>
                  {showCodeDrawer && (
                    <div className="border-t border-[#EBEBEB] dark:border-[#2C2C30] bg-[#111216] text-[#E4E4E7] p-3">
                      <div className="flex justify-end mb-2">
                        <button
                          type="button"
                          onClick={handleCopyCode}
                          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA] hover:text-white"
                        >
                          {copiedCode ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy JS</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="text-[11px] font-mono leading-relaxed overflow-x-auto max-h-56 whitespace-pre-wrap">
                        {renderCode}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          </motion.div>
        </div>

        {/* ================================================================= */}
        {/* RIGHT PANE: LIVE PREVIEW STAGE + FINAL MP4 DASHBOARD PLAYER       */}
        {/* ================================================================= */}
        <div className="min-w-0 lg:min-h-0 flex flex-col bg-[#F7F7F8] dark:bg-[#121215]">
          <div className="flex-1 min-h-[260px] lg:min-h-0 flex flex-col items-center justify-center p-4 sm:p-6 lg:p-8 lg:overflow-auto">
            {/* STEP 3 FINISHED MP4 PLAYER DIRECTLY IN DASHBOARD */}
            {step === 3 && finalVideo && !exporting && (
              <div className="w-full max-w-[820px] flex flex-col items-center gap-4">
                <div
                  className={`${previewStageAspectClass} rounded-2xl overflow-hidden bg-black border border-black/15 dark:border-white/10 shadow-xl flex items-center justify-center`}
                >
                  <video
                    key={finalVideo.url}
                    src={finalVideo.url}
                    controls
                    playsInline
                    className="w-full h-full object-contain bg-black"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleDownloadFinalVideo}
                  className="h-10 px-5 rounded-xl bg-[#0D0D0D] hover:bg-[#242426] dark:bg-white dark:hover:bg-[#E4E4E7] text-white dark:text-[#0D0D0D] text-xs font-semibold inline-flex items-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Download {finalVideo.fileName}</span>
                </button>
              </div>
            )}

            {/* SANDBOXED LIVE CANVAS + AUDIO PLAYER (kept mounted whenever storyboard exists so export works seamlessly) */}
            {hasPreviewReady && (
              <div
                className={
                  step === 3 && finalVideo && !exporting
                    ? 'sr-only pointer-events-none'
                    : 'w-full flex flex-col items-center gap-3'
                }
              >
                <div
                  className={`relative ${previewStageAspectClass} rounded-2xl overflow-hidden bg-black border border-black/15 dark:border-white/10 shadow-xl`}
                >
                  <iframe
                    ref={iframeRef}
                    title="AI Motion Video Live Preview"
                    srcDoc={playerSrcDoc}
                    sandbox="allow-scripts"
                    className="w-full h-full border-0 block"
                  />
                  {exporting && (
                    <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2 text-white p-4 text-center">
                      <Loader2 className="w-6 h-6 animate-spin" />
                      <p className="text-sm font-semibold">Rendering MP4 · {exportProgress}%</p>
                      <p className="text-xs text-white/75 max-w-xs">
                        Packaging animation and voiceover audio into your final video...
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* CLEAN STAGE PREVIEW ON STEP 1 BEFORE GENERATION */}
            {!hasPreviewReady && (
              <div
                className={`${previewStageAspectClass} rounded-2xl border border-[#E5E5E8] dark:border-[#2C2C32] shadow-sm overflow-hidden flex flex-col justify-between p-5 sm:p-7 relative`}
                style={{
                  backgroundColor: videoFootage ? '#090D16' : previewTheme.background,
                  color: videoFootage ? '#FFFFFF' : previewTheme.text,
                }}
              >
                {videoFootage?.thumbnailDataUrl && (
                  <>
                    <img
                      src={videoFootage.thumbnailDataUrl}
                      alt="Uploaded footage preview"
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-black/45"
                    />
                  </>
                )}

                <div className="relative z-10 flex items-center justify-between gap-2 text-[11px] font-mono opacity-85">
                  <span>
                    {visualStyle} · {activeRatio} · {durationSec}s
                  </span>
                  <span>{videoFootage ? 'FOOTAGE + OVERLAY' : '30 FPS HD'}</span>
                </div>

                <div className="relative z-10 my-auto py-3 space-y-3">
                  {referenceImages.length > 0 && (
                    <div className="flex items-center gap-2">
                      {referenceImages.slice(0, 4).map((img) => (
                        <div
                          key={img.id}
                          className="w-12 h-12 rounded-lg overflow-hidden border border-white/25 shadow-sm shrink-0"
                        >
                          <img
                            src={img.dataUrl}
                            alt="Uploaded reference"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      ))}
                      {referenceImages.length > 4 && (
                        <span className="text-xs font-semibold opacity-80">
                          +{referenceImages.length - 4}
                        </span>
                      )}
                    </div>
                  )}
                  <div
                    className="w-12 h-1 rounded-full"
                    style={{ backgroundColor: previewTheme.accent }}
                  />
                  <h3 className="font-display text-lg sm:text-2xl font-bold tracking-tight leading-snug line-clamp-2">
                    {voiceoverText.trim().slice(0, 72) ||
                      (videoFootage ? 'Broadcast Motion Overlays Ready' : 'Motion Video Preview Stage')}
                  </h3>
                  <p
                    className="text-xs sm:text-sm leading-relaxed max-w-md"
                    style={{ color: videoFootage ? 'rgba(226,232,240,0.9)' : previewTheme.mutedText }}
                  >
                    {videoFootage
                      ? 'Your footage is loaded. AI will choreograph synced lower-thirds, kinetic captions, and callouts directly over your video.'
                      : 'Enter your voiceover, optionally attach video footage or images, and click Generate Video to export MP4.'}
                  </p>
                </div>

                <div className="relative z-10 flex items-center justify-between text-[11px] opacity-75">
                  <span>
                    {videoFootage
                      ? `Clip: ${Math.round(videoFootage.durationSec)}s${
                          referenceImages.length > 0 ? ` · ${referenceImages.length} image(s)` : ''
                        }`
                      : referenceImages.length > 0
                      ? `${referenceImages.length} reference image${referenceImages.length > 1 ? 's' : ''} attached`
                      : 'Voiceover synced automatically'}
                  </span>
                  <span>MP4 Export</span>
                </div>
              </div>
            )}
          </div>

          {/* LIVE PREVIEW TRANSPORT BAR (Step 2) */}
          {hasPreviewReady && step === 2 && (
            <div className="shrink-0 border-t border-[#E5E5E8] dark:border-[#2B2B2B] bg-white dark:bg-[#191919] px-4 sm:px-6 py-3">
              <div className="flex items-center gap-2.5 sm:gap-3">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  disabled={exporting}
                  aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
                  className="w-9 h-9 rounded-xl bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] flex items-center justify-center shrink-0 hover:opacity-90 disabled:opacity-50"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                </button>

                <button
                  type="button"
                  onClick={handleRestart}
                  disabled={exporting}
                  aria-label="Restart preview"
                  className="w-9 h-9 rounded-xl border border-[#E2E2E6] dark:border-[#34343A] text-[#0D0D0D] dark:text-white flex items-center justify-center shrink-0 hover:bg-[#F4F4F5] dark:hover:bg-[#26262A] disabled:opacity-50"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>

                {hasAnyPreviewAudio && (
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    disabled={exporting}
                    aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                    className="w-9 h-9 rounded-xl border border-[#E2E2E6] dark:border-[#34343A] text-[#0D0D0D] dark:text-white flex items-center justify-center shrink-0 hover:bg-[#F4F4F5] dark:hover:bg-[#26262A] disabled:opacity-50"
                  >
                    {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                )}

                <div className="flex-1 min-w-0 flex flex-col gap-1">
                  <input
                    type="range"
                    aria-label="Video timeline scrubber"
                    min={0}
                    max={Math.max(1, totalDuration)}
                    step={0.05}
                    value={Math.min(currentTime, totalDuration)}
                    disabled={exporting}
                    onChange={(e) => handleSeek(Number(e.target.value))}
                    className="w-full accent-[#0D0D0D] dark:accent-white cursor-pointer"
                  />
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#6B6B6B] dark:text-[#A1A1AA]">
                    <span>
                      {formatTimeSec(currentTime)} / {formatTimeSec(totalDuration)}
                    </span>
                    <span className="truncate ml-2">
                      Scene {activeSceneIndex + 1} / {storyboard?.scenes.length || 1}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
