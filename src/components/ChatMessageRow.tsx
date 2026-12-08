import { memo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Code2,
  Copy,
  Download,
  FileText,
  Globe,
  Image as ImageIcon,
  Link2,
  Pencil,
  RefreshCw,
} from 'lucide-react';
import { formatPostOutputUsageLabel } from '../../shared/billingLogic';
import type { ChatMessage } from '../../shared/types';
import {
  downloadArtifactCode,
  getArtifactCardSubtitle,
  shareArtifactCode,
  type CodingArtifact,
} from '../lib/codingArtifactUtils';
import { messageItemVariants } from '../lib/motionConfig';
import { ArtifactCopySplitButton } from './CodingArtifactCanvas';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ChatMessageRowProps {
  msg: ChatMessage;
  isLastAssistant: boolean;
  isGuest: boolean;
  isStreaming: boolean;
  isCopied: boolean;
  isEditing: boolean;
  editDraft: string;
  onEditDraftChange: (value: string) => void;
  onStartEdit: (msg: ChatMessage) => void;
  onCancelEdit: () => void;
  onSaveEdit: (msg: ChatMessage) => void;
  onCopy: (msg: ChatMessage) => void;
  onRegenerate: () => void;
  artifact?: CodingArtifact | null;
  isActiveArtifact?: boolean;
  onOpenArtifact?: (artifactId: string) => void;
}

