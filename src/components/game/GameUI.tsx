import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { GameEngine } from "@/game/engine";
import { audio } from "@/game/audio";
import { getHud, patchHud, resetHud, subscribeHud, type HudSnapshot } from "@/game/hud";
import { net, type ConnStatus } from "@/game/net";
import {
  getSettings,
  loadProfile,
  loadSettings,
  recordMatchResult,
  setSettings,
  type GameSettings,
} from "@/game/settings";
import { MAP_NAME } from "@/shared/map";
import LoadoutPanel, { weaponIconSrc, getSpriteStyle } from "./loadout-panel";
import { MAX_PLAYERS, MAX_TEAM_SIZE } from "@/shared/constants";
import { WEAPONS, DEFAULT_WEAPON, WEAPON_ORDER } from "@/shared/weapons";
import type { BotDifficulty, GameMode, PlayerMeta, RoomState, ServerMessage, WeaponId } from "@/shared/types";

type Screen = "menu" | "aiSetup" | "lobby" | "match" | "end";

function useHud(): HudSnapshot {
  return useSyncExternalStore(subscribeHud, getHud, () => getHud());
}

function fmtTime(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function GameUI() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const pendingStartRef = useRef<Extract<ServerMessage, { t: "match_start" }> | null>(null);
  const hud = useHud();

  const [screen, setScreen] = useState<Screen>("menu");
  const [status, setStatus] = useState<ConnStatus>("idle");
  const [statusDetail, setStatusDetail] = useState<string>("");
  const [room, setRoom] = useState<RoomState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [name, setName] = useState("");
  const [aiMode, setAiMode] = useState<GameMode>("tdm");
  const [aiDifficulty, setAiDifficulty] = useState<BotDifficulty>("medium");
  const [settings, setLocalSettings] = useState<GameSettings>(() => getSettings());
  const [showSettings, setShowSettings] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [paused, setPaused] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [scoreboard, setScoreboard] = useState(false);
  const [locked, setLocked] = useState(false);
  const [copied, setCopied] = useState(false);
  const [countdownLabel, setCountdownLabel] = useState<string | null>(null);
  const [endInfo, setEndInfo] = useState<{ winner: string; room: RoomState } | null>(null);
  const [loadingMap, setLoadingMap] = useState(false);
  const [selectedWeapon, setSelectedWeapon] = useState<WeaponId>(DEFAULT_WEAPON);
  const isMobile = useMemo(
    () => typeof navigator !== "undefined" && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent),
    [],
  );
  const profile = useMemo(() => loadProfile(), [screen]);

  /* ---------- boot ---------- */
  useEffect(() => {
    const s = loadSettings();
    setLocalSettings(s);
    const stored = loadProfile().name || s.name;
    setName(stored || `Operator${Math.floor(Math.random() * 900 + 100)}`);
    resetHud();
  }, []);

  const connect = useCallback((playerName: string) => {
    net.connect(playerName);
  }, []);

  useEffect(() => {
    const off = net.onStatus((s, detail) => {
      setStatus(s);
      setStatusDetail(detail ?? "");
      patchHud({ connected: s === "open" }, true);
    });
    return () => {
      off();
    };
  }, []);

  /* ---------- server messages that drive React screens ---------- */
  useEffect(() => {
    const off = net.onMessage((m: ServerMessage) => {
      switch (m.t) {
        case "room":
          setRoom(m.room);
          patchHud(
            {
              mode: m.room.settings.mode,
              scoreA: m.room.scoreA,
              scoreB: m.room.scoreB,
              players: m.room.players,
              matchState: m.room.matchState,
              timeLeftMs: m.room.timeLeftMs,
              team: m.room.players.find((p) => p.id === net.playerId)?.team ?? null,
            },
            true,
          );
          if (m.room.matchState === "lobby") setScreen((s) => (s === "match" || s === "end" ? "lobby" : s === "menu" ? "lobby" : s));
          break;
        case "room_left":
          setRoom(null);
          setScreen("menu");
          break;
        case "error":
          setError(m.message.toUpperCase());
          window.setTimeout(() => setError(null), 3500);
          break;
        case "match_start":
          pendingStartRef.current = m;
          engineRef.current?.applyMatchStart(m);
          setRoom(m.room);
          setLoadingMap(true);
          setScreen("match");
          setEndInfo(null);
          patchHud({ matchState: "countdown", alive: true, eliminatedBy: null, killFeed: [] }, true);
          window.setTimeout(() => {
            setLoadingMap(false);
            engineRef.current?.requestPointerLock();
          }, 450);
          break;
        case "match_state":
          patchHud({ matchState: m.state, countdownMs: m.countdownMs, timeLeftMs: m.timeLeftMs }, true);
          if (m.state === "countdown") {
            const n = Math.ceil(m.countdownMs / 1000);
            setCountdownLabel(n > 1 ? String(n - 1) : "GO!");
            if (n <= 1) audio.play("go");
            else audio.play("countdown");
          } else {
            setCountdownLabel(null);
          }
          break;
        case "scores":
          patchHud(
            { scoreA: m.scoreA, scoreB: m.scoreB, players: m.players, timeLeftMs: m.timeLeftMs },
            true,
          );
          break;
        case "kill":
          patchHud({ killFeed: [m.entry, ...getHud().killFeed].slice(0, 5) }, true);
          break;
        case "match_end": {
          setEndInfo({ winner: m.winner, room: m.room });
          setRoom(m.room);
          setScreen("end");
          patchHud({ matchState: "match_end" }, true);
          const me = m.room.players.find((p) => p.id === net.playerId);
          const won =
            m.room.settings.mode === "tdm" ? m.winner === (me?.team ?? "A") : m.winner === net.playerId;
          audio.play(won ? "victory" : "defeat");
          if (me) recordMatchResult({ kills: me.kills, deaths: me.deaths, won });
          break;
        }
        default:
          break;
      }
    });
    return () => {
      off();
    };
  }, []);

  /* ---------- engine lifecycle ---------- */
  useEffect(() => {
    if (screen !== "match" || !mountRef.current || engineRef.current) return;
    const engine = new GameEngine(mountRef.current, {
      onPointerLockChange: (isLocked) => {
        setLocked(isLocked);
        // if (!isLocked) setPaused(true);
        const h = getHud();
        if (!isLocked && h.alive && h.matchState === "playing") setPaused(true);
      },
      onScoreboard: setScoreboard,
    });
    engineRef.current = engine;
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>)["__engine"] = engine;
    if (pendingStartRef.current) engine.applyMatchStart(pendingStartRef.current);
    audio.stopMenuMusic();
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [screen]);

  // keep selectedWeapon in sync when the player dies so the respawn UI shows
  // the current weapon and allows changing it via clicks
  useEffect(() => {
    if (!hud.alive) {
      // prefer an optimistic preview if present, otherwise use server weapon
      setSelectedWeapon(hud.chosenWeaponPreview ?? hud.weapon);
    }
  }, [hud.alive, hud.weapon, hud.chosenWeaponPreview]);

  // clear optimistic preview once the player is alive again (server confirmed)
  useEffect(() => {
    if (hud.alive) patchHud({ chosenWeaponPreview: null });
  }, [hud.alive]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Escape" && screen === "match") setPaused(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [screen]);

  // allow mouse wheel to change loadout while dead and overlay is visible
  useEffect(() => {
    const overlayVisible = screen === "match" && !hud.alive && hud.matchState === "playing";
    if (!overlayVisible) return;
    let last = 0;
    const onWheel = (e: WheelEvent) => {
      // throttle rapid wheels
      const now = performance.now();
      if (now - last < 120) return;
      last = now;
      e.preventDefault();
      const ids = WEAPON_ORDER as WeaponId[];
      const idx = ids.indexOf(selectedWeapon ?? (hud.chosenWeaponPreview ?? hud.weapon));
      const dir = e.deltaY > 0 ? 1 : -1;
      const next = ids[(idx + dir + ids.length) % ids.length];
      if (next) {
        setSelectedWeapon(next);
        net.send({ t: "choose_loadout", weapon: next });
        patchHud({ chosenWeaponPreview: next }, true);
      }
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, [screen, hud.alive, hud.matchState, selectedWeapon, hud.chosenWeaponPreview, hud.weapon]);

  const updateSetting = (patch: Partial<GameSettings>) => {
    setSettings(patch);
    setLocalSettings(getSettings());
  };

  const ensureConnected = () => {
    if (net.status !== "open") connect(name);
  };

  const doCreate = (mode: GameMode) => {
    audio.resume();
    audio.play("ui");
    setSettings({ name });
    ensureConnected();
    window.setTimeout(() => net.send({ t: "create_room", mode }), net.status === "open" ? 0 : 350);
  };

  const doJoin = () => {
    audio.play("ui");
    if (joinCode.trim().length < 4) {
      setError("INVALID ROOM CODE");
      return;
    }
    setSettings({ name });
    ensureConnected();
    window.setTimeout(() => net.send({ t: "join_room", code: joinCode.toUpperCase() }), net.status === "open" ? 0 : 350);
  };

  const doStartAiMatch = () => {
    audio.resume();
    audio.play("ui");
    setSettings({ name });
    void net.startAiMatch(name, aiMode, aiDifficulty);
  };

  const leaveToMenu = () => {
    net.send({ t: "leave_room" });
    setRoom(null);
    setPaused(false);
    setScreen("menu");
    resetHud();
  };

  const me = room?.players.find((p) => p.id === net.playerId) ?? null;
  const isHost = !!me?.isHost;
  const teamA = room?.players.filter((p) => p.team === "A") ?? [];
  const teamB = room?.players.filter((p) => p.team === "B") ?? [];

  /* ---------------------------- render ---------------------------- */

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-background">
      {/* 3D mount — always present in match screen */}
      {screen === "match" && <div ref={mountRef} className="absolute inset-0" />}

      {screen === "match" && <MatchHud hud={hud} showScoreboard={scoreboard || hud.matchState === "match_end"} />}

      {screen === "match" && countdownLabel && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
          <span className="font-display text-8xl font-bold tracking-widest text-primary drop-shadow-lg">
            {countdownLabel}
          </span>
        </div>
      )}

      {screen === "match" && loadingMap && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-background">
          <p className="font-display text-xl tracking-[0.3em] text-muted-foreground">LOADING MAP…</p>
        </div>
      )}

      {screen === "match" && !hud.alive && hud.matchState === "playing" && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-destructive/10 p-4">
          <div className="panel w-full max-w-2xl">
            <h3 className="font-display text-3xl tracking-widest text-destructive">ELIMINATED</h3>
            {hud.eliminatedBy && <div className="text-sm text-foreground/80 mb-2">by {hud.eliminatedBy}</div>}
            <div className="flex items-center gap-3 mb-3">
              {/** prefer sprite if available, otherwise generated image. When dead show optimistic preview if present */}
              <WeaponPreview weapon={hud.chosenWeaponPreview ?? hud.weapon} />
              <div className="text-lg text-foreground">Current: {WEAPONS[hud.weapon]?.name ?? hud.weapon}</div>
            </div>
            <div className="text-sm text-muted-foreground mb-2">Choose your next loadout by clicking a weapon</div>
            <LoadoutPanel selected={selectedWeapon} onSelect={(w) => {
              setSelectedWeapon(w as any);
              net.send({ t: "choose_loadout", weapon: w as any });
              // optimistic preview so UI doesn't revert while server confirms
              patchHud({ chosenWeaponPreview: w as any }, true);
            }} />
          </div>
        </div>
      )}

      {/* ---------- menu ---------- */}
      {screen === "menu" && (
        <div
          className="absolute inset-0 z-20 overflow-y-auto bg-background bg-cover bg-center bg-no-repeat"
          style={{
            backgroundImage:
              "linear-gradient(90deg, rgba(8, 10, 14, 0.86) 0%, rgba(8, 10, 14, 0.58) 48%, rgba(8, 10, 14, 0.76) 100%), url('/assets/Background.png')",
          }}
        >
          <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col justify-center gap-8 px-6 py-12">
            <header>
              <p className="font-display text-sm tracking-[0.5em] text-primary">ARENA FPS</p>
              <h1 className="font-display text-6xl font-bold tracking-tight text-foreground md:text-7xl">
                RIFTLINE
              </h1>
              <p className="mt-2 max-w-xl text-muted-foreground">
                Fast, readable 5v5 arena combat on {MAP_NAME}. Server-authoritative multiplayer, up to{" "}
                {MAX_PLAYERS} players.
              </p>
            </header>

            {isMobile && (
              <p className="rounded-md border border-border bg-card px-4 py-3 text-sm text-foreground">
                Desktop keyboard and mouse recommended for the best experience.
              </p>
            )}

            <div className="grid gap-6 md:grid-cols-[1.3fr_1fr]">
              <section className="panel space-y-4">
                <label className="block text-xs font-semibold tracking-widest text-muted-foreground">
                  CALLSIGN
                  <input
                    value={name}
                    maxLength={16}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-base text-foreground outline-none focus:border-primary"
                  />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <button className="btn-primary" onClick={() => doCreate("tdm")}>
                    CREATE ROOM · TDM
                  </button>
                  <button className="btn-primary" onClick={() => doCreate("ffa")}>
                    CREATE ROOM · FFA
                  </button>
                  <button className="btn-accent sm:col-span-2" onClick={() => setScreen("aiSetup")}>
                    AI MATCH
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    value={joinCode}
                    placeholder="ROOM CODE"
                    maxLength={6}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 font-display tracking-[0.3em] text-foreground outline-none focus:border-primary"
                  />
                  <button className="btn-outline whitespace-nowrap" onClick={doJoin}>
                    JOIN ROOM
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button className="btn-ghost" onClick={() => setShowSettings(true)}>
                    SETTINGS
                  </button>
                  <button className="btn-ghost" onClick={() => setShowHelp(true)}>
                    HOW TO PLAY
                  </button>
                  <button className="btn-ghost" onClick={() => engineRef.current?.toggleFullscreen() ?? document.documentElement.requestFullscreen?.()}>
                    FULLSCREEN
                  </button>
                </div>
              </section>

              <aside className="panel space-y-3 text-sm">
                <h2 className="font-display text-lg tracking-wide text-foreground">PROFILE</h2>
                <dl className="grid grid-cols-2 gap-y-1 text-muted-foreground">
                  <dt>Matches</dt><dd className="text-right text-foreground">{profile.gamesPlayed}</dd>
                  <dt>Kills</dt><dd className="text-right text-foreground">{profile.kills}</dd>
                  <dt>Deaths</dt><dd className="text-right text-foreground">{profile.deaths}</dd>
                  <dt>Wins</dt><dd className="text-right text-foreground">{profile.wins}</dd>
                  <dt>Losses</dt><dd className="text-right text-foreground">{profile.losses}</dd>
                </dl>
                <div className="border-t border-border pt-3 text-xs">
                  <p className="text-muted-foreground">
                    Server:{" "}
                    <span className={status === "open" ? "text-primary" : "text-destructive"}>
                      {status.toUpperCase()} {statusDetail}
                    </span>
                  </p>
                  {status !== "open" && (
                    <button className="btn-ghost mt-2" onClick={() => net.retryNow(name)}>
                      CONNECT
                    </button>
                  )}
                </div>
              </aside>
            </div>
          </div>
        </div>
      )}

      {screen === "aiSetup" && (
        <div className="absolute inset-0 z-20 overflow-y-auto bg-[radial-gradient(circle_at_20%_10%,var(--menu-glow),transparent_60%)]">
          <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col justify-center gap-8 px-6 py-12">
            <header>
              <p className="font-display text-sm tracking-[0.5em] text-primary">SINGLE PLAYER</p>
              <h1 className="font-display text-5xl font-bold tracking-tight text-foreground">AI MATCH</h1>
              <p className="mt-2 text-muted-foreground">
                Fight AI bots on {MAP_NAME}. Choose a mode and difficulty.
              </p>
            </header>

            <section className="space-y-3">
              <p className="text-xs font-semibold tracking-widest text-muted-foreground">GAME MODE</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectCard
                  title="TEAM DEATHMATCH"
                  subtitle="Blue vs Red with bots"
                  active={aiMode === "tdm"}
                  onClick={() => setAiMode("tdm")}
                />
                <SelectCard
                  title="FREE FOR ALL"
                  subtitle="Every fighter for themselves"
                  active={aiMode === "ffa"}
                  onClick={() => setAiMode("ffa")}
                />
              </div>
            </section>

            <section className="space-y-3">
              <p className="text-xs font-semibold tracking-widest text-muted-foreground">DIFFICULTY</p>
              <div className="grid gap-4 sm:grid-cols-3">
                <SelectCard
                  title="EASY"
                  subtitle="Slower, forgiving bots"
                  active={aiDifficulty === "easy"}
                  onClick={() => setAiDifficulty("easy")}
                />
                <SelectCard
                  title="MEDIUM"
                  subtitle="Balanced accuracy and pace"
                  active={aiDifficulty === "medium"}
                  onClick={() => setAiDifficulty("medium")}
                />
                <SelectCard
                  title="HARD"
                  subtitle="Fast, sharp, aggressive"
                  active={aiDifficulty === "hard"}
                  onClick={() => setAiDifficulty("hard")}
                />
              </div>
            </section>

            <div className="flex gap-3">
              <button className="btn-primary flex-1" onClick={doStartAiMatch}>
                START MATCH
              </button>
              <button className="btn-ghost" onClick={() => setScreen("menu")}>
                BACK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- lobby ---------- */}
      {screen === "lobby" && room && (
        <div
          className="absolute inset-0 z-20 overflow-y-auto bg-background bg-cover bg-center bg-no-repeat"
          style={{
            backgroundImage:
              "linear-gradient(90deg, rgba(8, 10, 14, 0.86) 0%, rgba(8, 10, 14, 0.58) 48%, rgba(8, 10, 14, 0.76) 100%), url('/assets/Background.png')",
          }}
        >
          <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col justify-center gap-6 px-6 py-12">
            <div className="panel flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs tracking-[0.4em] text-muted-foreground">ROOM CODE</p>
                <p className="font-display text-5xl font-bold tracking-[0.25em] text-primary">{room.code}</p>
              </div>
            <div className="flex flex-wrap gap-2">
                <button
                  className="btn-outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(room.code);
                    } catch {
                      /* clipboard blocked */
                    }
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? "COPIED" : "COPY CODE"}
                </button>
                {isHost && (
                  <button
                    className="btn-ghost"
                    onClick={() => net.send({ t: "set_mode", mode: room.settings.mode === "tdm" ? "ffa" : "tdm" })}
                  >
                    MODE: {room.settings.mode === "tdm" ? "TEAM DEATHMATCH" : "FREE FOR ALL"}
                  </button>
                )}
                {!isHost && (
                  <span className="btn-ghost cursor-default">
                    MODE: {room.settings.mode === "tdm" ? "TEAM DEATHMATCH" : "FREE FOR ALL"}
                  </span>
                )}
              </div>
            </div>

            <p className="font-display tracking-widest text-muted-foreground">
              {room.players.length} PLAYER{room.players.length === 1 ? "" : "S"} · MIN {room.settings.minPlayers} ·{" "}
              {MAP_NAME} · KILL LIMIT {room.settings.killLimit}
            </p>

            {room.settings.mode === "tdm" ? (
              <div className="grid gap-4 md:grid-cols-2">
                <TeamPanel title="TEAM A" players={teamA} tone="a" />
                <TeamPanel title="TEAM B" players={teamB} tone="b" />
              </div>
            ) : (
              <TeamPanel title="PLAYERS" players={room.players} tone="a" />
            )}

            <div className="flex flex-wrap gap-2">
              {isHost ? (
                <button className="btn-primary" onClick={() => net.send({ t: "start_match" })}>
                  START MATCH
                </button>
              ) : (
                <button className="btn-outline" onClick={() => net.send({ t: "set_ready", ready: !me?.ready })}>
                  {me?.ready ? "READY ✓" : "READY UP"}
                </button>
              )}
              <button className="btn-ghost" onClick={() => setShowSettings(true)}>
                SETTINGS
              </button>
              <button className="btn-ghost" onClick={leaveToMenu}>
                LEAVE ROOM
              </button>
            </div>
            <div className="mt-6">
              <LoadoutPanel selected={selectedWeapon} onSelect={(w) => {
                setSelectedWeapon(w as any);
                net.send({ t: "choose_loadout", weapon: w as any });
              }} />
            </div>
          </div>
        </div>
      )}

      {/* ---------- match end ---------- */}
      {screen === "end" && endInfo && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-background/92 px-6">
          <div className="panel w-full max-w-2xl space-y-4">
            {(() => {
              const meta = endInfo.room.players.find((p) => p.id === net.playerId);
              const won =
                endInfo.room.settings.mode === "tdm"
                  ? endInfo.winner === (meta?.team ?? "A")
                  : endInfo.winner === net.playerId;
              return (
                <h2 className={`font-display text-5xl font-bold tracking-widest ${won ? "text-primary" : "text-destructive"}`}>
                  {won ? "VICTORY" : "DEFEAT"}
                </h2>
              );
            })()}
            {endInfo.room.settings.mode === "tdm" && (
              <p className="font-display text-2xl text-foreground">
                TEAM A {endInfo.room.scoreA} — {endInfo.room.scoreB} TEAM B
              </p>
            )}
            <ScoreTable players={endInfo.room.players} />
            <div className="flex gap-2">
              <button
                className="btn-primary"
                onClick={() => {
                  net.send({ t: "respawn" });
                  setScreen("lobby");
                }}
              >
                RETURN TO LOBBY
              </button>
              <button className="btn-ghost" onClick={leaveToMenu}>
                MAIN MENU
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- pause ---------- */}
      {screen === "match" && paused && hud.matchState !== "match_end" && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-background/85 px-6">
          <div className="panel w-full max-w-sm space-y-3">
            <h2 className="font-display text-3xl tracking-widest text-foreground">PAUSED</h2>
            {!confirmLeave ? (
              <>
                <button
                  className="btn-primary w-full"
                  onClick={() => {
                    setPaused(false);
                    engineRef.current?.requestPointerLock();
                  }}
                >
                  RESUME
                </button>
                <button className="btn-outline w-full" onClick={() => setShowSettings(true)}>
                  SETTINGS
                </button>
                <button className="btn-ghost w-full" onClick={() => setShowHelp(true)}>
                  HOW TO PLAY
                </button>
                <button className="btn-ghost w-full" onClick={() => engineRef.current?.toggleFullscreen()}>
                  FULLSCREEN
                </button>
                <button className="btn-ghost w-full" onClick={() => setConfirmLeave(true)}>
                  LEAVE MATCH
                </button>
              </>
            ) : (
              <>
                <p className="font-display text-lg tracking-widest text-foreground">LEAVE MATCH?</p>
                <div className="flex gap-2">
                  <button className="btn-primary flex-1" onClick={leaveToMenu}>
                    YES
                  </button>
                  <button className="btn-ghost flex-1" onClick={() => setConfirmLeave(false)}>
                    NO
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ---------- overlays ---------- */}
      {showSettings && (
        <SettingsPanel
          settings={settings}
          onChange={updateSetting}
          onClose={() => setShowSettings(false)}
          onFullscreen={() => engineRef.current?.toggleFullscreen() ?? document.documentElement.requestFullscreen?.()}
        />
      )}
      {showHelp && <HelpPanel onClose={() => setShowHelp(false)} />}

      {error && (
        <div className="absolute left-1/2 top-6 z-50 -translate-x-1/2 rounded-md border border-destructive bg-card px-4 py-2 font-display tracking-widest text-destructive">
          {error}
        </div>
      )}

      {(status === "reconnecting" || status === "lost") && (
        <div className="absolute bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-md border border-border bg-card px-4 py-2 text-sm text-foreground">
          {status === "reconnecting" ? `RECONNECTING… ${statusDetail}` : "CONNECTION LOST"}
          {status === "lost" && (
            <button className="btn-ghost ml-3" onClick={leaveToMenu}>
              RETURN TO MENU
            </button>
          )}
        </div>
      )}

      {/* {screen === "match" && !locked && !paused && hud.matchState === "playing" && ( */}
      {screen === "match" && hud.alive && !locked && !paused && hud.matchState === "playing" && (
        <button
          className="absolute inset-0 z-30 flex items-center justify-center bg-background/40 font-display text-xl tracking-widest text-foreground"
          onClick={() => engineRef.current?.requestPointerLock()}
        >
          LEFT CLICK TO RESPAWN AGAIN !!! 
        
        </button>
      )}
    </div>
  );
}

