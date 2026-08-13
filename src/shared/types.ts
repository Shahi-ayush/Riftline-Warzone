/**
 * Shared network + game types used by BOTH the browser client and the
 * authoritative Node game server. Keep this file dependency-free.
 */

export type GameMode = "tdm" | "ffa";
export type BotDifficulty = "easy" | "medium" | "hard";
export type TeamId = "A" | "B" | null;
export type WeaponId = "rifle" | "smg" | "shotgun" | "sniper" | "pistol";

export type MatchState =
  | "lobby"
  | "countdown"
  | "playing"
  | "match_end";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Player entry as broadcast in lobby / scoreboard (low frequency). */
export interface PlayerMeta {
  id: string;
  name: string;
  team: TeamId;
  isHost: boolean;
  ready: boolean;
  kills: number;
  deaths: number;
  score: number;
  ping: number;
  connected: boolean;
  isBot: boolean;
}

/** Per-tick authoritative snapshot entry (high frequency, compact). */
export interface PlayerSnapshot {
  i: string; // id
  p: [number, number, number]; // position (feet)
  y: number; // yaw
  t: number; // pitch
  h: number; // health
  w: WeaponId; // weapon
  f: number; // flags bitmask
  a: number; // anim speed 0..1 (horizontal speed normalized)
}

export const FLAG_DEAD = 1;
export const FLAG_CROUCH = 2;
export const FLAG_SPRINT = 4;
export const FLAG_ADS = 8;
export const FLAG_AIR = 16;
export const FLAG_INVINCIBLE = 32; // spawn invincibility active

export interface RoomSettings {
  mode: GameMode;
  map: string;
  killLimit: number;
  matchDurationSec: number;
  friendlyFire: boolean;
  minPlayers: number;
  maxPlayers: number;
  botDifficulty?: BotDifficulty;
}

export interface RoomState {
  code: string;
  hostId: string;
  settings: RoomSettings;
  matchState: MatchState;
  players: PlayerMeta[];
  scoreA: number;
  scoreB: number;
  timeLeftMs: number;
  countdownMs: number;
}

export interface KillFeedEntry {
  id: number;
  killer: string;
  victim: string;
  weapon: WeaponId;
  headshot: boolean;
  killerTeam: TeamId;
}

/** ---------- Client -> Server ---------- */

export interface InputCommand {
  seq: number;
  /** bitmask of KEY_* */
  k: number;
  yaw: number;
  pitch: number;
  /** delta time in ms for this command, clamped by server */
  dt: number;
}

export const KEY_FWD = 1;
export const KEY_BACK = 2;
export const KEY_LEFT = 4;
export const KEY_RIGHT = 8;
export const KEY_JUMP = 16;
export const KEY_SPRINT = 32;
export const KEY_CROUCH = 64;
export const KEY_ADS = 128;

export type ClientMessage =
  | { t: "hello"; name: string; sessionToken?: string }
  | { t: "create_room"; mode: GameMode; minPlayers?: number }
  | { t: "join_room"; code: string }
  | { t: "quick_play"; mode: GameMode }
  | { t: "leave_room" }
  | { t: "set_ready"; ready: boolean }
  | { t: "set_mode"; mode: GameMode }
  | { t: "start_match" }
  | { t: "input"; cmds: InputCommand[] }
  | { t: "shoot"; origin: [number, number, number]; dir: [number, number, number]; weapon: WeaponId; seq: number }
  | { t: "reload" }
  | { t: "switch"; weapon: WeaponId }
  | { t: "choose_loadout"; weapon: WeaponId }
  | { t: "respawn" }
  | { t: "ping"; ts: number };

/** ---------- Server -> Client ---------- */

export interface WeaponRuntimeState {
  weapon: WeaponId;
  mag: number;
  reserve: number;
  reloading: boolean;
  reloadEndsAt: number;
  switchingUntil: number;
}

export type ServerMessage =
  | { t: "welcome"; id: string; sessionToken: string; tickRate: number }
  | { t: "room"; room: RoomState }
  | { t: "room_left" }
  | { t: "error"; code: string; message: string }
  | { t: "match_start"; room: RoomState; spawn: [number, number, number]; yaw: number }
  | { t: "snapshot"; tick: number; ts: number; ack: number; players: PlayerSnapshot[] }
  | { t: "self"; health: number; pos: [number, number, number]; vel: [number, number, number]; onGround: boolean; ack: number; weapons: WeaponRuntimeState; alive: boolean; respawnInMs: number }
  | { t: "shot_fired"; id: string; origin: [number, number, number]; dir: [number, number, number]; weapon: WeaponId; hit: boolean }
  | { t: "hit_confirm"; damage: number; headshot: boolean; killed: boolean; victim: string }
  | { t: "damaged"; amount: number; health: number; from: string; dir: [number, number, number] }
  | { t: "kill"; entry: KillFeedEntry }
  | { t: "died"; killer: string; respawnInMs: number }
  | { t: "respawned"; pos: [number, number, number]; yaw: number; health: number; weapon: WeaponId }
  | { t: "scores"; scoreA: number; scoreB: number; players: PlayerMeta[]; timeLeftMs: number }
  | { t: "match_state"; state: MatchState; countdownMs: number; timeLeftMs: number }
  | { t: "match_end"; winner: "A" | "B" | "draw" | string; room: RoomState }
  | { t: "pong"; ts: number };
