import {
  COUNTDOWN_MS,
  DEFAULT_KILL_LIMIT,
  DEFAULT_MATCH_MS,
  FIRE_RATE_TOLERANCE_MS,
  HEALTH_REGEN_DELAY_MS,
  HEALTH_REGEN_PER_SEC,
  MAX_CMDS_PER_PACKET,
  MAX_CMD_DT_MS,
  MAX_HEALTH,
  MAX_ORIGIN_DEVIATION,
  MAX_PLAYERS,
  MAX_TEAM_SIZE,
  RESPAWN_MS,
  SPAWN_INVINCIBILITY_MS,
  TICK_MS,
  TICK_RATE,
} from "@/shared/constants";
import { MAP_NAME, SPAWN_POINTS } from "@/shared/map";
import {
  createPhysicsState,
  eyeHeight,
  rayPlayer,
  raycastMap,
  stepPlayer,
  type PhysicsState,
  highestTopUnder,
  resolveSpawnPosition,
} from "@/shared/physics";
import { SPAWN_ZONES } from "@/shared/map";
import {
  DEFAULT_WEAPON,
  WEAPONS,
  WEAPON_ORDER,
  fireIntervalMs,
} from "@/shared/weapons";
import {
  type BotDifficulty,
  FLAG_ADS,
  FLAG_AIR,
  FLAG_CROUCH,
  FLAG_DEAD,
  FLAG_INVINCIBLE,
  FLAG_SPRINT,
  KEY_ADS,
  KEY_CROUCH,
  KEY_FWD,
  KEY_SPRINT,
  type ClientMessage,
  type GameMode,
  type InputCommand,
  type MatchState,
  type PlayerMeta,
  type PlayerSnapshot,
  type RoomSettings,
  type RoomState,
  type ServerMessage,
  type TeamId,
  type WeaponId,
} from "@/shared/types";

import { createBot, createBotState, stepBotAI, type BotState } from "./bots";

export interface Transport {
  send(msg: ServerMessage): void;
  close(): void;
}

interface AmmoState {
  mag: number;
  reserve: number;
}

export class ServerPlayer {
  id: string;
  name: string;
  transport: Transport | null;
  sessionToken: string;
  team: TeamId = null;
  isHost = false;
  isBot = false;
  botDifficulty: BotDifficulty | null = null;
  ready = false;
  kills = 0;
  deaths = 0;
  score = 0;
  ping = 0;
  connected = true;
  disconnectedAt = 0;

  phys: PhysicsState = createPhysicsState([0, 0, 0]);
  yaw = 0;
  pitch = 0;
  keys = 0;
  lastAck = 0;
  pending: InputCommand[] = [];

  health = MAX_HEALTH;
  alive = false;
  respawnAt = 0;
  weapon: WeaponId = DEFAULT_WEAPON;
  ammo: Record<WeaponId, AmmoState>;
  reloadEndsAt = 0;
  switchingUntil = 0;
  lastShotAt = 0;
  shotStrikes = 0;
  lastDamagedBy: string | null = null;
  lastDamageAt = 0; // timestamp of last damage taken (for health regen delay)
  lastDeathAt = 0;
  invincibleUntil = 0; // timestamp (ms) until spawn invincibility expires

  constructor(id: string, name: string, sessionToken: string, transport: Transport) {
    this.id = id;
    this.name = name;
    this.sessionToken = sessionToken;
    this.transport = transport;
    this.ammo = ServerPlayer.freshAmmo();
  }

  static freshAmmo(): Record<WeaponId, AmmoState> {
    const out = {} as Record<WeaponId, AmmoState>;
    for (const id of WEAPON_ORDER) {
      out[id] = { mag: WEAPONS[id].magSize, reserve: WEAPONS[id].reserveAmmo };
    }
    return out;
  }

  send(msg: ServerMessage) {
    this.transport?.send(msg);
  }

