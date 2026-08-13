import { TICK_MS } from "@/shared/constants";
import type { BotDifficulty, ClientMessage, GameMode, ServerMessage } from "@/shared/types";

import { GameRoom, ServerPlayer, type Transport } from "./room";

export interface LocalAiSessionOptions {
  playerId: string;
  playerName: string;
  mode: GameMode;
  difficulty: BotDifficulty;
  deliverLocal: (msg: ServerMessage) => void;
}

export class LocalAiSession {
  readonly room: GameRoom;
  private tickTimer: number | null = null;
  private stopped = false;
  private playerId: string;

  constructor(opts: LocalAiSessionOptions) {
    this.playerId = opts.playerId;
    this.room = new GameRoom(makeRoomCode(), opts.mode, 1);

    const transport: Transport = {
      send: (msg) => opts.deliverLocal(msg),
      close: () => {},
    };
    const human = new ServerPlayer(opts.playerId, opts.playerName, opts.playerId, transport);
    this.room.addPlayer(human);
    if (opts.mode === "tdm") human.team = Math.random() < 0.5 ? "A" : "B";
    this.room.populateBots(opts.difficulty);

    const err = this.room.startMatch(human.id);
    if (err) human.send({ t: "error", code: err, message: err.replace(/_/g, " ") });

    this.tickTimer = window.setInterval(() => {
      if (this.stopped) return;
      try {
        this.room.update(Date.now());
      } catch (err) {
        console.error("[AI MATCH] tick error", err);
      }
    }, TICK_MS);
  }

  handleClientMessage(msg: ClientMessage) {
    if (this.stopped) return;
    const p = this.room.players.get(this.playerId);
    if (!p) return;

    switch (msg.t) {
      case "set_ready":
        p.ready = !!msg.ready;
        this.room.broadcastRoom();
        return;
      case "set_mode":
        this.room.setMode(msg.mode === "ffa" ? "ffa" : "tdm");
        return;
      case "start_match": {
        const err = this.room.startMatch(p.id);
        if (err) p.send({ t: "error", code: err, message: err.replace(/_/g, " ") });
        return;
      }
      case "input":
        this.room.handleInput(p, msg.cmds);
        return;
      case "shoot":
        this.room.handleShoot(p, msg.origin, msg.dir, msg.weapon);
        return;
      case "reload":
        this.room.handleReload(p);
        return;
      case "switch":
        this.room.handleSwitch(p, msg.weapon);
        return;
      case "choose_loadout":
        p.weapon = msg.weapon;
        p.send({ t: "room", room: this.room.state() });
        return;
      case "respawn":
        if (this.room.matchState === "match_end") this.room.returnToLobby();
        return;
      case "leave_room":
        p.send({ t: "room_left" });
        return;
      case "ping":
        p.send({ t: "pong", ts: msg.ts });
        return;
      default:
        return;
    }
  }

  stop() {
    this.stopped = true;
    if (this.tickTimer !== null) window.clearInterval(this.tickTimer);
    this.tickTimer = null;
  }
}

function makeRoomCode() {
  return `AI${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}
