/**
 * Browser-hosted authoritative match session.
 *
 * The player who creates a room runs the authoritative simulation (the exact
 * same `GameRoom` logic that used to run on a Node server) inside their tab.
 * Remote players talk to it over a Lovable Cloud realtime broadcast channel;
 * the host's own player is wired straight into the simulation with no network
 * hop. Every gameplay decision (movement validation, hitscan, scores, match
 * state) still happens in exactly one place.
 */
import type { RealtimeChannel } from "@supabase/supabase-js";

import { supabase } from "@/integrations/supabase/client";
import { MAX_PLAYERS, TICK_MS } from "@/shared/constants";
import type { ClientMessage, GameMode, ServerMessage } from "@/shared/types";

import { GameRoom, ServerPlayer, type Transport } from "./room";

const DEDUPE_TYPES = new Set(["snapshot", "self", "scores", "room", "match_state"]);
const FLUSH_MS = 50;
const DB_SYNC_MS = 4000;

interface Outbound {
  to: string;
  msg: ServerMessage;
}

export interface HostSessionOptions {
  code: string;
  mode: GameMode;
  minPlayers: number;
  hostId: string;
  hostName: string;
  channel: RealtimeChannel;
  /** Deliver a message to the host's own local client (no network hop). */
  deliverLocal: (msg: ServerMessage) => void;
}

export class HostSession {
  readonly room: GameRoom;
  readonly code: string;
  private channel: RealtimeChannel;
  private hostId: string;
  private hostName: string;
  private deliverLocal: (msg: ServerMessage) => void;
  private outbound: Outbound[] = [];
  private tickTimer: number | null = null;
  private flushTimer: number | null = null;
  private dbTimer: number | null = null;
  private stopped = false;

  constructor(opts: HostSessionOptions) {
    this.code = opts.code;
    this.channel = opts.channel;
    this.hostId = opts.hostId;
    this.hostName = opts.hostName;
    this.deliverLocal = opts.deliverLocal;
    this.room = new GameRoom(opts.code, opts.mode, opts.minPlayers);

    this.tickTimer = window.setInterval(() => this.tick(), TICK_MS);
    this.flushTimer = window.setInterval(() => this.flush(), FLUSH_MS);
    this.dbTimer = window.setInterval(() => void this.syncRoomRow(), DB_SYNC_MS);
  }

  /** The host's own player, created eagerly so it is always player #1. */
  ensureHostPlayer(): ServerPlayer {
    return this.ensurePlayer(this.hostId, this.hostName);
  }

  private ensurePlayer(id: string, name: string): ServerPlayer {
    const existing = this.room.players.get(id) ?? this.pending.get(id);
    if (existing) {
      if (name) existing.name = name;
      existing.connected = true;
      return existing;
    }
    const transport: Transport = {
      send: (msg) => this.enqueue(id, msg),
      close: () => {
        /* channel-managed */
      },
    };
    const p = new ServerPlayer(id, name || "Operator", id, transport);
    this.pending.set(id, p);
    return p;
  }

  private pending = new Map<string, ServerPlayer>();

  private enqueue(to: string, msg: ServerMessage) {
    if (this.stopped) return;
    this.outbound.push({ to, msg });
    if (msg.t === "room" || msg.t === "match_state" || msg.t === "match_end") {
      void this.syncRoomRow();
    }
  }

  private flush() {
    if (this.stopped || this.outbound.length === 0) return;
    const queue = this.outbound;
    this.outbound = [];

    // Collapse superseded high-frequency messages per recipient.
    const keep: Outbound[] = [];
    const lastIndex = new Map<string, number>();
    for (const item of queue) {
      if (DEDUPE_TYPES.has(item.msg.t)) {
        const key = `${item.to}:${item.msg.t}`;
        const idx = lastIndex.get(key);
        if (idx !== undefined) {
          keep[idx] = item;
          continue;
        }
        lastIndex.set(key, keep.length);
      }
      keep.push(item);
    }

    const remote: Outbound[] = [];
    for (const item of keep) {
      if (item.to === this.hostId) this.deliverLocal(item.msg);
      else remote.push(item);
    }
    if (remote.length === 0) return;
    void this.channel.send({ type: "broadcast", event: "s2c", payload: { batch: remote } });
  }

  private tick() {
    if (this.stopped) return;
    try {
      this.room.update(Date.now());
    } catch (err) {
      console.error("[HOST] tick error", err);
    }
  }

  /* ------------------------- inbound handling ------------------------- */

