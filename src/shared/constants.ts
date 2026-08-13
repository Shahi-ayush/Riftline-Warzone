/** Gameplay tuning shared by client prediction and server authority. */

export const TICK_RATE = 30;
export const TICK_MS = 1000 / TICK_RATE;
export const INPUT_SEND_RATE = 40;

export const PLAYER_RADIUS = 0.4;
export const PLAYER_HEIGHT = 1.8;
export const PLAYER_CROUCH_HEIGHT = 1.2;
export const EYE_OFFSET = 0.15; // below top of head

export const WALK_SPEED = 4.2;
export const SPRINT_MULT = 1.25;
export const CROUCH_MULT = 0.6;
export const ADS_MULT = 0.72;

export const GROUND_ACCEL = 60;
export const AIR_ACCEL = 9;
export const GROUND_FRICTION = 11;
export const AIR_DRAG = 0.4;
export const GRAVITY = 22;
export const JUMP_VELOCITY = 7.2;
export const STEP_HEIGHT = 0.5;
export const MAX_PITCH = Math.PI / 2 - 0.02;

export const MAX_HEALTH = 100;
export const RESPAWN_MS = 3000;
export const SPAWN_INVINCIBILITY_MS = 3000; // 3-second post-spawn invincibility
export const HEALTH_REGEN_DELAY_MS = 3000;  // wait 3s after last damage before regen starts
export const HEALTH_REGEN_PER_SEC = 15;     // HP restored per second during regen
export const COUNTDOWN_MS = 4000;
export const DEFAULT_MATCH_MS = 10 * 60 * 1000;
export const DEFAULT_KILL_LIMIT = 50;
export const MAX_PLAYERS = 10;
export const MAX_TEAM_SIZE = 5;
export const EMPTY_ROOM_TTL_MS = 30_000;
export const HEARTBEAT_MS = 5000;
export const CONNECTION_TIMEOUT_MS = 20_000;
export const RECONNECT_GRACE_MS = 30_000;

/** anti-cheat tolerances */
export const MAX_CMD_DT_MS = 60;
export const MAX_CMDS_PER_PACKET = 12;
export const MAX_ORIGIN_DEVIATION = 2.5;
export const FIRE_RATE_TOLERANCE_MS = 25;
