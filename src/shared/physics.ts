import {
  AIR_ACCEL,
  ADS_MULT,
  CROUCH_MULT,
  GRAVITY,
  GROUND_ACCEL,
  GROUND_FRICTION,
  JUMP_VELOCITY,
  PLAYER_CROUCH_HEIGHT,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  SPRINT_MULT,
  STEP_HEIGHT,
  WALK_SPEED,
} from "./constants";
import { MAP_BOXES, MAP_HALF, type Box } from "./map";
import {
  KEY_ADS,
  KEY_BACK,
  KEY_CROUCH,
  KEY_FWD,
  KEY_JUMP,
  KEY_LEFT,
  KEY_RIGHT,
  KEY_SPRINT,
} from "./types";

export interface PhysicsState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  onGround: boolean;
  crouching: boolean;
  height: number;
}

export function createPhysicsState(pos: [number, number, number]): PhysicsState {
  const ground = highestTopUnder(pos[0], pos[1], pos[2]);
  const onGround = pos[1] <= ground + 0.05;
  return {
    x: pos[0],
    y: onGround ? ground : pos[1],
    z: pos[2],
    vx: 0,
    vy: 0,
    vz: 0,
    onGround,
    crouching: false,
    height: PLAYER_HEIGHT,
  };
}

const COLLIDERS: Box[] = MAP_BOXES.filter((b) => b.kind !== "floor");

function overlaps(
  px: number,
  py: number,
  pz: number,
  height: number,
  b: Box,
): boolean {
  return (
    Math.abs(px - b.c[0]) < b.h[0] + PLAYER_RADIUS &&
    Math.abs(pz - b.c[2]) < b.h[2] + PLAYER_RADIUS &&
    py < b.c[1] + b.h[1] &&
    py + height > b.c[1] - b.h[1]
  );
}

export function highestTopUnder(px: number, py: number, pz: number): number {
  let top = 0;
  for (const b of COLLIDERS) {
    if (
      Math.abs(px - b.c[0]) < b.h[0] + PLAYER_RADIUS &&
      Math.abs(pz - b.c[2]) < b.h[2] + PLAYER_RADIUS
    ) {
      const t = b.c[1] + b.h[1];
      if (t <= py + STEP_HEIGHT + 0.01 && t > top) top = t;
    }
  }
  return top;
}

/**
 * Adjust a desired spawn position so the player does not start overlapping
 * map colliders. If the given position lies within a collider, raise y to
 * sit on top of the highest overlapping collider.
 */
export function resolveSpawnPosition(px: number, py: number, pz: number, height = PLAYER_HEIGHT): [number, number, number] {
  let outY = py;
  for (const b of COLLIDERS) {
    if (Math.abs(px - b.c[0]) < b.h[0] + PLAYER_RADIUS && Math.abs(pz - b.c[2]) < b.h[2] + PLAYER_RADIUS) {
      const top = b.c[1] + b.h[1];
      // if our feet are below the top (i.e. overlapping vertically), move above
      if (outY < top + 0.05) outY = top + 0.05;
    }
  }
  return [px, outY, pz];
}

/** Resolve horizontal movement axis-by-axis, allowing small step-ups. */
function moveAxis(s: PhysicsState, dx: number, dz: number) {
  // X
  if (dx !== 0) {
    const nx = s.x + dx;
    let blocked = false;
    for (const b of COLLIDERS) {
      if (overlaps(nx, s.y, s.z, s.height, b)) {
        const top = b.c[1] + b.h[1];
        if (s.onGround && top - s.y <= STEP_HEIGHT) {
          s.y = top;
        } else {
          blocked = true;
          break;
        }
      }
    }
    if (!blocked) s.x = nx;
    else s.vx = 0;
  }
  // Z
  if (dz !== 0) {
    const nz = s.z + dz;
    let blocked = false;
    for (const b of COLLIDERS) {
      if (overlaps(s.x, s.y, nz, s.height, b)) {
        const top = b.c[1] + b.h[1];
        if (s.onGround && top - s.y <= STEP_HEIGHT) {
          s.y = top;
        } else {
          blocked = true;
          break;
        }
      }
    }
    if (!blocked) s.z = nz;
    else s.vz = 0;
  }
  // clamp to arena
  const lim = MAP_HALF - 1 - PLAYER_RADIUS;
  s.x = Math.max(-lim, Math.min(lim, s.x));
  s.z = Math.max(-lim, Math.min(lim, s.z));
}

function moveVertical(s: PhysicsState, dy: number) {
  const ny = s.y + dy;
  if (dy <= 0) {
    let ground = 0;
    for (const b of COLLIDERS) {
      const withinXZ =
        Math.abs(s.x - b.c[0]) < b.h[0] + PLAYER_RADIUS &&
        Math.abs(s.z - b.c[2]) < b.h[2] + PLAYER_RADIUS;
      if (!withinXZ) continue;
      const top = b.c[1] + b.h[1];
      if (top <= s.y + 0.001 && top > ground) ground = top;
    }
    if (ny <= ground) {
      s.y = ground;
      s.vy = 0;
      s.onGround = true;
    } else {
      s.y = ny;
      s.onGround = false;
    }
  } else {
    // moving up: check ceilings
    let hit = false;
    for (const b of COLLIDERS) {
      if (overlaps(s.x, ny, s.z, s.height, b)) {
        const bottom = b.c[1] - b.h[1];
        if (bottom >= s.y + s.height - 0.05) {
          hit = true;
          break;
        }
      }
    }
    if (hit) {
      s.vy = 0;
    } else {
      s.y = ny;
      s.onGround = false;
    }
  }
}

export interface StepResult {
  landed: boolean;
  jumped: boolean;
  speed: number;
}

