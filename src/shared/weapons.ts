import type { WeaponId } from "./types";

export interface RecoilConfig {
  vertical: number; // degrees per shot
  horizontal: number; // max +/- degrees per shot
  kickback: number; // metres of viewmodel z kick
  recoverySpeed: number; // per second recovery lerp factor
}

export interface WeaponConfig {
  id: WeaponId;
  name: string;
  slot: number;
  damage: number;
  headshotMultiplier: number;
  /** rounds per minute */
  rpm: number;
  automatic: boolean;
  pellets: number;
  magSize: number;
  reserveAmmo: number;
  reloadTimeMs: number;
  switchTimeMs: number;
  range: number;
  /** degrees of cone at hip / ads */
  spreadHip: number;
  spreadAds: number;
  recoil: RecoilConfig;
  adsRecoilScale: number;
  moveSpeedMultiplier: number;
  adsFov: number;
  scopeOverlay: boolean;
  /** viewmodel transforms (metres / radians, camera space) */
  hipPos: [number, number, number];
  adsPos: [number, number, number];
  hipRot: [number, number, number];
  adsRot: [number, number, number];
  scale: number;
  adsTimeMs: number;
  /** rough third-person / viewmodel body size */
  bodyLength: number;
  color: number;
  accent: number;
}

export const WEAPONS: Record<WeaponId, WeaponConfig> = {
  rifle: {
    id: "rifle",
    name: "VK-9 Rifle",
    slot: 1,
    damage: 24,
    headshotMultiplier: 1.9,
    rpm: 620,
    automatic: true,
    pellets: 1,
    magSize: 30,
    reserveAmmo: 120,
    reloadTimeMs: 2100,
    switchTimeMs: 520,
    range: 120,
    spreadHip: 2.1,
    spreadAds: 0.35,
    recoil: { vertical: 0.46, horizontal: 0.09, kickback: 0.026, recoverySpeed: 8.5 },
    adsRecoilScale: 0.7,
    moveSpeedMultiplier: 1,
    adsFov: 78,
    scopeOverlay: false,
    hipPos: [0.26, -0.26, -0.42],
    adsPos: [0.075, -0.13, -0.3],
    hipRot: [0.02, -0.09, 0.03],
    adsRot: [0, 0, 0],
    scale: 1,
    adsTimeMs: 170,
    bodyLength: 0.78,
    color: 0x59656f,
    accent: 0x2f9e8f,
  },
  smg: {
    id: "smg",
    name: "Wasp SMG",
    slot: 2,
    damage: 17,
    headshotMultiplier: 1.7,
    rpm: 880,
    automatic: true,
    pellets: 1,
    magSize: 35,
    reserveAmmo: 140,
    reloadTimeMs: 1800,
    switchTimeMs: 420,
    range: 70,
    spreadHip: 2.8,
    spreadAds: 0.75,
    recoil: { vertical: 0.4, horizontal: 0.14, kickback: 0.018, recoverySpeed: 9.5 },
    adsRecoilScale: 0.72,
    moveSpeedMultiplier: 1.06,
    adsFov: 78,
    scopeOverlay: false,
    hipPos: [0.24, -0.24, -0.36],
    adsPos: [0.065, -0.12, -0.26],
    hipRot: [0.02, -0.1, 0.03],
    adsRot: [0, 0, 0],
    scale: 0.86,
    adsTimeMs: 140,
    bodyLength: 0.58,
    color: 0x39444d,
    accent: 0xe0b84f,
  },
  shotgun: {
    id: "shotgun",
    name: "Breaker 12",
    slot: 3,
    damage: 11,
    headshotMultiplier: 1.4,
    rpm: 78,
    automatic: false,
    pellets: 12,
    magSize: 6,
    reserveAmmo: 36,
    reloadTimeMs: 2600,
    switchTimeMs: 560,
    range: 42,
    spreadHip: 7.2,
    spreadAds: 4.8,
    recoil: { vertical: 2.0, horizontal: 0.2, kickback: 0.08, recoverySpeed: 6.5 },
    adsRecoilScale: 0.75,
    moveSpeedMultiplier: 0.95,
    adsFov: 78,
    scopeOverlay: false,
    hipPos: [0.27, -0.26, -0.44],
    adsPos: [0.08, -0.135, -0.32],
    hipRot: [0.02, -0.08, 0.03],
    adsRot: [0, 0, 0],
    scale: 1.02,
    adsTimeMs: 200,
    bodyLength: 0.86,
    color: 0x4f5960,
    accent: 0x9a5f35,
  },
  sniper: {
    id: "sniper",
    name: "Longline .50",
    slot: 4,
    damage: 92,
    headshotMultiplier: 2.2,
    rpm: 45,
    automatic: false,
    pellets: 1,
    magSize: 5,
    reserveAmmo: 25,
    reloadTimeMs: 3000,
    switchTimeMs: 700,
    range: 300,
    spreadHip: 4.5,
    spreadAds: 0.05,
    recoil: { vertical: 2.6, horizontal: 0.12, kickback: 0.12, recoverySpeed: 5.5 },
    adsRecoilScale: 0.7,
    moveSpeedMultiplier: 0.9,
    adsFov: 32,
    scopeOverlay: true,
    hipPos: [0.28, -0.27, -0.5],
    adsPos: [0.0, -0.42, -0.2],
    hipRot: [0.02, -0.07, 0.03],
    adsRot: [0, 0, 0],
    scale: 1.08,
    adsTimeMs: 260,
    bodyLength: 1.05,
    color: 0x454e56,
    accent: 0x7fa34a,
  },
  pistol: {
    id: "pistol",
    name: "Sidearm P7",
    slot: 5,
    damage: 26,
    headshotMultiplier: 1.8,
    rpm: 300,
    automatic: false,
    pellets: 1,
    magSize: 14,
    reserveAmmo: 70,
    reloadTimeMs: 1500,
    switchTimeMs: 320,
    range: 60,
    spreadHip: 2.2,
    spreadAds: 0.5,
    recoil: { vertical: 0.8, horizontal: 0.12, kickback: 0.034, recoverySpeed: 10 },
    adsRecoilScale: 0.7,
    moveSpeedMultiplier: 1.1,
    adsFov: 78,
    scopeOverlay: false,
    hipPos: [0.22, -0.22, -0.34],
    adsPos: [0.0, -0.115, -0.3],
    hipRot: [0.02, -0.12, 0.04],
    adsRot: [0, 0, 0],
    scale: 0.7,
    adsTimeMs: 130,
    bodyLength: 0.34,
    color: 0x252b31,
    accent: 0xc7d0d6,
  },
};

export const WEAPON_ORDER: WeaponId[] = ["rifle", "smg", "shotgun", "sniper"];
export const DEFAULT_WEAPON: WeaponId = "rifle";

export function weaponBySlot(slot: number): WeaponId | null {
  return WEAPON_ORDER.find((w) => WEAPONS[w].slot === slot) ?? null;
}

export function fireIntervalMs(w: WeaponId): number {
  return 60000 / WEAPONS[w].rpm;
}
