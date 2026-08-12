import type { TeamId } from "./types";

export interface Box {
  /** centre */
  c: [number, number, number];
  /** half extents */
  h: [number, number, number];
  kind: "floor" | "wall" | "crate" | "platform" | "step" | "pillar" | "barrier";
  /** collision only, not rendered (used under visual ramps) */
  hidden?: boolean;
}

export interface SpawnPoint {
  pos: [number, number, number];
  yaw: number;
  team: TeamId;
}

export const MAP_NAME = "Rift Junction";
export const MAP_HALF = 34;
export const MAP_FLOOR_Y = 0;
export const MAP_KILL_Y = -12;

function box(
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  kind: Box["kind"],
  hidden = false,
): Box {
  return { c: [cx, cy, cz], h: [sx / 2, sy / 2, sz / 2], kind, hidden };
}

/** A visual + collidable staircase used instead of true slopes. */
function stairs(
  x: number,
  z: number,
  toHeight: number,
  steps: number,
  width: number,
  depth: number,
  dir: "north" | "south" | "east" | "west",
): Box[] {
  const out: Box[] = [];
  const stepH = toHeight / steps;
  const stepD = depth / steps;
  for (let i = 0; i < steps; i++) {
    // For north/south calls i==0 corresponds to the inner-most step,
    // for east/west i==0 corresponds to the outer-most step. Compute
    // the step index so heights increase toward the centre.
    const innerFirst = dir === "north" || dir === "south";
    const stepIndex = innerFirst ? steps - 1 - i : i;
    const h = stepH * (stepIndex + 1);
    const off = stepD * (i + 0.5) - depth / 2;
    if (dir === "north" || dir === "south") {
      const zz = dir === "north" ? z - off : z + off;
      out.push(box(x, h / 2, zz, width, h, stepD, "step"));
    } else {
      const xx = dir === "east" ? x + off : x - off;
      out.push(box(xx, h / 2, z, stepD, h, width, "step"));
    }
  }
  return out;
}

const W = MAP_HALF;

export const MAP_BOXES: Box[] = [
  // ground + outer walls
  box(0, -0.5, 0, W * 2, 1, W * 2, "floor"),
  box(0, 4, -W, W * 2, 8, 1, "wall"),
  box(0, 4, W, W * 2, 8, 1, "wall"),
  box(-W, 4, 0, 1, 8, W * 2, "wall"),
  box(W, 4, 0, 1, 8, W * 2, "wall"),

  // rear spawn plazas with light cover and clear sightlines
  box(0, 0.8, -29, 20, 1.6, 2, "barrier"),
  box(-14, 1.2, -25, 5, 2.4, 5, "crate"),
  box(14, 1.2, -25, 5, 2.4, 5, "crate"),
  box(-8, 1.2, -29, 5, 2.4, 2, "barrier"),
  box(8, 1.2, -29, 5, 2.4, 2, "barrier"),
  box(0, 0.8, 29, 20, 1.6, 2, "barrier"),
  box(-14, 1.2, 25, 5, 2.4, 5, "crate"),
  box(14, 1.2, 25, 5, 2.4, 5, "crate"),
  box(-8, 1.2, 29, 5, 2.4, 2, "barrier"),
  box(8, 1.2, 29, 5, 2.4, 2, "barrier"),

  // central contested hub with high ground and predictable cover
  box(0, 2.2, 0, 14, 4.4, 14, "platform"),
  ...stairs(0, -10, 4.4, 10, 8, 8, "north"),
  ...stairs(0, 10, 4.4, 10, 8, 8, "south"),
  ...stairs(-10, 0, 4.4, 10, 8, 8, "east"),
  ...stairs(10, 0, 4.4, 10, 8, 8, "west"),
  box(-8, 0.75, -2, 4, 1.5, 1, "barrier"),
  box(8, 0.75, 2, 4, 1.5, 1, "barrier"),
  box(-2, 0.75, 8, 1, 1.5, 4, "barrier"),
  box(2, 0.75, -8, 1, 1.5, 4, "barrier"),
  box(0, 5.2, 0, 2.5, 8.4, 2.5, "pillar"),

  // side lanes with raised platforms and flank connectors
  box(-22, 1.6, 0, 8, 3.2, 16, "platform"),
  ...stairs(-22, -11, 3.2, 7, 8, 6, "north"),
  ...stairs(-22, 11, 3.2, 7, 8, 6, "south"),
  box(-22, 3.9, 0, 4.5, 1.2, 1, "barrier"),
  box(22, 1.6, 0, 8, 3.2, 16, "platform"),
  ...stairs(22, -11, 3.2, 7, 8, 6, "north"),
  ...stairs(22, 11, 3.2, 7, 8, 6, "south"),
  box(22, 3.9, 0, 4.5, 1.2, 1, "barrier"),

  // forward choke cover and mid-range fight points
  box(0, 0.75, -18, 16, 1.5, 2, "barrier"),
  box(0, 0.75, 18, 16, 1.5, 2, "barrier"),
  box(-12, 0.9, -8, 6, 1.8, 3, "crate"),
  box(12, 0.9, 8, 6, 1.8, 3, "crate"),
  box(-12, 0.9, 8, 6, 1.8, 3, "crate"),
  box(12, 0.9, -8, 6, 1.8, 3, "crate"),

  // verticality and sightline-breakers
  box(-18, 3, -22, 2, 6, 2, "pillar"),
  box(18, 3, -22, 2, 6, 2, "pillar"),
  box(18, 3, 22, 2, 6, 2, "pillar"),
  box(-18, 3, 22, 2, 6, 2, "pillar"),
];

