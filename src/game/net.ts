/**
 * Networking layer.
 *
 * Transport is Lovable Cloud realtime: a broadcast channel per room plus a
 * small `game_rooms` directory table used for room codes, quick play and
 * liveness. The room's creator runs the authoritative simulation in their tab
 * (see `src/game/host/session.ts`), so this module exposes the exact same
 * message protocol the rest of the game already speaks — no WebSocket server
 * to deploy, works in the editor preview and in production.
 */
import type { RealtimeChannel } from "@supabase/supabase-js";

import { supabase } from "@/integrations/supabase/client";
import { MAX_PLAYERS, TICK_RATE } from "@/shared/constants";
import type { BotDifficulty, ClientMessage, GameMode, ServerMessage } from "@/shared/types";

import { LocalAiSession } from "./host/local-session";
import { HostSession } from "./host/session";

export type ConnStatus = "idle" | "connecting" | "open" | "reconnecting" | "lost";

type Handler = (msg: ServerMessage) => void;

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I, O, 0, 1
const IDENTITY_KEY = "riftline.identity.v1";
const JOIN_TIMEOUT_MS = 8000;
const STALE_ROOM_SECONDS = 25;
const OUT_FLUSH_MS = 50;

function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `p_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

function loadIdentity(): { id: string; token: string } {
  const fallback = { id: makeId(), token: makeId() };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(IDENTITY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { id?: string; token?: string };
      if (parsed.id && parsed.token) return { id: parsed.id, token: parsed.token };
    }
    window.localStorage.setItem(IDENTITY_KEY, JSON.stringify(fallback));
  } catch {
    /* storage blocked */
  }
  return fallback;
}

function randomCode(): string {
  let code = "";
  for (let i = 0; i < 5; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

function sanitizeName(raw: string): string {
  const s = raw.replace(/[^\w \-.]/g, "").trim().slice(0, 16);
  return s || `Operator${Math.floor(Math.random() * 900 + 100)}`;
}

export class NetClient {
  private handlers = new Set<Handler>();
  private statusHandlers = new Set<(s: ConnStatus, detail?: string) => void>();
  private channel: RealtimeChannel | null = null;
  private host: HostSession | null = null;
  private local: LocalAiSession | null = null;
  private outQueue: ClientMessage[] = [];
  private flushTimer: number | null = null;
  private pingTimer: number | null = null;
  private joinTimer: number | null = null;
  private inRoom = false;
  private name = "Operator";

  status: ConnStatus = "idle";
  playerId = "";
  sessionToken: string | null = null;
  ping = 0;
  roomCode: string | null = null;
  get isHost() {
    return this.host !== null || this.local !== null;
  }

  onMessage(h: Handler) {
    this.handlers.add(h);
    return () => this.handlers.delete(h);
  }

  onStatus(h: (s: ConnStatus, detail?: string) => void) {
    this.statusHandlers.add(h);
    return () => this.statusHandlers.delete(h);
  }

  private emit(msg: ServerMessage) {
    if (msg.t === "pong") this.ping = Math.max(0, Math.round(Date.now() - msg.ts));
    if (msg.t === "room") this.inRoom = true;
    if (msg.t === "room_left") this.inRoom = false;
    this.handlers.forEach((h) => h(msg));
  }

  private setStatus(s: ConnStatus, detail?: string) {
    this.status = s;
    this.statusHandlers.forEach((h) => h(s, detail));
  }

  /* ---------------------------- connection ---------------------------- */

  connect(name: string) {
    this.name = sanitizeName(name);
    const identity = loadIdentity();
    this.playerId = identity.id;
    this.sessionToken = identity.token;
    if (this.status === "open" || this.status === "connecting") return;
    this.setStatus("connecting");
    void this.verifyBackend();
    if (typeof window !== "undefined" && !this.unloadBound) {
      this.unloadBound = true;
      window.addEventListener("pagehide", () => {
        // best-effort: drop our hosted room from the directory when the tab closes
        if (this.roomCode && this.host) {
          void supabase.from("game_rooms").delete().eq("code", this.roomCode);
        }
      });
    }
  }

  private unloadBound = false;


  private async verifyBackend() {
    const { error } = await supabase.from("game_rooms").select("code").limit(1);
    if (error) {
      this.setStatus("lost", "BACKEND UNREACHABLE");
      return;
    }
    this.setStatus("open");
    this.emit({
      t: "welcome",
      id: this.playerId,
      sessionToken: this.sessionToken ?? this.playerId,
      tickRate: TICK_RATE,
    });
  }

  retryNow(name: string) {
    this.setStatus("idle");
    this.connect(name);
  }

  /* ------------------------------ sending ------------------------------ */

  send(msg: ClientMessage) {
    switch (msg.t) {
      case "hello":
        this.name = sanitizeName(msg.name);
        return;
      case "create_room":
        void this.createRoom(msg.mode, msg.minPlayers ?? 1);
        return;
      case "quick_play":
        void this.quickPlay(msg.mode);
        return;
      case "join_room":
        void this.joinRoom(String(msg.code ?? "").toUpperCase().trim());
        return;
      case "leave_room":
        void this.leaveRoom();
        return;
      default:
        break;
    }
    if (this.host) {
      this.host.handleClientMessage(this.playerId, this.name, msg);
      return;
    }
    if (this.local) {
      this.local.handleClientMessage(msg);
      return;
    }
    if (!this.channel) return;
    this.outQueue.push(msg);
    if (this.outQueue.length > 64) this.outQueue.shift();
  }

  private startFlush() {
    if (this.flushTimer !== null) return;
    this.flushTimer = window.setInterval(() => {
      if (!this.channel || this.host || this.outQueue.length === 0) return;
      const msgs = this.outQueue;
      this.outQueue = [];
      void this.channel.send({
        type: "broadcast",
        event: "c2s",
        payload: { from: this.playerId, name: this.name, msgs },
      });
    }, OUT_FLUSH_MS);
  }

  private startPing() {
    if (this.pingTimer !== null) return;
    this.pingTimer = window.setInterval(() => {
      if (!this.channel && !this.host && !this.local) return;
      this.send({ t: "ping", ts: Date.now() });
    }, 2000);
  }

  /* ---------------------------- room actions ---------------------------- */

  async startAiMatch(name: string, mode: GameMode, difficulty: BotDifficulty) {
    await this.teardown();
    this.name = sanitizeName(name);
    const identity = loadIdentity();
    this.playerId = identity.id;
    this.sessionToken = identity.token;
    this.setStatus("open");
    this.emit({
      t: "welcome",
      id: this.playerId,
      sessionToken: this.sessionToken,
      tickRate: TICK_RATE,
    });

    this.local = new LocalAiSession({
      playerId: this.playerId,
      playerName: this.name,
      mode,
      difficulty,
      deliverLocal: (msg) => this.emit(msg),
    });
    this.roomCode = this.local.room.code;
    this.startPing();
  }

  private async createRoom(mode: GameMode, minPlayers: number) {
    if (this.status !== "open") await this.verifyBackend();
    if (this.status !== "open") return;
    await this.teardown();

    let code: string | null = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = randomCode();
      const { error } = await supabase.from("game_rooms").insert({
        code: candidate,
        host_id: this.playerId,
        host_name: this.name,
        mode,
        match_state: "lobby",
        player_count: 1,
        max_players: MAX_PLAYERS,
        min_players: Math.max(1, Math.min(MAX_PLAYERS, minPlayers)),
      });
      if (!error) {
        code = candidate;
        break;
      }
      if (!String(error.code ?? "").startsWith("23")) {
        this.emit({ t: "error", code: "SERVER_UNAVAILABLE", message: "COULD NOT CREATE ROOM" });
        return;
      }
    }
    if (!code) {
      this.emit({ t: "error", code: "SERVER_UNAVAILABLE", message: "COULD NOT CREATE ROOM" });
      return;
    }

    const channel = supabase.channel(`fy-room-${code}`, {
      config: { broadcast: { self: false }, presence: { key: this.playerId } },
    });
    const session = new HostSession({
      code,
      mode,
      minPlayers: Math.max(1, minPlayers),
      hostId: this.playerId,
      hostName: this.name,
      channel,
      deliverLocal: (msg) => this.emit(msg),
    });

    channel.on("broadcast", { event: "c2s" }, ({ payload }) => {
      const p = payload as { from?: string; name?: string; msgs?: ClientMessage[] };
      if (!p.from || !Array.isArray(p.msgs)) return;
      for (const m of p.msgs) session.handleClientMessage(p.from, p.name ?? "Operator", m);
    });
    channel.on("presence", { event: "leave" }, ({ leftPresences }) => {
      for (const pres of leftPresences as Array<{ playerId?: string }>) {
        if (pres.playerId) session.handlePeerLeave(pres.playerId);
      }
    });

    this.host = session;
    this.channel = channel;
    this.roomCode = code;

    await new Promise<void>((resolve) => {
      channel.subscribe((s) => {
        if (s === "SUBSCRIBED") {
          void channel.track({ playerId: this.playerId, name: this.name });
          resolve();
        } else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT") {
          this.setStatus("reconnecting", "RECONNECTING…");
        }
      });
    });

    session.ensureHostPlayer();
    session.handleClientMessage(this.playerId, this.name, { t: "hello", name: this.name });
    session.handleClientMessage(this.playerId, this.name, { t: "join_room", code });
    this.startPing();
    this.startFlush();
  }

  private async quickPlay(mode: GameMode) {
    if (this.status !== "open") await this.verifyBackend();
    if (this.status !== "open") return;
    await supabase.rpc("prune_stale_game_rooms");
    const cutoff = new Date(Date.now() - STALE_ROOM_SECONDS * 1000).toISOString();
    const { data } = await supabase
      .from("game_rooms")
      .select("code, player_count, max_players")
      .eq("mode", mode)
      .eq("match_state", "lobby")
      .gt("last_seen_at", cutoff)
      .neq("host_id", this.playerId)
      .order("created_at", { ascending: true })
      .limit(5);
    const open = (data ?? []).find((r) => r.player_count < r.max_players);
    if (open) {
      await this.joinRoom(open.code);
      return;
    }
    await this.createRoom(mode, 1);
  }

  private async joinRoom(code: string) {
    if (!/^[A-Z0-9]{4,6}$/.test(code)) {
      this.emit({ t: "error", code: "INVALID_ROOM_CODE", message: "INVALID ROOM CODE" });
      return;
    }
    if (this.status !== "open") await this.verifyBackend();
    if (this.status !== "open") return;

    const { data: row, error } = await supabase
      .from("game_rooms")
      .select("code, match_state, player_count, max_players, last_seen_at")
      .eq("code", code)
      .maybeSingle();
    if (error) {
      this.emit({ t: "error", code: "SERVER_UNAVAILABLE", message: "BACKEND UNREACHABLE" });
      return;
    }
    if (!row) {
      this.emit({ t: "error", code: "ROOM_NOT_FOUND", message: "ROOM NOT FOUND" });
      return;
    }
    if (Date.now() - new Date(row.last_seen_at).getTime() > STALE_ROOM_SECONDS * 1000) {
      await supabase.from("game_rooms").delete().eq("code", code);
      this.emit({ t: "error", code: "ROOM_NOT_FOUND", message: "ROOM NO LONGER ACTIVE" });
      return;
    }
    if (row.player_count >= row.max_players) {
      this.emit({ t: "error", code: "ROOM_FULL", message: "ROOM IS FULL" });
      return;
    }
    if (row.match_state === "playing" || row.match_state === "countdown") {
      this.emit({ t: "error", code: "MATCH_STARTED", message: "MATCH ALREADY STARTED" });
      return;
    }

    await this.teardown();
    const channel = supabase.channel(`fy-room-${code}`, {
      config: { broadcast: { self: false }, presence: { key: this.playerId } },
    });
    channel.on("broadcast", { event: "s2c" }, ({ payload }) => {
      const batch = (payload as { batch?: Array<{ to: string; msg: ServerMessage }> }).batch;
      if (!Array.isArray(batch)) return;
      for (const item of batch) {
        if (item.to !== this.playerId) continue;
        if (item.msg.t === "room" && this.joinTimer !== null) {
          window.clearTimeout(this.joinTimer);
          this.joinTimer = null;
        }
        if (item.msg.t === "error" && item.msg.code === "HOST_LEFT") {
          this.emit(item.msg);
          void this.leaveRoom();
          continue;
        }
        this.emit(item.msg);
      }
    });

    this.channel = channel;
    this.roomCode = code;

    await new Promise<void>((resolve) => {
      channel.subscribe((s) => {
        if (s === "SUBSCRIBED") {
          void channel.track({ playerId: this.playerId, name: this.name });
          resolve();
        } else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT") {
          this.setStatus("reconnecting", "RECONNECTING…");
        } else if (s === "CLOSED" && this.inRoom) {
          this.setStatus("reconnecting", "RECONNECTING…");
        }
      });
    });
    this.setStatus("open");

    this.startFlush();
    this.startPing();
    this.send({ t: "hello", name: this.name });
    this.outQueue.push({ t: "join_room", code });

    this.joinTimer = window.setTimeout(() => {
      this.joinTimer = null;
      if (this.inRoom) return;
      void supabase.from("game_rooms").delete().eq("code", code);
      this.emit({ t: "error", code: "ROOM_NOT_FOUND", message: "HOST DID NOT RESPOND" });
      void this.teardown();
    }, JOIN_TIMEOUT_MS);
  }

  private async leaveRoom() {
    if (this.local) {
      this.local.stop();
      this.local = null;
    } else if (this.host) {
      await this.host.stop();
      this.host = null;
    } else if (this.channel) {
      await this.channel.send({
        type: "broadcast",
        event: "c2s",
        payload: { from: this.playerId, name: this.name, msgs: [{ t: "leave_room" }] },
      });
    }
    await this.teardown();
    this.emit({ t: "room_left" });
  }

  private async teardown() {
    if (this.joinTimer !== null) {
      window.clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
    if (this.host) {
      await this.host.stop();
      this.host = null;
    }
    if (this.local) {
      this.local.stop();
      this.local = null;
    }
    if (this.channel) {
      const ch = this.channel;
      this.channel = null;
      try {
        await supabase.removeChannel(ch);
      } catch {
        /* already removed */
      }
    }
    this.outQueue = [];
    this.inRoom = false;
    this.roomCode = null;
  }

  disconnect() {
    void this.leaveRoom();
    if (this.flushTimer !== null) window.clearInterval(this.flushTimer);
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    this.flushTimer = this.pingTimer = null;
    this.setStatus("idle");
  }
}

export const net = new NetClient();