function WeaponPreview({ weapon }: { weapon: string }) {
  const [gunskinUrl, setGunskinUrl] = useState<string | null>(null);
  const [spriteOk, setSpriteOk] = useState(false);

  useEffect(() => {
    let mounted = true;
    // check per-weapon gunskin first, trying common capitalization and extension variants
    const base = weapon;
    const caps = base[0].toUpperCase() + base.slice(1);
    const gunVariants = [
      `/assets/weapons/gunskins/${base}.png`,
      `/assets/weapons/gunskins/${base}.webp`,
      `/assets/weapons/gunskins/${base}.svg`,
      `/assets/weapons/gunskins/${caps}.png`,
      `/assets/weapons/gunskins/${caps}.webp`,
      `/assets/weapons/gunskins/${caps}.svg`,
    ];
    let gi = 0;
    const gunImg = new Image();
    gunImg.onload = () => {
      if (!mounted) return;
      // record the successful url so we render the exact working file
      setGunskinUrl(gunVariants[gi]);
    };
    gunImg.onerror = () => {
      gi += 1;
      if (gi < gunVariants.length) {
        gunImg.src = gunVariants[gi];
      } else {
        if (mounted) setGunskinUrl(null);
      }
    };
    gunImg.src = gunVariants[0];

    // also check for sprite sheet availability
    const spriteImg = new Image();
    spriteImg.onload = () => {
      if (mounted) setSpriteOk(true);
    };
    spriteImg.onerror = () => {
      if (mounted) setSpriteOk(false);
    };
    spriteImg.src = "/assets/weapons/sprite.png";

    return () => {
      mounted = false;
    };
  }, [weapon]);

  if (gunskinUrl) {
    return <img src={gunskinUrl} alt={weapon} className="w-20 h-12 rounded-md border object-cover" />;
  }

  if (spriteOk) {
    return <div style={getSpriteStyle(weapon as any)} className="w-20 h-12 rounded-md border" />;
  }

  return <img src={weaponIconSrc(weapon as any)} className="w-20 h-12 rounded-md border object-cover" />;
}

