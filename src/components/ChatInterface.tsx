import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { messageItemVariants, pageRouteVariants, popoverVariants } from '../lib/motionConfig';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  AudioLines,
  Bookmark,
  Check,
  Clapperboard,
  Code2,
  Copy,
  FileText,
  Image as ImageIcon,
  Mic,
  PanelLeft,
  Paperclip,
  PenTool,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  SquarePen,
  X,
} from 'lucide-react';
import { isChatCapableModel } from '../../shared/billingLogic';
import type {
  AIModelRecord,
  AttachmentPayload,
  ChatMessage,
  Conversation,
  UserProfile,
  WorkspaceMode,
} from '../../shared/types';
import { api, streamChatRequest, streamGuestChatRequest } from '../lib/api';
import {
  computeScrollTopOnContainerResize,
  isNearBottomScroll,
  shouldAutoScrollOnStreamUpdate,
  shouldSmoothAnimateResize,
} from '../lib/viewportUtils';
import { CustomSelectDropdown } from './CustomSelectDropdown';
import { InlineDictationBar } from './InlineDictationBar';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ModelSelectorDropdown } from './ModelSelectorDropdown';
import { VoiceChatOverlay } from './VoiceChatOverlay';

export interface GuestQuotaState {
  used: number;
  remaining: number;
  limit: number;
  allowed: boolean;
}

interface ChatInterfaceProps {
  user: UserProfile | null;
  siteName: string;
  mode: WorkspaceMode;
  models: AIModelRecord[];
  selectedModelId: string;
  onSelectModel: (modelId: string) => void;
  conversation: Conversation | null;
  messages: ChatMessage[];
  onMessagesChange: (updater: (prev: ChatMessage[]) => ChatMessage[]) => void;
  onConversationSynced: (conversationId: string, newCreditsBalance?: number) => void;
  onToggleSaveConversation: (conversation: Conversation) => void;
  onOpenUpgrade: () => void;
  onNewChat?: () => void;
  isPremiumUser?: boolean;
  guestQuota: GuestQuotaState;
  onGuestQuotaChange: (quota: GuestQuotaState) => void;
  onOpenAuth: (mode?: 'login' | 'register', reason?: string) => void;
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  onOpenMobileMenu: () => void;
  activeProjectId?: string | null;
  activeProjectName?: string | null;
  onNavigateSection?: (
    target: 'chat' | 'writing' | 'coding' | 'file' | 'images' | 'videos'
  ) => void;
  voiceChatEnabled?: boolean;
  fileUploadEnabled?: boolean;
  imageStudioEnabled?: boolean;
  videoStudioEnabled?: boolean;
  guestChatEnabled?: boolean;
}

const MODE_HEADINGS: Record<WorkspaceMode, { heading: string; placeholder: string }> = {
  chat: {
    heading: 'What can I help with?',
    placeholder: 'Ask Zelora AI',
  },
  writing: {
    heading: 'What would you like to write?',
    placeholder: 'Write or refine...',
  },
  coding: {
    heading: 'What are we building today?',
    placeholder: 'Ask or debug code...',
  },
  file: {
    heading: 'Upload a file to analyze',
    placeholder: 'Ask about your file...',
  },
};

const QUICK_STARTERS: Record<WorkspaceMode, Array<{ label: string; prompt: string }>> = {
  chat: [
    { label: 'Summarize a topic', prompt: 'Explain how modern AI models work in 5 simple bullet points.' },
    { label: 'Draft an email', prompt: 'Write a concise, polite follow-up email to a client after a product demo.' },
    { label: 'Brainstorm ideas', prompt: 'Give me 5 practical SaaS startup ideas for small businesses in 2026.' },
    { label: 'Plan my week', prompt: 'Create a focused weekly productivity schedule for a solo developer.' },
  ],
  writing: [
    { label: 'Product launch post', prompt: 'Write an engaging LinkedIn announcement for launching a new AI workspace.' },
    { label: 'Polish my draft', prompt: 'Rewrite the following paragraph to be clearer, sharper, and more persuasive:' },
    { label: 'Executive memo', prompt: 'Draft a 1-page executive summary proposing a migration to cloud infrastructure.' },
  ],
  coding: [
    { label: 'Debug an error', prompt: 'Help me find and fix the root cause of this bug:' },
    { label: 'Build a React hook', prompt: 'Write a reusable TypeScript React hook for debounced search with abort support.' },
    { label: 'Optimize SQL query', prompt: 'Review and optimize this SQL query with proper indexing recommendations:' },
  ],
  file: [
    { label: 'Key takeaways', prompt: 'Summarize the key takeaways and action items from the attached document.' },
    { label: 'Extract structured data', prompt: 'Extract all dates, amounts, and key terms from this file into a clean table.' },
    { label: 'Find risks & gaps', prompt: 'Review this document and highlight any ambiguities, risks, or missing details.' },
  ],
};

