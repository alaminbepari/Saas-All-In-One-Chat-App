import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Download,
  Eye,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  RefreshCw,
  Send,
  Share2,
  Smartphone,
  Tablet,
  Type,
  Wrench,
  X,
} from 'lucide-react';
import {
  buildSandboxedPreviewHtml,
  computeArtifactBuildProgress,
  downloadArtifactCode,
  extractArtifactPlainText,
  getArtifactByteSizeLabel,
  getArtifactDownloadFilename,
  getArtifactExtensionLabel,
  getArtifactTypeBadgeLabel,
  shareArtifactCode,
  type CodingArtifact,
} from '../lib/codingArtifactUtils';

/* ========================================================================== */
/* REUSABLE SPLIT "Copy | ▾" BUTTON & ACTION MENU (CANVAS HEADER + CHAT CARD) */
/* ========================================================================== */

export interface ArtifactCopySplitButtonProps {
  artifact: CodingArtifact;
  compact?: boolean;
  align?: 'right' | 'left';
  viewport?: 'desktop' | 'tablet' | 'mobile';
  onChangeViewport?: (vp: 'desktop' | 'tablet' | 'mobile') => void;
  onReloadPreview?: () => void;
  onViewCode?: () => void;
  onOpenMobilePreview?: () => void;
  showViewCodeOption?: boolean;
  showMobilePreviewOption?: boolean;
  testIdPrefix?: string;
}