/**
 * Advance one player by dtMs using an input bitmask. Deterministic and shared
 * between the client (prediction) and the server (authority).
 */
export function stepPlayer(
  s: PhysicsState,
  keys: number,
  yaw: number,
  dtMs: number,
  weaponSpeedMult = 1,
): StepResult {
  const dt = Math.min(dtMs, 60) / 1000;
  const wasAir = !s.onGround;
  let jumped = false;

  const wantCrouch = (keys & KEY_CROUCH) !== 0;
  const ads = (keys & KEY_ADS) !== 0;
  const forward = (keys & KEY_FWD) !== 0;
  const back = (keys & KEY_BACK) !== 0;
  const left = (keys & KEY_LEFT) !== 0;
  const right = (keys & KEY_RIGHT) !== 0;
  const moving = forward || back || left || right;
  const sprinting = (keys & KEY_SPRINT) !== 0 && forward && !wantCrouch && !ads && s.onGround;

  // crouch resolution (uncrouch only if there is head room)
  if (wantCrouch) {
    s.crouching = true;
    s.height = PLAYER_CROUCH_HEIGHT;
  } else if (s.crouching) {
    let blocked = false;
    for (const b of COLLIDERS) {
      if (overlaps(s.x, s.y, s.z, PLAYER_HEIGHT, b)) {
        blocked = true;
        break;
      }
    }
    if (!blocked) {
      s.crouching = false;
      s.height = PLAYER_HEIGHT;
    }
  }

  let target = WALK_SPEED * weaponSpeedMult;
  if (sprinting) target *= SPRINT_MULT;
  if (s.crouching) target *= CROUCH_MULT;
  if (ads && !sprinting) target *= ADS_MULT;
  if (back && !forward) target *= 0.85;

  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  let ix = 0;
  let iz = 0;
  if (forward) iz -= 1;
  if (back) iz += 1;
  if (left) ix -= 1;
  if (right) ix += 1;
  const len = Math.hypot(ix, iz) || 1;
  ix /= len;
  iz /= len;
  // yaw 0 looks toward -Z. Right vector = (cos(yaw), 0, -sin(yaw)),
  // forward vector = (-sin(yaw), 0, -cos(yaw)); wish = ix*right - iz*forward.
  const wishX = ix * cos + iz * sin;
  const wishZ = -ix * sin + iz * cos;

  const accel = s.onGround ? GROUND_ACCEL : AIR_ACCEL;
  if (moving) {
    s.vx += wishX * accel * dt;
    s.vz += wishZ * accel * dt;
    const sp = Math.hypot(s.vx, s.vz);
    if (sp > target) {
      const scale = s.onGround ? target / sp : Math.max(target / sp, 0.999);
      s.vx *= scale;
      s.vz *= scale;
    }
  }

  if (s.onGround) {
    if (!moving) {
      const f = Math.max(0, 1 - GROUND_FRICTION * dt);
      s.vx *= f;
      s.vz *= f;
      if (Math.hypot(s.vx, s.vz) < 0.05) {
        s.vx = 0;
        s.vz = 0;
      }
    }
    if ((keys & KEY_JUMP) !== 0) {
      s.vy = JUMP_VELOCITY;
      s.onGround = false;
      jumped = true;
    }
  }

  if (!s.onGround) s.vy -= GRAVITY * dt;

  moveAxis(s, s.vx * dt, s.vz * dt);
  moveVertical(s, s.vy * dt);

  if (s.onGround && s.vy <= 0) {
    const top = highestTopUnder(s.x, s.y, s.z);
    if (Math.abs(s.y - top) > 0.02 && s.y - top < STEP_HEIGHT) s.y = top;
  }

  if (s.y < -8) {
    s.y = 0;
    s.vy = 0;
    s.onGround = true;
  }

  return { landed: wasAir && s.onGround, jumped, speed: Math.hypot(s.vx, s.vz) };
}

export function eyeHeight(s: PhysicsState): number {
  return s.height - 0.15;
}

export function isSprintingState(keys: number, onGround: boolean): boolean {
  return (
    (keys & KEY_SPRINT) !== 0 &&
    (keys & KEY_FWD) !== 0 &&
    (keys & KEY_CROUCH) === 0 &&
    (keys & KEY_ADS) === 0 &&
    onGround
  );
}

/** Ray vs axis-aligned map geometry. Returns distance or Infinity. */
export function raycastMap(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
): number {
  let best = maxDist;
  for (const b of MAP_BOXES) {
    const t = rayBox(ox, oy, oz, dx, dy, dz, b);
    if (t !== null && t < best) best = t;
  }
  return best;
}

function rayBox(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  b: Box,
): number | null {
  const o: [number, number, number] = [ox, oy, oz];
  const d: [number, number, number] = [dx, dy, dz];
  let tmin = 0;
  let tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    const inv = 1 / (d[i]! || 1e-9);
    const lo = (b.c[i]! - b.h[i]! - o[i]!) * inv;
    const hi = (b.c[i]! + b.h[i]! - o[i]!) * inv;
    const t1 = Math.min(lo, hi);
    const t2 = Math.max(lo, hi);
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }


  return tmin;
}

/** Ray vs vertical capsule approximated by an AABB around a player. */
export function rayPlayer(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  px: number,
  py: number,
  pz: number,
  height: number,
): { dist: number; headshot: boolean } | null {
  const hb: Box = {
    c: [px, py + height / 2, pz],
    h: [PLAYER_RADIUS + 0.05, height / 2, PLAYER_RADIUS + 0.05],
    kind: "crate",
  };
  const t = rayBox(ox, oy, oz, dx, dy, dz, hb);
  if (t === null) return null;
  const hitY = oy + dy * t;
  const headY = py + height - 0.28;
  return { dist: t, headshot: hitY >= headY };
}
