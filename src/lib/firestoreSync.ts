import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  ChatMessage,
  Conversation,
  ImageAspectRatio,
  ImageResolution,
  ProjectRecord,
  WorkspaceMode,
} from '../../shared/types';
import { db, handleFirestoreError, OperationType } from './firebase';

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const VALID_MODES = new Set<WorkspaceMode>(['chat', 'writing', 'coding', 'file']);
const VALID_RATIOS = new Set<ImageAspectRatio>([
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '3:4',
  '4:1',
  '1:4',
  '8:1',
  '1:8',
]);
const VALID_SIZES = new Set<ImageResolution>(['1K', '2K', '4K']);

function sanitizeId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  if (cleaned.length >= 1 && VALID_ID_REGEX.test(cleaned)) {
    return cleaned;
  }
  return `${fallbackPrefix}-${Date.now()}`;
}

function clampString(raw: string | null | undefined, maxLen: number, fallback = ''): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return fallback.slice(0, maxLen);
  return trimmed.slice(0, maxLen);
}

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.length > 0) {
    return val;
  }
  return new Date().toISOString();
}

export async function ensureFirestoreUserProfile(
  firebaseUser: FirebaseUser,
  options?: {
    defaultModelId?: string;
    theme?: 'light' | 'dark';
    creditsBalance?: number;
    planId?: string;
    planName?: string;
    billingCycle?: 'monthly' | 'yearly';
  }
): Promise<void> {
  if (!firebaseUser.uid || !firebaseUser.email || !firebaseUser.emailVerified) {
    return;
  }
  const uid = sanitizeId(firebaseUser.uid, 'usr');
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const displayName = clampString(
    firebaseUser.displayName || firebaseUser.email.split('@')[0],
    100,
    'Zelora User'
  );
  const email = clampString(firebaseUser.email.toLowerCase(), 254, 'user@zelora.ai');
  const photoURL = clampString(firebaseUser.photoURL, 1024, '');
  const defaultModelId = sanitizeId(options?.defaultModelId || 'mdl-gemini-hydrogen', 'mdl').slice(0, 100);
  const theme: 'light' | 'dark' = options?.theme === 'dark' ? 'dark' : 'light';
  const accountMeta: Record<string, unknown> = {};
  if (typeof options?.creditsBalance === 'number' && Number.isFinite(options.creditsBalance)) {
    accountMeta.creditsBalance = Math.max(0, Math.min(100000000, Math.round(options.creditsBalance)));
  }
  if (options?.planId) {
    accountMeta.planId = clampString(options.planId, 100, 'plan-free');
  }
  if (options?.planName) {
    accountMeta.planName = clampString(options.planName, 100, 'Free');
  }
  if (options?.billingCycle === 'monthly' || options?.billingCycle === 'yearly') {
    accountMeta.billingCycle = options.billingCycle;
  }

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        email,
        displayName,
        ...(photoURL ? { photoURL } : {}),
        defaultModelId,
        theme,
        ...accountMeta,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        email,
        displayName,
        ...(photoURL ? { photoURL } : {}),
        defaultModelId,
        theme,
        ...accountMeta,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function upsertFirestoreProject(
  uid: string,
  project: { id: string; name: string }
): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(project.id, 'proj');
  const path = `users/${safeUid}/projects/${safeId}`;
  const ref = doc(db, 'users', safeUid, 'projects', safeId);
  const name = clampString(project.name, 80, 'Untitled Project');

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: safeId,
        userId: safeUid,
        name,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreProject(uid: string, projectId: string): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(projectId, 'proj');
  const path = `users/${safeUid}/projects/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'projects', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeFirestoreProjects(
  uid: string,
  onProjects: (projects: ProjectRecord[]) => void
): Unsubscribe {
  const safeUid = sanitizeId(uid, 'usr');
  const path = `users/${safeUid}/projects`;
  const q = query(collection(db, 'users', safeUid, 'projects'), where('userId', '==', safeUid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ProjectRecord[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            userId: String(data.userId || safeUid),
            name: String(data.name || 'Untitled Project'),
            conversationCount: 0,
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onProjects(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function upsertFirestoreConversation(
  uid: string,
  conv: {
    id: string;
    projectId?: string | null;
    title: string;
    mode: WorkspaceMode;
    modelId: string;
    isSaved?: boolean;
    isPinned?: boolean;
  }
): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(conv.id, 'conv');
  const path = `users/${safeUid}/conversations/${safeId}`;
  const ref = doc(db, 'users', safeUid, 'conversations', safeId);

  const safeProjectId = conv.projectId ? sanitizeId(conv.projectId, 'proj') : '';
  const safeTitle = clampString(conv.title, 200, 'New Conversation');
  const safeMode: WorkspaceMode = VALID_MODES.has(conv.mode) ? conv.mode : 'chat';
  const safeModelId = sanitizeId(conv.modelId || 'mdl-gemini-hydrogen', 'mdl').slice(0, 100);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: safeId,
        userId: safeUid,
        projectId: safeProjectId,
        title: safeTitle,
        mode: safeMode,
        modelId: safeModelId,
        isSaved: Boolean(conv.isSaved),
        isPinned: Boolean(conv.isPinned),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        projectId: safeProjectId,
        title: safeTitle,
        modelId: safeModelId,
        isSaved: Boolean(conv.isSaved),
        isPinned: Boolean(conv.isPinned),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreConversation(
  uid: string,
  conversationId: string
): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(conversationId, 'conv');
  const path = `users/${safeUid}/conversations/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'conversations', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeFirestoreConversations(
  uid: string,
  onConversations: (conversations: Conversation[]) => void
): Unsubscribe {
  const safeUid = sanitizeId(uid, 'usr');
  const path = `users/${safeUid}/conversations`;
  const q = query(
    collection(db, 'users', safeUid, 'conversations'),
    where('userId', '==', safeUid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: Conversation[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            userId: String(data.userId || safeUid),
            projectId: data.projectId ? String(data.projectId) : null,
            title: String(data.title || 'New Conversation'),
            mode: (VALID_MODES.has(data.mode) ? data.mode : 'chat') as WorkspaceMode,
            modelId: String(data.modelId || 'mdl-gemini-hydrogen'),
            isSaved: Boolean(data.isSaved),
            isPinned: Boolean(data.isPinned),
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        })
        .sort((a, b) => {
          if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
          return b.updatedAt.localeCompare(a.updatedAt);
        });
      onConversations(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function saveFirestoreMessages(
  uid: string,
  conversation: Conversation,
  messages: ChatMessage[]
): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeConvId = sanitizeId(conversation.id, 'conv');

  await upsertFirestoreConversation(safeUid, conversation);

  for (const msg of messages) {
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    const safeMsgId = sanitizeId(msg.id, 'msg');
    const path = `users/${safeUid}/conversations/${safeConvId}/messages/${safeMsgId}`;
    const ref = doc(db, 'users', safeUid, 'conversations', safeConvId, 'messages', safeMsgId);
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) continue;
      await setDoc(ref, {
        id: safeMsgId,
        conversationId: safeConvId,
        userId: safeUid,
        role: msg.role,
        content: clampString(msg.content, 100000, ' '),
        modelId: clampString(msg.modelId, 100, ''),
        inputTokens: Math.max(0, Math.min(2000000, Number(msg.inputTokens) || 0)),
        outputTokens: Math.max(0, Math.min(2000000, Number(msg.outputTokens) || 0)),
        creditsCharged: Math.max(0, Math.min(1000000, Number(msg.creditsCharged) || 0)),
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }
}

export function subscribeFirestoreMessages(
  uid: string,
  conversationId: string,
  onMessages: (messages: ChatMessage[]) => void
): Unsubscribe {
  const safeUid = sanitizeId(uid, 'usr');
  const safeConvId = sanitizeId(conversationId, 'conv');
  const path = `users/${safeUid}/conversations/${safeConvId}/messages`;
  const q = query(
    collection(db, 'users', safeUid, 'conversations', safeConvId, 'messages'),
    where('userId', '==', safeUid),
    where('conversationId', '==', safeConvId)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ChatMessage[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            conversationId: safeConvId,
            role: (data.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
            content: String(data.content || ''),
            modelId: data.modelId ? String(data.modelId) : null,
            attachments: [],
            inputTokens: Number(data.inputTokens) || 0,
            outputTokens: Number(data.outputTokens) || 0,
            creditsCharged: Number(data.creditsCharged) || 0,
            createdAt: timestampToIso(data.createdAt),
          };
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      onMessages(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function saveFirestoreImageRecord(
  uid: string,
  record: {
    id: string;
    prompt: string;
    revisedPrompt?: string;
    modelId: string;
    aspectRatio: ImageAspectRatio;
    imageSize?: ImageResolution;
    creditsUsed: number;
  }
): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(record.id, 'img');
  const path = `users/${safeUid}/imageHistory/${safeId}`;
  const ref = doc(db, 'users', safeUid, 'imageHistory', safeId);

  try {
    await setDoc(ref, {
      id: safeId,
      userId: safeUid,
      prompt: clampString(record.prompt, 4000, 'Image prompt'),
      revisedPrompt: clampString(record.revisedPrompt, 4000, ''),
      modelId: sanitizeId(record.modelId, 'mdl').slice(0, 100),
      aspectRatio: VALID_RATIOS.has(record.aspectRatio) ? record.aspectRatio : '1:1',
      imageSize: record.imageSize && VALID_SIZES.has(record.imageSize) ? record.imageSize : '1K',
      creditsUsed: Math.max(0, Math.min(100000, Number(record.creditsUsed) || 0)),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveFirestoreUsageLog(
  uid: string,
  entry: {
    id: string;
    modelId: string;
    mode: 'chat' | 'writing' | 'coding' | 'file' | 'image' | 'video';
    inputTokens: number;
    outputTokens: number;
    creditsCharged: number;
  }
): Promise<void> {
  const safeUid = sanitizeId(uid, 'usr');
  const safeId = sanitizeId(entry.id, 'log');
  const path = `users/${safeUid}/usageLogs/${safeId}`;
  const ref = doc(db, 'users', safeUid, 'usageLogs', safeId);

  try {
    await setDoc(ref, {
      id: safeId,
      userId: safeUid,
      modelId: clampString(entry.modelId, 100, 'mdl-gemini-hydrogen'),
      mode: entry.mode,
      inputTokens: Math.max(0, Math.min(2000000, Number(entry.inputTokens) || 0)),
      outputTokens: Math.max(0, Math.min(2000000, Number(entry.outputTokens) || 0)),
      creditsCharged: Math.max(0, Math.min(1000000, Number(entry.creditsCharged) || 0)),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeAppSettings(
  onSettings: (branding: { siteName: string; tagline: string; supportEmail: string }) => void
): Unsubscribe {
  const ref = doc(db, 'appConfig', 'settings');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      if (typeof d.siteName === 'string' && d.siteName.trim()) {
        onSettings({
          siteName: d.siteName,
          tagline: typeof d.tagline === 'string' ? d.tagline : 'One Workspace. Multiple AI Models.',
          supportEmail: typeof d.supportEmail === 'string' ? d.supportEmail : 'support@zelora.ai',
        });
      }
    },
    () => {
      // Optional cloud branding override; local API catalog remains fallback
    }
  );
}

export async function saveFirestoreAppConfig(config: {
  siteName: string;
  tagline: string;
  supportEmail: string;
  allowRegistration?: boolean;
  defaultFreeCredits?: number;
  modelCount?: number;
  planCount?: number;
  updatedBy?: string;
}): Promise<void> {
  const path = 'appConfig/settings';
  const ref = doc(db, 'appConfig', 'settings');
  try {
    await setDoc(
      ref,
      {
        siteName: clampString(config.siteName, 80, 'Zelora AI'),
        tagline: clampString(config.tagline, 200, 'One Workspace. Multiple AI Models.'),
        supportEmail: clampString(config.supportEmail, 254, 'support@zelora.ai'),
        ...(typeof config.allowRegistration === 'boolean'
          ? { allowRegistration: config.allowRegistration }
          : {}),
        ...(typeof config.defaultFreeCredits === 'number'
          ? { defaultFreeCredits: Math.max(0, Math.min(1000000, config.defaultFreeCredits)) }
          : {}),
        ...(typeof config.modelCount === 'number'
          ? { modelCount: Math.max(0, Math.min(5000, config.modelCount)) }
          : {}),
        ...(typeof config.planCount === 'number'
          ? { planCount: Math.max(0, Math.min(100, config.planCount)) }
          : {}),
        ...(config.updatedBy ? { updatedBy: clampString(config.updatedBy, 254, '') } : {}),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
