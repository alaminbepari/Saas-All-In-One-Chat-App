import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BarChart3,
  Bookmark,
  Check,
  Clapperboard,
  Code2,
  CreditCard,
  FileText,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  Library,
  Lock,
  LogOut,
  Megaphone,
  Moon,
  PanelLeft,
  PenTool,
  Pencil,
  Pin,
  PinOff,
  Receipt,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  SquarePen,
  Sun,
  Trash2,
  User as UserIcon,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AIModelRecord,
  ChatMessage,
  Conversation,
  ProjectRecord,
  RuntimeConfigMap,
  SubscriptionPlanRecord,
  UserProfile,
  WorkspaceMode,
} from '../../shared/types';
import { GUEST_FREE_CHAT_LIMIT, isPremiumSubscription } from '../../shared/billingLogic';
import { api } from '../lib/api';
import {
  drawerSlideVariants,
  modalBackdropVariants,
  pageRouteVariants,
  popoverVariants,
} from '../lib/motionConfig';
import {
  deleteFirestoreConversation,
  deleteFirestoreProject,
  saveFirestoreMessages,
  saveFirestoreUsageLog,
  subscribeFirestoreConversations,
  subscribeFirestoreMessages,
  subscribeFirestoreProjects,
  upsertFirestoreConversation,
  upsertFirestoreProject,
} from '../lib/firestoreSync';
import { ChatInterface, type GuestQuotaState } from './ChatInterface';
import { ImageStudio } from './ImageStudio';
import { VideoStudio } from './VideoStudio';
import {
  SettingsProfileView,
  SubscriptionBillingView,
  UsageCreditsView,
} from './AccountViews';
import type { LegalDocType } from './LegalPageView';

type WorkspaceSection =
  | 'chat'
  | 'writing'
  | 'coding'
  | 'file'
  | 'images'
  | 'videos'
  | 'library'
  | 'explore'
  | 'usage'
  | 'subscription'
  | 'billing'
  | 'settings'
  | 'profile';