  meta(): PlayerMeta {
    return {
      id: this.id,
      name: this.name,
      team: this.team,
      isHost: this.isHost,
      ready: this.ready,
      kills: this.kills,
      deaths: this.deaths,
      score: this.score,
      ping: this.ping,
      connected: this.connected,
      isBot: this.isBot,
    };
  }
}

let killFeedId = 1;

export class GameRoom {
  code: string;
  hostId = "";
  settings: RoomSettings;
  matchState: MatchState = "lobby";
  players = new Map<string, ServerPlayer>();
  botIds = new Set<string>();
  botStates = new Map<string, BotState>();
  aiDifficulty: BotDifficulty | null = null;
  scoreA = 0;
  scoreB = 0;
  timeLeftMs = DEFAULT_MATCH_MS;
  countdownMs = 0;
  emptySince = 0;
  tick = 0;
  private lastTickAt = Date.now();

  constructor(code: string, mode: GameMode, minPlayers: number) {
    this.code = code;
    this.settings = {
      mode,
      map: MAP_NAME,
      killLimit: DEFAULT_KILL_LIMIT,
      matchDurationSec: DEFAULT_MATCH_MS / 1000,
      friendlyFire: false,
      minPlayers,
      maxPlayers: MAX_PLAYERS,
    };
  }

  /* ---------------- room lifecycle ---------------- */

  get isFull() {
    return this.players.size >= this.settings.maxPlayers;
  }

  addPlayer(p: ServerPlayer) {
    if (this.players.size === 0) {
      this.hostId = p.id;
      p.isHost = true;
    }
    this.players.set(p.id, p);
    this.emptySince = 0;
    if (this.settings.mode === "tdm") this.balanceTeams();
    else p.team = null;
    if (this.matchState === "playing" || this.matchState === "countdown") {
      this.spawnPlayer(p);
    }
    this.broadcastRoom();
  }

  removePlayer(id: string) {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    if (this.hostId === id) {
      const next = this.players.values().next().value as ServerPlayer | undefined;
      if (next) {
        this.hostId = next.id;
        next.isHost = true;
      }
    }
    if (this.players.size === 0) {
      this.emptySince = Date.now();
    } else if (this.settings.mode === "tdm" && this.matchState === "lobby") {
      this.balanceTeams();
    }
    this.broadcastRoom();
  }

  /** Balanced assignment: keeps |A|-|B| <= 1, max 5 per team. */
  balanceTeams() {
    const list = [...this.players.values()];
    const a: ServerPlayer[] = [];
    const b: ServerPlayer[] = [];
    for (const p of list) {
      if (p.team === "A" && a.length < MAX_TEAM_SIZE) a.push(p);
      else if (p.team === "B" && b.length < MAX_TEAM_SIZE) b.push(p);
    }
    for (const p of list) {
      if (a.includes(p) || b.includes(p)) continue;
      if (a.length <= b.length && a.length < MAX_TEAM_SIZE) {
        p.team = "A";
        a.push(p);
      } else if (b.length < MAX_TEAM_SIZE) {
        p.team = "B";
        b.push(p);
      } else {
        p.team = "A";
      }
    }
    // rebalance if skewed by more than 1
    while (a.length - b.length > 1 && b.length < MAX_TEAM_SIZE) {
      const moved = a.pop()!;
      moved.team = "B";
      b.push(moved);
    }
    while (b.length - a.length > 1 && a.length < MAX_TEAM_SIZE) {
      const moved = b.pop()!;
      moved.team = "A";
      a.push(moved);
    }
  }

  state(): RoomState {
    return {
      code: this.code,
      hostId: this.hostId,
      settings: this.settings,
      matchState: this.matchState,
      players: [...this.players.values()].map((p) => p.meta()),
      scoreA: this.scoreA,
      scoreB: this.scoreB,
      timeLeftMs: this.timeLeftMs,
      countdownMs: this.countdownMs,
    };
  }

