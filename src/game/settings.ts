export type Quality = "low" | "medium" | "high";

export interface GameSettings {
  sensitivity: number;
  fov: number;
  masterVolume: number;
  effectsVolume: number;
  musicVolume: number;
  quality: Quality;
  crosshairSize: number;
  showDebug: boolean;
  invertY: boolean;
  name: string;
}

export const DEFAULT_SETTINGS: GameSettings = {
  sensitivity: 1.0,
  fov: 90,
  masterVolume: 0.7,
  effectsVolume: 0.8,
  musicVolume: 0.35,
  quality: "high",
  crosshairSize: 1,
  showDebug: false,
  invertY: false,
  name: "",
};

const KEY = "riftline.settings.v1";

let cache: GameSettings = { ...DEFAULT_SETTINGS };
const listeners = new Set<(s: GameSettings) => void>();

export function loadSettings(): GameSettings {
  if (typeof window === "undefined") return cache;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) cache = { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<GameSettings>) };
  } catch {
    /* ignore corrupt storage */
  }
  return cache;
}

export function getSettings(): GameSettings {
  return cache;
}

export function setSettings(patch: Partial<GameSettings>) {
  cache = { ...cache, ...patch };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(cache));
    } catch {
      /* storage full / blocked */
    }
  }
  listeners.forEach((l) => l(cache));
}

export function subscribeSettings(fn: (s: GameSettings) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Persistent guest profile stats (local-only, no realtime writes). */
export interface Profile {
  name: string;
  gamesPlayed: number;
  kills: number;
  deaths: number;
  wins: number;
  losses: number;
}

const PROFILE_KEY = "riftline.profile.v1";

export function loadProfile(): Profile {
  const base: Profile = { name: "", gamesPlayed: 0, kills: 0, deaths: 0, wins: 0, losses: 0 };
  if (typeof window === "undefined") return base;
  try {
    const raw = window.localStorage.getItem(PROFILE_KEY);
    return raw ? { ...base, ...(JSON.parse(raw) as Partial<Profile>) } : base;
  } catch {
    return base;
  }
}

export function saveProfile(p: Profile) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

export function recordMatchResult(result: { kills: number; deaths: number; won: boolean }) {
  const p = loadProfile();
  p.gamesPlayed += 1;
  p.kills += result.kills;
  p.deaths += result.deaths;
  if (result.won) p.wins += 1;
  else p.losses += 1;
  saveProfile(p);
}