interface UserWorkspaceProps {
  user: UserProfile | null;
  firebaseUid?: string | null;
  siteName: string;
  theme: 'dark' | 'light';
  runtimeConfig?: RuntimeConfigMap;
  onToggleTheme: () => void;
  onUserUpdated: (user: UserProfile) => void;
  onLogout: () => void;
  onOpenAuth: (mode?: 'login' | 'register', reason?: string) => void;
  onOpenLegal?: (doc: LegalDocType) => void;
  onOpenAdminPortal?: () => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function UserWorkspace({
  user,
  firebaseUid = null,
  siteName,
  theme,
  runtimeConfig,
  onToggleTheme,
  onUserUpdated,
  onLogout,
  onOpenAuth,
  onOpenLegal,
  onOpenAdminPortal,
}: UserWorkspaceProps) {
  const isGuest = !user;
  const isAdmin = user?.role === 'admin';
  const isPremiumUser = isPremiumSubscription(user);
  const canUseImages = isAdmin || (runtimeConfig?.imageStudioEnabled ?? true);
  const canUseVideos = isAdmin || (runtimeConfig?.videoStudioEnabled ?? true);
  const canUseVoice = isAdmin || (runtimeConfig?.voiceChatEnabled ?? true);
  const canUseFiles = isAdmin || (runtimeConfig?.fileUploadEnabled ?? true);
  const canUseGuestChat = runtimeConfig?.guestChatEnabled ?? true;
  const [dismissedAnnouncement, setDismissedAnnouncement] = useState<string | null>(null);

  const [section, setSection] = useState<WorkspaceSection>('chat');
  const [models, setModels] = useState<AIModelRecord[]>([]);
  const [publicPlans, setPublicPlans] = useState<SubscriptionPlanRecord[]>([]);
  const [selectedModelId, setSelectedModelId] = useState(
    user?.defaultModelId || 'mdl-gemini-hydrogen'
  );
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'saved'>('all');

  const [guestQuota, setGuestQuota] = useState<GuestQuotaState>({
    used: 0,
    remaining: GUEST_FREE_CHAT_LIMIT,
    limit: GUEST_FREE_CHAT_LIMIT,
    allowed: true,
  });

  const userId = user?.id ?? null;
  const userDefaultModelId = user?.defaultModelId ?? 'mdl-gemini-hydrogen';

  const loadModelsAndCatalog = useCallback(async () => {
    try {
      const catalog = await api.getPublicCatalog();
      setPublicPlans(catalog.plans);
      if (userId) {
        const res = await api.getModels();
        setModels(res.models);
        setSelectedModelId((prev) =>
          res.models.length > 0 && !res.models.some((m) => m.id === prev) ? res.models[0].id : prev
        );
      } else {
        setModels(catalog.models);
        setSelectedModelId('mdl-gemini-hydrogen');
      }
    } catch {
      // ignore transient error
    }
  }, [userId]);

  const loadConversations = useCallback(
    async (q = '', projId: string | null = activeProjectId) => {
      if (!userId) {
        setConversations([]);
        return;
      }
      try {
        const res = await api.getConversations({
          q: q || undefined,
          projectId: projId || undefined,
        });
        setConversations(res.conversations);
      } catch {
        // ignore
      }
    },
    [userId, activeProjectId]
  );

  const loadProjects = useCallback(async () => {
    if (!userId) {
      setProjects([]);
      return;
    }
    try {
      const res = await api.getProjects();
      setProjects(res.projects);
    } catch {
      // ignore
    }
  }, [userId]);

  useEffect(() => {
    void loadModelsAndCatalog();
    void loadConversations();
    void loadProjects();
  }, [loadModelsAndCatalog, loadConversations, loadProjects]);

  // Real-time Firebase Firestore cloud sync for verified Google-authenticated users
  useEffect(() => {
    if (!firebaseUid || !userId) return;
    const unsubProjects = subscribeFirestoreProjects(firebaseUid, (cloudProjects) => {
      if (cloudProjects.length === 0) return;
      setProjects((prev) => {
        const merged = new Map<string, ProjectRecord>();
        for (const p of prev) merged.set(p.id, p);
        for (const cp of cloudProjects) {
          if (!merged.has(cp.id)) merged.set(cp.id, cp);
        }
        return Array.from(merged.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      });
    });

    const unsubConversations = subscribeFirestoreConversations(firebaseUid, (cloudConvs) => {
      if (cloudConvs.length === 0) return;
      setConversations((prev) => {
        const merged = new Map<string, Conversation>();
        for (const c of prev) merged.set(c.id, c);
        for (const cc of cloudConvs) {
          const existing = merged.get(cc.id);
          if (!existing || cc.updatedAt > existing.updatedAt) {
            merged.set(cc.id, existing ? { ...existing, ...cc } : cc);
          }
        }
        return Array.from(merged.values()).sort((a, b) => {
          if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
          return b.updatedAt.localeCompare(a.updatedAt);
        });
      });
    });

    return () => {
      unsubProjects();
      unsubConversations();
    };
  }, [firebaseUid, userId]);

  useEffect(() => {
    if (!userId) {
      setSection('chat');
      setActiveConversation(null);
      setActiveProjectId(null);
      setMessages([]);
      api
        .getGuestStatus()
        .then((quota) => setGuestQuota(quota))
        .catch(() => {});
    } else {
      setSelectedModelId(userDefaultModelId || 'mdl-gemini-hydrogen');
      // Clear ephemeral guest messages so authenticated chats start a fresh persisted conversation
      setMessages((prev) => (prev.some((m) => m.conversationId === 'guest') ? [] : prev));
    }
  }, [userId, userDefaultModelId]);

  // Redirect away from any studio section disabled via Admin kill-switches
  useEffect(() => {
    if (section === 'images' && !canUseImages) setSection('chat');
    else if (section === 'videos' && !canUseVideos) setSection('chat');
    else if (section === 'file' && !canUseFiles) setSection('chat');
  }, [section, canUseImages, canUseVideos, canUseFiles]);

  useEffect(() => {
    if (!user) return;
    const timer = setTimeout(() => {
      void loadConversations(searchQuery, activeProjectId);
    }, 160);
    return () => clearTimeout(timer);
  }, [searchQuery, activeProjectId, loadConversations, user]);

  // Global UX shortcuts: Escape closes menus/drawers, Cmd/Ctrl+K toggles search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAccountMenuOpen(false);
        setMobileMenuOpen(false);
        setCreatingProject(false);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (!isGuest) {
          e.preventDefault();
          setSidebarOpen(true);
          setSearchOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isGuest]);

  const openConversation = async (convId: string) => {
    if (!user) return;
    try {
      const res = await api.getConversation(convId);
      setActiveConversation(res.conversation);
      setMessages(res.messages);
      setSelectedModelId(res.conversation.modelId);
      setSection(res.conversation.mode as WorkspaceSection);
      setMobileMenuOpen(false);
    } catch {
      // Fallback to Firestore cloud conversation if synced from another session
      const cloudConv = conversations.find((c) => c.id === convId);
      if (firebaseUid && cloudConv) {
        setActiveConversation(cloudConv);
        setSelectedModelId(cloudConv.modelId);
        setSection(cloudConv.mode as WorkspaceSection);
        setMobileMenuOpen(false);
        const unsub = subscribeFirestoreMessages(firebaseUid, convId, (cloudMsgs) => {
          setMessages(cloudMsgs);
          unsub();
        });
      }
    }
  };

  const handleNewChat = (mode: WorkspaceMode = 'chat', keepProject = false) => {
    setActiveConversation(null);
    setMessages([]);
    if (!keepProject) {
      setActiveProjectId(null);
    }
    setSection(mode);
    setMobileMenuOpen(false);
  };

  const handleConversationSynced = async (conversationId: string, newCreditsBalance?: number) => {
    if (!user) return;
    if (typeof newCreditsBalance === 'number') {
      onUserUpdated({ ...user, creditsBalance: newCreditsBalance });
    }
    await loadConversations(searchQuery, activeProjectId);
    await loadProjects();
    try {
      const res = await api.getConversation(conversationId);
      setActiveConversation(res.conversation);
      setMessages(res.messages);
      if (firebaseUid) {
        void saveFirestoreMessages(firebaseUid, res.conversation, res.messages).catch(() => {});
        const lastAssistant = [...res.messages].reverse().find((m) => m.role === 'assistant');
        if (lastAssistant) {
          void saveFirestoreUsageLog(firebaseUid, {
            id: `log-${lastAssistant.id}`,
            modelId: lastAssistant.modelId || res.conversation.modelId,
            mode: res.conversation.mode,
            inputTokens: lastAssistant.inputTokens || 0,
            outputTokens: lastAssistant.outputTokens || 0,
            creditsCharged: lastAssistant.creditsCharged || 0,
          }).catch(() => {});
        }
      }
    } catch {
      // ignore
    }
  };

  const handleRenameSubmit = async (id: string) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed) return;
    try {
      const res = await api.updateConversation(id, { title: trimmed });
      await loadConversations(searchQuery, activeProjectId);
      if (activeConversation?.id === id) {
        setActiveConversation((prev) => (prev ? { ...prev, title: trimmed } : null));
      }
      if (firebaseUid && res.conversation) {
        void upsertFirestoreConversation(firebaseUid, res.conversation).catch(() => {});
      }
    } catch {
      // Handled globally if 401; ignore transient mutation error
    }
  };

  const handleToggleSave = async (conv: Conversation) => {
    try {
      const updated = await api.updateConversation(conv.id, { isSaved: !conv.isSaved });
      await loadConversations(searchQuery, activeProjectId);
      if (activeConversation?.id === conv.id) {
        setActiveConversation(updated.conversation);
      }
      if (firebaseUid && updated.conversation) {
        void upsertFirestoreConversation(firebaseUid, updated.conversation).catch(() => {});
      }
    } catch {
      // Handled globally if 401
    }
  };

  const handleTogglePin = async (conv: Conversation) => {
    try {
      const updated = await api.updateConversation(conv.id, { isPinned: !conv.isPinned });
      await loadConversations(searchQuery, activeProjectId);
      if (activeConversation?.id === conv.id) {
        setActiveConversation(updated.conversation);
      }
      if (firebaseUid && updated.conversation) {
        void upsertFirestoreConversation(firebaseUid, updated.conversation).catch(() => {});
      }
    } catch {
      // Handled globally if 401
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await api.deleteConversation(id);
      if (activeConversation?.id === id) {
        setActiveConversation(null);
        setMessages([]);
      }
      if (firebaseUid) {
        void deleteFirestoreConversation(firebaseUid, id).catch(() => {});
      }
      await loadConversations(searchQuery, activeProjectId);
      await loadProjects();
    } catch {
      // Handled globally if 401
    }
  };

  const handleCreateProject = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newProjectName.trim();
    if (!trimmed) return;
    if (!user) {
      onOpenAuth('login', 'Log in to create Projects and organize your chats.');
      return;
    }
    try {
      const res = await api.createProject({ name: trimmed });
      if (firebaseUid) {
        void upsertFirestoreProject(firebaseUid, res.project).catch(() => {});
      }
      setNewProjectName('');
      setCreatingProject(false);
      await loadProjects();
      setActiveProjectId(res.project.id);
      handleNewChat('chat', true);
    } catch {
      // ignore
    }
  };

  const handleDeleteProject = async (id: string) => {
    try {
      await api.deleteProject(id);
      if (firebaseUid) {
        void deleteFirestoreProject(firebaseUid, id).catch(() => {});
      }
      if (activeProjectId === id) {
        setActiveProjectId(null);
      }
      await loadProjects();
      await loadConversations(searchQuery, activeProjectId === id ? null : activeProjectId);
    } catch {
      // Handled globally if 401
    }
  };

  const handleSelectNav = (target: WorkspaceSection) => {
    if (isGuest && target !== 'chat') {
      const featureLabels: Partial<Record<WorkspaceSection, string>> = {
        images: 'Image Generation Studio',
        videos: 'Video Generation Studio',
        library: 'Conversation Library',
        writing: 'AI Writing mode',
        coding: 'AI Coding mode',
        file: 'File Assistant',
        explore: 'Explore Models & Studios',
        subscription: 'Plans & Pricing',
        settings: 'Settings',
        usage: 'Usage & Credits',
        billing: 'Billing History',
        profile: 'Profile',
      };
      const featureName = featureLabels[target] || 'this feature';
      const limitNum = runtimeConfig?.guestChatLimit ?? GUEST_FREE_CHAT_LIMIT;
      onOpenAuth(
        'login',
        canUseGuestChat
          ? `Log in or sign up for free to use ${featureName}. Guests can try up to ${limitNum} free chats without an account.`
          : `Log in or sign up for free to use ${featureName}.`
      );
      setMobileMenuOpen(false);
      return;
    }

    if (target === 'images' && !canUseImages) return;
    if (target === 'videos' && !canUseVideos) return;
    if (target === 'file' && !canUseFiles) return;

    if (target === 'chat' || target === 'writing' || target === 'coding' || target === 'file') {
      if (activeConversation && activeConversation.mode !== target) {
        setActiveConversation(null);
        setMessages([]);
      }
    }
    setSection(target);
    setAccountMenuOpen(false);
    setMobileMenuOpen(false);
  };

  const isChatMode =
    section === 'chat' || section === 'writing' || section === 'coding' || section === 'file';

  const pinnedConversations = conversations.filter((c) => c.isPinned);
  const recentConversations = conversations.filter((c) => !c.isPinned);
  const savedConversations = conversations.filter((c) => c.isSaved);
  const activeProject = projects.find((p) => p.id === activeProjectId) || null;

  const renderConversationRow = (conv: Conversation) => {
    const isSelected = activeConversation?.id === conv.id && isChatMode;
    return (
      <div
        key={conv.id}
        className={`group flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[14px] transition-colors ${
          isSelected
            ? 'bg-[#EFEFEF] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-white font-medium'
            : 'text-[#262626] dark:text-[#E5E5E5] hover:bg-[#EFEFEF] dark:hover:bg-[#262626]'
        }`}
      >
        {renamingId === conv.id ? (
          <input
            type="text"
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => void handleRenameSubmit(conv.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleRenameSubmit(conv.id);
              if (e.key === 'Escape') setRenamingId(null);
            }}
            aria-label="Rename conversation title"
            className="flex-1 min-w-0 bg-white dark:bg-[#171717] border border-[#0D0D0D] dark:border-white rounded px-1.5 py-0.5 text-xs"
          />
        ) : (
          <>
            <button
              type="button"
              onClick={() => void openConversation(conv.id)}
              className="flex-1 min-w-0 text-left truncate"
            >
              {conv.title}
            </button>
            <button
              type="button"
              onClick={() => void handleTogglePin(conv)}
              aria-label={conv.isPinned ? `Unpin ${conv.title}` : `Pin ${conv.title}`}
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white shrink-0"
            >
              {conv.isPinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setRenamingId(conv.id);
                setRenameDraft(conv.title);
              }}
              aria-label={`Rename ${conv.title}`}
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white shrink-0"
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteConversation(conv.id)}
              aria-label={`Delete ${conv.title}`}
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-[#737373] hover:text-red-500 shrink-0"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </>
        )}
      </div>
    );
  };

  const sidebarNavButton = (
    id: string,
    label: string,
    Icon: typeof SquarePen,
    onClick: () => void,
    active = false,
    locked = false
  ) => (
    <button
      key={id}
      type="button"
      onClick={onClick}
      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-[14px] transition-all duration-150 active:scale-[0.985] whitespace-nowrap ${
        active
          ? 'bg-[#EFEFEF] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-white font-medium shadow-[0_1px_2px_rgba(0,0,0,0.03)]'
          : locked
          ? 'text-[#6B6B6B] dark:text-[#8E8E93] hover:bg-[#EFEFEF] dark:hover:bg-[#262626]'
          : 'text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#EFEFEF] dark:hover:bg-[#262626]'
      }`}
    >
      <span className="flex items-center gap-3 min-w-0">
        <Icon
          className={`w-[18px] h-[18px] shrink-0 stroke-[1.75] ${
            locked
              ? 'text-[#8E8E93] dark:text-[#71717A]'
              : 'text-[#262626] dark:text-[#D4D4D8]'
          }`}
        />
        <span className="truncate">{label}</span>
      </span>
      {locked && <Lock className="w-3.5 h-3.5 shrink-0 text-[#A1A1AA] dark:text-[#71717A]" aria-hidden="true" />}
    </button>
  );

  const isFreshNewChatActive = section === 'chat' && !activeConversation && !activeProjectId;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#F9F9F9] dark:bg-[#171717] border-r border-[#EBEBEB] dark:border-[#262626] text-[#0D0D0D] dark:text-[#ECECEC]">
      {/* Top Sidebar Bar: Brand + Search Icon + Collapse Icon */}
      <div className="h-14 px-3.5 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => handleNewChat('chat')}
          className="font-display text-[18px] font-bold tracking-tight text-[#0D0D0D] dark:text-white truncate hover:opacity-80 transition-opacity"
        >
          {siteName}
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (isGuest) {
                onOpenAuth('login', 'Log in to search your saved conversations.');
                return;
              }
              setSearchOpen((prev) => !prev);
            }}
            aria-label="Search chats"
            className={`p-2 rounded-lg transition-colors ${
              searchOpen
                ? 'bg-[#EFEFEF] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-white'
                : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:bg-[#EFEFEF] dark:hover:bg-[#262626] hover:text-[#0D0D0D] dark:hover:text-white'
            }`}
          >
            <Search className="w-[18px] h-[18px]" />
          </button>

          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Collapse sidebar"
            className="hidden lg:inline-flex p-2 rounded-lg text-[#5C5C5C] dark:text-[#A1A1AA] hover:bg-[#EFEFEF] dark:hover:bg-[#262626] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
          >
            <PanelLeft className="w-[18px] h-[18px]" />
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden p-2 rounded-lg text-[#5C5C5C] dark:text-[#A1A1AA] hover:bg-[#EFEFEF] dark:hover:bg-[#262626]"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>
      </div>

      {/* Expandable Search Input */}
      {searchOpen && !isGuest && (
        <div className="px-3 pb-2 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#8E8E93] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="search-conversations" className="sr-only">
              Search Conversations
            </label>
            <input
              id="search-conversations"
              type="search"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search chats..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs bg-white dark:bg-[#212121] border border-[#E0E0E0] dark:border-[#343434] text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-[#8E8E93] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
            />
          </div>
        </div>
      )}

      {/* Scrollable Navigation + Pinned + Projects + Recents */}
      <div className="flex-1 overflow-y-auto px-2.5 pb-4">
        <nav aria-label="Workspace navigation" className="space-y-0.5 pt-1">
          {sidebarNavButton(
            'new-chat',
            'New chat',
            SquarePen,
            () => handleNewChat('chat'),
            isFreshNewChatActive,
            false
          )}
          {canUseImages &&
            sidebarNavButton(
              'images',
              'Images',
              ImageIcon,
              () => handleSelectNav('images'),
              section === 'images',
              isGuest
            )}
          {canUseVideos &&
            sidebarNavButton(
              'videos',
              'Videos',
              Clapperboard,
              () => handleSelectNav('videos'),
              section === 'videos',
              isGuest
            )}
          {sidebarNavButton(
            'library',
            'Library',
            Library,
            () => handleSelectNav('library'),
            section === 'library',
            isGuest
          )}
          {sidebarNavButton(
            'writing',
            'AI Writing',
            PenTool,
            () => handleSelectNav('writing'),
            section === 'writing',
            isGuest
          )}
          {sidebarNavButton(
            'coding',
            'AI Coding',
            Code2,
            () => handleSelectNav('coding'),
            section === 'coding',
            isGuest
          )}
          {canUseFiles &&
            sidebarNavButton(
              'file',
              'File Assistant',
              FileText,
              () => handleSelectNav('file'),
              section === 'file',
              isGuest
            )}
          {sidebarNavButton(
            'explore',
            'Explore',
            LayoutGrid,
            () => handleSelectNav('explore'),
            section === 'explore',
            isGuest
          )}
        </nav>

        {/* Pinned Section */}
        {!isGuest && pinnedConversations.length > 0 && (
          <div className="mt-5">
            <p className="px-2.5 pb-1.5 text-xs font-medium text-[#8E8E93]">Pinned</p>
            <div className="space-y-0.5">{pinnedConversations.map(renderConversationRow)}</div>
          </div>
        )}

        {/* Projects Section */}
        <div className="mt-5">
          <div className="px-2.5 pb-1.5 flex items-center justify-between">
            <span className="text-xs font-medium text-[#8E8E93]">Projects</span>
            <button
              type="button"
              onClick={() => {
                if (isGuest) {
                  onOpenAuth('login', 'Log in to create Projects and organize your conversations.');
                  return;
                }
                setCreatingProject((prev) => !prev);
              }}
              aria-label="New project"
              className="p-0.5 rounded text-[#8E8E93] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {creatingProject && !isGuest && (
            <form onSubmit={handleCreateProject} className="px-1.5 pb-2">
              <input
                type="text"
                autoFocus
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setCreatingProject(false);
                    setNewProjectName('');
                  }
                }}
                placeholder="Project name..."
                aria-label="New project name"
                className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-[#212121] border border-[#D4D4D8] dark:border-[#3A3A3A] text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
              />
            </form>
          )}

          {!isGuest && projects.length > 0 ? (
            <div className="space-y-0.5">
              {projects.map((proj) => {
                const isSelected = activeProjectId === proj.id;
                return (
                  <div
                    key={proj.id}
                    className={`group flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[14px] transition-colors ${
                      isSelected
                        ? 'bg-[#EFEFEF] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-white font-medium'
                        : 'text-[#262626] dark:text-[#E5E5E5] hover:bg-[#EFEFEF] dark:hover:bg-[#262626]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const nextId = isSelected ? null : proj.id;
                        setActiveProjectId(nextId);
                        if (nextId) {
                          setActiveConversation(null);
                          setMessages([]);
                          setSection('chat');
                        }
                        setMobileMenuOpen(false);
                      }}
                      className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
                    >
                      <Folder className="w-4 h-4 shrink-0 text-[#5C5C5C] dark:text-[#A1A1AA] stroke-[1.75]" />
                      <span className="truncate">{proj.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteProject(proj.id)}
                      aria-label={`Delete project ${proj.name}`}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-[#737373] hover:text-red-500 shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (isGuest) {
                  onOpenAuth('login', 'Log in to create Projects and organize your chats.');
                } else {
                  setCreatingProject(true);
                }
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13.5px] text-[#6B6B6B] dark:text-[#9A9A9A] hover:bg-[#EFEFEF] dark:hover:bg-[#262626] transition-colors"
            >
              <Folder className="w-4 h-4 shrink-0 stroke-[1.75]" />
              <span>New project</span>
            </button>
          )}
        </div>

        {/* Recents Section */}
        <div className="mt-5">
          <div className="px-2.5 pb-1.5 flex items-center justify-between">
            <span className="text-xs font-medium text-[#8E8E93]">
              {activeProject ? `Recents in ${activeProject.name}` : 'Recents'}
            </span>
            {activeProject && (
              <button
                type="button"
                onClick={() => setActiveProjectId(null)}
                className="text-[11px] text-[#6B6B6B] hover:text-[#0D0D0D] dark:hover:text-white"
              >
                All
              </button>
            )}
          </div>

          {!isGuest ? (
            recentConversations.length > 0 ? (
              <div className="space-y-0.5">{recentConversations.map(renderConversationRow)}</div>
            ) : (
              <p className="px-2.5 py-1 text-xs text-[#8E8E93]">No recent chats yet</p>
            )
          ) : (
            <p className="px-2.5 py-1 text-xs text-[#8E8E93] leading-relaxed">
              Log in to save conversations, pin threads, and manage projects.
            </p>
          )}
        </div>
      </div>

      {/* Bottom Sticky Sidebar Footer */}
      {isGuest ? (
        <div className="p-3.5 border-t border-[#EBEBEB] dark:border-[#262626] space-y-2.5 shrink-0">
          <div>
            <p className="text-[14px] font-semibold leading-snug text-[#0D0D0D] dark:text-white">
              Get responses tailored to you
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#6B6B6B] dark:text-[#A1A1AA]">
              Log in to save chats, organize projects, and generate images &amp; videos.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            className="w-full py-2 px-4 rounded-full bg-[#EFEFEF] hover:bg-[#E4E4E4] dark:bg-[#2A2A2A] dark:hover:bg-[#353535] text-sm font-medium text-[#0D0D0D] dark:text-white transition-colors"
          >
            Log in
          </button>
          <button
            type="button"
            onClick={() => handleSelectNav('subscription')}
            className="w-full py-2 px-4 rounded-full border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#212121] hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] text-xs font-medium text-[#0D0D0D] dark:text-white inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>See plans &amp; pricing</span>
          </button>
        </div>
      ) : (
        <div className="p-3 border-t border-[#EBEBEB] dark:border-[#262626] space-y-2.5 shrink-0 relative">
          {/* Upward Account Popover Menu */}
          <AnimatePresence>
            {accountMenuOpen && (
              <motion.div
                key="account-popover"
                variants={popoverVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className="absolute bottom-full left-2.5 right-2.5 mb-2 rounded-2xl border border-[#E5E5E5] dark:border-[#343434] bg-white dark:bg-[#262626] shadow-xl p-1.5 z-30 space-y-0.5 origin-bottom"
              >
                <button
                  type="button"
                  onClick={() => handleSelectNav('usage')}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                >
                  <BarChart3 className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA]" />
                  <span>Usage &amp; Credits ({user.creditsBalance.toLocaleString()} cr)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectNav('subscription')}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                >
                  <CreditCard className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA]" />
                  <span>My Subscription</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectNav('billing')}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                >
                  <Receipt className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA]" />
                  <span>Billing History</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectNav('settings')}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                >
                  <Settings className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA]" />
                  <span>Settings</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectNav('profile')}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                >
                  <UserIcon className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA]" />
                  <span>Profile</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleTheme();
                    setAccountMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                >
                  {theme === 'dark' ? (
                    <Sun className="w-4 h-4 text-[#A1A1AA]" />
                  ) : (
                    <Moon className="w-4 h-4 text-[#5C5C5C]" />
                  )}
                  <span>Switch to {theme === 'dark' ? 'Light' : 'Dark'} mode</span>
                </button>
                {user.role === 'admin' && onOpenAdminPortal && (
                  <>
                    <div className="my-1 border-t border-[#EBEBEB] dark:border-[#3A3A3A]" />
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setMobileMenuOpen(false);
                        onOpenAdminPortal();
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                    >
                      <ShieldCheck className="w-4 h-4 text-[#4F6BFF]" />
                      <span>Admin Console</span>
                    </button>
                  </>
                )}
                <div className="my-1 border-t border-[#EBEBEB] dark:border-[#3A3A3A]" />
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onLogout();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Log out</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Profile Row with Circular Teal Initials Avatar */}
          <button
            type="button"
            onClick={() => setAccountMenuOpen((prev) => !prev)}
            className="w-full flex items-center gap-2.5 px-1.5 py-1.5 rounded-xl hover:bg-[#EFEFEF] dark:hover:bg-[#262626] transition-colors text-left"
          >
            <div className="w-8 h-8 rounded-full bg-[#16A394] text-white text-xs font-semibold flex items-center justify-center shrink-0">
              {getInitials(user.name)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-semibold text-[#0D0D0D] dark:text-white truncate leading-tight">
                {user.name}
              </p>
              <p className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA] truncate leading-tight mt-0.5">
                {user.planName}
              </p>
            </div>
          </button>

          {/* Outlined Rounded-Full Bottom Action Pill (hidden for premium package users) */}
          {!isPremiumUser && (
            <button
              type="button"
              onClick={() => handleSelectNav('subscription')}
              className="w-full py-2 px-4 rounded-full border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#212121] hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] text-[13px] font-medium text-[#0D0D0D] dark:text-white inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4" />
              <span>Upgrade plan</span>
            </button>
          )}
        </div>
      )}
    </div>
  );

  // Clean header for secondary views (Images, Videos, Library, Explore, Plans, Settings)
  const secondaryHeader = (title: string) => (
    <div className="shrink-0 h-14 px-4 border-b border-[#EBEBEB] dark:border-[#2E2E2E] bg-white dark:bg-[#212121] flex items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 rounded-lg text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-[#F4F4F4] dark:hover:bg-[#2F2F2F]"
        >
          <PanelLeft className="w-5 h-5" />
        </button>
        {!sidebarOpen && (
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Expand sidebar"
            className="hidden lg:inline-flex p-2 rounded-lg text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-[#F4F4F4] dark:hover:bg-[#2F2F2F]"
          >
            <PanelLeft className="w-5 h-5" />
          </button>
        )}
        <span className="font-display text-[15px] font-semibold text-[#0D0D0D] dark:text-white">
          {title}
        </span>
      </div>
      {isGuest && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            className="px-4 py-1.5 rounded-full text-sm font-medium bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]"
          >
            Log in
          </button>
          <button
            type="button"
            onClick={() => onOpenAuth('register')}
            className="hidden sm:inline-flex px-4 py-1.5 rounded-full text-sm font-medium border border-[#D9D9D9] dark:border-[#424242] text-[#0D0D0D] dark:text-white"
          >
            Sign up for free
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="h-screen flex overflow-hidden bg-white dark:bg-[#212121] text-[#0D0D0D] dark:text-[#ECECEC]">
      {/* Collapsible Desktop Sidebar */}
      {sidebarOpen && (
        <aside className="hidden lg:block w-[260px] shrink-0 h-full">{sidebarContent}</aside>
      )}

      {/* Mobile Drawer with smooth 0.3s open & close */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.button
              key="mobile-drawer-backdrop"
              type="button"
              aria-label="Close menu backdrop"
              variants={modalBackdropVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute inset-0 bg-black/45 backdrop-blur-[1px]"
            />
            <motion.div
              key="mobile-drawer-panel"
              variants={drawerSlideVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className="relative z-10 w-[272px] max-w-[82vw] h-full shadow-2xl"
            >
              {sidebarContent}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area with smooth 0.3s open & close page transitions */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {isAdmin && runtimeConfig?.maintenanceMode && (
          <div className="shrink-0 px-4 py-2 bg-amber-500/15 border-b border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Wrench className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate font-medium">
                Maintenance mode is active — standard users see the maintenance screen.
              </span>
            </div>
            {onOpenAdminPortal && (
              <button
                type="button"
                onClick={onOpenAdminPortal}
                className="shrink-0 underline font-semibold hover:opacity-80"
              >
                Manage in Admin Console
              </button>
            )}
          </div>
        )}

        {runtimeConfig?.announcementEnabled &&
          runtimeConfig.announcementText.trim() &&
          dismissedAnnouncement !== runtimeConfig.announcementText && (
            <div
              role="status"
              className="shrink-0 px-4 py-2 bg-[#4F6BFF]/10 dark:bg-[#4F6BFF]/15 border-b border-[#4F6BFF]/20 text-[#1F2A56] dark:text-[#DCE4FF] text-xs flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Megaphone className="w-3.5 h-3.5 shrink-0 text-[#4F6BFF]" />
                <span className="truncate">{runtimeConfig.announcementText}</span>
              </div>
              <button
                type="button"
                onClick={() => setDismissedAnnouncement(runtimeConfig.announcementText)}
                aria-label="Dismiss announcement"
                className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

        <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <AnimatePresence mode="wait">
            <motion.div
              key={section}
              variants={pageRouteVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className="flex-1 min-h-0 flex flex-col"
            >
              {isChatMode && (
                <ChatInterface
                  user={user}
                  siteName={siteName}
                  mode={section}
                  models={models}
                  selectedModelId={selectedModelId}
                  onSelectModel={setSelectedModelId}
                  conversation={activeConversation}
                  messages={messages}
                  onMessagesChange={setMessages}
                  onConversationSynced={handleConversationSynced}
                  onToggleSaveConversation={handleToggleSave}
                  onOpenUpgrade={() => setSection('subscription')}
                  guestQuota={guestQuota}
                  onGuestQuotaChange={setGuestQuota}
                  onOpenAuth={onOpenAuth}
                  sidebarOpen={sidebarOpen}
                  onOpenSidebar={() => setSidebarOpen(true)}
                  onOpenMobileMenu={() => setMobileMenuOpen(true)}
                  activeProjectId={activeProjectId}
                  activeProjectName={activeProject?.name ?? null}
                  onNavigateSection={(target) => handleSelectNav(target)}
                  voiceChatEnabled={canUseVoice}
                  fileUploadEnabled={canUseFiles}
                  imageStudioEnabled={canUseImages}
                  videoStudioEnabled={canUseVideos}
                  guestChatEnabled={canUseGuestChat}
                />
              )}

          {section === 'images' && (
            <div className="flex-1 min-h-0 flex flex-col">
              {secondaryHeader('Images')}
              <div className="flex-1 min-h-0">
                <ImageStudio
                  user={user}
                  models={models}
                  onCreditsUpdated={(bal) =>
                    user && onUserUpdated({ ...user, creditsBalance: bal })
                  }
                  onOpenUpgrade={() => setSection('subscription')}
                  onOpenAuth={onOpenAuth}
                />
              </div>
            </div>
          )}

          {section === 'videos' && (
            <div className="flex-1 min-h-0 flex flex-col">
              {secondaryHeader('Videos')}
              <div className="flex-1 min-h-0">
                <VideoStudio
                  user={user}
                  models={models}
                  onCreditsUpdated={(bal) =>
                    user && onUserUpdated({ ...user, creditsBalance: bal })
                  }
                  onOpenUpgrade={() => setSection('subscription')}
                  onOpenAuth={onOpenAuth}
                />
              </div>
            </div>
          )}

          {section === 'library' && user && (
            <div className="flex-1 min-h-0 flex flex-col">
              {secondaryHeader('Library')}
              <div className="flex-1 overflow-y-auto px-6 py-8">
                <div className="max-w-4xl mx-auto">
                  <div className="pb-5 border-b border-[#EBEBEB] dark:border-[#2E2E2E] flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h1 className="font-display text-2xl font-bold text-[#0D0D0D] dark:text-white">
                        Conversation Library
                      </h1>
                      <p className="mt-1 text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
                        Browse, pin, bookmark, or resume past threads across all models.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex items-center p-1 rounded-full bg-[#F4F4F4] dark:bg-[#171717]">
                        <button
                          type="button"
                          onClick={() => setLibraryFilter('all')}
                          className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                            libraryFilter === 'all'
                              ? 'bg-white dark:bg-[#2F2F2F] text-[#0D0D0D] dark:text-white shadow-xs'
                              : 'text-[#6B6B6B] dark:text-[#A1A1AA]'
                          }`}
                        >
                          All ({conversations.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setLibraryFilter('saved')}
                          className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                            libraryFilter === 'saved'
                              ? 'bg-white dark:bg-[#2F2F2F] text-[#0D0D0D] dark:text-white shadow-xs'
                              : 'text-[#6B6B6B] dark:text-[#A1A1AA]'
                          }`}
                        >
                          Saved ({savedConversations.length})
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleNewChat('chat')}
                        className="px-4 py-2 rounded-full text-xs font-semibold text-white bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] whitespace-nowrap shrink-0"
                      >
                        New chat
                      </button>
                    </div>
                  </div>

                  <div className="mt-6 space-y-2.5">
                    {(libraryFilter === 'saved' ? savedConversations : conversations).length ===
                    0 ? (
                      <div className="rounded-3xl border border-[#EBEBEB] dark:border-[#303030] bg-[#FAFAFA] dark:bg-[#1A1A1A] p-10 text-center text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
                        {libraryFilter === 'saved'
                          ? 'No saved conversations yet. Click Save inside any chat thread to bookmark it here.'
                          : 'No conversations found.'}
                      </div>
                    ) : (
                      (libraryFilter === 'saved' ? savedConversations : conversations).map((c) => (
                        <div
                          key={c.id}
                          className="rounded-2xl border border-[#EBEBEB] dark:border-[#303030] bg-white dark:bg-[#1B1B1B] px-5 py-4 flex items-center justify-between gap-4"
                        >
                          <button
                            type="button"
                            onClick={() => void openConversation(c.id)}
                            className="text-left min-w-0 flex-1"
                          >
                            <p className="font-medium text-sm text-[#0D0D0D] dark:text-white truncate">
                              {c.title}
                            </p>
                            <p className="mt-1 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] font-mono tabular-nums">
                              {c.mode} · {c.messageCount ?? 0} messages · Updated{' '}
                              {new Date(c.updatedAt).toLocaleString()}
                            </p>
                          </button>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleTogglePin(c)}
                              aria-label={c.isPinned ? `Unpin ${c.title}` : `Pin ${c.title}`}
                              className={`p-2 rounded-lg border text-xs transition-colors ${
                                c.isPinned
                                  ? 'border-[#0D0D0D] dark:border-white text-[#0D0D0D] dark:text-white'
                                  : 'border-[#E5E5E5] dark:border-[#383838] text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white'
                              }`}
                            >
                              <Pin className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleSave(c)}
                              aria-label={c.isSaved ? `Unsave ${c.title}` : `Save ${c.title}`}
                              className={`p-2 rounded-lg border text-xs transition-colors ${
                                c.isSaved
                                  ? 'border-[#0D0D0D] dark:border-white text-[#0D0D0D] dark:text-white'
                                  : 'border-[#E5E5E5] dark:border-[#383838] text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white'
                              }`}
                            >
                              <Bookmark className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteConversation(c.id)}
                              aria-label={`Delete ${c.title}`}
                              className="p-2 rounded-lg border border-[#E5E5E5] dark:border-[#383838] text-[#737373] hover:text-red-500 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {section === 'explore' && (
            <div className="flex-1 min-h-0 flex flex-col">
              {secondaryHeader('Explore Models & Studios')}
              <div className="flex-1 overflow-y-auto px-6 py-8">
                <div className="max-w-5xl mx-auto space-y-8">
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                      <h1 className="font-display text-2xl font-bold tracking-tight text-[#0D0D0D] dark:text-white">
                        Explore {siteName} Models &amp; Studios
                      </h1>
                      <p className="mt-1 text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
                        Jump directly into chat, image synthesis, video rendering, or switch frontier AI models.
                      </p>
                    </div>
                    {!isPremiumUser && (
                      <button
                        type="button"
                        onClick={() => setSection('subscription')}
                        className="px-4 py-2 rounded-full border border-[#DCDCDC] dark:border-[#3A3A3A] text-xs font-medium hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A]"
                      >
                        View Plans &amp; Pricing
                      </button>
                    )}
                  </div>

                  {/* Quick Studio Launchers */}
                  {(canUseImages || canUseVideos) && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {canUseImages && (
                        <button
                          type="button"
                          onClick={() => setSection('images')}
                          className="zelora-interactive-card text-left rounded-3xl border border-[#E5E5E5] dark:border-[#323232] bg-[#FAFAFA] dark:bg-[#1B1B1B] hover:border-[#0D0D0D] dark:hover:border-white hover:shadow-md p-6"
                        >
                          <ImageIcon className="w-6 h-6 text-[#0D0D0D] dark:text-white" />
                          <h2 className="mt-3 font-display text-lg font-semibold text-[#0D0D0D] dark:text-white">
                            Image Generation Studio
                          </h2>
                          <p className="mt-1 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] leading-relaxed">
                            Generate illustrations, editorial shots, and product visuals across 5 aspect ratios.
                          </p>
                        </button>
                      )}

                      {canUseVideos && (
                        <button
                          type="button"
                          onClick={() => setSection('videos')}
                          className="zelora-interactive-card text-left rounded-3xl border border-[#E5E5E5] dark:border-[#323232] bg-[#FAFAFA] dark:bg-[#1B1B1B] hover:border-[#0D0D0D] dark:hover:border-white hover:shadow-md p-6"
                        >
                          <Clapperboard className="w-6 h-6 text-[#0D0D0D] dark:text-white" />
                          <h2 className="mt-3 font-display text-lg font-semibold text-[#0D0D0D] dark:text-white">
                            Video Generation Studio
                          </h2>
                          <p className="mt-1 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] leading-relaxed">
                            Render text-to-video scenes, animate reference images, and extend generated clips up to 15s.
                          </p>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Model Directory */}
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white mb-4">
                      Available AI Models ({models.length})
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {models.map((m) => (
                        <div
                          key={m.id}
                          className="zelora-interactive-card rounded-2xl border border-[#E5E5E5] dark:border-[#323232] bg-white dark:bg-[#1B1B1B] hover:border-[#CFCFCF] dark:hover:border-[#4A4A4A] hover:shadow-sm p-5 flex flex-col justify-between gap-4"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-[#6B6B6B] dark:text-[#A1A1AA]">
                                {m.providerName}
                              </span>
                              <span className="text-xs font-mono tabular-nums text-[#5C5C5C] dark:text-[#A1A1AA]">
                                {m.creditCostBase} cr
                              </span>
                            </div>
                            <h3 className="mt-1.5 font-display text-base font-semibold text-[#0D0D0D] dark:text-white">
                              {m.displayName}
                            </h3>
                            <p className="mt-1.5 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] leading-relaxed">
                              {m.description}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (m.capabilities.includes('video')) {
                                setSection('videos');
                              } else if (m.capabilities.includes('image')) {
                                setSection('images');
                              } else {
                                setSelectedModelId(m.id);
                                handleNewChat('chat');
                              }
                            }}
                            className="w-full py-2 px-3 rounded-full border border-[#DCDCDC] dark:border-[#3A3A3A] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] transition-colors"
                          >
                            {m.capabilities.includes('video')
                              ? 'Open Video Studio'
                              : m.capabilities.includes('image')
                              ? 'Open Image Studio'
                              : 'Start chat'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {section === 'usage' && user && (
            <div className="flex-1 min-h-0 flex flex-col">
              {secondaryHeader('Usage & Credits')}
              <div className="flex-1 min-h-0">
                <UsageCreditsView user={user} />
              </div>
            </div>
          )}

          {(section === 'subscription' || section === 'billing') &&
            (user ? (
              <div className="flex-1 min-h-0 flex flex-col">
                {secondaryHeader(section === 'billing' ? 'Billing History' : 'Plans & Subscription')}
                <div className="flex-1 min-h-0">
                  <SubscriptionBillingView
                    mode={section}
                    user={user}
                    onUserUpdated={onUserUpdated}
                  />
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col">
                {secondaryHeader('Plans & Pricing')}
                <div className="flex-1 overflow-y-auto px-6 py-10">
                  <div className="max-w-5xl mx-auto">
                    <div className="text-center max-w-xl mx-auto mb-10">
                      <h1 className="font-display text-3xl font-bold tracking-tight text-[#0D0D0D] dark:text-white">
                        Simple plans for every AI workflow
                      </h1>
                      <p className="mt-2 text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
                        Access Google Gemini 4 models, Image Studio, and Video Studio from one unified workspace.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
                      {publicPlans.map((plan) => (
                        <div
                          key={plan.id}
                          className={`rounded-3xl border p-6 flex flex-col justify-between ${
                            plan.slug === 'pro'
                              ? 'border-[#0D0D0D] dark:border-white bg-[#FAFAFA] dark:bg-[#1A1A1A]'
                              : 'border-[#E5E5E5] dark:border-[#323232] bg-white dark:bg-[#212121]'
                          }`}
                        >
                          <div>
                            <h2 className="font-display text-lg font-bold text-[#0D0D0D] dark:text-white">
                              {plan.name}
                            </h2>
                            <p className="mt-1 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                              {plan.targetAudience}
                            </p>
                            <div className="mt-5 flex items-baseline gap-1">
                              <span className="font-display text-3xl font-bold tabular-nums text-[#0D0D0D] dark:text-white">
                                ${plan.monthlyPriceUsd}
                              </span>
                              <span className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">/mo</span>
                            </div>
                            <p className="mt-1 text-xs font-mono tabular-nums text-[#5C5C5C] dark:text-[#B4B4B4]">
                              {plan.monthlyCredits.toLocaleString()} credits / month
                            </p>
                            <ul className="mt-5 space-y-2.5 text-xs text-[#3D3D3D] dark:text-[#D4D4D8]">
                              {plan.features.map((feat, i) => (
                                <li key={i} className="flex items-start gap-2">
                                  <Check className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#0D0D0D] dark:text-white" />
                                  <span>{feat}</span>
                                </li>
                              ))}
                            </ul>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              onOpenAuth(
                                'register',
                                `Create a free account to get started with the ${plan.name} plan.`
                              )
                            }
                            className={`mt-6 w-full py-2.5 px-4 rounded-full text-xs font-semibold transition-colors ${
                              plan.slug === 'pro'
                                ? 'bg-[#0D0D0D] text-white hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D]'
                                : 'border border-[#D9D9D9] dark:border-[#424242] text-[#0D0D0D] dark:text-white hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F]'
                            }`}
                          >
                            {plan.monthlyPriceUsd === 0 ? 'Start for free' : `Choose ${plan.name}`}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ))}

          {(section === 'settings' || section === 'profile') &&
            (user ? (
              <div className="flex-1 min-h-0 flex flex-col">
                {secondaryHeader(section === 'profile' ? 'Profile' : 'Settings')}
                <div className="flex-1 min-h-0">
                  <SettingsProfileView
                    tab={section}
                    user={user}
                    models={models}
                    theme={theme}
                    onToggleTheme={onToggleTheme}
                    onUserUpdated={onUserUpdated}
                    onAccountDeleted={onLogout}
                    onOpenLegal={onOpenLegal}
                  />
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col">
                {secondaryHeader('Settings')}
                <div className="flex-1 overflow-y-auto px-6 py-10">
                  <div className="max-w-xl mx-auto space-y-6">
                    <div>
                      <h1 className="font-display text-2xl font-bold text-[#0D0D0D] dark:text-white">
                        Workspace Settings
                      </h1>
                      <p className="mt-1 text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
                        Customize your appearance or log in to manage your account and preferences.
                      </p>
                    </div>

                    <div className="rounded-2xl border border-[#EBEBEB] dark:border-[#323232] p-5 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                          Appearance
                        </p>
                        <p className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                          Current theme: {theme === 'dark' ? 'Dark' : 'Light'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={onToggleTheme}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-[#D9D9D9] dark:border-[#424242] text-xs font-medium hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F] transition-colors"
                      >
                        {theme === 'dark' ? (
                          <>
                            <Sun className="w-4 h-4" />
                            <span>Switch to Light</span>
                          </>
                        ) : (
                          <>
                            <Moon className="w-4 h-4" />
                            <span>Switch to Dark</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="rounded-2xl border border-[#EBEBEB] dark:border-[#323232] p-5 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                          Guest Trial Allowance
                        </p>
                        <p className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA] tabular-nums">
                          {guestQuota.remaining} of {guestQuota.limit} free guest chats remaining.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenAuth('register')}
                        className="px-4 py-2 rounded-full text-xs font-semibold bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]"
                      >
                        Sign up for free
                      </button>
                    </div>

                    {onOpenLegal && (
                      <div className="rounded-2xl border border-[#EBEBEB] dark:border-[#323232] p-5 flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs font-medium text-[#6B6B6B] dark:text-[#A1A1AA]">
                          Policies &amp; Legal
                        </p>
                        <div className="flex items-center gap-4 text-xs font-medium">
                          <button
                            type="button"
                            onClick={() => onOpenLegal('privacy')}
                            className="text-[#0D0D0D] dark:text-white hover:underline"
                          >
                            Privacy Policy
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenLegal('terms')}
                            className="text-[#0D0D0D] dark:text-white hover:underline"
                          >
                            Terms of Service
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenLegal('refund')}
                            className="text-[#0D0D0D] dark:text-white hover:underline"
                          >
                            Refund Policy
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
