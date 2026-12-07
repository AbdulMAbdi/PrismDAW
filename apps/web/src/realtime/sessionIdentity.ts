import { validateProducerName, type ValidateProducerNameResult } from "@prismdaw/shared";

export interface SessionIdentity {
  userId: string;
  displayName: string;
  hasConfirmedName: boolean;
}

const SESSION_STORAGE_KEY = "prismdaw.session";
export const LOCAL_PRODUCER_NAME_KEY = "prism.producerName";

export function getSavedProducerName(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_PRODUCER_NAME_KEY);
    if (!raw) return null;
    const result = validateProducerName(raw);
    return result.valid ? result.value : null;
  } catch {
    return null;
  }
}

function persistSavedProducerName(displayName: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_PRODUCER_NAME_KEY, displayName);
  } catch {
    // Ignore storage write errors in restricted browsing contexts
  }
}

function createFreshIdentity(): SessionIdentity {
  const userId = `usr-${crypto.randomUUID().slice(0, 8)}`;
  const savedName = getSavedProducerName();
  if (savedName) {
    return { userId, displayName: savedName, hasConfirmedName: true };
  }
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

export function saveProducerName(rawName: string): ValidateProducerNameResult {
  const result = validateProducerName(rawName);
  if (!result.valid) {
    return result;
  }

  const current = getOrCreateSessionIdentity();
  const next: SessionIdentity = {
    userId: current.userId,
    displayName: result.value,
    hasConfirmedName: true,
  };

  persistIdentity(next);
  persistSavedProducerName(result.value);
  return result;
}

export function updateSessionDisplayName(name: string): SessionIdentity {
  const current = getOrCreateSessionIdentity();
  const validated = validateProducerName(name);
  const next: SessionIdentity = {
    userId: current.userId,
    displayName: validated.valid ? validated.value : current.displayName,
    hasConfirmedName: current.hasConfirmedName,
  };

  persistIdentity(next);
  if (validated.valid) {
    persistSavedProducerName(validated.value);
  }
  return next;
}

export function confirmSessionIdentity(displayName: string): SessionIdentity {
  const current = getOrCreateSessionIdentity();
  const validated = validateProducerName(displayName);
  const next: SessionIdentity = {
    userId: current.userId,
    displayName: validated.valid ? validated.value : current.displayName,
    hasConfirmedName: true,
  };

  persistIdentity(next);
  if (validated.valid) {
    persistSavedProducerName(validated.value);
  }
  return next;
}