export function ChatInterface({
  user,
  siteName,
  mode,
  models,
  selectedModelId,
  onSelectModel,
  conversation,
  messages,
  onMessagesChange,
  onConversationSynced,
  onToggleSaveConversation,
  onOpenUpgrade,
  onNewChat,
  isPremiumUser = false,
  guestQuota,
  onGuestQuotaChange,
  onOpenAuth,
  sidebarOpen,
  onOpenSidebar,
  onOpenMobileMenu,
  activeProjectId = null,
  activeProjectName = null,
  onNavigateSection,
  voiceChatEnabled = true,
  fileUploadEnabled = true,
  imageStudioEnabled = true,
  videoStudioEnabled = true,
  guestChatEnabled = true,
}: ChatInterfaceProps) {
  const isGuest = !user;
  const chatModels = models.filter((m) => isChatCapableModel(m));
  const activeModel =
    chatModels.find((m) => m.id === selectedModelId) ||
    chatModels.find((m) => m.id === 'mdl-gemini-hydrogen') ||
    chatModels[0] ||
    null;

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<AttachmentPayload[]>([]);
  const [extractingFiles, setExtractingFiles] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  // ChatGPT-style multi-option attach popover & Voice Chat states
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [isDictating, setIsDictating] = useState(false);
  const [voiceChatOpen, setVoiceChatOpen] = useState(false);
  const [latestVoiceReply, setLatestVoiceReply] = useState<{ id: number; text: string } | null>(
    null
  );
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  // Mode-specific controls
  const [writingTone, setWritingTone] = useState('Executive & Clear');
  const [writingFormat, setWritingFormat] = useState('Article / Memo');
  const [writingAudience, setWritingAudience] = useState('General Readers');
  const [codingLanguage, setCodingLanguage] = useState('TypeScript');
  const [codingTask, setCodingTask] = useState('Build & Architect');

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);
  const voiceChatOpenRef = useRef(false);
  const voiceReplyCounterRef = useRef(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isNearBottomRef = useRef(true);
  const prevMsgCountRef = useRef(messages.length);

  useEffect(() => {
    const prevCount = prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;
    const lastMsg = messages[messages.length - 1];
    const isNewUserMessage = messages.length > prevCount && lastMsg?.role === 'user';

    if (
      shouldAutoScrollOnStreamUpdate({
        wasNearBottom: isNearBottomRef.current,
        isNewUserMessage,
      })
    ) {
      if (isNewUserMessage) {
        isNearBottomRef.current = true;
        scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      } else if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
      }
    }
  }, [messages.length, streamingText, messages]);

  // Keep latest chat messages cleanly anchored above the mobile keyboard when viewport
  // shrinks AND smoothly aligned above the composer when the keyboard dismisses.
  const hasMessagesView = messages.length > 0 || isStreaming;
  useEffect(() => {
    if (!hasMessagesView) {
      setShowScrollToBottom(false);
      isNearBottomRef.current = true;
      return;
    }
    const el = scrollContainerRef.current;
    if (!el) return;

    let prevClientHeight = el.clientHeight;
    let lastKnownScrollTop = el.scrollTop;
    let wasNearBottom = isNearBottomScroll(el.scrollTop, el.clientHeight, el.scrollHeight);
    isNearBottomRef.current = wasNearBottom;
    let isProgrammaticScroll = false;
    let scrollAnimRafId: number | null = null;
    let resizeRafId: number | null = null;

    const updateScrollButtonState = () => {
      const hasOverflow = el.scrollHeight - el.clientHeight > 64;
      const nearBottom = isNearBottomScroll(el.scrollTop, el.clientHeight, el.scrollHeight, 72);
      setShowScrollToBottom(hasOverflow && !nearBottom);
    };

    const cancelScrollAnimation = () => {
      if (scrollAnimRafId !== null) {
        cancelAnimationFrame(scrollAnimRafId);
        scrollAnimRafId = null;
      }
      isProgrammaticScroll = false;
    };

    const animateScrollTo = (targetScrollTop: number, durationMs = 240) => {
      cancelScrollAnimation();
      const startScrollTop = el.scrollTop;
      const distance = targetScrollTop - startScrollTop;
      if (Math.abs(distance) < 2) {
        el.scrollTop = targetScrollTop;
        lastKnownScrollTop = el.scrollTop;
        updateScrollButtonState();
        return;
      }

      isProgrammaticScroll = true;
      const startTime = performance.now();

      const step = (now: number) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / durationMs);
        // Smooth ease-out cubic matching native iOS/Android sheet deceleration
        const eased = 1 - Math.pow(1 - progress, 3);
        el.scrollTop = startScrollTop + distance * eased;
        lastKnownScrollTop = el.scrollTop;

        if (progress < 1) {
          scrollAnimRafId = requestAnimationFrame(step);
        } else {
          scrollAnimRafId = null;
          el.scrollTop = targetScrollTop;
          lastKnownScrollTop = el.scrollTop;
          isProgrammaticScroll = false;
          wasNearBottom = isNearBottomScroll(el.scrollTop, el.clientHeight, el.scrollHeight);
          updateScrollButtonState();
        }
      };

      scrollAnimRafId = requestAnimationFrame(step);
    };

    const syncScrollForContainerResize = () => {
      const nextClientHeight = el.clientHeight;
      const nextScrollHeight = el.scrollHeight;
      if (nextClientHeight <= 0) return;

      if (nextClientHeight !== prevClientHeight) {
        const deltaHeight = prevClientHeight - nextClientHeight;
        const nextScrollTop = computeScrollTopOnContainerResize({
          prevScrollTop: lastKnownScrollTop,
          prevClientHeight,
          nextClientHeight,
          nextScrollHeight,
          wasNearBottom,
        });

        prevClientHeight = nextClientHeight;
        const currentScrollTop = el.scrollTop;
        const prefersReducedMotion =
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

        if (
          shouldSmoothAnimateResize({
            deltaHeight,
            scrollDiff: nextScrollTop - currentScrollTop,
            prefersReducedMotion,
          })
        ) {
          animateScrollTo(nextScrollTop, 230);
        } else {
          cancelScrollAnimation();
          isProgrammaticScroll = true;
          el.scrollTop = nextScrollTop;
          lastKnownScrollTop = el.scrollTop;
          requestAnimationFrame(() => {
            isProgrammaticScroll = false;
          });
          wasNearBottom = isNearBottomScroll(el.scrollTop, nextClientHeight, nextScrollHeight);
          updateScrollButtonState();
        }
      } else {
        updateScrollButtonState();
      }
    };

    const handleScroll = () => {
      // If the container height changed before ResizeObserver ran (Android Chrome),
      // handle the resize first using the true pre-clamp lastKnownScrollTop.
      if (el.clientHeight !== prevClientHeight) {
        syncScrollForContainerResize();
        return;
      }
      if (isProgrammaticScroll) return;
      lastKnownScrollTop = el.scrollTop;
      wasNearBottom = isNearBottomScroll(el.scrollTop, el.clientHeight, el.scrollHeight, 72);
      isNearBottomRef.current = wasNearBottom;
      updateScrollButtonState();
    };

    const handleUserScrollInterrupt = () => {
      if (scrollAnimRafId !== null) {
        cancelScrollAnimation();
      }
    };

    const handleViewportResize = () => {
      syncScrollForContainerResize();
      if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = null;
        syncScrollForContainerResize();
      });
    };

    updateScrollButtonState();
    el.addEventListener('scroll', handleScroll, { passive: true });
    el.addEventListener('touchstart', handleUserScrollInterrupt, { passive: true });
    el.addEventListener('wheel', handleUserScrollInterrupt, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(syncScrollForContainerResize);
      observer.observe(el);
    }
    const vv = window.visualViewport;
    vv?.addEventListener('resize', handleViewportResize);

    return () => {
      cancelScrollAnimation();
      if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
      el.removeEventListener('scroll', handleScroll);
      el.removeEventListener('touchstart', handleUserScrollInterrupt);
      el.removeEventListener('wheel', handleUserScrollInterrupt);
      observer?.disconnect();
      vv?.removeEventListener('resize', handleViewportResize);
    };
  }, [hasMessagesView]);

  // Auto-resize composer textarea cleanly from exact single-row 40px up to 160px
  // without allowing long placeholder text to inflate the empty composer on mobile.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!input) {
      el.style.height = '40px';
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.max(40, Math.min(el.scrollHeight, 160))}px`;
  }, [input, mode]);

  // Clear stale error messages when switching between guest and authenticated user
  useEffect(() => {
    setError(null);
  }, [user?.id]);

  // Keep ref in sync for async streaming callbacks
  useEffect(() => {
    voiceChatOpenRef.current = voiceChatOpen;
  }, [voiceChatOpen]);

  // Close attach popover on outside click or Escape
  useEffect(() => {
    if (!attachMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setAttachMenuOpen(false);
      }
    };
    const handleEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setAttachMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [attachMenuOpen]);

  const notifyVoiceReply = (rawText: string) => {
    if (!voiceChatOpenRef.current) return;
    voiceReplyCounterRef.current += 1;
    setLatestVoiceReply({ id: voiceReplyCounterRef.current, text: rawText });
  };

  const getModeOptions = (): Record<string, string> | undefined => {
    if (mode === 'writing') {
      return { tone: writingTone, format: writingFormat, audience: writingAudience };
    }
    if (mode === 'coding') {
      return { language: codingLanguage, task: codingTask };
    }
    return undefined;
  };

  const handleModelChange = (nextModelId: string) => {
    onSelectModel(nextModelId);
  };

  const triggerFilePicker = (kind: 'all' | 'image') => {
    setAttachMenuOpen(false);
    if (isGuest) {
      onOpenAuth('login', 'Log in or sign up for free to upload files and images.');
      return;
    }
    if (kind === 'image') {
      imageInputRef.current?.click();
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleStartDictation = () => {
    if (isStreaming) return;
    setAttachMenuOpen(false);
    setError(null);
    setIsDictating(true);
  };

  const handleDictationTranscribed = (transcript: string) => {
    setIsDictating(false);
    const cleaned = typeof transcript === 'string' ? transcript.trim() : '';
    if (!cleaned) return;
    setInput((prev) => {
      const base = typeof prev === 'string' ? prev.trim() : '';
      return base ? `${base} ${cleaned}` : cleaned;
    });
    window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 40);
  };

  const handleOpenVoiceChat = () => {
    setAttachMenuOpen(false);
    setIsDictating(false);
    setError(null);
    if (isGuest) {
      if (!guestChatEnabled) {
        onOpenAuth(
          'login',
          `Guest trial chats are currently paused. Log in or sign up for free to talk with ${siteName}.`
        );
        return;
      }
      if (!guestQuota.allowed || guestQuota.remaining <= 0) {
        onOpenAuth(
          'register',
          `You've used all ${guestQuota.limit} free guest chats. Log in or sign up for free to continue with Live Voice.`
        );
        return;
      }
    }
    setVoiceChatOpen(true);
    voiceChatOpenRef.current = true;
  };

  const handleCloseVoiceChat = () => {
    voiceChatOpenRef.current = false;
    setVoiceChatOpen(false);
  };

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const raw = String(reader.result || '');
        resolve(raw.includes(',') ? raw.split(',')[1] : raw);
      };
      reader.onerror = () => reject(new Error(`Failed to read ${file.name}.`));
      reader.readAsDataURL(file);
    });

  const handleFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    setError(null);
    setExtractingFiles(true);

    const parsedList: AttachmentPayload[] = [];
    const errors: string[] = [];

    try {
      for (const file of files.slice(0, 5 - attachments.length)) {
        const lowerName = file.name.toLowerCase();
        const isImage = file.type.startsWith('image/');
        const isBinaryDoc =
          file.type === 'application/pdf' ||
          lowerName.endsWith('.pdf') ||
          file.type ===
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
          lowerName.endsWith('.docx');

        try {
          if (isImage) {
            const base64 = await readFileAsBase64(file);
            parsedList.push({
              id: crypto.randomUUID(),
              name: file.name,
              mimeType: file.type || 'image/png',
              sizeBytes: file.size,
              kind: 'image',
              dataBase64: base64,
            });
          } else if (isBinaryDoc) {
            const base64 = await readFileAsBase64(file);
            const resolvedMime =
              file.type ||
              (lowerName.endsWith('.pdf')
                ? 'application/pdf'
                : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
            const extracted = await api.extractFileText({
              fileName: file.name,
              mimeType: resolvedMime,
              dataBase64: base64,
            });
            parsedList.push({
              id: crypto.randomUUID(),
              name: extracted.pageCount
                ? `${file.name} (${extracted.pageCount}p)`
                : file.name,
              mimeType: resolvedMime,
              sizeBytes: file.size,
              kind: 'text',
              textContent: extracted.text,
            });
          } else {
            const text = await file.text();
            parsedList.push({
              id: crypto.randomUUID(),
              name: file.name,
              mimeType: file.type || 'text/plain',
              sizeBytes: file.size,
              kind: 'text',
              textContent: text.slice(0, 45000),
            });
          }
        } catch (fileErr) {
          errors.push(
            fileErr instanceof Error
              ? `${file.name}: ${fileErr.message}`
              : `Could not read ${file.name}.`
          );
        }
      }

      if (parsedList.length > 0) {
        setAttachments((prev) => [...prev, ...parsedList]);
      }
      if (errors.length > 0) {
        setError(errors.join(' '));
      }
    } finally {
      setExtractingFiles(false);
    }
  };

  const executeGuestStream = async (opts: {
    content: string;
    regenerate?: boolean;
    isVoiceMode?: boolean;
  }) => {
    if (isStreaming) return;
    setError(null);

    if (!guestQuota.allowed || guestQuota.remaining <= 0) {
      onOpenAuth(
        'register',
        `You've used all ${guestQuota.limit} free guest chats. Log in or sign up for free to keep chatting with ${siteName}.`
      );
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsStreaming(true);
    setStreamingText('');

    const historySnapshot = (
      opts.regenerate && messages.length > 0 && messages[messages.length - 1].role === 'assistant'
        ? messages.slice(0, -1)
        : messages
    )
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      }));

    if (opts.regenerate) {
      onMessagesChange((prev) => {
        const lastIdx = prev.length - 1;
        if (lastIdx >= 0 && prev[lastIdx].role === 'assistant') {
          return prev.slice(0, lastIdx);
        }
        return prev;
      });
    } else {
      onMessagesChange((prev) => [
        ...prev,
        {
          id: 'guest-user-' + Date.now(),
          conversationId: 'guest',
          role: 'user',
          content: opts.content,
          modelId: 'mdl-gemini-hydrogen',
          attachments: [],
          inputTokens: 0,
          outputTokens: 0,
          creditsCharged: 0,
          createdAt: new Date().toISOString(),
        },
      ]);
    }

    let accumulated = '';

    try {
      await streamGuestChatRequest(
        {
          content: opts.content,
          modelId: activeModel?.id,
          mode: mode === 'writing' || mode === 'coding' ? mode : 'chat',
          isVoiceMode: opts.isVoiceMode,
          history: opts.regenerate ? historySnapshot.slice(0, -1) : historySnapshot,
        },
        {
          onChunk: (delta) => {
            accumulated += delta;
            setStreamingText(accumulated);
          },
          onDone: (summary) => {
            onMessagesChange((prev) => [
              ...prev,
              {
                id: summary.assistantMessageId,
                conversationId: 'guest',
                role: 'assistant',
                content: accumulated,
                modelId: activeModel?.id || 'mdl-gemini-hydrogen',
                attachments: [],
                inputTokens: summary.inputTokens,
                outputTokens: summary.outputTokens,
                creditsCharged: 0,
                createdAt: new Date().toISOString(),
              },
            ]);
            onGuestQuotaChange({
              used: summary.used,
              remaining: summary.remaining,
              limit: summary.limit,
              allowed: summary.allowed,
            });
            setStreamingText('');
            setIsStreaming(false);
            notifyVoiceReply(accumulated);
          },
          onLimitReached: (msg, quota) => {
            // Roll back the unsent optimistic user message on hard limit
            if (!opts.regenerate) {
              onMessagesChange((prev) => prev.slice(0, -1));
            }
            onGuestQuotaChange({
              used: quota.used,
              remaining: quota.remaining,
              limit: quota.limit,
              allowed: false,
            });
            setStreamingText('');
            setIsStreaming(false);
            onOpenAuth('register', msg);
          },
          onError: (msg) => {
            setError(msg);
            setIsStreaming(false);
            setStreamingText('');
          },
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        if (accumulated.trim()) {
          onMessagesChange((prev) => [
            ...prev,
            {
              id: 'guest-aborted-' + Date.now(),
              conversationId: 'guest',
              role: 'assistant',
              content: accumulated,
              modelId: 'mdl-gemini-hydrogen',
              attachments: [],
              inputTokens: 0,
              outputTokens: 0,
              creditsCharged: 0,
              createdAt: new Date().toISOString(),
            },
          ]);
        }
      } else {
        setError(err instanceof Error ? err.message : 'Streaming connection interrupted.');
      }
      setStreamingText('');
      setIsStreaming(false);
    } finally {
      abortRef.current = null;
    }
  };

  const executeAuthenticatedStream = async (opts: {
    content: string;
    attachmentsToSend?: AttachmentPayload[];
    replaceFromMessageId?: string;
    regenerate?: boolean;
    isVoiceMode?: boolean;
  }) => {
    if (!user || !activeModel || isStreaming) return;
    setError(null);

    if (activeModel.accessibleOnCurrentPlan === false) {
      setError(
        `Your ${user.planName} plan does not include ${activeModel.displayName}. Upgrade your plan or switch models.`
      );
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsStreaming(true);
    setStreamingText('');

    const optimisticUserId = 'temp-user-' + Date.now();
    if (opts.replaceFromMessageId) {
      onMessagesChange((prev) => {
        const idx = prev.findIndex((m) => m.id === opts.replaceFromMessageId);
        const kept = idx === -1 ? prev : prev.slice(0, idx);
        return [
          ...kept,
          {
            id: optimisticUserId,
            conversationId: conversation?.id || 'pending',
            role: 'user',
            content: opts.content,
            modelId: activeModel.id,
            attachments: opts.attachmentsToSend ?? [],
            inputTokens: 0,
            outputTokens: 0,
            creditsCharged: 0,
            createdAt: new Date().toISOString(),
          },
        ];
      });
    } else if (opts.regenerate) {
      onMessagesChange((prev) => {
        const lastIdx = prev.length - 1;
        if (lastIdx >= 0 && prev[lastIdx].role === 'assistant') {
          return prev.slice(0, lastIdx);
        }
        return prev;
      });
    } else {
      onMessagesChange((prev) => [
        ...prev,
        {
          id: optimisticUserId,
          conversationId: conversation?.id || 'pending',
          role: 'user',
          content: opts.content,
          modelId: activeModel.id,
          attachments: opts.attachmentsToSend ?? [],
          inputTokens: 0,
          outputTokens: 0,
          creditsCharged: 0,
          createdAt: new Date().toISOString(),
        },
      ]);
    }

    let resolvedConvId = conversation?.id || '';
    let accumulated = '';

    try {
      await streamChatRequest(
        {
          conversationId: conversation?.id,
          projectId: conversation ? undefined : activeProjectId,
          modelId: activeModel.id,
          mode,
          content: opts.content,
          modeOptions: getModeOptions(),
          attachments: opts.attachmentsToSend,
          idempotencyKey: 'chat-' + crypto.randomUUID(),
          replaceFromMessageId: opts.replaceFromMessageId,
          regenerate: opts.regenerate,
          isVoiceMode: opts.isVoiceMode,
        },
        {
          onMeta: (meta) => {
            resolvedConvId = meta.conversationId;
          },
          onChunk: (delta) => {
            accumulated += delta;
            setStreamingText(accumulated);
          },
          onDone: (summary) => {
            resolvedConvId = summary.conversationId;
            onMessagesChange((prev) => [
              ...prev,
              {
                id: summary.assistantMessageId,
                conversationId: summary.conversationId,
                role: 'assistant',
                content: accumulated,
                modelId: activeModel.id,
                attachments: [],
                inputTokens: summary.inputTokens,
                outputTokens: summary.outputTokens,
                creditsCharged: summary.creditsUsed,
                createdAt: new Date().toISOString(),
              },
            ]);
            setStreamingText('');
            setIsStreaming(false);
            onConversationSynced(summary.conversationId, summary.creditsBalance);
            notifyVoiceReply(accumulated);
          },
          onError: (msg) => {
            setError(msg);
            setIsStreaming(false);
            setStreamingText('');
          },
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        if (accumulated.trim()) {
          onMessagesChange((prev) => [
            ...prev,
            {
              id: 'aborted-' + Date.now(),
              conversationId: resolvedConvId || 'pending',
              role: 'assistant',
              content: accumulated + '\n\n*[Generation stopped]*',
              modelId: activeModel.id,
              attachments: [],
              inputTokens: 0,
              outputTokens: 0,
              creditsCharged: 0,
              createdAt: new Date().toISOString(),
            },
          ]);
        }
        if (resolvedConvId) {
          onConversationSynced(resolvedConvId);
        }
      } else {
        setError(err instanceof Error ? err.message : 'Streaming connection interrupted.');
      }
      setStreamingText('');
      setIsStreaming(false);
    } finally {
      abortRef.current = null;
    }
  };

  const submitVoicePrompt = (spokenText: string) => {
    const trimmed = typeof spokenText === 'string' ? spokenText.trim() : '';
    if (!trimmed || isStreaming) return;
    if (isGuest) {
      if (!guestQuota.allowed || guestQuota.remaining <= 0) {
        handleCloseVoiceChat();
        onOpenAuth(
          'register',
          `You've used all ${guestQuota.limit} free guest chats. Log in or sign up for free to continue.`
        );
        return;
      }
      void executeGuestStream({ content: trimmed, isVoiceMode: true });
      return;
    }
    void executeAuthenticatedStream({ content: trimmed, isVoiceMode: true });
  };

  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed && attachments.length === 0) return;
    if (isDictating) {
      setIsDictating(false);
    }

    if (isGuest) {
      if (!guestChatEnabled) {
        onOpenAuth(
          'login',
          `Guest trial chats are currently paused. Log in or sign up for free to chat with ${siteName}.`
        );
        return;
      }
      if (!guestQuota.allowed || guestQuota.remaining <= 0) {
        onOpenAuth(
          'register',
          `You've used all ${guestQuota.limit} free guest chats. Log in or sign up for free to continue.`
        );
        return;
      }
      setInput('');
      void executeGuestStream({ content: trimmed });
      return;
    }

    const promptText =
      trimmed || `Analyze the attached file(s): ${attachments.map((a) => a.name).join(', ')}`;
    const filesToSend = [...attachments];
    setInput('');
    setAttachments([]);
    void executeAuthenticatedStream({ content: promptText, attachmentsToSend: filesToSend });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  const handleRegenerate = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    if (isGuest) {
      void executeGuestStream({ content: lastUser.content, regenerate: true });
    } else {
      void executeAuthenticatedStream({ content: lastUser.content, regenerate: true });
    }
  };

  const handleSaveEdit = (msg: ChatMessage) => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    setEditingMessageId(null);
    setEditDraft('');
    if (!isGuest) {
      void executeAuthenticatedStream({ content: trimmed, replaceFromMessageId: msg.id });
    }
  };

  const modeMeta = MODE_HEADINGS[mode];
  const hasDraft = Boolean(input.trim() || attachments.length > 0);
  const isEmpty = messages.length === 0 && !isStreaming;

  const composerElement = (
    <div className="w-full max-w-3xl mx-auto">
      {(attachments.length > 0 || extractingFiles) && (
        <div className="mb-2.5 flex flex-wrap gap-2 px-1">
          {extractingFiles && (
            <div className="inline-flex items-center gap-2 rounded-xl border border-[#E5E5E5] dark:border-[#3A3A3A] bg-[#F7F7F7] dark:bg-[#2A2A2A] px-3 py-1.5 text-xs text-[#5C5C5C] dark:text-[#A1A1AA]">
              <Sparkles className="w-3.5 h-3.5 animate-pulse text-[#4F6BFF]" />
              <span>Reading document...</span>
            </div>
          )}
          {attachments.map((att) => (
            <div
              key={att.id}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5E5E5] dark:border-[#3A3A3A] bg-[#F7F7F7] dark:bg-[#2A2A2A] px-3 py-1.5 text-xs text-[#262626] dark:text-[#E5E5E5]"
            >
              {att.kind === 'image' ? (
                <ImageIcon className="w-3.5 h-3.5 text-[#4F6BFF]" />
              ) : (
                <FileText className="w-3.5 h-3.5 text-[#7C5CFF]" />
              )}
              <span className="max-w-[160px] truncate">{att.name}</span>
              <button
                type="button"
                onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                aria-label={`Remove ${att.name}`}
                className="text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="relative rounded-[28px] border border-[#E6E6E8] dark:border-[#3D3D3D] bg-white dark:bg-[#2B2B2B] shadow-[0_2px_16px_rgba(0,0,0,0.06)] dark:shadow-[0_4px_18px_rgba(0,0,0,0.28)] hover:border-[#D4D4D8] dark:hover:border-[#4F4F4F] px-2 sm:px-2.5 py-1.5 flex items-end gap-1 transition-all duration-200 focus-within:border-[#C7C7CC] dark:focus-within:border-[#606060] focus-within:shadow-[0_6px_24px_rgba(0,0,0,0.09)] dark:focus-within:shadow-[0_6px_24px_rgba(0,0,0,0.34)]">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,.pdf,.docx,.txt,.md,.json,.csv,.ts,.tsx,.js,.jsx,.py,.sql,.html,.css,.xml"
          onChange={handleFileSelect}
          className="hidden"
        />
        <input
          ref={imageInputRef}
          type="file"
          multiple
          accept="image/*"
          onChange={handleFileSelect}
          className="hidden"
        />

        {isDictating ? (
          <InlineDictationBar
            onTranscribed={handleDictationTranscribed}
            onCancel={() => setIsDictating(false)}
            onError={(msg) => setError(msg)}
          />
        ) : (
          <>
            {/* ChatGPT-style Multi-Option Attach (+) Menu */}
            <div ref={attachMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setAttachMenuOpen((prev) => !prev)}
                disabled={isStreaming}
                aria-label="Add photos, files, or tools"
                aria-expanded={attachMenuOpen}
                aria-haspopup="menu"
                className={`w-10 h-10 rounded-full inline-flex items-center justify-center transition-all duration-150 active:scale-95 disabled:opacity-40 ${
                  attachMenuOpen
                    ? 'bg-[#EFEFEF] dark:bg-[#3F3F3F] text-[#0D0D0D] dark:text-white'
                    : 'text-[#1A1A1A] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#3D3D3D]'
                }`}
              >
                <Plus
                  className={`w-[21px] h-[21px] stroke-[1.9] transition-transform duration-200 ${
                    attachMenuOpen ? 'rotate-45' : ''
                  }`}
                />
              </button>

              <AnimatePresence>
                {attachMenuOpen && (
                  <motion.div
                    key="attach-menu-popover"
                    role="menu"
                    aria-label="Attachment and tool options"
                    variants={popoverVariants}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    className="absolute bottom-full left-0 mb-2.5 w-60 rounded-2xl border border-[#E5E5E5] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] shadow-[0_12px_36px_rgba(0,0,0,0.14)] p-1.5 z-40 origin-bottom-left"
                  >
                    {fileUploadEnabled && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => triggerFilePicker('all')}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                        >
                          <Paperclip className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0" />
                          <span>Add photos &amp; files</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => triggerFilePicker('image')}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                        >
                          <ImageIcon className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0" />
                          <span>Upload image</span>
                        </button>
                        <div className="my-1.5 border-t border-[#EBEBEB] dark:border-[#383838]" />
                      </>
                    )}

                    {imageStudioEnabled && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          onNavigateSection?.('images');
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                      >
                        <Sparkles className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0" />
                        <span>Create image</span>
                      </button>
                    )}
                    {videoStudioEnabled && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          onNavigateSection?.('videos');
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                      >
                        <Clapperboard className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0" />
                        <span>Create video</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAttachMenuOpen(false);
                        onNavigateSection?.('writing');
                      }}
                      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                    >
                      <PenTool className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0" />
                      <span>AI Writing</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAttachMenuOpen(false);
                        onNavigateSection?.('coding');
                      }}
                      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                    >
                      <Code2 className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0" />
                      <span>AI Coding</span>
                    </button>
                    {fileUploadEnabled && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          onNavigateSection?.('file');
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                      >
                        <FileText className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0" />
                        <span>Analyze document</span>
                      </button>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <label htmlFor="chat-composer" className="sr-only">
              {modeMeta.placeholder}
            </label>
            <textarea
              ref={textareaRef}
              id="chat-composer"
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isStreaming}
              placeholder={modeMeta.placeholder}
              className={`flex-1 min-w-0 max-h-40 resize-none bg-transparent py-2 px-1 text-[16px] sm:text-[15px] leading-6 text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-[#8E8E93] dark:placeholder:text-[#9A9A9A] placeholder:whitespace-nowrap placeholder:overflow-hidden placeholder:text-ellipsis focus:outline-none ${
                !input ? 'h-10 overflow-hidden' : ''
              }`}
            />

            {/* ChatGPT-style Voice Dictation Mic Button (Auto-detects any spoken language) */}
            {voiceChatEnabled && (
              <button
                type="button"
                onClick={handleStartDictation}
                disabled={isStreaming}
                aria-label="Voice dictation"
                title="Dictate in any language"
                className="w-10 h-10 rounded-full shrink-0 inline-flex items-center justify-center text-[#1A1A1A] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#3D3D3D] active:scale-95 transition-all disabled:opacity-40"
              >
                <Mic className="w-[20px] h-[20px] stroke-[1.9]" />
              </button>
            )}

            {/* Rightmost Circular Primary Action: Stop / Send / Electric-Blue Live Voice */}
            {isStreaming ? (
              <button
                type="button"
                onClick={handleStop}
                aria-label="Stop generating"
                className="w-10 h-10 rounded-full shrink-0 inline-flex items-center justify-center bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] hover:opacity-85 active:scale-95 transition-all duration-150"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            ) : hasDraft ? (
              <button
                type="button"
                onClick={handleSend}
                aria-label="Send message"
                className="w-10 h-10 rounded-full shrink-0 inline-flex items-center justify-center bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-[0_2px_10px_rgba(37,99,235,0.3)] active:scale-95 transition-all duration-150"
              >
                <ArrowUp className="w-[19px] h-[19px] stroke-[2.3]" />
              </button>
            ) : voiceChatEnabled ? (
              <button
                type="button"
                onClick={handleOpenVoiceChat}
                aria-label="Start live voice chat"
                title="Live Voice (Auto language)"
                className="w-10 h-10 rounded-full shrink-0 inline-flex items-center justify-center bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-[0_2px_10px_rgba(37,99,235,0.32)] active:scale-95 transition-all duration-150"
              >
                <AudioLines className="w-[20px] h-[20px] stroke-[2.1]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSend}
                disabled
                aria-label="Send message"
                className="w-10 h-10 rounded-full shrink-0 inline-flex items-center justify-center bg-[#A3BCF7] dark:bg-[#2F4B85] text-white/95 transition-all duration-150 disabled:cursor-default"
              >
                <ArrowUp className="w-[19px] h-[19px] stroke-[2.3]" />
              </button>
            )}
          </>
        )}
      </div>

      <p className="mt-2 text-center text-[11.5px] sm:text-xs text-[#737373] dark:text-[#9A9A9A]">
        {isGuest ? (
          !guestChatEnabled ? (
            <span>
              Guest trial chats are currently paused ·{' '}
              <button
                type="button"
                onClick={() => onOpenAuth('login', 'Log in or sign up for free to start chatting.')}
                className="underline font-medium text-[#0D0D0D] dark:text-white"
              >
                Log in or sign up
              </button>
            </span>
          ) : guestQuota.remaining > 0 ? (
            <span className="tabular-nums">
              {guestQuota.remaining} of {guestQuota.limit} free guest chats remaining ·{' '}
              <button
                type="button"
                onClick={() => onOpenAuth('register')}
                className="underline hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
              >
                Sign up for free
              </button>
            </span>
          ) : (
            <span>
              You&apos;ve reached the {guestQuota.limit}-chat guest limit ·{' '}
              <button
                type="button"
                onClick={() => onOpenAuth('login', 'Log in or sign up for free to continue chatting.')}
                className="underline font-medium text-[#0D0D0D] dark:text-white"
              >
                Log in or sign up to continue
              </button>
            </span>
          )
        ) : (
          <span className="tabular-nums hidden sm:inline">
            {user.planName} · {user.creditsBalance.toLocaleString()} credits available
          </span>
        )}
      </p>
    </div>
  );

  return (
    <div className="flex flex-col h-full min-h-0 w-full max-w-full overflow-hidden bg-white dark:bg-[#212121]">
      {/* Clean Minimal Top Bar permanently pinned at the top of the locked app shell */}
      <header
        data-testid="chat-header"
        className={`shrink-0 z-20 min-h-[56px] sm:min-h-[60px] px-3 sm:px-5 flex items-center justify-between gap-1.5 sm:gap-2 bg-white/95 dark:bg-[#212121]/95 backdrop-blur-md transition-colors ${
          !isEmpty
            ? 'border-b border-[#EFEFEF] dark:border-[#2E2E2E]'
            : 'border-b border-transparent'
        }`}
      >
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
          {/* Mobile circular two-line menu button matching Screenshots 1 & 2 */}
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="lg:hidden w-10 h-10 rounded-full bg-white dark:bg-[#2B2B2B] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_1px_6px_rgba(0,0,0,0.08)] inline-flex items-center justify-center text-[#0D0D0D] dark:text-[#ECECEC] active:scale-95 transition-all shrink-0"
          >
            <svg
              className="w-[18px] h-[18px]"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <line x1="3.5" y1="7" x2="16.5" y2="7" />
              <line x1="3.5" y1="13" x2="11.5" y2="13" />
            </svg>
          </button>

          {/* Desktop re-open sidebar button when collapsed */}
          {!sidebarOpen && (
            <button
              type="button"
              onClick={onOpenSidebar}
              aria-label="Expand sidebar"
              className="hidden lg:inline-flex w-10 h-10 rounded-full text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-[#F4F4F4] dark:hover:bg-[#2F2F2F] items-center justify-center transition-colors shrink-0"
            >
              <PanelLeft className="w-5 h-5" />
            </button>
          )}

          {/* Custom Animated Model Selector Dropdown (NO native select popup on mobile!) */}
          <div className="min-w-0 flex-1 max-w-[162px] sm:max-w-[260px] md:max-w-[300px]">
            <ModelSelectorDropdown
              models={chatModels}
              selectedModelId={activeModel?.id || ''}
              onSelectModel={handleModelChange}
              isGuest={isGuest}
              variant="header"
              label="Select AI Model"
              emptyText={siteName}
            />
          </div>

          {/* Post-login Get Plus soft-blue pill (hidden for premium package users) */}
          {!isGuest && !isPremiumUser && (
            <button
              type="button"
              onClick={onOpenUpgrade}
              className="inline-flex items-center gap-1 h-9 px-2.5 sm:px-3.5 rounded-full bg-[#EBF3FF] hover:bg-[#DCEBFF] dark:bg-[#1E314F] dark:hover:bg-[#253C60] text-[#2563EB] dark:text-[#7AB3FF] text-[12.5px] sm:text-[13px] font-semibold transition-colors whitespace-nowrap shrink-0 active:scale-[0.98]"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>Get Plus</span>
            </button>
          )}
        </div>

        {/* Right Top Actions: Guest Log in / Logged-in New Chat & Save */}
        <div className="flex items-center gap-2 shrink-0">
          {isGuest ? (
            <>
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="h-10 px-5 rounded-full text-[14px] font-medium bg-[#0D0D0D] text-white hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] active:scale-[0.98] transition-all whitespace-nowrap"
              >
                Log in
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('register')}
                className="hidden sm:inline-flex h-10 px-4 items-center rounded-full text-[14px] font-medium border border-[#D9D9D9] dark:border-[#424242] bg-white dark:bg-transparent text-[#0D0D0D] dark:text-white hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F] transition-colors whitespace-nowrap"
              >
                Sign up for free
              </button>
            </>
          ) : (
            <>
              <span className="hidden md:inline text-xs font-mono tabular-nums text-[#6B6B6B] dark:text-[#A1A1AA] px-2">
                {user.creditsBalance.toLocaleString()} credits
              </span>
              {conversation && (
                <button
                  type="button"
                  onClick={() => onToggleSaveConversation(conversation)}
                  aria-label={
                    conversation.isSaved ? 'Remove from saved conversations' : 'Save conversation'
                  }
                  className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-full border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    conversation.isSaved
                      ? 'border-[#0D0D0D] dark:border-white text-[#0D0D0D] dark:text-white bg-[#F4F4F4] dark:bg-[#2F2F2F]'
                      : 'border-[#E5E5E5] dark:border-[#3A3A3A] text-[#5C5C5C] dark:text-[#D4D4D8] hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F]'
                  }`}
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{conversation.isSaved ? 'Saved' : 'Save'}</span>
                </button>
              )}
              {onNewChat && (
                <button
                  type="button"
                  onClick={onNewChat}
                  aria-label="New chat"
                  title="New chat"
                  className="w-10 h-10 rounded-full bg-white dark:bg-[#2B2B2B] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_1px_6px_rgba(0,0,0,0.08)] inline-flex items-center justify-center text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F7F7F7] dark:hover:bg-[#353535] active:scale-95 transition-all shrink-0"
                >
                  <SquarePen className="w-[18px] h-[18px] stroke-[1.9]" />
                </button>
              )}
            </>
          )}
        </div>
      </header>

      {/* Compact Mode-Specific Controls for Writing / Coding (single-row swipeable on mobile) */}
      {(mode === 'writing' || mode === 'coding') && (
        <div
          data-testid="mode-controls-bar"
          className="shrink-0 w-full max-w-full overflow-x-auto px-3 sm:px-5 py-2 border-y border-[#EFEFEF] dark:border-[#2E2E2E] bg-[#FAFAFA] dark:bg-[#1B1B1B] flex items-center justify-start sm:justify-center gap-2.5 sm:gap-4 text-xs"
        >
          {mode === 'writing' ? (
            <>
              <div className="flex items-center gap-1.5 shrink-0">
                <label htmlFor="writing-tone" className="text-[#6B6B6B] dark:text-[#A1A1AA] whitespace-nowrap">
                  Tone
                </label>
                <CustomSelectDropdown
                  id="writing-tone"
                  variant="compact"
                  ariaLabel="Writing tone"
                  value={writingTone}
                  onChange={setWritingTone}
                  options={[
                    { value: 'Executive & Clear', label: 'Executive & Clear' },
                    { value: 'Technical & Analytical', label: 'Technical & Analytical' },
                    { value: 'Persuasive & Concise', label: 'Persuasive & Concise' },
                    { value: 'Academic & Formal', label: 'Academic & Formal' },
                  ]}
                />
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <label htmlFor="writing-format" className="text-[#6B6B6B] dark:text-[#A1A1AA] whitespace-nowrap">
                  Format
                </label>
                <CustomSelectDropdown
                  id="writing-format"
                  variant="compact"
                  ariaLabel="Writing format"
                  value={writingFormat}
                  onChange={setWritingFormat}
                  options={[
                    { value: 'Article / Memo', label: 'Article / Memo' },
                    { value: 'Product Specification', label: 'Product Specification' },
                    { value: 'Email Sequence', label: 'Email Sequence' },
                    { value: 'Release Notes', label: 'Release Notes' },
                  ]}
                />
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <label htmlFor="writing-audience" className="text-[#6B6B6B] dark:text-[#A1A1AA] whitespace-nowrap">
                  Audience
                </label>
                <input
                  id="writing-audience"
                  type="text"
                  value={writingAudience}
                  onChange={(e) => setWritingAudience(e.target.value)}
                  className="w-32 sm:w-36 min-h-[32px] rounded-lg border border-[#E0E0E0] dark:border-[#383838] bg-white dark:bg-[#262626] px-2.5 py-1 text-[13px] sm:text-xs text-[#0D0D0D] dark:text-[#ECECEC]"
                />
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1.5 shrink-0">
                <label htmlFor="coding-lang" className="text-[#6B6B6B] dark:text-[#A1A1AA] whitespace-nowrap">
                  Language
                </label>
                <CustomSelectDropdown
                  id="coding-lang"
                  variant="compact"
                  ariaLabel="Coding language"
                  value={codingLanguage}
                  onChange={setCodingLanguage}
                  options={[
                    { value: 'TypeScript', label: 'TypeScript' },
                    { value: 'Python', label: 'Python' },
                    { value: 'Go', label: 'Go' },
                    { value: 'Rust', label: 'Rust' },
                    { value: 'SQL / PostgreSQL', label: 'SQL / PostgreSQL' },
                  ]}
                />
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <label htmlFor="coding-task" className="text-[#6B6B6B] dark:text-[#A1A1AA] whitespace-nowrap">
                  Task
                </label>
                <CustomSelectDropdown
                  id="coding-task"
                  variant="compact"
                  ariaLabel="Coding task"
                  value={codingTask}
                  onChange={setCodingTask}
                  options={[
                    { value: 'Build & Architect', label: 'Build & Architect' },
                    { value: 'Root-Cause Debug', label: 'Root-Cause Debug' },
                    { value: 'Refactor & Optimize', label: 'Refactor & Optimize' },
                    { value: 'Security Review', label: 'Security Review' },
                  ]}
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* Main Chat Canvas: Mobile thumb-zone bottom composer + Desktop balanced center canvas */}
      {isEmpty ? (
        <motion.div
          key={`empty-${mode}-${isGuest ? 'guest' : 'auth'}`}
          variants={pageRouteVariants}
          initial="initial"
          animate="animate"
          className="flex-1 min-h-0 min-w-0 w-full max-w-full overflow-y-auto overflow-x-hidden flex flex-col lg:items-center lg:justify-center px-3.5 sm:px-6 lg:pb-16"
        >
          {/* Upper Canvas: centered heading on mobile pre-login & all desktop modes */}
          <div className="flex-1 lg:flex-none flex flex-col items-center justify-center w-full max-w-3xl mx-auto">
            {activeProjectName && (
              <p className="mb-2 text-xs font-medium text-[#6B6B6B] dark:text-[#A1A1AA]">
                Project · {activeProjectName}
              </p>
            )}
            <h1
              className={`font-display text-[25px] sm:text-[32px] font-medium sm:font-semibold tracking-tight text-[#0D0D0D] dark:text-white text-center text-balance ${
                !isGuest && mode === 'chat' ? 'hidden lg:block lg:mb-7' : 'mb-4 lg:mb-7'
              }`}
            >
              {modeMeta.heading}
            </h1>

            {error && (
              <div
                role="alert"
                className="w-full mb-4 rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300"
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  aria-label="Dismiss error"
                  className="p-0.5 hover:opacity-75"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Mobile Post-Login Clean Unboxed Quick Actions docked above composer (Screenshot 2) */}
          {!isGuest && mode === 'chat' && (
            <div
              data-testid="mobile-quick-shortcuts"
              className="lg:hidden w-full max-w-3xl mx-auto mb-3.5 px-1.5 flex flex-col items-start gap-2.5"
            >
              {imageStudioEnabled && (
                <button
                  type="button"
                  onClick={() => onNavigateSection?.('images')}
                  className="w-fit max-w-full inline-flex items-center gap-3.5 px-2 py-1.5 rounded-xl text-[15px] leading-snug text-[#4B4B4B] dark:text-[#CFCFD4] hover:bg-[#F5F5F5] dark:hover:bg-[#2B2B2B] active:scale-[0.98] transition-all text-left"
                >
                  <ImageIcon className="w-[20px] h-[20px] text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0 stroke-[1.75]" />
                  <span>Create an image</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigateSection?.('writing')}
                className="w-fit max-w-full inline-flex items-center gap-3.5 px-2 py-1.5 rounded-xl text-[15px] leading-snug text-[#4B4B4B] dark:text-[#CFCFD4] hover:bg-[#F5F5F5] dark:hover:bg-[#2B2B2B] active:scale-[0.98] transition-all text-left"
              >
                <Pencil className="w-[19px] h-[19px] text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0 stroke-[1.75]" />
                <span>Write or edit</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateSection?.('coding')}
                className="w-fit max-w-full inline-flex items-center gap-3.5 px-2 py-1.5 rounded-xl text-[15px] leading-snug text-[#4B4B4B] dark:text-[#CFCFD4] hover:bg-[#F5F5F5] dark:hover:bg-[#2B2B2B] active:scale-[0.98] transition-all text-left"
              >
                <Code2 className="w-[19px] h-[19px] text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0 stroke-[1.75]" />
                <span>Help with code</span>
              </button>
            </div>
          )}

          {/* Bottom-pinned composer on mobile, centered composer on desktop */}
          <div className="zelora-safe-bottom shrink-0 w-full max-w-3xl mx-auto pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:pb-0">
            {composerElement}

            {/* Subtle Desktop Quick Starters */}
            <div className="hidden lg:flex mt-5 flex-wrap items-center justify-center gap-2 max-w-2xl mx-auto">
              {QUICK_STARTERS[mode].map((starter) => (
                <button
                  key={starter.label}
                  type="button"
                  onClick={() => {
                    setInput(starter.prompt);
                    textareaRef.current?.focus();
                  }}
                  className="px-3.5 py-1.5 rounded-full border border-[#E5E5E5] dark:border-[#383838] bg-white dark:bg-[#262626] text-xs font-medium text-[#404040] dark:text-[#D4D4D8] hover:border-[#BDBDBD] dark:hover:border-[#525252] hover:bg-[#F7F7F7] dark:hover:bg-[#303030] active:scale-[0.98] transition-all duration-150"
                >
                  {starter.label}
                </button>
              ))}
            </div>

            {mode === 'file' && (
              <div className="mt-3 flex justify-center">
                <button
                  type="button"
                  onClick={() => triggerFilePicker('all')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-[#E5E5E5] dark:border-[#3A3A3A] text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F] transition-colors"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Choose PDF, DOCX, text, or image files</span>
                </button>
              </div>
            )}
          </div>
        </motion.div>
      ) : (
        <>
          <div
            ref={scrollContainerRef}
            data-testid="chat-message-scroller"
            className="flex-1 min-h-0 min-w-0 w-full max-w-full overflow-y-auto overflow-x-hidden overscroll-contain [-webkit-overflow-scrolling:touch] px-3.5 sm:px-6 pt-3.5 pb-5"
          >
            <div className="w-full max-w-3xl min-w-0 mx-auto space-y-5 sm:space-y-6">
              {messages.map((msg, idx) => {
                const isUser = msg.role === 'user';
                const isLastAssistant = !isUser && idx === messages.length - 1;
                return (
                  <motion.article
                    key={msg.id}
                    variants={messageItemVariants}
                    initial="initial"
                    animate="animate"
                    className={
                      isUser
                        ? 'flex flex-col items-end min-w-0 max-w-full group'
                        : 'w-full min-w-0 max-w-full group'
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

                        {editingMessageId === msg.id ? (
                          <div className="w-full max-w-[85%] rounded-3xl border border-[#D9D9D9] dark:border-[#424242] bg-[#F9F9F9] dark:bg-[#2A2A2A] p-3.5 space-y-2.5">
                            <textarea
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              rows={3}
                              aria-label="Edit message content"
                              className="w-full bg-transparent text-[16px] sm:text-[15px] text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none resize-none"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingMessageId(null)}
                                className="px-3 py-1.5 rounded-full text-xs text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-[#EAEAEA] dark:hover:bg-[#383838]"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSaveEdit(msg)}
                                className="px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]"
                              >
                                Send
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="max-w-[88%] sm:max-w-[80%] min-w-0 rounded-3xl bg-[#EFF4FF] dark:bg-[#2F2F2F] px-4 sm:px-5 py-3 text-[15px] leading-relaxed text-[#0D0D0D] dark:text-[#ECECEC] whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                              {msg.content}
                            </div>
                            <div className="mt-1 flex items-center gap-1 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={() => handleCopyMessage(msg)}
                                aria-label="Copy message"
                                className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] transition-colors"
                              >
                                {copiedId === msg.id ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                              {!isGuest && !isStreaming && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMessageId(msg.id);
                                    setEditDraft(msg.content);
                                  }}
                                  aria-label="Edit message"
                                  className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] transition-colors"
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
                        <div className="w-full min-w-0 max-w-full text-[15px] leading-7 text-[#0D0D0D] dark:text-[#ECECEC]">
                          <MarkdownRenderer content={msg.content} />
                        </div>

                        <div className="mt-2 flex items-center gap-1 text-[#737373] dark:text-[#9A9A9A]">
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(msg)}
                            aria-label="Copy response"
                            className="p-1.5 rounded-lg hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] transition-colors"
                          >
                            {copiedId === msg.id ? (
                              <Check className="w-4 h-4 text-emerald-600" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>

                          {isLastAssistant && !isStreaming && (
                            <button
                              type="button"
                              onClick={handleRegenerate}
                              aria-label="Regenerate response"
                              className="p-1.5 rounded-lg hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] transition-colors"
                            >
                              <RefreshCw className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </motion.article>
                );
              })}

              {isStreaming && (
                <article className="w-full min-w-0 max-w-full">
                  {streamingText ? (
                    <div className="w-full min-w-0 max-w-full text-[15px] leading-7 text-[#0D0D0D] dark:text-[#ECECEC]">
                      <MarkdownRenderer content={streamingText} />
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-w-md py-2 animate-pulse">
                      <div className="h-3.5 rounded-full bg-[#ECECEC] dark:bg-[#323232] w-3/4" />
                      <div className="h-3.5 rounded-full bg-[#ECECEC] dark:bg-[#323232] w-1/2" />
                    </div>
                  )}
                </article>
              )}

              <div ref={scrollEndRef} />
            </div>
          </div>

          {error && (
            <div className="shrink-0 px-4 sm:px-6 pb-2">
              <div
                role="alert"
                className="max-w-3xl mx-auto rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300"
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!isGuest &&
                  !error.toLowerCase().includes('openrouter') &&
                  !error.toLowerCase().includes('api key') &&
                  (error.toLowerCase().includes('upgrade') ||
                    error.toLowerCase().includes('insufficient credits')) ? (
                    <button
                      type="button"
                      onClick={onOpenUpgrade}
                      className="underline font-medium whitespace-nowrap"
                    >
                      View Plans
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setError(null)}
                    aria-label="Dismiss error"
                    className="p-0.5 hover:opacity-75"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Bottom Floating Pill Composer permanently anchored above keyboard/safe-area */}
          <div
            data-testid="chat-composer-dock"
            className="zelora-safe-bottom relative shrink-0 w-full max-w-full px-3 sm:px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1.5 bg-white dark:bg-[#212121]"
          >
            <AnimatePresence>
              {showScrollToBottom && (
                <motion.button
                  key="scroll-to-bottom-btn"
                  type="button"
                  data-testid="scroll-to-bottom-btn"
                  aria-label="Scroll to latest message"
                  initial={{ opacity: 0, y: 10, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.9 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  onClick={() => {
                    const el = scrollContainerRef.current;
                    if (!el) return;
                    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
                  }}
                  className="absolute -top-11 left-1/2 -translate-x-1/2 z-20 w-9 h-9 rounded-full bg-white dark:bg-[#2E2E2E] border border-[#E5E5E5] dark:border-[#424242] shadow-[0_4px_14px_rgba(0,0,0,0.12)] inline-flex items-center justify-center text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F5F5F5] dark:hover:bg-[#383838] active:scale-95 transition-colors"
                >
                  <ArrowDown className="w-4 h-4 stroke-[2.2]" />
                </motion.button>
              )}
            </AnimatePresence>
            {composerElement}
          </div>
        </>
      )}

      {/* Full-Screen ChatGPT-Style Live Voice Listener */}
      <VoiceChatOverlay
        open={voiceChatOpen}
        modelName={activeModel?.displayName || siteName}
        siteName={siteName}
        isStreaming={isStreaming}
        streamingText={streamingText}
        latestReply={latestVoiceReply}
        onSendVoicePrompt={submitVoicePrompt}
        onStopStreaming={handleStop}
        onNewChat={onNewChat}
        onClose={handleCloseVoiceChat}
      />
    </div>
  );
}
