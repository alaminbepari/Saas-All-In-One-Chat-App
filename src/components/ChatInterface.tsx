import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { messageItemVariants, pageRouteVariants, popoverVariants } from '../lib/motionConfig';
import {
  AlertCircle,
  ArrowUp,
  AudioLines,
  Bookmark,
  Check,
  ChevronDown,
  Clapperboard,
  Code2,
  Copy,
  FileText,
  Image as ImageIcon,
  Mic,
  MicOff,
  PanelLeft,
  Paperclip,
  PenTool,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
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
import { MarkdownRenderer } from './MarkdownRenderer';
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

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

const MODE_HEADINGS: Record<WorkspaceMode, { heading: string; placeholder: string }> = {
  chat: {
    heading: 'What can I help with?',
    placeholder: 'Ask Zelora AI',
  },
  writing: {
    heading: 'What would you like to write?',
    placeholder: 'Describe what you want to draft or refine...',
  },
  coding: {
    heading: 'What are we building today?',
    placeholder: 'Ask a coding question or paste a snippet to debug...',
  },
  file: {
    heading: 'Upload a file to analyze',
    placeholder: 'Ask questions about your attached documents or images...',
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
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const voiceChatOpenRef = useRef(false);
  const voiceReplyCounterRef = useRef(0);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamingText]);

  // Auto-resize composer textarea cleanly up to 160px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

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

  // Clean up dictation recognition on unmount
  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore
      }
    };
  }, []);

  const notifyVoiceReply = (rawText: string) => {
    if (!voiceChatOpenRef.current) return;
    voiceReplyCounterRef.current += 1;
    setLatestVoiceReply({ id: voiceReplyCounterRef.current, text: rawText });
  };

  const stopRecognition = () => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    setIsDictating(false);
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

  const handleToggleDictation = () => {
    if (isDictating) {
      stopRecognition();
      return;
    }
    const SpeechRec = getSpeechRecognitionCtor();
    if (!SpeechRec) {
      setError('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    setError(null);
    stopRecognition();
    const recognition = new SpeechRec();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = navigator.language || 'en-US';
    const baseText = input.trim();

    recognition.onresult = (event) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
      }
      const next = baseText ? `${baseText} ${transcript.trim()}` : transcript.trim();
      setInput(next);
    };
    recognition.onerror = (ev) => {
      setIsDictating(false);
      recognitionRef.current = null;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        setError('Microphone permission was denied. Allow mic access in your browser to use voice input.');
      } else if (ev.error && ev.error !== 'no-speech' && ev.error !== 'aborted') {
        setError('Could not capture voice input. Please try again.');
      }
    };
    recognition.onend = () => {
      setIsDictating(false);
      recognitionRef.current = null;
    };

    try {
      recognitionRef.current = recognition;
      setIsDictating(true);
      recognition.start();
    } catch {
      setIsDictating(false);
      recognitionRef.current = null;
      setError('Unable to start microphone. Check your browser microphone permissions.');
    }
  };

  const handleOpenVoiceChat = () => {
    setAttachMenuOpen(false);
    stopRecognition();
    setError(null);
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

  const executeGuestStream = async (opts: { content: string; regenerate?: boolean }) => {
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
    const trimmed = spokenText.trim();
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
      void executeGuestStream({ content: trimmed });
      return;
    }
    void executeAuthenticatedStream({ content: trimmed });
  };

  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed && attachments.length === 0) return;
    if (isDictating) {
      stopRecognition();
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

      <div className="relative rounded-[28px] border border-[#E5E5E5] dark:border-[#3F3F3F] bg-white dark:bg-[#2F2F2F] shadow-[0_2px_12px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_12px_rgba(0,0,0,0.2)] hover:border-[#D4D4D4] dark:hover:border-[#4F4F4F] px-3 py-2 flex items-end gap-1.5 transition-all duration-200 focus-within:border-[#BDBDBD] dark:focus-within:border-[#606060] focus-within:shadow-[0_6px_24px_rgba(0,0,0,0.08)] dark:focus-within:shadow-[0_6px_24px_rgba(0,0,0,0.32)]">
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

        {/* ChatGPT-style Multi-Option Attach (+) Menu */}
        <div ref={attachMenuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setAttachMenuOpen((prev) => !prev)}
            disabled={isStreaming}
            aria-label="Add photos, files, or tools"
            aria-expanded={attachMenuOpen}
            aria-haspopup="menu"
            className={`w-9 h-9 rounded-full inline-flex items-center justify-center transition-all duration-150 active:scale-95 disabled:opacity-40 ${
              attachMenuOpen
                ? 'bg-[#EFEFEF] dark:bg-[#3F3F3F] text-[#0D0D0D] dark:text-white'
                : 'text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F2F2F2] dark:hover:bg-[#3D3D3D]'
            }`}
          >
            <Plus
              className={`w-5 h-5 stroke-[1.8] transition-transform duration-200 ${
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
          placeholder={isDictating ? 'Listening...' : modeMeta.placeholder}
          className="flex-1 max-h-40 resize-none bg-transparent py-2 px-1 text-[15px] leading-relaxed text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-[#8E8E93] dark:placeholder:text-[#9A9A9A] focus:outline-none"
        />

        {/* Voice Dictation Mic Button */}
        {voiceChatEnabled && (
          <button
            type="button"
            onClick={handleToggleDictation}
            disabled={isStreaming}
            aria-label={isDictating ? 'Stop voice dictation' : 'Voice dictation'}
            title={isDictating ? 'Stop listening' : 'Dictate message'}
            className={`w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center transition-colors disabled:opacity-40 ${
              isDictating
                ? 'bg-red-500/15 text-red-600 dark:text-red-400 animate-pulse'
                : 'text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F2F2F2] dark:hover:bg-[#3D3D3D]'
            }`}
          >
            {isDictating ? (
              <MicOff className="w-[18px] h-[18px]" />
            ) : (
              <Mic className="w-[18px] h-[18px]" />
            )}
          </button>
        )}

        {isStreaming ? (
          <button
            type="button"
            onClick={handleStop}
            aria-label="Stop generating"
            className="w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] hover:opacity-85 active:scale-95 transition-all duration-150"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
        ) : hasDraft || !voiceChatEnabled ? (
          <button
            type="button"
            onClick={handleSend}
            disabled={!hasDraft}
            aria-label="Send message"
            className="w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center bg-[#0D0D0D] text-white hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] active:scale-95 transition-all duration-150 disabled:opacity-35"
          >
            <ArrowUp className="w-4 h-4 stroke-[2.25]" />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleOpenVoiceChat}
            aria-label="Voice"
            title="Start Voice Chat"
            className="h-9 px-3.5 rounded-full shrink-0 inline-flex items-center justify-center gap-1.5 bg-[#0D0D0D] text-white hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] text-[13px] font-medium active:scale-95 transition-all duration-150"
          >
            <AudioLines className="w-4 h-4" />
            <span>Voice</span>
          </button>
        )}
      </div>

      <p className="mt-2.5 text-center text-xs text-[#737373] dark:text-[#9A9A9A]">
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
          <span className="tabular-nums">
            {user.planName} · {user.creditsBalance.toLocaleString()} credits available
          </span>
        )}
      </p>
    </div>
  );

  return (
    <div className="flex flex-col h-full min-h-0 bg-white dark:bg-[#212121]">
      {/* ChatGPT-style Clean Minimal Top Bar */}
      <header className="shrink-0 h-14 px-3 sm:px-4 flex items-center justify-between gap-3 bg-white dark:bg-[#212121]">
        <div className="flex items-center gap-1.5 min-w-0">
          {/* Mobile menu button */}
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="lg:hidden p-2 rounded-lg text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-[#F4F4F4] dark:hover:bg-[#2F2F2F] transition-colors"
          >
            <PanelLeft className="w-5 h-5" />
          </button>

          {/* Desktop re-open sidebar button when collapsed */}
          {!sidebarOpen && (
            <button
              type="button"
              onClick={onOpenSidebar}
              aria-label="Expand sidebar"
              className="hidden lg:inline-flex p-2 rounded-lg text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-[#F4F4F4] dark:hover:bg-[#2F2F2F] transition-colors"
            >
              <PanelLeft className="w-5 h-5" />
            </button>
          )}

          {/* Clean Borderless Model Selector */}
          <div className="relative inline-flex items-center">
            <label htmlFor="model-selector" className="sr-only">
              Select AI Model
            </label>
            <select
              id="model-selector"
              value={activeModel?.id || ''}
              onChange={(e) => handleModelChange(e.target.value)}
              className="appearance-none bg-transparent hover:bg-[#F4F4F4] dark:hover:bg-[#2F2F2F] rounded-xl pl-3 pr-8 py-1.5 text-[15px] font-semibold text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none cursor-pointer transition-colors max-w-[240px] sm:max-w-[300px] truncate"
            >
              {chatModels.map((m) => (
                <option key={m.id} value={m.id} className="bg-white dark:bg-[#212121] text-sm">
                  {m.displayName}
                  {!isGuest && m.accessibleOnCurrentPlan === false ? ' (Upgrade)' : ''}
                </option>
              ))}
            </select>
            <ChevronDown className="w-4 h-4 text-[#737373] dark:text-[#A1A1AA] absolute right-2.5 pointer-events-none" />
          </div>
        </div>

        {/* Right Top Actions: Guest Log in + Sign up pills OR Logged-in actions */}
        <div className="flex items-center gap-2 shrink-0">
          {isGuest ? (
            <>
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="px-4 py-1.5 rounded-full text-sm font-medium bg-[#0D0D0D] text-white hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] transition-colors whitespace-nowrap"
              >
                Log in
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('register')}
                className="hidden sm:inline-flex px-4 py-1.5 rounded-full text-sm font-medium border border-[#D9D9D9] dark:border-[#424242] bg-white dark:bg-transparent text-[#0D0D0D] dark:text-white hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F] transition-colors whitespace-nowrap"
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
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    conversation.isSaved
                      ? 'border-[#0D0D0D] dark:border-white text-[#0D0D0D] dark:text-white bg-[#F4F4F4] dark:bg-[#2F2F2F]'
                      : 'border-[#E5E5E5] dark:border-[#3A3A3A] text-[#5C5C5C] dark:text-[#D4D4D8] hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F]'
                  }`}
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span>{conversation.isSaved ? 'Saved' : 'Save'}</span>
                </button>
              )}
            </>
          )}
        </div>
      </header>

      {/* Subtle Mode-Specific Controls for Writing / Coding */}
      {(mode === 'writing' || mode === 'coding') && (
        <div className="shrink-0 px-5 py-2 border-y border-[#EFEFEF] dark:border-[#2E2E2E] bg-[#FAFAFA] dark:bg-[#1B1B1B] flex flex-wrap items-center justify-center gap-4 text-xs">
          {mode === 'writing' ? (
            <>
              <div className="flex items-center gap-2">
                <label htmlFor="writing-tone" className="text-[#6B6B6B] dark:text-[#A1A1AA]">
                  Tone
                </label>
                <select
                  id="writing-tone"
                  value={writingTone}
                  onChange={(e) => setWritingTone(e.target.value)}
                  className="rounded-lg border border-[#E0E0E0] dark:border-[#383838] bg-white dark:bg-[#262626] px-2.5 py-1 text-[#0D0D0D] dark:text-[#ECECEC]"
                >
                  <option>Executive &amp; Clear</option>
                  <option>Technical &amp; Analytical</option>
                  <option>Persuasive &amp; Concise</option>
                  <option>Academic &amp; Formal</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="writing-format" className="text-[#6B6B6B] dark:text-[#A1A1AA]">
                  Format
                </label>
                <select
                  id="writing-format"
                  value={writingFormat}
                  onChange={(e) => setWritingFormat(e.target.value)}
                  className="rounded-lg border border-[#E0E0E0] dark:border-[#383838] bg-white dark:bg-[#262626] px-2.5 py-1 text-[#0D0D0D] dark:text-[#ECECEC]"
                >
                  <option>Article / Memo</option>
                  <option>Product Specification</option>
                  <option>Email Sequence</option>
                  <option>Release Notes</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="writing-audience" className="text-[#6B6B6B] dark:text-[#A1A1AA]">
                  Audience
                </label>
                <input
                  id="writing-audience"
                  type="text"
                  value={writingAudience}
                  onChange={(e) => setWritingAudience(e.target.value)}
                  className="w-36 rounded-lg border border-[#E0E0E0] dark:border-[#383838] bg-white dark:bg-[#262626] px-2.5 py-1 text-[#0D0D0D] dark:text-[#ECECEC]"
                />
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <label htmlFor="coding-lang" className="text-[#6B6B6B] dark:text-[#A1A1AA]">
                  Language
                </label>
                <select
                  id="coding-lang"
                  value={codingLanguage}
                  onChange={(e) => setCodingLanguage(e.target.value)}
                  className="rounded-lg border border-[#E0E0E0] dark:border-[#383838] bg-white dark:bg-[#262626] px-2.5 py-1 text-[#0D0D0D] dark:text-[#ECECEC]"
                >
                  <option>TypeScript</option>
                  <option>Python</option>
                  <option>Go</option>
                  <option>Rust</option>
                  <option>SQL / PostgreSQL</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="coding-task" className="text-[#6B6B6B] dark:text-[#A1A1AA]">
                  Task
                </label>
                <select
                  id="coding-task"
                  value={codingTask}
                  onChange={(e) => setCodingTask(e.target.value)}
                  className="rounded-lg border border-[#E0E0E0] dark:border-[#383838] bg-white dark:bg-[#262626] px-2.5 py-1 text-[#0D0D0D] dark:text-[#ECECEC]"
                >
                  <option>Build &amp; Architect</option>
                  <option>Root-Cause Debug</option>
                  <option>Refactor &amp; Optimize</option>
                  <option>Security Review</option>
                </select>
              </div>
            </>
          )}
        </div>
      )}

      {/* Main Chat Canvas */}
      {isEmpty ? (
        <motion.div
          key={`empty-${mode}`}
          variants={pageRouteVariants}
          initial="initial"
          animate="animate"
          className="flex-1 flex flex-col items-center justify-center px-4 pb-16"
        >
          <div className="w-full max-w-3xl mx-auto flex flex-col items-center">
            {activeProjectName && (
              <p className="mb-2 text-xs font-medium text-[#6B6B6B] dark:text-[#A1A1AA]">
                Project · {activeProjectName}
              </p>
            )}
            <h1 className="font-display text-2xl sm:text-[32px] font-semibold tracking-tight text-[#0D0D0D] dark:text-white text-center text-balance mb-7">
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

            {composerElement}

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2 max-w-2xl">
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
              <button
                type="button"
                onClick={() => triggerFilePicker('all')}
                className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-full border border-[#E5E5E5] dark:border-[#3A3A3A] text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F] transition-colors"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Choose PDF, DOCX, text, or image files</span>
              </button>
            )}
          </div>
        </motion.div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 pt-4 pb-6">
            <div className="max-w-3xl mx-auto space-y-6">
              {messages.map((msg, idx) => {
                const isUser = msg.role === 'user';
                const isLastAssistant = !isUser && idx === messages.length - 1;
                return (
                  <motion.article
                    key={msg.id}
                    variants={messageItemVariants}
                    initial="initial"
                    animate="animate"
                    className={isUser ? 'flex flex-col items-end group' : 'w-full group'}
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
                              className="w-full bg-transparent text-[15px] text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none resize-none"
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
                            <div className="max-w-[80%] rounded-3xl bg-[#EFF4FF] dark:bg-[#2F2F2F] px-5 py-3 text-[15px] leading-relaxed text-[#0D0D0D] dark:text-[#ECECEC] whitespace-pre-wrap break-words">
                              {msg.content}
                            </div>
                            <div className="mt-1.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={() => handleCopyMessage(msg)}
                                aria-label="Copy message"
                                className="p-1.5 rounded-lg text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] transition-colors"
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
                                  className="p-1.5 rounded-lg text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] transition-colors"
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
                        <div className="text-[15px] leading-7 text-[#0D0D0D] dark:text-[#ECECEC]">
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
                <article className="w-full">
                  {streamingText ? (
                    <div className="text-[15px] leading-7 text-[#0D0D0D] dark:text-[#ECECEC]">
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

          {/* Bottom Floating Pill Composer */}
          <div className="shrink-0 px-4 sm:px-6 pb-4 pt-1 bg-white dark:bg-[#212121]">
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
        onClose={handleCloseVoiceChat}
      />
    </div>
  );
}
