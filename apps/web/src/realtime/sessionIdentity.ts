export interface SessionIdentity {
  userId: string;
  displayName: string;
  hasConfirmedName: boolean;
}

const SESSION_STORAGE_KEY = "prismdaw.session";

function createFreshIdentity(): SessionIdentity {
  const userId = `usr-${crypto.randomUUID().slice(0, 8)}`;
  const displayName = `Producer-${userId.slice(-4)}`;
  return { userId, displayName, hasConfirmedName: false };
}

function parseStoredIdentity(value: unknown): SessionIdentity | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.userId !== "string" ||
    candidate.userId.trim().length === 0 ||
    typeof candidate.displayName !== "string" ||
    candidate.displayName.trim().length === 0
  ) {
    return null;
  }

  return {
    userId: candidate.userId,
    displayName: candidate.displayName,
    hasConfirmedName:
      typeof candidate.hasConfirmedName === "boolean" ? candidate.hasConfirmedName : false,
  };
}

function persistIdentity(identity: SessionIdentity): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(identity));
  } catch {
    // Ignore storage write errors in restricted browsing contexts
  }
}

export function getOrCreateSessionIdentity(): SessionIdentity {
  if (typeof window === "undefined") {
    return { userId: "local-host", displayName: "Producer", hasConfirmedName: false };
  }

  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = parseStoredIdentity(JSON.parse(raw));
      if (parsed) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage read/parse errors and create a fresh per-tab identity
  }

  const fresh = createFreshIdentity();
  persistIdentity(fresh);
  return fresh;
}

export function updateSessionDisplayName(name: string): SessionIdentity {
  const current = getOrCreateSessionIdentity();
  const trimmed = name.trim();
  const next: SessionIdentity = {
    userId: current.userId,
    displayName: trimmed.length > 0 ? trimmed.slice(0, 32) : current.displayName,
    hasConfirmedName: current.hasConfirmedName,
  };

  persistIdentity(next);
  return next;
}

export function confirmSessionIdentity(displayName: string): SessionIdentity {
  const current = getOrCreateSessionIdentity();
  const trimmed = displayName.trim();
  const next: SessionIdentity = {
    userId: current.userId,
    displayName: trimmed.length > 0 ? trimmed.slice(0, 32) : current.displayName,
    hasConfirmedName: true,
  };

  persistIdentity(next);
  return next;
}
