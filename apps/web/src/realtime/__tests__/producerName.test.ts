import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PRODUCER_NAME_MAX_LENGTH,
  PRODUCER_NAME_MIN_LENGTH,
  validateProducerName,
} from "@prismdaw/shared";
import {
  getOrCreateSessionIdentity,
  getSavedProducerName,
  LOCAL_PRODUCER_NAME_KEY,
  saveProducerName,
} from "@/realtime/sessionIdentity";
import { useJamStore } from "@/store/useJamStore";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe("validateProducerName", () => {
  it("accepts valid handles with letters, numbers, spaces, hyphens, and underscores", () => {
    expect(validateProducerName("Nova_Beats-01")).toEqual({
      valid: true,
      value: "Nova_Beats-01",
    });
    expect(validateProducerName("DJ Prism")).toEqual({
      valid: true,
      value: "DJ Prism",
    });
    expect(validateProducerName("AB")).toEqual({
      valid: true,
      value: "AB",
    });
    expect(validateProducerName("a".repeat(PRODUCER_NAME_MAX_LENGTH))).toEqual({
      valid: true,
      value: "a".repeat(PRODUCER_NAME_MAX_LENGTH),
    });
  });

  it("trims leading/trailing whitespace and collapses multiple internal spaces", () => {
    expect(validateProducerName("   Lo-Fi    Kid   ")).toEqual({
      valid: true,
      value: "Lo-Fi Kid",
    });
  });

  it("rejects empty, whitespace-only, or too-short handles", () => {
    for (const bad of ["", "   ", "a", "  z  "]) {
      const result = validateProducerName(bad);
      expect(result.valid).toBe(false);
      if (!result.valid) {
        expect(result.error).toContain(String(PRODUCER_NAME_MIN_LENGTH));
      }
    }
  });

  it("rejects handles longer than 24 characters", () => {
    const result = validateProducerName("a".repeat(PRODUCER_NAME_MAX_LENGTH + 1));
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain(String(PRODUCER_NAME_MAX_LENGTH));
    }
  });

  it("rejects disallowed characters and non-string values", () => {
    for (const bad of ["dj@home", "beat!maker", "<script>", "prod/1", 12345, null]) {
      const result = validateProducerName(bad);
      expect(result.valid).toBe(false);
    }
  });
});

describe("sessionIdentity localStorage persistence & useJamStore.updateLocalDisplayName", () => {
  beforeEach(() => {
    const localStorage = createMemoryStorage();
    const sessionStorage = createMemoryStorage();
    vi.stubGlobal("window", { localStorage, sessionStorage });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("persists a validated producer name to localStorage and reuses it in new tabs", () => {
    const first = getOrCreateSessionIdentity();
    expect(first.displayName).toMatch(/^Producer-/);
    expect(first.hasConfirmedName).toBe(false);

    const saved = saveProducerName("  Synth   Wizard  ");
    expect(saved).toEqual({ valid: true, value: "Synth Wizard" });
    expect(window.localStorage.getItem(LOCAL_PRODUCER_NAME_KEY)).toBe("Synth Wizard");
    expect(getSavedProducerName()).toBe("Synth Wizard");

    // Simulate opening a brand-new tab (empty sessionStorage, intact localStorage)
    window.sessionStorage.clear();
    const nextTab = getOrCreateSessionIdentity();
    expect(nextTab.displayName).toBe("Synth Wizard");
    expect(nextTab.hasConfirmedName).toBe(true);
  });

  it("falls back to Producer-xxxx when localStorage contains an invalid handle", () => {
    window.localStorage.setItem(LOCAL_PRODUCER_NAME_KEY, "bad@name!");
    expect(getSavedProducerName()).toBeNull();

    const identity = getOrCreateSessionIdentity();
    expect(identity.displayName).toMatch(/^Producer-/);
    expect(identity.hasConfirmedName).toBe(false);
  });

  it("updates local user presence optimistically on valid name and blocks invalid names", () => {
    useJamStore.setState({
      localUserId: "usr-local",
      presence: [
        {
          userId: "usr-local",
          displayName: "Producer-1234",
          role: "HOST",
          color: "#22d3ee",
          activePatternId: "pat-1",
          isInVoice: false,
          isMuted: false,
          isSpeaking: false,
        },
        {
          userId: "usr-peer",
          displayName: "Peer One",
          role: "PERFORMER",
          color: "#a78bfa",
          activePatternId: "pat-1",
          isInVoice: false,
          isMuted: false,
          isSpeaking: false,
        },
      ],
    });

    const invalid = useJamStore.getState().updateLocalDisplayName("x");
    expect(invalid.valid).toBe(false);
    expect(useJamStore.getState().presence[0]?.displayName).toBe("Producer-1234");

    const valid = useJamStore.getState().updateLocalDisplayName("  Velvet   Keys ");
    expect(valid).toEqual({ valid: true, value: "Velvet Keys" });
    expect(useJamStore.getState().presence[0]?.displayName).toBe("Velvet Keys");
    expect(useJamStore.getState().presence[1]?.displayName).toBe("Peer One");
    expect(window.localStorage.getItem(LOCAL_PRODUCER_NAME_KEY)).toBe("Velvet Keys");
  });
});
