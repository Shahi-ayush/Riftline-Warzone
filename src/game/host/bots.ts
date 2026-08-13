import { TICK_MS } from "@/shared/constants";
import { MAP_HALF } from "@/shared/map";
import { eyeHeight, raycastMap } from "@/shared/physics";
import {
  KEY_BACK,
  KEY_FWD,
  KEY_LEFT,
  KEY_RIGHT,
  type BotDifficulty,
} from "@/shared/types";
import { WEAPON_ORDER, fireIntervalMs } from "@/shared/weapons";

import { ServerPlayer, type GameRoom, type Transport } from "./room";

const TICK_S = TICK_MS / 1000;

interface BotProfile {
  reactionMs: [number, number];
  aimErrorDeg: number;
  aimTurnDegPerSec: number;
  strafeChangeMs: [number, number];
  preferredRange: number;
  aggression: number;
}

const PROFILES: Record<BotDifficulty, BotProfile> = {
  easy: {
    reactionMs: [500, 950],
    aimErrorDeg: 9,
    aimTurnDegPerSec: 90,
    strafeChangeMs: [900, 1600],
    preferredRange: 16,
    aggression: 0.25,
  },
  medium: {
    reactionMs: [260, 480],
    aimErrorDeg: 4.5,
    aimTurnDegPerSec: 180,
    strafeChangeMs: [550, 1000],
    preferredRange: 20,
    aggression: 0.5,
  },
  hard: {
    reactionMs: [90, 200],
    aimErrorDeg: 1.4,
    aimTurnDegPerSec: 340,
    strafeChangeMs: [280, 600],
    preferredRange: 24,
    aggression: 0.8,
  },
};

const BOT_NAMES = [
  "Viper",
  "Ghost",
  "Nomad",
  "Talon",
  "Ash",
  "Rook",
  "Cinder",
  "Wraith",
  "Fox",
  "Static",
  "Rex",
  "Halo",
  "Juno",
  "Blaze",
  "Onyx",
  "Echo",
];

let nameIdx = 0;
let botSeq = 0;

export interface BotState {
  targetId: string | null;
  reactionUntil: number;
  nextPerceptionAt: number;
  strafeDir: 1 | -1;
  nextStrafeSwitchAt: number;
  wander: [number, number] | null;
  nextWanderAt: number;
  nextSeq: number;
}

export function createBot(difficulty: BotDifficulty): ServerPlayer {
  const id = `bot_${Date.now().toString(36)}_${botSeq++}`;
  const transport: Transport = { send: () => {}, close: () => {} };
  const bot = new ServerPlayer(id, pickBotName(), id, transport);
  bot.isBot = true;
  bot.botDifficulty = difficulty;
  bot.ready = true;
  bot.weapon = WEAPON_ORDER[Math.floor(Math.random() * WEAPON_ORDER.length)]!;
  return bot;
}

export function createBotState(): BotState {
  return {
    targetId: null,
    reactionUntil: 0,
    nextPerceptionAt: 0,
    strafeDir: Math.random() < 0.5 ? 1 : -1,
    nextStrafeSwitchAt: 0,
    wander: null,
    nextWanderAt: 0,
    nextSeq: 1,
  };
}