  broadcast(msg: ServerMessage, exceptId?: string) {
    for (const p of this.players.values()) {
      if (p.id === exceptId) continue;
      p.send(msg);
    }
  }

  broadcastRoom() {
    this.broadcast({ t: "room", room: this.state() });
  }

  setMode(mode: GameMode) {
    if (this.matchState !== "lobby") return;
    this.settings.mode = mode;
    if (mode === "tdm") this.balanceTeams();
    else for (const p of this.players.values()) p.team = null;
    this.broadcastRoom();
  }

  /* ---------------- AI bots ---------------- */

  populateBots(difficulty: BotDifficulty) {
    this.clearBots();
    this.aiDifficulty = difficulty;
    this.settings.botDifficulty = difficulty;

    if (this.settings.mode === "tdm") {
      // In VS AI TDM: human players are always on Team A (blue).
      // Force all existing (human) players onto Team A.
      for (const p of this.players.values()) {
        if (!p.isBot) p.team = "A";
      }

      const counts = { A: 0, B: 0 };
      for (const p of this.players.values()) {
        if (p.team === "A") counts.A++;
        else if (p.team === "B") counts.B++;
      }

      // Fill remaining Team A slots with bots, then fill all of Team B with bots.
      while (counts.A < MAX_TEAM_SIZE || counts.B < MAX_TEAM_SIZE) {
        // First fill Team A up to max, then fill Team B.
        const team: TeamId =
          counts.A < MAX_TEAM_SIZE
            ? "A"
            : counts.B < MAX_TEAM_SIZE
              ? "B"
              : "A";
        const bot = createBot(difficulty);
        bot.team = team;
        this.players.set(bot.id, bot);
        this.botIds.add(bot.id);
        this.botStates.set(bot.id, createBotState());
        if (team === "A") counts.A++;
        else if (team === "B") counts.B++;
      }
    } else {
      const need = Math.max(0, this.settings.maxPlayers - this.players.size);
      for (let i = 0; i < need; i++) {
        const bot = createBot(difficulty);
        bot.team = null;
        this.players.set(bot.id, bot);
        this.botIds.add(bot.id);
        this.botStates.set(bot.id, createBotState());
      }
    }

    this.broadcastRoom();
  }

  clearBots() {
    for (const id of this.botIds) this.players.delete(id);
    this.botIds.clear();
    this.botStates.clear();
  }

  /* ---------------- match lifecycle ---------------- */

  startMatch(requesterId: string): string | null {
    if (requesterId !== this.hostId) return "NOT_HOST";
    if (this.matchState !== "lobby" && this.matchState !== "match_end")
      return "MATCH_ALREADY_STARTED";
    if (this.players.size < this.settings.minPlayers) return "NOT_ENOUGH_PLAYERS";

    this.scoreA = 0;
    this.scoreB = 0;
    this.timeLeftMs = this.settings.matchDurationSec * 1000;
    this.countdownMs = COUNTDOWN_MS;
    this.matchState = "countdown";
    if (this.settings.mode === "tdm") this.balanceTeams();
    for (const p of this.players.values()) {
      p.kills = 0;
      p.deaths = 0;
      p.score = 0;
      p.ready = false;
      this.spawnPlayer(p);
    }
    for (const p of this.players.values()) {
      const spawn = [p.phys.x, p.phys.y, p.phys.z] as [number, number, number];
      p.send({ t: "match_start", room: this.state(), spawn, yaw: p.yaw });
    }
    console.log(`[MATCH] Started ${this.code} (${this.settings.mode}, ${this.players.size} players)`);
    return null;
  }

  endMatch() {
    this.matchState = "match_end";
    let winner: string;
    if (this.settings.mode === "tdm") {
      winner = this.scoreA === this.scoreB ? "draw" : this.scoreA > this.scoreB ? "A" : "B";
    } else {
      const best = [...this.players.values()].sort((x, y) => y.score - x.score)[0];
      winner = best ? best.id : "draw";
    }
    for (const p of this.players.values()) p.alive = false;
    this.broadcast({ t: "match_end", winner, room: this.state() });
    console.log(`[MATCH] Ended ${this.code} winner=${winner}`);
  }