export const ChatMessageRow = memo(function ChatMessageRow({
  msg,
  isLastAssistant,
  isGuest,
  isStreaming,
  isCopied,
  isEditing,
  editDraft,
  onEditDraftChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onCopy,
  onRegenerate,
  artifact,
  isActiveArtifact = false,
  onOpenArtifact,
}: ChatMessageRowProps) {
  const [artifactShareDone, setArtifactShareDone] = useState(false);
  const [artifactDownloadDone, setArtifactDownloadDone] = useState(false);
  const isUser = msg.role === 'user';
  const usageSummary = isUser
    ? null
    : formatPostOutputUsageLabel({
        creditsUsed: msg.creditsCharged,
        inputTokens: msg.inputTokens,
        outputTokens: msg.outputTokens,
      });

  const handleShareArtifactQuick = async () => {
    if (!artifact) return;
    const res = await shareArtifactCode(artifact);
    if (res !== 'failed') {
      setArtifactShareDone(true);
      setTimeout(() => setArtifactShareDone(false), 1600);
    }
  };

  const handleDownloadArtifactQuick = () => {
    if (!artifact) return;
    downloadArtifactCode(artifact);
    setArtifactDownloadDone(true);
    setTimeout(() => setArtifactDownloadDone(false), 1600);
  };

  return (
    <motion.article
      variants={messageItemVariants}
      initial="initial"
      animate="animate"
      className={
        isUser
          ? 'zelora-chat-item flex flex-col items-end min-w-0 max-w-full group'
          : 'zelora-chat-item w-full min-w-0 max-w-full group'
      }
    >
      {isUser ? (
        <>
          {msg.attachments && msg.attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap justify-end gap-2">
              {msg.attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E5E5] dark:border-[#383838] bg-[#F7F7F7] dark:bg-[#2A2A2A] px-2.5 py-1 text-xs text-[#3D3D3D] dark:text-[#D4D4D8]"
                >
                  {att.kind === 'image' ? (
                    <ImageIcon className="w-3.5 h-3.5 text-[#4F6BFF]" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-[#7C5CFF]" />
                  )}
                  <span className="max-w-[180px] truncate">{att.name}</span>
                </div>
              ))}
            </div>
          )}

          {isEditing ? (
            <div className="w-full max-w-[85%] rounded-3xl border border-[#D9D9D9] dark:border-[#424242] bg-[#F9F9F9] dark:bg-[#2A2A2A] p-3.5 space-y-2.5">
              <textarea
                value={editDraft}
                onChange={(e) => onEditDraftChange(e.target.value)}
                rows={3}
                aria-label="Edit message content"
                className="w-full bg-transparent text-[16px] sm:text-[14.5px] text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none resize-none"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onCancelEdit}
                  className="px-3 py-1.5 rounded-full text-xs text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-[#EAEAEA] dark:hover:bg-[#383838] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => onSaveEdit(msg)}
                  className="px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] active:scale-[0.97] transition-transform"
                >
                  Send
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="max-w-[88%] sm:max-w-[80%] min-w-0 rounded-3xl bg-[#EFF4FF] dark:bg-[#2F2F2F] px-4 sm:px-4.5 py-2.5 text-[14.5px] sm:text-[15px] leading-[1.6] text-[#0D0D0D] dark:text-[#ECECEC] whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                {msg.content}
              </div>
              <div className="mt-1 flex items-center gap-1 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150">
                <button
                  type="button"
                  onClick={() => onCopy(msg)}
                  aria-label="Copy message"
                  className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] active:scale-95 transition-all duration-150"
                >
                  {isCopied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                {!isGuest && !isStreaming && (
                  <button
                    type="button"
                    onClick={() => onStartEdit(msg)}
                    aria-label="Edit message"
                    className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] active:scale-95 transition-all duration-150"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          {artifact ? (
            <div className="w-full min-w-0 max-w-full space-y-3">
              {artifact.summaryText && (
                <div className="w-full min-w-0 max-w-full text-[14px] sm:text-[14.5px] leading-[1.65] text-[#0D0D0D] dark:text-[#ECECEC]">
                  <MarkdownRenderer content={artifact.summaryText} />
                </div>
              )}

              {/* Claude-style Inline Artifact Card */}
              <div
                role="button"
                tabIndex={0}
                data-testid={`artifact-version-card-v${artifact.version}`}
                onClick={() => onOpenArtifact?.(artifact.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenArtifact?.(artifact.id);
                  }
                }}
                className={`w-full max-w-[420px] text-left rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer transition-all ${
                  isActiveArtifact
                    ? 'border-[#D4D4D8] dark:border-[#4A4A4A] bg-white dark:bg-[#1E1E1E] shadow-[0_2px_10px_rgba(0,0,0,0.05)]'
                    : 'border-[#E6E6E6] dark:border-[#323232] bg-white dark:bg-[#1A1A1A] hover:border-[#CFCFCF] dark:hover:border-[#4A4A4A]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-10 h-10 rounded-lg border inline-flex items-center justify-center shrink-0 ${
                      artifact.kind === 'html'
                        ? 'bg-[#FDF2F4] dark:bg-rose-500/15 border-[#F5D0D8] dark:border-rose-500/25 text-[#B43D56] dark:text-rose-300'
                        : 'bg-[#F4F5FF] dark:bg-indigo-500/15 border-[#DCE0FF] dark:border-indigo-500/25 text-[#4F6BFF] dark:text-indigo-300'
                    }`}
                  >
                    {artifact.previewHtml ? (
                      <Globe className="w-4 h-4" />
                    ) : (
                      <Code2 className="w-4 h-4" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-[#0D0D0D] dark:text-white truncate">
                      {artifact.title}
                    </p>
                    <p className="mt-0.5 text-[11.5px] text-[#737373] dark:text-[#9A9A9A] truncate">
                      {getArtifactCardSubtitle(artifact)}
                    </p>
                  </div>
                </div>

                <ArtifactCopySplitButton
                  artifact={artifact}
                  compact
                  align="right"
                  testIdPrefix={`card-artifact-v${artifact.version}`}
                />
              </div>
            </div>
          ) : (
            <div className="w-full min-w-0 max-w-full text-[14.5px] sm:text-[15px] leading-[1.65] text-[#0D0D0D] dark:text-[#ECECEC]">
              <MarkdownRenderer content={msg.content} />
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-1 text-[#737373] dark:text-[#9A9A9A]">
            <button
              type="button"
              onClick={() => onCopy(msg)}
              aria-label="Copy response"
              title="Copy"
              className="p-1.5 rounded-lg hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] active:scale-95 transition-all duration-150"
            >
              {isCopied ? (
                <Check className="w-4 h-4 text-emerald-600" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
            </button>

            {artifact && (
              <>
                <button
                  type="button"
                  onClick={() => void handleShareArtifactQuick()}
                  aria-label="Share artifact"
                  title="Share"
                  className="p-1.5 rounded-lg hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] active:scale-95 transition-all duration-150"
                >
                  {artifactShareDone ? (
                    <Check className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <Link2 className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadArtifactQuick}
                  aria-label="Download artifact file"
                  title="Download file"
                  className="p-1.5 rounded-lg hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] active:scale-95 transition-all duration-150"
                >
                  {artifactDownloadDone ? (
                    <Check className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                </button>
              </>
            )}

            {isLastAssistant && !isStreaming && (
              <button
                type="button"
                onClick={onRegenerate}
                aria-label="Regenerate response"
                title="Regenerate"
                className="p-1.5 rounded-lg hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] active:scale-95 transition-all duration-150"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            )}

            {usageSummary && (
              <span
                data-testid="message-usage-meta"
                title={usageSummary.tooltip}
                className="ml-1.5 inline-flex items-center text-[11.5px] font-mono tabular-nums text-[#8E8E93] dark:text-[#8E8E93] select-none"
              >
                {usageSummary.compact}
              </span>
            )}
          </div>
        </>
      )}
    </motion.article>
  );
});

