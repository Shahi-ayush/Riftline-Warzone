/** Lightweight external store for the React HUD. Updated at ~10Hz, never per frame. */
import type { GameMode, KillFeedEntry, MatchState, PlayerMeta, TeamId, WeaponId } from "@/shared/types";

export interface HudSnapshot {
  connected: boolean;
  matchState: MatchState;
  countdownMs: number;
  timeLeftMs: number;
  mode: GameMode;
  scoreA: number;
  scoreB: number;
  team: TeamId;
  health: number;
  alive: boolean;
  respawnMs: number;
  weapon: WeaponId;
  mag: number;
  reserve: number;
  reloading: boolean;
  switching: boolean;
  killFeed: KillFeedEntry[];
  players: PlayerMeta[];
  fps: number;
  ping: number;
  tick: number;
  damageFromDir: number | null;
  eliminatedBy: string | null;
  chosenWeaponPreview?: WeaponId | null;
  killStreakNotice: string | null;
}

export const initialHud: HudSnapshot = {
  connected: false,
  matchState: "lobby",
  countdownMs: 0,
  timeLeftMs: 0,
  mode: "tdm",
  scoreA: 0,
  scoreB: 0,
  team: null,
  health: 100,
  alive: false,
  respawnMs: 0,
  weapon: "rifle",
  mag: 30,
  reserve: 120,
  reloading: false,
  switching: false,
  killFeed: [],
  players: [],
  fps: 0,
  ping: 0,
  tick: 0,
  damageFromDir: null,
  eliminatedBy: null,
  chosenWeaponPreview: null,
  killStreakNotice: null,
};

let snapshot: HudSnapshot = initialHud;
const listeners = new Set<() => void>();
let dirty = false;
let flushTimer: number | null = null;

export function getHud(): HudSnapshot {
  return snapshot;
}

/** Merge a patch. Flushed to React at most every 100ms unless `immediate`. */
export function patchHud(patch: Partial<HudSnapshot>, immediate = false) {
  snapshot = { ...snapshot, ...patch };
  dirty = true;
  if (immediate) {
    flush();
    return;
  }
  if (flushTimer === null && typeof window !== "undefined") {
    flushTimer = window.setTimeout(() => {
      flushTimer = null;
      flush();
    }, 100);
  }
}

function flush() {
  if (!dirty) return;
  dirty = false;
  listeners.forEach((l) => l());
}

export function subscribeHud(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function resetHud(patch: Partial<HudSnapshot> = {}) {
  snapshot = { ...initialHud, ...patch };
  dirty = true;
  flush();
}