  returnToLobby() {
    this.matchState = "lobby";
    this.countdownMs = 0;
    this.timeLeftMs = this.settings.matchDurationSec * 1000;
    for (const p of this.players.values()) {
      p.alive = false;
      p.ready = false;
    }
    this.broadcastRoom();
  }

  /* ---------------- spawning ---------------- */

  pickSpawn(p: ServerPlayer): { pos: [number, number, number]; yaw: number } {
    const mode = this.settings.mode;
    let candidates = [] as typeof SPAWN_POINTS;
    if (mode === "tdm") {
      // Prefer spawn points that match the player's team only (no neutral spawns).
      candidates = SPAWN_POINTS.filter((s) => s.team === p.team);
      // Fallback to include neutral points if none exist for the team.
      if (!candidates.length) {
        candidates = SPAWN_POINTS.filter((s) => s.team === p.team || s.team === null);
      }
    } else {
      candidates = SPAWN_POINTS.slice();
    }
    const pool = candidates.length ? candidates : SPAWN_POINTS;
    // restrict to spawns that lie inside the highlighted SPAWN_ZONES for the
    // player's team (if any). If none match, fall back to ground-only filter
    // that avoids spawning on top of block colliders.
    const teamZones = SPAWN_ZONES.filter((z) => z.team === p.team || z.team === null);
    let zoneFiltered: typeof pool = [];
    if (teamZones.length) {
      zoneFiltered = pool.filter((s) => {
        for (const z of teamZones) {
          const x = s.pos[0];
          const zpos = s.pos[2];
          if (x >= z.xMin && x <= z.xMax && zpos >= z.zMin && zpos <= z.zMax) return true;
        }
        return false;
      });
    }

    // if no spawns lie in the highlighted zones, prefer ground-only spawns
    const groundOnly = (zoneFiltered.length ? zoneFiltered : pool).filter((s) =>
      highestTopUnder(s.pos[0], s.pos[1], s.pos[2]) === 0,
    );
    const finalPool = groundOnly.length ? groundOnly : zoneFiltered.length ? zoneFiltered : pool;
    let best = pool[0]!;
    let bestScore = -Infinity;
    for (const s of finalPool) {
      let score = 0;
      for (const other of this.players.values()) {
        if (other.id === p.id || !other.alive) continue;
        const d = Math.hypot(other.phys.x - s.pos[0], other.phys.z - s.pos[2]);
        const enemy = mode === "ffa" || other.team !== p.team;
        if (enemy) {
          score += Math.min(d, 45);
          if (d < 12) score -= 60;
          // punish spawns visible to an enemy
          const dx = s.pos[0] - other.phys.x;
          const dz = s.pos[2] - other.phys.z;
          const dy = s.pos[1] + 1 - (other.phys.y + eyeHeight(other.phys));
          const len = Math.hypot(dx, dy, dz) || 1;
          const blocked =
            raycastMap(
              other.phys.x,
              other.phys.y + eyeHeight(other.phys),
              other.phys.z,
              dx / len,
              dy / len,
              dz / len,
              len,
            ) < len - 0.5;
          if (!blocked) score -= 35;
        } else {
          score += 5;
        }
      }
      score += Math.random() * 6;
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return { pos: [...best.pos] as [number, number, number], yaw: best.yaw };
  }

  spawnPlayer(p: ServerPlayer) {
    const { pos, yaw } = this.pickSpawn(p);
    // adjust spawn position to ensure it's not inside any collider
    const adj = resolveSpawnPosition(pos[0], pos[1], pos[2]);
    p.phys = createPhysicsState(adj);
    p.yaw = yaw;
    p.pitch = 0;
    p.health = MAX_HEALTH;
    p.alive = true;
    p.respawnAt = 0;
    // use player's chosen/preferred weapon if available, otherwise default
    p.weapon = p.weapon || DEFAULT_WEAPON;
    p.ammo = ServerPlayer.freshAmmo();
    p.reloadEndsAt = 0;
    p.switchingUntil = 0;
    p.keys = 0;
    p.pending = [];
    // grant 3-second spawn invincibility
    p.invincibleUntil = Date.now() + SPAWN_INVINCIBILITY_MS;
    p.send({ t: "respawned", pos: adj, yaw, health: MAX_HEALTH, weapon: p.weapon });
  }

  /* ---------------- input & actions ---------------- */

  handleInput(p: ServerPlayer, cmds: InputCommand[]) {
    if (!Array.isArray(cmds)) return;
    const slice = cmds.slice(-MAX_CMDS_PER_PACKET);
    for (const c of slice) {
      if (typeof c?.seq !== "number" || c.seq <= p.lastAck) continue;
      p.pending.push({
        seq: c.seq,
        k: c.k | 0,
        yaw: Number(c.yaw) || 0,
        pitch: Math.max(-1.55, Math.min(1.55, Number(c.pitch) || 0)),
        dt: Math.max(1, Math.min(MAX_CMD_DT_MS, Number(c.dt) || 16)),
      });
    }
    if (p.pending.length > 60) p.pending = p.pending.slice(-60);
  }

  handleSwitch(p: ServerPlayer, weapon: WeaponId) {
    // disallow switching while alive in a playing match — players select loadout
    // before round or while waiting to respawn
    if (this.matchState === "playing" && p.alive) return;
    if (!WEAPONS[weapon]) return;
    const now = Date.now();
    if (now < p.switchingUntil || weapon === p.weapon) return;
    p.weapon = weapon;
    p.switchingUntil = now + WEAPONS[weapon].switchTimeMs;
    p.reloadEndsAt = 0;
    this.sendSelf(p);
  }

  handleReload(p: ServerPlayer) {
    if (!p.alive) return;
    const now = Date.now();
    const cfg = WEAPONS[p.weapon];
    const ammo = p.ammo[p.weapon];
    if (now < p.switchingUntil || p.reloadEndsAt > now) return;
    if (ammo.mag >= cfg.magSize || ammo.reserve <= 0) return;
    p.reloadEndsAt = now + cfg.reloadTimeMs;
    this.sendSelf(p);
  }

  private finishReload(p: ServerPlayer) {
    const cfg = WEAPONS[p.weapon];
    const ammo = p.ammo[p.weapon];
    const need = cfg.magSize - ammo.mag;
    const take = Math.min(need, ammo.reserve);
    ammo.mag += take;
    ammo.reserve -= take;
    p.reloadEndsAt = 0;
    this.sendSelf(p);
  }

  handleShoot(
    p: ServerPlayer,
    origin: [number, number, number],
    dir: [number, number, number],
    weapon: WeaponId,
  ) {
    const now = Date.now();
    if (this.matchState !== "playing" || !p.alive) return;
    if (!WEAPONS[weapon] || weapon !== p.weapon) return;
    if (now < p.switchingUntil || p.reloadEndsAt > now) return;
    const cfg = WEAPONS[weapon];
    const ammo = p.ammo[weapon];
    const sprinting = (p.keys & KEY_SPRINT) !== 0 && (p.keys & KEY_FWD) !== 0 && !p.phys.crouching;
    const crouching = (p.keys & KEY_CROUCH) !== 0 || p.phys.crouching;
    if (sprinting || crouching) return;
    if (ammo.mag <= 0) return;
    if (now - p.lastShotAt < fireIntervalMs(weapon) - FIRE_RATE_TOLERANCE_MS) {
      p.shotStrikes++;
      return;
    }
    // origin must be near the authoritative eye position
    const eye = p.phys.y + eyeHeight(p.phys);
    const dev = Math.hypot(origin[0] - p.phys.x, origin[1] - eye, origin[2] - p.phys.z);
    const ox = dev > MAX_ORIGIN_DEVIATION ? p.phys.x : origin[0];
    const oy = dev > MAX_ORIGIN_DEVIATION ? eye : origin[1];
    const oz = dev > MAX_ORIGIN_DEVIATION ? p.phys.z : origin[2];

    let dlen = Math.hypot(dir[0], dir[1], dir[2]);
    if (!dlen || !isFinite(dlen)) return;
    const dx = dir[0] / dlen;
    const dy = dir[1] / dlen;
    const dz = dir[2] / dlen;

    p.lastShotAt = now;
    ammo.mag -= 1;

    let anyHit = false;
    for (let pellet = 0; pellet < cfg.pellets; pellet++) {
      const spreadDeg = p.keys & FLAG_ADS ? cfg.spreadAds : cfg.spreadHip;
      const [pdx, pdy, pdz] =
        cfg.pellets > 1 ? this.spreadDirection(dx, dy, dz, spreadDeg) : [dx, dy, dz];
      const hit = this.traceShot(p, ox, oy, oz, pdx, pdy, pdz, cfg.range);
      if (!hit) continue;
      anyHit = true;
      const target = hit.player;
      const damage = this.shotDamage(weapon, cfg.damage, hit.dist, cfg.range, hit.headshot);
      this.applyDamage(target, p, damage, hit.headshot, weapon, [pdx, pdy, pdz]);
      p.send({
        t: "hit_confirm",
        damage,
        headshot: hit.headshot,
        killed: !target.alive,
        victim: target.id,
      });
    }

    this.broadcast({
      t: "shot_fired",
      id: p.id,
      origin: [ox, oy, oz],
      dir: [dx, dy, dz],
      weapon,
      hit: anyHit,
    });
    this.sendSelf(p);
    if (ammo.mag === 0 && ammo.reserve > 0) this.handleReload(p);
  }

  private spreadDirection(
    dx: number,
    dy: number,
    dz: number,
    spreadDeg: number,
  ): [number, number, number] {
    if (spreadDeg <= 0) return [dx, dy, dz];

    const forward = [dx, dy, dz] as [number, number, number];
    const upSeed = Math.abs(dy) > 0.92 ? [1, 0, 0] : [0, 1, 0];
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
    const radius = Math.sqrt(Math.random()) * (spreadDeg * Math.PI) / 180;
    const angle = Math.random() * Math.PI * 2;
    const sx = forward[0] + (Math.cos(angle) * rx + Math.sin(angle) * ux) * radius;
    const sy = forward[1] + (Math.cos(angle) * ry + Math.sin(angle) * uy) * radius;
    const sz = forward[2] + (Math.cos(angle) * rz + Math.sin(angle) * uz) * radius;
    const len = Math.hypot(sx, sy, sz) || 1;

    return [sx / len, sy / len, sz / len];
  }

  private shotDamage(
    weapon: WeaponId,
    baseDamage: number,
    dist: number,
    range: number,
    headshot: boolean,
  ) {
    const cfg = WEAPONS[weapon];
    let falloff = dist > range * 0.7 ? 0.75 : 1;

    if (weapon === "shotgun") {
      if (dist <= 8) falloff = 1;
      else if (dist <= 18) falloff = 1 - ((dist - 8) / 10) * 0.8;
      else falloff = Math.max(0.04, 0.2 - ((dist - 18) / Math.max(1, range - 18)) * 0.16);
    }

    return Math.max(1, Math.round(baseDamage * (headshot ? cfg.headshotMultiplier : 1) * falloff));
  }

  private traceShot(
    shooter: ServerPlayer,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    range: number,
  ): { player: ServerPlayer; dist: number; headshot: boolean } | null {
    const wallDist = raycastMap(ox, oy, oz, dx, dy, dz, range);
    let best: { player: ServerPlayer; dist: number; headshot: boolean } | null = null;
    for (const other of this.players.values()) {
      if (other.id === shooter.id || !other.alive) continue;
      if (
        this.settings.mode === "tdm" &&
        !this.settings.friendlyFire &&
        other.team === shooter.team
      )
        continue;
      const r = rayPlayer(
        ox,
        oy,
        oz,
        dx,
        dy,
        dz,
        other.phys.x,
        other.phys.y,
        other.phys.z,
        other.phys.height,
      );
      if (!r || r.dist > range || r.dist > wallDist) continue;
      if (!best || r.dist < best.dist) best = { player: other, dist: r.dist, headshot: r.headshot };
    }
    return best;
  }

  applyDamage(
    victim: ServerPlayer,
    attacker: ServerPlayer,
    damage: number,
    headshot: boolean,
    weapon: WeaponId,
    dir: [number, number, number],
  ) {
    if (!victim.alive) return;
    // spawn invincibility — ignore all incoming damage
    if (victim.invincibleUntil > Date.now()) return;
    victim.health = Math.max(0, victim.health - damage);
    victim.lastDamagedBy = attacker.id;
    victim.lastDamageAt = Date.now(); // reset regen timer
    victim.send({
      t: "damaged",
      amount: damage,
      health: victim.health,
      from: attacker.id,
      dir,
    });
    if (victim.health <= 0) this.killPlayer(victim, attacker, weapon, headshot);
  }

  killPlayer(victim: ServerPlayer, killer: ServerPlayer, weapon: WeaponId, headshot: boolean) {
    victim.alive = false;
    victim.health = 0;
    victim.deaths++;
    victim.lastDeathAt = Date.now();
    victim.respawnAt = Date.now() + RESPAWN_MS;
    if (killer.id !== victim.id) {
      killer.kills++;
      killer.score += headshot ? 125 : 100;
      if (this.settings.mode === "tdm") {
        if (killer.team === "A") this.scoreA++;
        else if (killer.team === "B") this.scoreB++;
      }
    }
    this.broadcast({
      t: "kill",
      entry: {
        id: killFeedId++,
        killer: killer.name,
        victim: victim.name,
        weapon,
        headshot,
        killerTeam: killer.team,
      },
    });
    victim.send({ t: "died", killer: killer.name, respawnInMs: RESPAWN_MS });
    this.pushScores();

    const limit = this.settings.killLimit;
    if (this.settings.mode === "tdm") {
      if (this.scoreA >= limit || this.scoreB >= limit) this.endMatch();
    } else if (killer.kills >= limit) {
      this.endMatch();
    }
  }

  pushScores() {
    this.broadcast({
      t: "scores",
      scoreA: this.scoreA,
      scoreB: this.scoreB,
      players: [...this.players.values()].map((p) => p.meta()),
      timeLeftMs: this.timeLeftMs,
    });
  }

  sendSelf(p: ServerPlayer) {
    const ammo = p.ammo[p.weapon];
    p.send({
      t: "self",
      health: p.health,
      pos: [p.phys.x, p.phys.y, p.phys.z],
      vel: [p.phys.vx, p.phys.vy, p.phys.vz],
      onGround: p.phys.onGround,
      ack: p.lastAck,
      alive: p.alive,
      respawnInMs: p.alive ? 0 : Math.max(0, p.respawnAt - Date.now()),
      weapons: {
        weapon: p.weapon,
        mag: ammo.mag,
        reserve: ammo.reserve,
        reloading: p.reloadEndsAt > Date.now(),
        reloadEndsAt: p.reloadEndsAt,
        switchingUntil: p.switchingUntil,
      },
    });
  }

  /* ---------------- simulation ---------------- */

  update(now: number) {
    const dt = now - this.lastTickAt;
    this.lastTickAt = now;
    this.tick++;

    if (this.matchState === "countdown") {
      this.countdownMs -= dt;
      if (this.countdownMs <= 0) {
        this.countdownMs = 0;
        this.matchState = "playing";
        this.broadcast({
          t: "match_state",
          state: "playing",
          countdownMs: 0,
          timeLeftMs: this.timeLeftMs,
        });
      } else if (this.tick % 5 === 0) {
        this.broadcast({
          t: "match_state",
          state: "countdown",
          countdownMs: this.countdownMs,
          timeLeftMs: this.timeLeftMs,
        });
      }
    } else if (this.matchState === "playing") {
      this.timeLeftMs -= dt;
      if (this.timeLeftMs <= 0) {
        this.timeLeftMs = 0;
        this.endMatch();
      }
    }

    const active = this.matchState === "playing" || this.matchState === "countdown";
    if (!active) return;

    if (this.matchState === "playing") {
      for (const id of this.botIds) {
        const bot = this.players.get(id);
        const state = this.botStates.get(id);
        if (bot && state) stepBotAI(this, bot, state, now);
      }
    }

    for (const p of this.players.values()) {
      // respawn
      if (!p.alive && p.respawnAt > 0 && now >= p.respawnAt && this.matchState === "playing") {
        this.spawnPlayer(p);
      }
      if (p.reloadEndsAt > 0 && now >= p.reloadEndsAt) this.finishReload(p);

      if (!p.alive) {
        p.pending = [];
        continue;
      }
      const cmds = p.pending;
      p.pending = [];
      const moveLocked = this.matchState === "countdown";
      for (const c of cmds) {
        p.yaw = c.yaw;
        p.pitch = c.pitch;
        p.keys = c.k;
        p.lastAck = c.seq;
        if (moveLocked) continue;
        stepPlayer(p.phys, c.k, c.yaw, c.dt, WEAPONS[p.weapon].moveSpeedMultiplier);
      }
      if (p.phys.y < -10) this.spawnPlayer(p);

      // Health regeneration: heal slowly after 3 seconds without taking damage
      if (p.health < MAX_HEALTH && p.health > 0 && p.lastDamageAt > 0 && (now - p.lastDamageAt) >= HEALTH_REGEN_DELAY_MS) {
        p.health = Math.min(MAX_HEALTH, p.health + HEALTH_REGEN_PER_SEC / TICK_RATE);
      }

      this.sendSelf(p);
    }

    const snapshot: PlayerSnapshot[] = [];
    for (const p of this.players.values()) {
      let f = 0;
      if (!p.alive) f |= FLAG_DEAD;
      if (p.phys.crouching) f |= FLAG_CROUCH;
      if ((p.keys & KEY_SPRINT) !== 0 && (p.keys & KEY_FWD) !== 0) f |= FLAG_SPRINT;
      if ((p.keys & KEY_ADS) !== 0) f |= FLAG_ADS;
      if (!p.phys.onGround) f |= FLAG_AIR;
      if (p.invincibleUntil > now) f |= FLAG_INVINCIBLE;
      if ((p.keys & KEY_CROUCH) !== 0) f |= FLAG_CROUCH;
      snapshot.push({
        i: p.id,
        p: [round(p.phys.x), round(p.phys.y), round(p.phys.z)],
        y: round(p.yaw),
        t: round(p.pitch),
        h: p.health,
        w: p.weapon,
        f,
        a: round(Math.min(1, Math.hypot(p.phys.vx, p.phys.vz) / 6)),
      });
    }
    for (const p of this.players.values()) {
      p.send({ t: "snapshot", tick: this.tick, ts: now, ack: p.lastAck, players: snapshot });
    }
    if (this.tick % TICK_RATE === 0) this.pushScores();
  }
}

function round(n: number) {
  return Math.round(n * 100) / 100;
}

export const ROOM_TICK_MS = TICK_MS;

export function validateMessage(msg: unknown): ClientMessage | null {
  if (!msg || typeof msg !== "object") return null;
  const m = msg as ClientMessage;
  if (typeof (m as { t?: unknown }).t !== "string") return null;
  return m;
}
