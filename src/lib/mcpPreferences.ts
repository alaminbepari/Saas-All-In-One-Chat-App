/**
 * Persistent MCP connector selection helpers.
 * Ensures Web Search & Fetch ('mcp-builtin-web') is enabled by default in Auto mode
 * until the user explicitly changes their connector toggles.
 */

export const DEFAULT_AUTO_MCP_IDS = ['mcp-builtin-web'] as const;

export function getMcpSelectionStorageKey(userId: string): string {
  return `sostaai_mcp_selected_${userId}`;
}

function getMcpInitFlagKey(userId: string): string {
  return `sostaai_mcp_auto_init_v1_${userId}`;
}

export function loadUserMcpSelection(userId: string): string[] {
  if (typeof window === 'undefined') return [...DEFAULT_AUTO_MCP_IDS];
  const storageKey = getMcpSelectionStorageKey(userId);
  const initKey = getMcpInitFlagKey(userId);

  try {
    const raw = window.localStorage.getItem(storageKey);
    const hasInitialized = window.localStorage.getItem(initKey) === '1';

    if (raw === null) {
      const defaults = [...DEFAULT_AUTO_MCP_IDS];
      window.localStorage.setItem(storageKey, JSON.stringify(defaults));
      window.localStorage.setItem(initKey, '1');
      return defaults;
    }

    const parsed = JSON.parse(raw);
    const cleaned = Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string')
      : [];

    // Existing users who had an untouched empty array before Auto Web Search default was introduced
    if (!hasInitialized && cleaned.length === 0) {
      const defaults = [...DEFAULT_AUTO_MCP_IDS];
      window.localStorage.setItem(storageKey, JSON.stringify(defaults));
      window.localStorage.setItem(initKey, '1');
      return defaults;
    }

    if (!hasInitialized) {
      window.localStorage.setItem(initKey, '1');
    }

    return cleaned;
  } catch {
    return [...DEFAULT_AUTO_MCP_IDS];
  }
}

export function saveUserMcpSelection(
  userId: string,
  selectedIds: string[],
  broadcast = true
): void {
  if (typeof window === 'undefined') return;
  const storageKey = getMcpSelectionStorageKey(userId);
  const initKey = getMcpInitFlagKey(userId);
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(selectedIds));
    window.localStorage.setItem(initKey, '1');
  } catch {
    // Ignore storage quota errors
  }
  if (broadcast) {
    window.dispatchEvent(
      new CustomEvent('sostaai:mcp-updated', { detail: { selectedIds } })
    );
  }
}
