import React from "react";
import { WEAPONS, WEAPON_ORDER } from "@/shared/weapons";
import type { WeaponId } from "@/shared/types";

export function weaponIconSrc(id: WeaponId) {
  const w = WEAPONS[id];
  const bg = `#${(w.color ?? 0).toString(16).padStart(6, "0")}`;
  const acc = `#${(w.accent ?? 0).toString(16).padStart(6, "0")}`;
  const label = w.name.split(" ").map((s) => s[0]).slice(0, 2).join("");
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='320' height='160'><rect rx='10' ry='10' width='100%' height='100%' fill='${bg}'/><g transform='translate(16,100) scale(2)'><text x='0' y='0' font-family='Arial' font-size='18' fill='${acc}'>${label}</text></g></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const SPRITE_COLUMNS = 3;
const SPRITE_ROWS = 2;

const SPRITE_MAP: Partial<Record<WeaponId, { col: number; row: number }>> = {
  sniper: { col: 0, row: 0 },
  shotgun: { col: 1, row: 0 },
  rifle: { col: 2, row: 0 },
  smg: { col: 0, row: 1 },
};

export function getSpriteStyle(id: WeaponId) {
  const pos = SPRITE_MAP[id];
  if (!pos) {
    // fallback to using generated icon as background when sprite mapping missing
    const data = weaponIconSrc(id);
    return {
      backgroundImage: `url('${data}')`,
      backgroundSize: `cover`,
      backgroundRepeat: "no-repeat",
    } as React.CSSProperties;
  }
  const col = pos.col;
  const row = pos.row;
  const bgSizeX = SPRITE_COLUMNS * 100;
  const bgSizeY = SPRITE_ROWS * 100;
  const xPct = (col / (SPRITE_COLUMNS - 1)) * 100;
  const yPct = (row / (SPRITE_ROWS - 1)) * 100;
  return {
    backgroundImage: `url('/assets/weapons/sprite.png')`,
    backgroundSize: `${bgSizeX}% ${bgSizeY}%`,
    backgroundPosition: `${xPct}% ${yPct}%`,
    backgroundRepeat: "no-repeat",
  } as React.CSSProperties;
}

export function LoadoutPanel({ selected, onSelect }: { selected: WeaponId; onSelect: (w: WeaponId) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {WEAPON_ORDER.map((id) => {
        const w = WEAPONS[id];
        const icon = weaponIconSrc(id);
        function capitalize(s: string) {
          if (!s) return s;
          return s[0].toUpperCase() + s.slice(1);
        }
        return (
          <button
            key={id}
            className={`panel p-3 text-left flex items-center gap-3 ${selected === id ? "border-primary" : "border-transparent"}`}
            onClick={() => onSelect(id as WeaponId)}
          >
            <img
              src={`/assets/weapons/gunskins/${id}.png`}
              alt={w.name}
              className="w-20 h-12 rounded-md object-cover"
              onError={(e) => {
                const img = e.currentTarget as HTMLImageElement;
                const triedIndex = Number(img.dataset.triedIndex || "0");
                const variants = [
                  `/assets/weapons/gunskins/${id}.png`,
                  `/assets/weapons/gunskins/${capitalize(id)}.png`,
                  `/assets/weapons/gunskins/${id}.webp`,
                  `/assets/weapons/gunskins/${capitalize(id)}.webp`,
                  `/assets/weapons/gunskins/${id}.svg`,
                  `/assets/weapons/gunskins/${capitalize(id)}.svg`,
                  `/assets/weapons/${id}.png`,
                  `/assets/weapons/${id}.webp`,
                  `/assets/weapons/${id}.svg`,
                ];
                const next = variants[triedIndex + 1];
                if (next) {
                  img.dataset.triedIndex = String(triedIndex + 1);
                  img.src = next;
                } else {
                  if (img.src !== icon) img.src = icon;
                }
              }}
            />
            <div className="flex-1">
              <div className="font-display font-bold">{w.name}</div>
              <div className="text-sm text-muted-foreground">{w.slot ? `Slot ${w.slot}` : ""}</div>
            </div>
            <div className="text-sm text-foreground">{w.magSize} / {w.reserveAmmo}</div>
          </button>
        );
      })}
    </div>
  );
}

export default LoadoutPanel;