export function stepBotAI(room: GameRoom, bot: ServerPlayer, state: BotState, now: number) {
  if (!bot.alive) return;

  const profile = PROFILES[bot.botDifficulty ?? "medium"];
  const eyeY = bot.phys.y + eyeHeight(bot.phys);

  if (now >= state.nextPerceptionAt) {
    state.nextPerceptionAt = now + 150;
    let candidate: ServerPlayer | null = null;
    let bestDist = Infinity;

    for (const other of room.players.values()) {
      if (other.id === bot.id || !other.alive) continue;
      if (room.settings.mode === "tdm" && other.team === bot.team) continue;

      const dx = other.phys.x - bot.phys.x;
      const dy = other.phys.y + eyeHeight(other.phys) - eyeY;
      const dz = other.phys.z - bot.phys.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 70) continue;

      const len = dist || 1;
      const blocked =
        raycastMap(bot.phys.x, eyeY, bot.phys.z, dx / len, dy / len, dz / len, dist) <
        dist - 0.4;
      if (blocked) continue;

      if (dist < bestDist) {
        bestDist = dist;
        candidate = other;
      }
    }

    if (candidate && candidate.id !== state.targetId) {
      state.targetId = candidate.id;
      state.reactionUntil = now + rand(profile.reactionMs[0], profile.reactionMs[1]);
    } else if (!candidate) {
      state.targetId = null;
    }
  }

  const target = state.targetId ? room.players.get(state.targetId) ?? null : null;
  let keys = 0;
  let pitch = bot.pitch;

  if (target?.alive) {
    const dx = target.phys.x - bot.phys.x;
    const dz = target.phys.z - bot.phys.z;
    const dist = Math.hypot(dx, dz);
    const desiredYaw = Math.atan2(bot.phys.x - target.phys.x, bot.phys.z - target.phys.z);
    const maxTurn = ((profile.aimTurnDegPerSec * Math.PI) / 180) * TICK_S;
    bot.yaw = stepAngle(bot.yaw, desiredYaw, maxTurn);

    const dy = target.phys.y + eyeHeight(target.phys) - eyeY;
    pitch = Math.max(-1.2, Math.min(1.2, -Math.atan2(dy, dist || 1)));

    if (dist > profile.preferredRange + 4) keys |= KEY_FWD;
    else if (dist < profile.preferredRange - 6 && Math.random() < 0.4) keys |= KEY_BACK;
    else if (Math.random() < profile.aggression * 0.02) keys |= KEY_FWD;

    if (now >= state.nextStrafeSwitchAt) {
      state.nextStrafeSwitchAt = now + rand(profile.strafeChangeMs[0], profile.strafeChangeMs[1]);
      state.strafeDir = Math.random() < 0.5 ? 1 : -1;
    }
    keys |= state.strafeDir === 1 ? KEY_RIGHT : KEY_LEFT;

    const angleErr = Math.abs(shortestAngleDiff(bot.yaw, desiredYaw));
    if (now >= state.reactionUntil && angleErr < 0.35) {
      tryBotShoot(room, bot, target, profile, now);
    }
  } else {
    if (!state.wander || now >= state.nextWanderAt || closeEnough(bot, state.wander)) {
      state.wander = randomWanderPoint();
      state.nextWanderAt = now + rand(2500, 5000);
    }
    const desiredYaw = Math.atan2(bot.phys.x - state.wander[0], bot.phys.z - state.wander[1]);
    const maxTurn = ((profile.aimTurnDegPerSec * Math.PI) / 180) * TICK_S;
    bot.yaw = stepAngle(bot.yaw, desiredYaw, maxTurn);
    keys |= KEY_FWD;
  }

  bot.pending.push({
    seq: state.nextSeq++,
    k: keys,
    yaw: bot.yaw,
    pitch,
    dt: TICK_MS,
  });
}

function pickBotName(): string {
  const n = BOT_NAMES[nameIdx % BOT_NAMES.length];
  nameIdx++;
  return `${n}_${Math.floor(Math.random() * 90 + 10)}`;
}

function rand(a: number, b: number) {
  return a + Math.random() * (b - a);
}

function shortestAngleDiff(a: number, b: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function stepAngle(current: number, target: number, maxDelta: number) {
  const diff = shortestAngleDiff(current, target);
  if (Math.abs(diff) <= maxDelta) return target;
  return current + Math.sign(diff) * maxDelta;
}

function randomWanderPoint(): [number, number] {
  const lim = MAP_HALF - 8;
  return [rand(-lim, lim), rand(-lim, lim)];
}

function closeEnough(bot: ServerPlayer, pt: [number, number]) {
  return Math.hypot(bot.phys.x - pt[0], bot.phys.z - pt[1]) < 3;
}

function tryBotShoot(
  room: GameRoom,
  bot: ServerPlayer,
  target: ServerPlayer,
  profile: BotProfile,
  now: number,
) {
  const weapon = bot.weapon;
  if (now - bot.lastShotAt < fireIntervalMs(weapon)) return;
  if (now < bot.switchingUntil || bot.reloadEndsAt > now) return;

  const ammo = bot.ammo[weapon];
  if (!ammo || ammo.mag <= 0) return;

  const eyeY = bot.phys.y + eyeHeight(bot.phys);
  let dx = target.phys.x - bot.phys.x;
  let dy = target.phys.y + eyeHeight(target.phys) - eyeY;
  let dz = target.phys.z - bot.phys.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  dx /= len;
  dy /= len;
  dz /= len;

  [dx, dy, dz] = jitterDirection(dx, dy, dz, (profile.aimErrorDeg * Math.PI) / 180);
  room.handleShoot(bot, [bot.phys.x, eyeY, bot.phys.z], [dx, dy, dz], weapon);
}

function jitterDirection(
  dx: number,
  dy: number,
  dz: number,
  maxAngle: number,
): [number, number, number] {
  if (maxAngle <= 0) return [dx, dy, dz];

  const upSeed: [number, number, number] = Math.abs(dy) > 0.92 ? [1, 0, 0] : [0, 1, 0];
  let rx = upSeed[1] * dz - upSeed[2] * dy;
  let ry = upSeed[2] * dx - upSeed[0] * dz;
  let rz = upSeed[0] * dy - upSeed[1] * dx;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  const ux = dy * rz - dz * ry;
  const uy = dz * rx - dx * rz;
  const uz = dx * ry - dy * rx;
  const radius = Math.sqrt(Math.random()) * maxAngle;
  const angle = Math.random() * Math.PI * 2;
  const sx = dx + (Math.cos(angle) * rx + Math.sin(angle) * ux) * radius;
  const sy = dy + (Math.cos(angle) * ry + Math.sin(angle) * uy) * radius;
  const sz = dz + (Math.cos(angle) * rz + Math.sin(angle) * uz) * radius;
  const len = Math.hypot(sx, sy, sz) || 1;

  return [sx / len, sy / len, sz / len];
}