/* ------------------------------ sub-components ------------------------------ */

function TeamPanel({ title, players, tone }: { title: string; players: PlayerMeta[]; tone: "a" | "b" }) {
  return (
    <section className="panel">
      <h3 className={`font-display tracking-widest ${tone === "a" ? "text-primary" : "text-accent-foreground"}`}>
        {title} <span className="text-muted-foreground">({players.length}/{MAX_TEAM_SIZE})</span>
      </h3>
      <ul className="mt-2 space-y-1 text-sm">
        {players.map((p) => (
          <li key={p.id} className="flex items-center justify-between rounded bg-muted px-2 py-1">
            <span className="text-foreground">
              {p.name} {p.isHost && <span className="text-xs text-primary">HOST</span>}
              {p.isBot && <span className="text-xs text-muted-foreground"> BOT</span>}
              {!p.connected && <span className="text-xs text-destructive"> DISCONNECTED</span>}
            </span>
            <span className="text-xs text-muted-foreground">{p.ready ? "READY" : ""}</span>
          </li>
        ))}
        {players.length === 0 && <li className="px-2 py-1 text-muted-foreground">Empty</li>}
      </ul>
    </section>
  );
}

function SelectCard({
  title,
  subtitle,
  active,
  onClick,
}: {
  title: string;
  subtitle: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`panel text-left transition-all ${
        active ? "border-primary ring-2 ring-primary" : "border-border opacity-80 hover:opacity-100"
      }`}
    >
      <p className="font-display text-lg tracking-widest text-foreground">{title}</p>
      <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
    </button>
  );
}