// yaw follows the Three.js convention: 0 looks toward -Z, PI toward +Z.
// Team A holds the -Z end and must face +Z; team B is the mirror.
export const SPAWN_POINTS: SpawnPoint[] = [
  { pos: [-12, 0, -30], yaw: Math.PI, team: "A" },
  { pos: [-4, 0, -30], yaw: Math.PI, team: "A" },
  { pos: [4, 0, -30], yaw: Math.PI, team: "A" },
  { pos: [12, 0, -30], yaw: Math.PI, team: "A" },
  { pos: [-18, 0, -28], yaw: Math.PI - 0.2, team: "A" },
  { pos: [18, 0, -28], yaw: Math.PI + 0.2, team: "A" },
  { pos: [-8, 0, 30], yaw: 0, team: "B" },
  { pos: [-4, 0, 30], yaw: 0, team: "B" },
  { pos: [4, 0, 30], yaw: 0, team: "B" },
  { pos: [12, 0, 30], yaw: 0, team: "B" },
  { pos: [-18, 0, 28], yaw: 0.2, team: "B" },
  { pos: [18, 0, 28], yaw: -0.2, team: "B" },
  { pos: [-22, 3.2, 0], yaw: -1.6, team: null },
  { pos: [22, 3.2, 0], yaw: 1.6, team: null },
  { pos: [0, 9.4, 0], yaw: Math.PI, team: null },
  { pos: [0, 9.4, 6], yaw: Math.PI, team: null },
  { pos: [0, 9.4, -6], yaw: 0, team: null },
];

// Highlighted spawn zones (team-specific). Pick spawns only inside these
// rectangles when present. Coordinates are X and Z ranges.
export interface SpawnZone {
  team: TeamId; // which team this zone belongs to, or null for neutral
  xMin: number;
  xMax: number;
  zMin: number;
  zMax: number;
}

export const SPAWN_ZONES: SpawnZone[] = [
  // Team A rear plaza (approx)
  { team: "A", xMin: -12, xMax: 12, zMin: -31, zMax: -25 },
  // Team B rear plaza (approx)
  { team: "B", xMin: -12, xMax: 12, zMin: 25, zMax: 31 },
];