  handleClientMessage(fromId: string, name: string, msg: ClientMessage) {
    if (this.stopped) return;
    const p = this.ensurePlayer(fromId, name);
    switch (msg.t) {
      case "hello": {
        p.send({ t: "welcome", id: p.id, sessionToken: p.id, tickRate: 1000 / TICK_MS });
        return;
      }
      case "create_room":
      case "join_room":
      case "quick_play": {
        this.admit(p);
        return;
      }
      case "leave_room": {
        this.room.removePlayer(p.id);
        this.pending.delete(p.id);
        p.send({ t: "room_left" });
        void this.syncRoomRow();
        return;
      }
      case "set_ready": {
        if (!this.room.players.has(p.id)) return;
        p.ready = !!msg.ready;
        this.room.broadcastRoom();
        return;
      }
      case "set_mode": {
        if (this.room.hostId !== p.id) return;
        this.room.setMode(msg.mode === "ffa" ? "ffa" : "tdm");
        void this.syncRoomRow();
        return;
      }
      case "start_match": {
        if (!this.room.players.has(p.id)) return;
        const err = this.room.startMatch(p.id);
        if (err) p.send({ t: "error", code: err, message: err.replace(/_/g, " ") });
        else void this.syncRoomRow();
        return;
      }
      case "input": {
        if (!this.room.players.has(p.id)) return;
        this.room.handleInput(p, msg.cmds);
        return;
      }
      case "shoot": {
        if (!this.room.players.has(p.id)) return;
        this.room.handleShoot(p, msg.origin, msg.dir, msg.weapon);
        return;
      }
      case "reload": {
        if (this.room.players.has(p.id)) this.room.handleReload(p);
        return;
      }
      case "switch": {
        if (this.room.players.has(p.id)) this.room.handleSwitch(p, msg.weapon);
        return;
      }
      case "choose_loadout": {
        if (!this.room.players.has(p.id)) return;
        // store the player's preferred weapon to use on spawn/respawn
        (this.room.players.get(p.id) ?? this.pending.get(p.id))!.weapon = msg.weapon;
        // ack back the room so the client UI can reflect the choice
        p.send({ t: "room", room: this.room.state() });
        return;
      }
      case "respawn": {
        if (this.room.matchState === "match_end") this.room.returnToLobby();
        return;
      }
      case "ping": {
        p.send({ t: "pong", ts: msg.ts });
        return;
      }
      default:
        return;
    }
  }

  private admit(p: ServerPlayer) {
    if (this.room.players.has(p.id)) {
      // reconnect / duplicate join: resync the client
      p.send({ t: "room", room: this.room.state() });
      if (this.room.matchState === "playing" || this.room.matchState === "countdown") {
        p.send({
          t: "match_start",
          room: this.room.state(),
          spawn: [p.phys.x, p.phys.y, p.phys.z],
          yaw: p.yaw,
        });
      }
      return;
    }
    if (this.room.players.size >= MAX_PLAYERS) {
      p.send({ t: "error", code: "ROOM_FULL", message: "ROOM IS FULL" });
      return;
    }
    if (this.room.matchState === "playing" || this.room.matchState === "countdown") {
      p.send({ t: "error", code: "MATCH_STARTED", message: "MATCH ALREADY STARTED" });
      return;
    }
    this.pending.delete(p.id);
    this.room.addPlayer(p);
    p.send({ t: "room", room: this.room.state() });
    void this.syncRoomRow();
  }

  /** Presence-driven drop: remove players whose tab closed or navigated away. */
  handlePeerLeave(id: string) {
    if (id === this.hostId) return;
    const p = this.room.players.get(id);
    this.pending.delete(id);
    if (!p) return;
    this.room.removePlayer(id);
    void this.syncRoomRow();
  }

  /* ------------------------- room directory row ------------------------- */

  async syncRoomRow() {
    if (this.stopped) return;
    await supabase
      .from("game_rooms")
      .update({
        mode: this.room.settings.mode,
        match_state: this.room.matchState,
        player_count: this.room.players.size,
        max_players: this.room.settings.maxPlayers,
        min_players: this.room.settings.minPlayers,
        last_seen_at: new Date().toISOString(),
      })
      .eq("code", this.code);
  }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    if (this.tickTimer !== null) window.clearInterval(this.tickTimer);
    if (this.flushTimer !== null) window.clearInterval(this.flushTimer);
    if (this.dbTimer !== null) window.clearInterval(this.dbTimer);
    this.tickTimer = this.flushTimer = this.dbTimer = null;
    try {
      await this.channel.send({
        type: "broadcast",
        event: "s2c",
        payload: {
          batch: [...this.room.players.keys()]
            .filter((id) => id !== this.hostId)
            .map((id) => ({ to: id, msg: { t: "error", code: "HOST_LEFT", message: "HOST LEFT THE MATCH" } })),
        },
      });
    } catch {
      /* channel already gone */
    }
    await supabase.from("game_rooms").delete().eq("code", this.code);
  }
}