function ScoreTable({ players }: { players: PlayerMeta[] }) {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  return (
    <table className="w-full text-sm">
      <thead className="text-xs tracking-widest text-muted-foreground">
        <tr>
          <th className="text-left">PLAYER</th>
          <th>TEAM</th>
          <th>K</th>
          <th>D</th>
          <th>SCORE</th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((p) => (
          <tr key={p.id} className={p.id === net.playerId ? "text-primary" : "text-foreground"}>
            <td className="py-0.5 text-left">{p.name}</td>
            <td className="text-center">{p.team ?? "—"}</td>
            <td className="text-center">{p.kills}</td>
            <td className="text-center">{p.deaths}</td>
            <td className="text-center">{p.score}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MatchHud({ hud, showScoreboard }: { hud: HudSnapshot; showScoreboard: boolean }) {
  const cfg = WEAPONS[hud.weapon];
  return (
    <>
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between p-4">
        <div className="hud-card">
          {hud.mode === "tdm" ? (
            <span className="font-display text-lg tracking-widest">
              <span className="text-primary">A {hud.scoreA}</span>
              <span className="mx-2 text-muted-foreground">—</span>
              <span className="text-[oklch(0.66_0.14_55)]">{hud.scoreB} B</span>
            </span>
          ) : (
            <span className="font-display text-lg tracking-widest text-foreground">FREE FOR ALL</span>
          )}
        </div>
        <div className="hud-card font-display text-xl tracking-widest text-foreground">
          {fmtTime(hud.timeLeftMs)}
        </div>
        <div className="w-40 space-y-1 text-right">
          {hud.killFeed.map((k) => (
            <div key={k.id} className="hud-card text-xs">
              <span className="text-primary">{k.killer}</span>{" "}
              <span className="text-muted-foreground">✕ {WEAPONS[k.weapon].name.split(" ")[0]}{k.headshot ? " ⌖" : ""}</span>{" "}
              <span className="text-foreground">{k.victim}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-between p-4">
        <div className="hud-card w-48">
          <p className="text-xs tracking-widest text-muted-foreground">HEALTH</p>
          <p className="font-display text-3xl font-bold text-foreground">{Math.max(0, hud.health)}</p>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded bg-muted">
            <div
              className="h-full rounded bg-primary transition-[width] duration-150"
              style={{ width: `${Math.max(0, Math.min(100, hud.health))}%` }}
            />
          </div>
        </div>
        <div className="hud-card text-right">
          <p className="text-xs tracking-widest text-muted-foreground">{cfg.name.toUpperCase()}</p>
          <p className="font-display text-3xl font-bold text-foreground">
            {hud.reloading ? "RELOADING…" : `${hud.mag} / ${hud.reserve}`}
          </p>
        </div>
      </div>

      {hud.damageFromDir !== null && (
        <div
          className="pointer-events-none absolute left-1/2 top-1/2 z-20 h-40 w-40 -translate-x-1/2 -translate-y-1/2"
          style={{ transform: `translate(-50%,-50%) rotate(${(hud.damageFromDir * 180) / Math.PI}deg)` }}
        >
          <div className="mx-auto h-2 w-16 rounded bg-destructive/80" />
        </div>
      )}

      {getSettings().showDebug && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded bg-card/90 px-2 py-1 text-xs text-muted-foreground">
          FPS {hud.fps} · PING {hud.ping}ms · PLAYERS {hud.players.length} · {hud.matchState.toUpperCase()} ·{" "}
          {hud.connected ? "NET OK" : "NET DOWN"}
        </div>
      )}

      {showScoreboard && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-background/70 p-8">
          <div className="panel w-full max-w-2xl">
            <h3 className="font-display text-2xl tracking-widest text-foreground">SCOREBOARD</h3>
            <ScoreTable players={hud.players} />
          </div>
        </div>
      )}
    </>
  );
}

function SettingsPanel({
  settings,
  onChange,
  onClose,
  onFullscreen,
}: {
  settings: GameSettings;
  onChange: (p: Partial<GameSettings>) => void;
  onClose: () => void;
  onFullscreen: () => void;
}) {
  const row = (label: string, node: React.ReactNode) => (
    <label className="flex items-center justify-between gap-4 py-1 text-sm text-foreground">
      <span className="text-muted-foreground">{label}</span>
      {node}
    </label>
  );
  const slider = (key: keyof GameSettings, min: number, max: number, step: number) => (
    <span className="flex items-center gap-2">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={settings[key] as number}
        onChange={(e) => onChange({ [key]: Number(e.target.value) } as Partial<GameSettings>)}
        className="w-40 accent-[oklch(0.62_0.11_186)]"
      />
      <span className="w-10 text-right">{Number(settings[key]).toFixed(step < 1 ? 2 : 0)}</span>
    </span>
  );
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-background/90 p-6">
      <div className="panel w-full max-w-md space-y-1">
        <h3 className="font-display text-2xl tracking-widest text-foreground">SETTINGS</h3>
        {row("Mouse sensitivity", slider("sensitivity", 0.1, 4, 0.05))}
        {row("Field of view", slider("fov", 70, 110, 1))}
        {row("Crosshair size", slider("crosshairSize", 0.5, 2, 0.1))}
        {row("Master volume", slider("masterVolume", 0, 1, 0.05))}
        {row("Effects volume", slider("effectsVolume", 0, 1, 0.05))}
        {row("Music volume", slider("musicVolume", 0, 1, 0.05))}
        {row(
          "Graphics quality",
          <select
            value={settings.quality}
            onChange={(e) => onChange({ quality: e.target.value as GameSettings["quality"] })}
            className="rounded border border-input bg-background px-2 py-1"
          >
            <option value="low">LOW</option>
            <option value="medium">MEDIUM</option>
            <option value="high">HIGH</option>
          </select>,
        )}
        {row(
          "Debug overlay",
          <input
            type="checkbox"
            checked={settings.showDebug}
            onChange={(e) => onChange({ showDebug: e.target.checked })}
          />,
        )}
        <div className="flex gap-2 pt-3">
          <button className="btn-outline" onClick={onFullscreen}>
            FULLSCREEN
          </button>
          <button className="btn-primary flex-1" onClick={onClose}>
            CLOSE
          </button>
        </div>
      </div>
    </div>
  );
}

function HelpPanel({ onClose }: { onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-background/90 p-6">
      <div className="panel w-full max-w-md space-y-2 text-sm text-foreground">
        <h3 className="font-display text-2xl tracking-widest">HOW TO PLAY</h3>
        <ul className="space-y-1 text-muted-foreground">
          <li><b className="text-foreground">WASD</b> move · <b className="text-foreground">SHIFT</b> sprint · <b className="text-foreground">CTRL</b> crouch · <b className="text-foreground">SPACE</b> jump</li>
          <li><b className="text-foreground">Left click</b> fire · <b className="text-foreground">Right click</b> aim · <b className="text-foreground">R</b> reload</li>
          <li><b className="text-foreground">1–5 / wheel</b> switch weapons</li>
          <li><b className="text-foreground">TAB</b> scoreboard · <b className="text-foreground">ESC</b> pause</li>
        </ul>
        <button className="btn-primary w-full" onClick={onClose}>
          CLOSE
        </button>
      </div>
    </div>
  );
}