export function ArtifactCopySplitButton({
  artifact,
  compact = false,
  align = 'right',
  viewport,
  onChangeViewport,
  onReloadPreview,
  onViewCode,
  onOpenMobilePreview,
  showViewCodeOption = false,
  showMobilePreviewOption = false,
  testIdPrefix = 'artifact',
}: ArtifactCopySplitButtonProps) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<'copied' | 'plain' | 'shared' | 'downloaded' | null>(
    null
  );
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const flash = (kind: 'copied' | 'plain' | 'shared' | 'downloaded') => {
    setFeedback(kind);
    setTimeout(() => setFeedback((cur) => (cur === kind ? null : cur)), 1800);
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(artifact.code);
      flash('copied');
    } catch {
      // Clipboard blocked in restricted context
    }
    setOpen(false);
  };

  const handleCopyPlainText = async () => {
    try {
      const plain = extractArtifactPlainText(artifact);
      await navigator.clipboard.writeText(plain);
      flash('plain');
    } catch {
      // Clipboard blocked in restricted context
    }
    setOpen(false);
  };

  const handleDownload = () => {
    downloadArtifactCode(artifact);
    flash('downloaded');
    setOpen(false);
  };

  const handleShare = async () => {
    const res = await shareArtifactCode(artifact);
    if (res === 'shared') flash('shared');
    else if (res === 'copied') flash('copied');
    setOpen(false);
  };

  const extLabel = getArtifactExtensionLabel(artifact);
  const typeBadge = getArtifactTypeBadgeLabel(artifact);
  const copyLabel =
    feedback === 'copied'
      ? 'Copied'
      : feedback === 'plain'
      ? 'Copied text'
      : feedback === 'downloaded'
      ? 'Saved'
      : feedback === 'shared'
      ? 'Shared'
      : 'Copy';

  return (
    <div
      ref={rootRef}
      className="relative inline-flex shrink-0"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className={`inline-flex items-center rounded-lg border border-[#E2E2E2] dark:border-[#363636] bg-white dark:bg-[#222222] text-[#1A1A1A] dark:text-[#ECECEC] overflow-hidden ${
          compact ? 'h-8' : 'h-8'
        }`}
      >
        <button
          type="button"
          data-testid={`${testIdPrefix}-copy-btn`}
          onClick={() => void handleCopyCode()}
          className={`h-full inline-flex items-center gap-1.5 ${
            compact ? 'px-2.5 text-xs' : 'px-2.5 text-xs'
          } font-medium whitespace-nowrap hover:bg-[#F5F5F5] dark:hover:bg-[#2E2E2E] transition-colors`}
        >
          {feedback ? (
            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <Copy className="w-3.5 h-3.5 text-[#525252] dark:text-[#B4B4B4] shrink-0" />
          )}
          <span>{copyLabel}</span>
        </button>

        <span className="w-px h-full bg-[#E5E5E5] dark:bg-[#363636] shrink-0" />

        <button
          type="button"
          data-testid={`${testIdPrefix}-actions-trigger`}
          aria-label="More artifact actions"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="w-7 h-full inline-flex items-center justify-center text-[#525252] dark:text-[#B4B4B4] hover:bg-[#F5F5F5] dark:hover:bg-[#2E2E2E] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
        >
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform duration-150 ${
              open ? 'rotate-180' : ''
            }`}
          />
        </button>
      </div>

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            data-testid={`${testIdPrefix}-actions-menu`}
            initial={{ opacity: 0, y: 5, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98 }}
            transition={{ duration: 0.13 }}
            className={`absolute top-full mt-1.5 z-50 w-56 rounded-xl border border-[#E5E5E5] dark:border-[#343434] bg-white dark:bg-[#1E1E1E] shadow-[0_12px_36px_rgba(0,0,0,0.12)] py-1.5 px-1.5 ${
              align === 'right' ? 'right-0' : 'left-0'
            }`}
          >
            {showMobilePreviewOption && artifact.previewHtml && onOpenMobilePreview && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenMobilePreview();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-[13px] font-medium text-[#1A1A1A] dark:text-[#ECECEC] hover:bg-[#F4F4F5] dark:hover:bg-[#2C2C2C] transition-colors"
              >
                <Smartphone className="w-4 h-4 text-[#4F6BFF] shrink-0" />
                <span>Full mobile preview</span>
              </button>
            )}

            {showViewCodeOption && onViewCode && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onViewCode();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-[13px] font-medium text-[#1A1A1A] dark:text-[#ECECEC] hover:bg-[#F4F4F5] dark:hover:bg-[#2C2C2C] transition-colors"
              >
                <Code2 className="w-4 h-4 text-[#6B6B6B] dark:text-[#A1A1AA] shrink-0" />
                <span>View source code</span>
              </button>
            )}

            {(showMobilePreviewOption || showViewCodeOption) && (
              <div className="my-1 border-t border-[#EFEFEF] dark:border-[#2E2E2E]" />
            )}

            <button
              type="button"
              role="menuitem"
              data-testid={`${testIdPrefix}-download-action`}
              onClick={handleDownload}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-[13px] font-medium text-[#1A1A1A] dark:text-[#ECECEC] hover:bg-[#F4F4F5] dark:hover:bg-[#2C2C2C] transition-colors"
            >
              <Download className="w-4 h-4 text-[#6B6B6B] dark:text-[#A1A1AA] shrink-0" />
              <span className="truncate">Download {extLabel} file</span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid={`${testIdPrefix}-copy-code-action`}
              onClick={() => void handleCopyCode()}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-[13px] font-medium text-[#1A1A1A] dark:text-[#ECECEC] hover:bg-[#F4F4F5] dark:hover:bg-[#2C2C2C] transition-colors"
            >
              <Code2 className="w-4 h-4 text-[#6B6B6B] dark:text-[#A1A1AA] shrink-0" />
              <span>Copy as {typeBadge}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid={`${testIdPrefix}-copy-plain-action`}
              onClick={() => void handleCopyPlainText()}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-[13px] font-medium text-[#1A1A1A] dark:text-[#ECECEC] hover:bg-[#F4F4F5] dark:hover:bg-[#2C2C2C] transition-colors"
            >
              <Type className="w-4 h-4 text-[#6B6B6B] dark:text-[#A1A1AA] shrink-0" />
              <span>Copy as plain text</span>
            </button>

            <div className="my-1 border-t border-[#EFEFEF] dark:border-[#2E2E2E]" />

            <button
              type="button"
              role="menuitem"
              data-testid={`${testIdPrefix}-share-action`}
              onClick={() => void handleShare()}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-[13px] font-medium text-[#1A1A1A] dark:text-[#ECECEC] hover:bg-[#F4F4F5] dark:hover:bg-[#2C2C2C] transition-colors"
            >
              <Share2 className="w-4 h-4 text-[#6B6B6B] dark:text-[#A1A1AA] shrink-0" />
              <span>Share code</span>
            </button>

            {artifact.previewHtml && onReloadPreview && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onReloadPreview();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-[13px] font-medium text-[#1A1A1A] dark:text-[#ECECEC] hover:bg-[#F4F4F5] dark:hover:bg-[#2C2C2C] transition-colors"
              >
                <RefreshCw className="w-4 h-4 text-[#6B6B6B] dark:text-[#A1A1AA] shrink-0" />
                <span>Reload preview</span>
              </button>
            )}

            {artifact.previewHtml && viewport && onChangeViewport && (
              <>
                <div className="my-1 border-t border-[#EFEFEF] dark:border-[#2E2E2E]" />
                <div className="px-2 py-1.5">
                  <p className="text-[11px] font-medium text-[#737373] dark:text-[#9A9A9A] mb-1.5">
                    Preview size
                  </p>
                  <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#F4F4F5] dark:bg-[#262626]">
                    {(
                      [
                        { id: 'desktop', icon: Monitor, label: 'Desktop' },
                        { id: 'tablet', icon: Tablet, label: 'Tablet' },
                        { id: 'mobile', icon: Smartphone, label: 'Mobile' },
                      ] as const
                    ).map((item) => {
                      const Icon = item.icon;
                      const active = viewport === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            onChangeViewport(item.id);
                            setOpen(false);
                          }}
                          className={`inline-flex items-center justify-center gap-1 py-1.5 rounded-md text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-white dark:bg-[#383838] text-[#0D0D0D] dark:text-white shadow-xs'
                              : 'text-[#6B6B6B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                          }`}
                        >
                          <Icon className="w-3 h-3 shrink-0" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ========================================================================== */
/* STREAM-DRIVEN LIVE BUILD PROGRESS VIEW                                     */
/* ========================================================================== */

interface BuildProgressViewProps {
  streamingText: string;
  isStreaming: boolean;
  promptHint?: string;
  compact?: boolean;
}

function BuildProgressView({
  streamingText,
  isStreaming,
  promptHint,
  compact = false,
}: BuildProgressViewProps) {
  const progress = useMemo(
    () => computeArtifactBuildProgress(streamingText, isStreaming),
    [streamingText, isStreaming]
  );

  return (
    <div
      data-testid="artifact-build-progress"
      className={`w-full h-full flex flex-col items-center justify-center ${
        compact ? 'p-4' : 'p-6 sm:p-10'
      } bg-[#FAFAFA] dark:bg-[#141414]`}
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#E6E6E6] dark:border-[#2C2C2C] bg-white dark:bg-[#1B1B1B] p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#6B6B6B] dark:text-[#A1A1AA]">
              Building live artifact
            </p>
            <h3 className="mt-1 font-display text-base font-semibold text-[#0D0D0D] dark:text-white truncate">
              {progress.activeLabel}
            </h3>
            {promptHint && (
              <p className="mt-1 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] line-clamp-1">
                {promptHint}
              </p>
            )}
          </div>
          <div className="text-right shrink-0">
            <span className="font-mono text-sm font-semibold tabular-nums text-[#0D0D0D] dark:text-white">
              {progress.percent}%
            </span>
            {progress.linesWritten > 0 && (
              <p className="text-[11px] font-mono tabular-nums text-[#737373] dark:text-[#9A9A9A]">
                {progress.linesWritten} lines
              </p>
            )}
          </div>
        </div>

        <div className="w-full h-2 rounded-full bg-[#EFEFEF] dark:bg-[#2A2A2A] overflow-hidden">
          <div
            className="h-full rounded-full bg-[#0D0D0D] dark:bg-white transition-all duration-300 ease-out"
            style={{ width: `${progress.percent}%` }}
          />
        </div>

        <ol className="space-y-2.5">
          {progress.stages.map((stage) => (
            <li key={stage.id} className="flex items-start gap-3">
              <span className="mt-0.5 shrink-0">
                {stage.status === 'done' ? (
                  <span className="w-5 h-5 rounded-full bg-emerald-600/12 text-emerald-600 dark:text-emerald-400 inline-flex items-center justify-center">
                    <Check className="w-3 h-3 stroke-[2.5]" />
                  </span>
                ) : stage.status === 'active' ? (
                  <span className="w-5 h-5 rounded-full bg-[#4F6BFF]/12 text-[#4F6BFF] inline-flex items-center justify-center">
                    <Loader2 className="w-3 h-3 animate-spin" />
                  </span>
                ) : (
                  <span className="w-5 h-5 rounded-full border border-[#D4D4D8] dark:border-[#3A3A3A] inline-flex items-center justify-center" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className={`text-xs font-medium ${
                    stage.status === 'pending'
                      ? 'text-[#8E8E93] dark:text-[#6E6E73]'
                      : 'text-[#0D0D0D] dark:text-[#ECECEC]'
                  }`}
                >
                  {stage.label}
                </p>
                {!compact && stage.status === 'active' && (
                  <p className="mt-0.5 text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA]">
                    {stage.detail}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/* ========================================================================== */
/* SANDBOXED LIVE PREVIEW IFRAME                                              */
/* ========================================================================== */

interface SandboxedIframeProps {
  artifact: CodingArtifact;
  reloadKey: number;
  viewport: 'desktop' | 'tablet' | 'mobile';
  onRuntimeError?: (message: string) => void;
}

function SandboxedIframe({
  artifact,
  reloadKey,
  viewport,
  onRuntimeError,
}: SandboxedIframeProps) {
  const srcDoc = useMemo(() => {
    if (!artifact.previewHtml) return '';
    return buildSandboxedPreviewHtml(artifact.previewHtml, artifact.id);
  }, [artifact.previewHtml, artifact.id]);

  useEffect(() => {
    if (!onRuntimeError) return;
    const handleMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; artifactId?: string; message?: string } | null;
      if (
        data &&
        data.type === 'sosta-artifact-error' &&
        data.artifactId === artifact.id &&
        typeof data.message === 'string' &&
        data.message.trim()
      ) {
        onRuntimeError(data.message.trim());
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [artifact.id, onRuntimeError]);

  const frameWidthClass =
    viewport === 'mobile'
      ? 'w-[390px] max-w-full h-full rounded-2xl border border-[#DCDCDC] dark:border-[#343434] shadow-sm'
      : viewport === 'tablet'
      ? 'w-[768px] max-w-full h-full rounded-2xl border border-[#DCDCDC] dark:border-[#343434] shadow-sm'
      : 'w-full h-full';

  return (
    <div
      className={`w-full h-full flex items-center justify-center overflow-auto ${
        viewport === 'desktop' ? 'bg-white' : 'bg-[#F3F4F6] dark:bg-[#111111] p-3 sm:p-5'
      }`}
    >
      <iframe
        key={`${artifact.id}-${reloadKey}`}
        title={`${artifact.title} Live Preview`}
        data-testid="artifact-live-iframe"
        srcDoc={srcDoc}
        sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"
        className={`${frameWidthClass} bg-white border-0`}
      />
    </div>
  );
}

/* ========================================================================== */
/* CLEAN SOURCE CODE VIEWER                                                   */
/* ========================================================================== */

interface CodeInspectorViewProps {
  artifact: CodingArtifact;
}

function CodeInspectorView({ artifact }: CodeInspectorViewProps) {
  const lines = useMemo(() => artifact.code.split('\n'), [artifact.code]);

  return (
    <div
      data-testid="artifact-code-viewer"
      className="w-full h-full flex flex-col bg-[#FAFAFA] dark:bg-[#111318] text-[#1A1A1A] dark:text-[#E6EDF3]"
    >
      <div className="flex-1 min-h-0 overflow-auto p-4 font-mono text-[12.5px] leading-[1.65]">
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, idx) => (
              <tr key={idx} className="hover:bg-black/[0.03] dark:hover:bg-white/[0.03]">
                <td className="select-none pr-4 text-right text-[#A1A1AA] dark:text-[#52525B] tabular-nums align-top w-11">
                  {idx + 1}
                </td>
                <td className="whitespace-pre text-[#1F2937] dark:text-[#E6EDF3]">{line || ' '}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ========================================================================== */
/* ARTIFACT FOOTER BAR (filename · language · lines · size)                   */
/* ========================================================================== */

function ArtifactFooterBar({ artifact }: { artifact: CodingArtifact }) {
  const filename = getArtifactDownloadFilename(artifact);
  const sizeLabel = getArtifactByteSizeLabel(artifact.code);
  const langLabel = (artifact.language || artifact.kind).toLowerCase();

  return (
    <footer
      data-testid="artifact-canvas-footer"
      className="shrink-0 h-9 px-4 border-t border-[#EAEAEA] dark:border-[#2C2C2C] bg-[#FAFAFA] dark:bg-[#181818] flex items-center justify-between gap-3 text-[11.5px] font-mono text-[#737373] dark:text-[#9A9A9A]"
    >
      <span className="truncate">{filename}</span>
      <span className="shrink-0 tabular-nums whitespace-nowrap">
        {langLabel} · {artifact.lineCount} lines · {sizeLabel}
      </span>
    </footer>
  );
}

/* ========================================================================== */
/* DESKTOP SPLIT-SCREEN ARTIFACT CANVAS (CLAUDE-STYLE)                        */
/* ========================================================================== */

export interface DesktopArtifactCanvasProps {
  artifacts: CodingArtifact[];
  activeArtifactId: string | null;
  onSelectArtifactId: (id: string) => void;
  isStreaming: boolean;
  streamingText: string;
  activePromptHint?: string;
  onFixRuntimeError?: (errorMessage: string) => void;
  onRequestArtifactEdit?: (instruction: string) => void;
  onCloseCanvas?: () => void;
}

export function DesktopArtifactCanvas({
  artifacts,
  activeArtifactId,
  onSelectArtifactId,
  isStreaming,
  streamingText,
  activePromptHint,
  onFixRuntimeError,
  onRequestArtifactEdit,
  onCloseCanvas,
}: DesktopArtifactCanvasProps) {
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [reloadKey, setReloadKey] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [quickEditOpen, setQuickEditOpen] = useState(false);
  const [quickEditDraft, setQuickEditDraft] = useState('');
  const quickEditInputRef = useRef<HTMLInputElement>(null);

  const activeArtifact = useMemo(() => {
    if (artifacts.length === 0) return null;
    return artifacts.find((a) => a.id === activeArtifactId) || artifacts[artifacts.length - 1];
  }, [artifacts, activeArtifactId]);

  useEffect(() => {
    setRuntimeError(null);
    if (activeArtifact && !activeArtifact.previewHtml) {
      setViewMode('code');
    } else if (activeArtifact?.previewHtml && !isStreaming) {
      setViewMode('preview');
    }
  }, [activeArtifact?.id, activeArtifact?.previewHtml, isStreaming]);

  useEffect(() => {
    if (quickEditOpen) {
      setTimeout(() => quickEditInputRef.current?.focus(), 40);
    }
  }, [quickEditOpen]);

  const effectiveView =
    activeArtifact && !activeArtifact.previewHtml ? 'code' : viewMode;

  const handleSubmitQuickEdit = () => {
    const trimmed = quickEditDraft.trim();
    if (!trimmed || !onRequestArtifactEdit || isStreaming) return;
    setQuickEditDraft('');
    setQuickEditOpen(false);
    onRequestArtifactEdit(trimmed);
  };

  const containerClasses = isFullscreen
    ? 'fixed inset-0 z-50 flex flex-col bg-white dark:bg-[#141414]'
    : 'hidden lg:flex flex-1 min-w-0 h-full flex-col border-l border-[#EAEAEA] dark:border-[#2C2C2C] bg-white dark:bg-[#141414]';

  return (
    <section
      aria-label="Live Artifact Canvas"
      data-testid="desktop-artifact-canvas"
      className={containerClasses}
    >
      {/* Top Toolbar: [👁 | </>] Title · TYPE  ...  [💬] [Copy | ▾] [↗] [×] */}
      <div className="shrink-0 h-12 px-3.5 border-b border-[#EAEAEA] dark:border-[#2C2C2C] bg-white dark:bg-[#181818] flex items-center justify-between gap-2.5">
        {/* Left: Segmented View Switcher + Title + Type Suffix + Versions */}
        <div className="flex items-center gap-2.5 min-w-0">
          {activeArtifact && !isStreaming && (
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F4F4F5] dark:bg-[#262626] border border-[#E6E6E6] dark:border-[#343434] shrink-0">
              {activeArtifact.previewHtml && (
                <button
                  type="button"
                  data-testid="artifact-view-preview"
                  aria-label="Preview view"
                  title="Preview"
                  onClick={() => setViewMode('preview')}
                  className={`w-7 h-7 rounded-md inline-flex items-center justify-center transition-colors ${
                    effectiveView === 'preview'
                      ? 'bg-white dark:bg-[#383838] text-[#0D0D0D] dark:text-white shadow-xs'
                      : 'text-[#737373] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                data-testid="artifact-view-code"
                aria-label="Code view"
                title="Code"
                onClick={() => setViewMode('code')}
                className={`w-7 h-7 rounded-md inline-flex items-center justify-center transition-colors ${
                  effectiveView === 'code'
                    ? 'bg-white dark:bg-[#383838] text-[#0D0D0D] dark:text-white shadow-xs'
                    : 'text-[#737373] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {activeArtifact && !isStreaming && (
            <span className="w-px h-4 bg-[#E5E5E5] dark:bg-[#343434] shrink-0" />
          )}

          <div className="flex items-center gap-1.5 min-w-0">
            <h2 className="text-[13.5px] font-semibold text-[#0D0D0D] dark:text-white truncate max-w-[260px]">
              {isStreaming
                ? 'Building artifact...'
                : activeArtifact?.title || 'Artifact Canvas'}
            </h2>
            {activeArtifact && !isStreaming && (
              <span className="text-xs font-medium text-[#8E8E93] dark:text-[#8E8E93] whitespace-nowrap shrink-0">
                · {getArtifactTypeBadgeLabel(activeArtifact)}
              </span>
            )}
          </div>

          {artifacts.length > 1 && !isStreaming && (
            <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-[#F4F4F5] dark:bg-[#262626] shrink-0 ml-1">
              {artifacts.map((art) => {
                const selected = art.id === activeArtifact?.id;
                return (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => onSelectArtifactId(art.id)}
                    className={`px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums transition-colors whitespace-nowrap ${
                      selected
                        ? 'bg-white dark:bg-[#3A3A3A] text-[#0D0D0D] dark:text-white shadow-xs font-semibold'
                        : 'text-[#6B6B6B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                    }`}
                  >
                    v{art.version}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Quick Edit Comment + Split Copy|▾ + Fullscreen + Close */}
        <div className="flex items-center gap-1.5 shrink-0">
          {activeArtifact && !isStreaming && onRequestArtifactEdit && (
            <button
              type="button"
              data-testid="artifact-quick-edit-btn"
              aria-label="Ask AI to edit this artifact"
              title="Ask AI to edit this artifact"
              onClick={() => setQuickEditOpen((prev) => !prev)}
              className={`w-8 h-8 rounded-lg inline-flex items-center justify-center transition-colors ${
                quickEditOpen
                  ? 'bg-[#EFEFEF] dark:bg-[#2E2E2E] text-[#0D0D0D] dark:text-white'
                  : 'text-[#6B6B6B] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#2A2A2A] hover:text-[#0D0D0D] dark:hover:text-white'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
            </button>
          )}

          {activeArtifact && !isStreaming && (
            <ArtifactCopySplitButton
              artifact={activeArtifact}
              viewport={viewport}
              onChangeViewport={setViewport}
              onReloadPreview={() => {
                setRuntimeError(null);
                setReloadKey((k) => k + 1);
              }}
              testIdPrefix="canvas-artifact"
            />
          )}

          {activeArtifact && !isStreaming && (
            <button
              type="button"
              data-testid="artifact-fullscreen-btn"
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Expand fullscreen'}
              title={isFullscreen ? 'Exit fullscreen' : 'Expand fullscreen'}
              onClick={() => setIsFullscreen((prev) => !prev)}
              className="w-8 h-8 rounded-lg text-[#6B6B6B] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#2A2A2A] hover:text-[#0D0D0D] dark:hover:text-white inline-flex items-center justify-center transition-colors"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
          )}

          {onCloseCanvas && (
            <button
              type="button"
              data-testid="artifact-close-btn"
              aria-label="Close artifact canvas"
              title="Close canvas"
              onClick={() => {
                setIsFullscreen(false);
                onCloseCanvas();
              }}
              className="w-8 h-8 rounded-lg text-[#6B6B6B] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#2A2A2A] hover:text-[#0D0D0D] dark:hover:text-white inline-flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Inline Quick Edit Prompt Bar (opened from comment icon in header) */}
      <AnimatePresence>
        {quickEditOpen && activeArtifact && !isStreaming && onRequestArtifactEdit && (
          <motion.div
            data-testid="artifact-quick-edit-bar"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.14 }}
            className="shrink-0 overflow-hidden border-b border-[#EAEAEA] dark:border-[#2C2C2C] bg-[#FAFAFA] dark:bg-[#1C1C1C]"
          >
            <div className="px-3.5 py-2 flex items-center gap-2">
              <input
                ref={quickEditInputRef}
                type="text"
                value={quickEditDraft}
                onChange={(e) => setQuickEditDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSubmitQuickEdit();
                  } else if (e.key === 'Escape') {
                    setQuickEditOpen(false);
                  }
                }}
                placeholder="Tell AI what to change in this artifact (e.g. change colors, add section)..."
                className="flex-1 min-w-0 h-8 px-3 rounded-lg border border-[#DCDCDC] dark:border-[#363636] bg-white dark:bg-[#141414] text-xs text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
              />
              <button
                type="button"
                disabled={!quickEditDraft.trim()}
                onClick={handleSubmitQuickEdit}
                className="h-8 px-3 rounded-lg bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 hover:opacity-90 transition-opacity"
              >
                <Send className="w-3 h-3" />
                <span>Update</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Runtime Error Auto-Fix Bar */}
      {runtimeError && !isStreaming && activeArtifact && (
        <div className="shrink-0 px-4 py-2 border-b border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="truncate font-mono">{runtimeError}</span>
          </div>
          {onFixRuntimeError && (
            <button
              type="button"
              onClick={() => {
                const msg = runtimeError;
                setRuntimeError(null);
                onFixRuntimeError(msg);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] text-xs font-medium whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Fix with AI</span>
            </button>
          )}
        </div>
      )}

      {/* Main Canvas Area */}
      <div className="flex-1 min-h-0 min-w-0 relative overflow-hidden">
        {isStreaming ? (
          <BuildProgressView
            streamingText={streamingText}
            isStreaming={isStreaming}
            promptHint={activePromptHint}
          />
        ) : activeArtifact ? (
          effectiveView === 'preview' && activeArtifact.previewHtml ? (
            <SandboxedIframe
              artifact={activeArtifact}
              reloadKey={reloadKey}
              viewport={viewport}
              onRuntimeError={setRuntimeError}
            />
          ) : (
            <CodeInspectorView artifact={activeArtifact} />
          )
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-[#FAFAFA] dark:bg-[#141414]">
            <p className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white">
              Live Artifact Canvas
            </p>
            <p className="mt-1.5 max-w-sm text-xs text-[#6B6B6B] dark:text-[#A1A1AA] leading-relaxed">
              Describe a landing page, web app, calculator, or interactive tool on the left to watch it build step by step and run live here.
            </p>
          </div>
        )}
      </div>

      {/* Bottom Status Footer Bar (matches screenshot: landing.html | html · 478 lines · 23 KB) */}
      {activeArtifact && !isStreaming && <ArtifactFooterBar artifact={activeArtifact} />}
    </section>
  );
}

/* ========================================================================== */
/* MOBILE CLEAN VISUAL ARTIFACT CANVAS + FULL-SCREEN PREVIEW & CODE SHEETS    */
/* ========================================================================== */

export interface MobileArtifactCanvasProps {
  artifacts: CodingArtifact[];
  activeArtifactId: string | null;
  onSelectArtifactId: (id: string) => void;
  isStreaming: boolean;
  streamingText: string;
  activePromptHint?: string;
  latestSummary?: string;
  onFixRuntimeError?: (errorMessage: string) => void;
}

export function MobileArtifactCanvas({
  artifacts,
  activeArtifactId,
  onSelectArtifactId,
  isStreaming,
  streamingText,
  activePromptHint,
  latestSummary,
  onFixRuntimeError,
}: MobileArtifactCanvasProps) {
  const [fullPreviewOpen, setFullPreviewOpen] = useState(false);
  const [codeSheetOpen, setCodeSheetOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  const activeArtifact = useMemo(() => {
    if (artifacts.length === 0) return null;
    return artifacts.find((a) => a.id === activeArtifactId) || artifacts[artifacts.length - 1];
  }, [artifacts, activeArtifactId]);

  useEffect(() => {
    setRuntimeError(null);
  }, [activeArtifact?.id]);

  return (
    <div
      data-testid="mobile-artifact-canvas"
      className="lg:hidden flex-1 min-h-0 flex flex-col bg-[#FAFAFA] dark:bg-[#141414]"
    >
      {/* Clean Mobile Artifact Header: Title · TYPE + Preview button + Split Copy|▾ */}
      {(activeArtifact || isStreaming) && (
        <div className="shrink-0 px-3 py-2 border-y border-[#EAEAEA] dark:border-[#2C2C2C] bg-white dark:bg-[#181818] flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-1.5">
            <h2 className="text-[13px] font-semibold text-[#0D0D0D] dark:text-white truncate">
              {isStreaming ? 'Building preview...' : activeArtifact?.title || 'Project'}
            </h2>
            {activeArtifact && !isStreaming && (
              <span className="text-[11px] font-medium text-[#8E8E93] whitespace-nowrap shrink-0">
                · {getArtifactTypeBadgeLabel(activeArtifact)}
              </span>
            )}
            {artifacts.length > 1 && !isStreaming && activeArtifact && (
              <div className="flex items-center gap-0.5 shrink-0 ml-1">
                {artifacts.slice(-2).map((art) => (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => onSelectArtifactId(art.id)}
                    className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono tabular-nums ${
                      art.id === activeArtifact.id
                        ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                        : 'text-[#6B6B6B] dark:text-[#A1A1AA]'
                    }`}
                  >
                    v{art.version}
                  </button>
                ))}
              </div>
            )}
          </div>

          {activeArtifact && !isStreaming && (
            <div className="flex items-center gap-1.5 shrink-0">
              {activeArtifact.previewHtml && (
                <button
                  type="button"
                  data-testid="mobile-preview-btn"
                  onClick={() => setFullPreviewOpen(true)}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] text-xs font-medium whitespace-nowrap active:scale-95 transition-transform"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Preview</span>
                </button>
              )}
              <ArtifactCopySplitButton
                artifact={activeArtifact}
                compact
                showViewCodeOption
                showMobilePreviewOption={Boolean(activeArtifact.previewHtml)}
                onViewCode={() => setCodeSheetOpen(true)}
                onOpenMobilePreview={() => setFullPreviewOpen(true)}
                onReloadPreview={() => {
                  setRuntimeError(null);
                  setReloadKey((k) => k + 1);
                }}
                testIdPrefix="mobile-artifact"
              />
            </div>
          )}
        </div>
      )}

      {/* Visual Canvas Body (No raw code wall!) */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {isStreaming ? (
          <BuildProgressView
            streamingText={streamingText}
            isStreaming={isStreaming}
            promptHint={activePromptHint}
            compact
          />
        ) : activeArtifact ? (
          <div className="flex-1 min-h-0 flex flex-col">
            {runtimeError && (
              <div className="shrink-0 px-3.5 py-2 border-b border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
                <span className="truncate font-mono">{runtimeError}</span>
                {onFixRuntimeError && (
                  <button
                    type="button"
                    onClick={() => {
                      const err = runtimeError;
                      setRuntimeError(null);
                      onFixRuntimeError(err);
                    }}
                    className="px-2.5 py-1 rounded-md bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] text-[11px] font-medium whitespace-nowrap shrink-0"
                  >
                    Fix
                  </button>
                )}
              </div>
            )}

            {activeArtifact.previewHtml ? (
              <div className="flex-1 min-h-0 relative bg-white">
                <SandboxedIframe
                  artifact={activeArtifact}
                  reloadKey={reloadKey}
                  viewport="desktop"
                  onRuntimeError={setRuntimeError}
                />
              </div>
            ) : (
              <div className="flex-1 min-h-0 p-4 flex flex-col items-center justify-center text-center gap-3">
                <div className="w-11 h-11 rounded-xl border border-[#E5E5E5] dark:border-[#343434] bg-white dark:bg-[#1E1E1E] inline-flex items-center justify-center">
                  <Code2 className="w-5 h-5 text-[#0D0D0D] dark:text-white" />
                </div>
                <div>
                  <p className="font-display text-sm font-semibold text-[#0D0D0D] dark:text-white">
                    {activeArtifact.title}
                  </p>
                  <p className="mt-1 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                    {activeArtifact.language.toUpperCase()} · {activeArtifact.lineCount} lines ·{' '}
                    {getArtifactByteSizeLabel(activeArtifact.code)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCodeSheetOpen(true)}
                  className="px-4 py-2 rounded-lg bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] text-xs font-medium"
                >
                  View source code
                </button>
              </div>
            )}

            {latestSummary && (
              <div className="shrink-0 px-3.5 py-2 border-t border-[#EAEAEA] dark:border-[#2C2C2C] bg-white dark:bg-[#1A1A1A]">
                <p className="text-xs leading-[1.45] text-[#4B4B4B] dark:text-[#C8C8CE] line-clamp-2 overflow-hidden">
                  {latestSummary
                    .replace(/^#{1,6}\s+/gm, '')
                    .replace(/\*\*([^*]+)\*\*/g, '$1')
                    .replace(/\*([^*]+)\*/g, '$1')
                    .replace(/`([^`]+)`/g, '$1')
                    .replace(/\n+/g, ' ')
                    .trim()}
                </p>
              </div>
            )}

            <ArtifactFooterBar artifact={activeArtifact} />
          </div>
        ) : null}
      </div>

      {/* Full-Screen Interactive Mobile Preview Modal */}
      <AnimatePresence>
        {fullPreviewOpen && activeArtifact?.previewHtml && (
          <motion.div
            data-testid="mobile-preview-modal"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 flex flex-col bg-white dark:bg-[#141414]"
          >
            <div className="shrink-0 h-12 px-3 border-b border-[#EAEAEA] dark:border-[#2C2C2C] bg-white dark:bg-[#181818] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  aria-label="Close mobile preview"
                  onClick={() => setFullPreviewOpen(false)}
                  className="w-8 h-8 rounded-lg border border-[#E5E5E5] dark:border-[#343434] inline-flex items-center justify-center text-[#0D0D0D] dark:text-white shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
                <span className="text-[13px] font-semibold text-[#0D0D0D] dark:text-white truncate">
                  {activeArtifact.title}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <ArtifactCopySplitButton
                  artifact={activeArtifact}
                  compact
                  showViewCodeOption
                  onViewCode={() => {
                    setFullPreviewOpen(false);
                    setCodeSheetOpen(true);
                  }}
                  onReloadPreview={() => setReloadKey((k) => k + 1)}
                  testIdPrefix="mobile-modal-artifact"
                />
              </div>
            </div>
            <div className="flex-1 min-h-0 bg-white">
              <SandboxedIframe
                artifact={activeArtifact}
                reloadKey={reloadKey}
                viewport="desktop"
                onRuntimeError={setRuntimeError}
              />
            </div>
            <ArtifactFooterBar artifact={activeArtifact} />
          </motion.div>
        )}
      </AnimatePresence>

      {/* On-Demand Code Viewer Sheet */}
      <AnimatePresence>
        {codeSheetOpen && activeArtifact && (
          <motion.div
            data-testid="mobile-code-modal"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 flex flex-col bg-white dark:bg-[#111318]"
          >
            <div className="shrink-0 h-12 px-3 border-b border-[#EAEAEA] dark:border-[#2C2C2C] bg-white dark:bg-[#181818] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  aria-label="Close code viewer"
                  onClick={() => setCodeSheetOpen(false)}
                  className="w-8 h-8 rounded-lg border border-[#E5E5E5] dark:border-[#343434] inline-flex items-center justify-center text-[#0D0D0D] dark:text-white shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
                <span className="font-mono text-xs text-[#0D0D0D] dark:text-white truncate">
                  {getArtifactDownloadFilename(activeArtifact)}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {activeArtifact.previewHtml && (
                  <button
                    type="button"
                    onClick={() => {
                      setCodeSheetOpen(false);
                      setFullPreviewOpen(true);
                    }}
                    className="h-8 px-2.5 rounded-lg bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] text-xs font-medium whitespace-nowrap"
                  >
                    Preview
                  </button>
                )}
                <ArtifactCopySplitButton
                  artifact={activeArtifact}
                  compact
                  testIdPrefix="mobile-code-artifact"
                />
              </div>
            </div>
            <div className="flex-1 min-h-0">
              <CodeInspectorView artifact={activeArtifact} />
            </div>
            <ArtifactFooterBar artifact={activeArtifact} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
