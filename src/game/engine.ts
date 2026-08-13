import * as THREE from "three";

import {
  EYE_OFFSET,
  INPUT_SEND_RATE,
  MAX_HEALTH,
  PLAYER_CROUCH_HEIGHT,
  PLAYER_HEIGHT,
} from "@/shared/constants";
import { MAP_BOXES, MAP_HALF, type Box } from "@/shared/map";
import {
  createPhysicsState,
  eyeHeight,
  raycastMap,
  stepPlayer,
  type PhysicsState,
} from "@/shared/physics";
import {
  FLAG_CROUCH,
  FLAG_DEAD,
  FLAG_INVINCIBLE,
  KEY_ADS,
  KEY_BACK,
  KEY_CROUCH,
  KEY_FWD,
  KEY_JUMP,
  KEY_LEFT,
  KEY_RIGHT,
  KEY_SPRINT,
  type GameMode,
  type InputCommand,
  type PlayerMeta,
  type PlayerSnapshot,
  type ServerMessage,
  type TeamId,
  type WeaponId,
} from "@/shared/types";
import { DEFAULT_WEAPON, WEAPONS, WEAPON_ORDER, fireIntervalMs, weaponBySlot } from "@/shared/weapons";

import { audio } from "./audio";
import { patchHud } from "./hud";
import { buildPlayerModel, buildWeaponModel, muzzleOffset } from "./models";
import { net } from "./net";
import { getSettings, subscribeSettings, type Quality } from "./settings";

const TEAM_A_COLOR = 0x1f6fe0; // saturated blue
const TEAM_B_COLOR = 0xd93b30; // saturated red
const ENEMY_COLOR = 0xe0342a;

interface RemotePlayer {
  id: string;
  group: THREE.Group;
  parts: ReturnType<typeof buildPlayerModel>;
  weapon: WeaponId;
  weaponMesh: THREE.Group | null;
  nameplate: THREE.Sprite | null;
  buffer: { ts: number; pos: THREE.Vector3; yaw: number; pitch: number; crouch: boolean; speed: number }[];
  dead: boolean;
  team: TeamId;
  height: number;
  bobPhase: number;
  invincible: boolean;
}

export interface EngineCallbacks {
  onPointerLockChange?: (locked: boolean) => void;
  onRequestPause?: () => void;
  onScoreboard?: (open: boolean) => void;
}

export class GameEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private vmScene = new THREE.Scene();
  private vmCamera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();
  private raf = 0;
  private disposed = false;
  private cb: EngineCallbacks;

  /* local player */
  phys: PhysicsState = createPhysicsState([0, 0, -20]);
  private yaw = 0;
  private pitch = 0;
  private recoilPitch = 0;
  private recoilYaw = 0;
  private recoilVelPitch = 0;
  private recoilVelYaw = 0;
  private shake = 0;
  private keys = new Set<string>();
  private mouseDown = false;
  private adsHeld = false;
  private adsAmount = 0;
  private alive = false;
  private health = MAX_HEALTH;
  team: TeamId = null;
  private mode: GameMode = "tdm";
  private playing = false;

  /* weapons (client-predicted, server authoritative) */
  weapon: WeaponId = DEFAULT_WEAPON;
  private mag = WEAPONS[DEFAULT_WEAPON].magSize;
  private reserve = WEAPONS[DEFAULT_WEAPON].reserveAmmo;
  private reloading = false;
  private reloadEndsAt = 0;
  private switchingUntil = 0;
  private lastShotAt = 0;
  private pendingSwitch: WeaponId | null = null;

  /* viewmodel */
  private vmGroup = new THREE.Group();
  private vmModels = new Map<WeaponId, THREE.Group>();
  /** per-weapon holographic optic + the ADS transform that centres it on the camera axis */
  private vmOptics = new Map<WeaponId, { optic: THREE.Group; reticle: THREE.Group; adsPos: [number, number, number] }>();
  private vmRecoilPos = new THREE.Vector3();
  private vmRecoilRot = new THREE.Vector3();
  private swayTarget = new THREE.Vector2();
  private sway = new THREE.Vector2();
  private bobTime = 0;
  private muzzleFlash: THREE.Mesh;
  private muzzleLight: THREE.PointLight;
  private muzzleUntil = 0;

  /* networking */
  private seq = 1;
  private cmdQueue: InputCommand[] = [];
  private sendAccum = 0;
  private remotes = new Map<string, RemotePlayer>();
  private remoteMetas: PlayerMeta[] = [];
  private serverTimeOffset = 0;
  private lastServerPos = new THREE.Vector3();
  private renderOffset = new THREE.Vector3();
  private unackedCmds: InputCommand[] = [];

  /* effects pools */
  private tracers: { mesh: THREE.Mesh; until: number }[] = [];
  private impacts: { mesh: THREE.Mesh; until: number; vel: THREE.Vector3 }[] = [];

  /* dom overlay */
  private overlay: HTMLDivElement;
  private crosshair: HTMLDivElement;
  private hitmarker: HTMLDivElement;
  private scope: HTMLDivElement;
  private crosshairOffsetY = 0;
  private hitUntil = 0;
  private crosshairKick = 0;

  /* footsteps & misc */
  private stepAccum = 0;
  private frames = 0;
  private fpsTime = 0;
  private hudAccum = 0;
  private quality: Quality;
  private unsubSettings: () => void;
  private unsubNet: () => void;
  private cursorGuardTimer: number | null = null;

  constructor(container: HTMLElement, cb: EngineCallbacks = {}) {
    this.container = container;
    this.cb = cb;
    const s = getSettings();
    this.quality = s.quality;

    this.renderer = new THREE.WebGLRenderer({
      antialias: s.quality !== "low",
      powerPreference: "high-performance",
    });
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.setPixelRatio(this.pixelRatioFor(s.quality));
    this.renderer.shadowMap.enabled = s.quality !== "low";
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = false;
    this.renderer.setClearColor(0xeaf2f7, 1);
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";

    this.camera = new THREE.PerspectiveCamera(s.fov, container.clientWidth / container.clientHeight, 0.05, 400);
    this.vmCamera = new THREE.PerspectiveCamera(62, container.clientWidth / container.clientHeight, 0.005, 6);

    this.buildWorld();
    this.buildViewmodel();

    const flashGeo = new THREE.SphereGeometry(0.05, 6, 6);
    const flashMat = new THREE.MeshBasicMaterial({ color: 0xffe6a3, transparent: true, opacity: 0.95 });
    this.muzzleFlash = new THREE.Mesh(flashGeo, flashMat);
    this.muzzleFlash.visible = false;
    this.vmScene.add(this.muzzleFlash);
    this.muzzleLight = new THREE.PointLight(0xffd48a, 0, 6);
    this.scene.add(this.muzzleLight);

    /* overlay DOM (crosshair etc. updated outside React) */
    this.overlay = document.createElement("div");
    this.overlay.className = "pointer-events-none absolute inset-0 z-10";
    this.crosshair = document.createElement("div");
    this.crosshair.className = "game-crosshair";
    this.crosshair.innerHTML =
      '<span class="ch-line v up"></span><span class="ch-line v down"></span>' +
      '<span class="ch-line h left"></span><span class="ch-line h right"></span>' +
      '<span class="ch-dot"></span>';
    this.hitmarker = document.createElement("div");
    this.hitmarker.className = "game-hitmarker";
    this.hitmarker.innerHTML = '<span></span><span></span><span></span><span></span>';
    this.scope = document.createElement("div");
    this.scope.className = "game-scope";
    this.scope.style.opacity = "0";
    this.scope.innerHTML =
      '<div class="scope-ring"><div class="scope-cross-v"></div><div class="scope-cross-h"></div><div class="scope-dot"></div></div>';
    this.overlay.append(this.scope, this.crosshair, this.hitmarker);
    container.appendChild(this.overlay);

    this.unsubSettings = subscribeSettings((next) => this.applySettings(next));
    this.unsubNet = net.onMessage((m) => this.onServerMessage(m));

    this.bindEvents();
    this.clock.start();
    this.loop();
  }

  /* ------------------------------ setup ------------------------------ */

  private pixelRatioFor(q: Quality) {
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio : 1;
    if (q === "low") return Math.min(dpr, 0.75);
    if (q === "medium") return Math.min(dpr, 1);
    return Math.min(dpr, 1.75);
  }

  private buildWorld() {
    // sunset sky background and fog
    this.scene.background = new THREE.Color(0xffe8d6);
    this.scene.fog = new THREE.Fog(0xffe8d6, 60, 180);

    // bright, high-contrast arena lighting so surfaces and players read clearly
    const hemi = new THREE.HemisphereLight(0xffd4a0, 0x6b5340, 1.2);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffb86b, 1.6);
    sun.position.set(30, 48, 18);
    sun.castShadow = this.quality !== "low";
    sun.shadow.mapSize.set(this.quality === "high" ? 2048 : 1024, this.quality === "high" ? 2048 : 1024);
    sun.shadow.camera.left = -45;
    sun.shadow.camera.right = 45;
    sun.shadow.camera.top = 45;
    sun.shadow.camera.bottom = -45;
    sun.shadow.camera.far = 140;
    sun.shadow.bias = -0.0009;
    sun.shadow.radius = 2.5;
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xffd8c2, 0.45);
    fill.position.set(-25, 25, -25);
    this.scene.add(fill);

    // procedural ground texture (sand with grassy patches) for floor
    const createGroundTexture = () => {
      const size = 1024;
      const cvs = document.createElement("canvas");
      cvs.width = cvs.height = size;
      const ctx = cvs.getContext("2d")!;

      // base sand
      ctx.fillStyle = "#e6dcc6"; // sandy base
      ctx.fillRect(0, 0, size, size);

      // add speckle noise
      for (let i = 0; i < 22000; i++) {
        const x = Math.random() * size;
        const y = Math.random() * size;
        const r = Math.random() * 1.2;
        const g = 0.9 + Math.random() * 0.15;
        const b = 0.8 + Math.random() * 0.2;
        ctx.fillStyle = `rgba(${Math.floor(180 * r)},${Math.floor(150 * g)},${Math.floor(120 * b)},${0.08 + Math.random() * 0.08})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // solid sand: no grassy patches

      const tex = new THREE.CanvasTexture(cvs);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(6, 6);
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      tex.needsUpdate = true;
      return tex;
    };

    const groundTex = createGroundTexture();

    // light concrete floor, mid-grey walls, clean readable surfaces
    const materials: Record<Box["kind"], THREE.Material> = {
      floor: new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.9 }),
      wall: new THREE.MeshStandardMaterial({ color: 0xaeb7bd, roughness: 0.82 }),
      crate: new THREE.MeshStandardMaterial({ color: 0xbfc8b4, roughness: 0.78 }),
      platform: new THREE.MeshStandardMaterial({ color: 0xc7ced2, roughness: 0.82 }),
      step: new THREE.MeshStandardMaterial({ color: 0xbec7cb, roughness: 0.88 }),
      pillar: new THREE.MeshStandardMaterial({ color: 0x8fa0a8, roughness: 0.65, metalness: 0.15 }),
      barrier: new THREE.MeshStandardMaterial({ color: 0x6f9890, roughness: 0.55, metalness: 0.1 }),
    };

    const geo = new THREE.BoxGeometry(1, 1, 1);
    for (const b of MAP_BOXES) {
      if (b.hidden) continue;
      const mesh = new THREE.Mesh(geo, materials[b.kind]);
      mesh.position.set(b.c[0], b.c[1], b.c[2]);
      mesh.scale.set(b.h[0] * 2, b.h[1] * 2, b.h[2] * 2);
      mesh.castShadow = b.kind !== "floor" && this.quality !== "low";
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.scene.add(mesh);
    }

    // team-coloured spawn floor markers
    const markerGeo = new THREE.PlaneGeometry(18, 6);
    const mkA = new THREE.Mesh(markerGeo, new THREE.MeshBasicMaterial({ color: TEAM_A_COLOR, transparent: true, opacity: 0.22 }));
    mkA.rotation.x = -Math.PI / 2;
    mkA.position.set(0, 0.02, -24);
    const mkB = new THREE.Mesh(markerGeo, new THREE.MeshBasicMaterial({ color: TEAM_B_COLOR, transparent: true, opacity: 0.22 }));
    mkB.rotation.x = -Math.PI / 2;
    mkB.position.set(0, 0.02, 24);
    this.scene.add(mkA, mkB);

    // procedural sunset sky + cloud layer
    const createSkyTexture = () => {
      const size = 2048;
      const cvs = document.createElement("canvas");
      cvs.width = cvs.height = size;
      const ctx = cvs.getContext("2d")!;

      // vertical gradient: deep orange -> purple
      const g = ctx.createLinearGradient(0, 0, 0, size);
      g.addColorStop(0, "#ff9e57");
      g.addColorStop(0.5, "#ffcf99");
      g.addColorStop(1, "#6b4b8a");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);

      // subtle star-like speckles for richness
      for (let i = 0; i < 2000; i++) {
        const x = Math.random() * size;
        const y = Math.random() * size * 0.7; // more toward top
        const r = Math.random() * 1.2;
        ctx.fillStyle = `rgba(255,240,200,${0.02 + Math.random() * 0.06})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      const tex = new THREE.CanvasTexture(cvs);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(1, 1);
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      tex.needsUpdate = true;
      return tex;
    };

    const createCloudTexture = () => {
      const size = 2048;
      const cvs = document.createElement("canvas");
      cvs.width = cvs.height = size;
      const ctx = cvs.getContext("2d")!;
      ctx.clearRect(0, 0, size, size);

      // draw soft cloud blobs
      const clouds = 18;
      for (let i = 0; i < clouds; i++) {
        const cx = Math.random() * size;
        const cy = Math.random() * size * 0.6 + size * 0.05;
        const rx = size * (0.08 + Math.random() * 0.18);
        const ry = rx * (0.4 + Math.random() * 0.6);
        const grad = ctx.createRadialGradient(cx, cy, rx * 0.2, cx, cy, rx);
        grad.addColorStop(0, "rgba(255,255,255,0.9)");
        grad.addColorStop(0.5, "rgba(255,240,220,0.6)");
        grad.addColorStop(1, "rgba(255,240,220,0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, Math.random() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }

      const tex = new THREE.CanvasTexture(cvs);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(2, 1);
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      tex.needsUpdate = true;
      return tex;
    };

    const skyTex = createSkyTexture();
    const cloudTex = createCloudTexture();

    const sky = new THREE.Mesh(new THREE.SphereGeometry(190, 32, 16), new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide }));
    this.scene.add(sky);

    const clouds = new THREE.Mesh(
      new THREE.SphereGeometry(188, 32, 16),
      new THREE.MeshBasicMaterial({ map: cloudTex, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.BackSide }),
    );
    this.scene.add(clouds);

    // effect pools
    const tracerGeo = new THREE.BoxGeometry(0.03, 0.03, 1);
    const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffdf8a, transparent: true, opacity: 0.85 });
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(tracerGeo, tracerMat);
      m.visible = false;
      this.scene.add(m);
      this.tracers.push({ mesh: m, until: 0 });
    }
    const impactGeo = new THREE.SphereGeometry(0.045, 5, 4);
    const impactMat = new THREE.MeshBasicMaterial({ color: 0x8b959c });
    for (let i = 0; i < 40; i++) {
      const m = new THREE.Mesh(impactGeo, impactMat);
      m.visible = false;
      this.scene.add(m);
      this.impacts.push({ mesh: m, until: 0, vel: new THREE.Vector3() });
    }
  }

  private buildViewmodel() {
    const vmLight = new THREE.HemisphereLight(0xffffff, 0x9aa7ae, 1.5);
    this.vmScene.add(vmLight);
    const key = new THREE.DirectionalLight(0xffffff, 1.1);
    key.position.set(0.6, 1, 0.7);
    this.vmScene.add(key);
    for (const id of WEAPON_ORDER) {
      const m = buildWeaponModel(id);
      m.visible = id === this.weapon;
      const scale = WEAPONS[id].scale;
      m.scale.setScalar(scale);
      const optic = m.getObjectByName("optic") as THREE.Group | undefined;
      if (optic) {
        // ADS transform derived from the optic's own position so that
        // screen centre == camera forward == optic centre == reticle centre.
        const eyeDist = 0.34;
        this.vmOptics.set(id, {
          optic,
          reticle: optic.children.find((c) => c.type === "Group") as THREE.Group,
          adsPos: [-optic.position.x * scale, -optic.position.y * scale, -eyeDist - optic.position.z * scale],
        });
      }
      this.vmModels.set(id, m);
      this.vmGroup.add(m);
    }
    this.vmScene.add(this.vmGroup);
  }

  private applySettings(s: ReturnType<typeof getSettings>) {
    this.camera.fov = s.fov;
    this.camera.updateProjectionMatrix();
    audio.applyVolumes();
    if (s.quality !== this.quality) {
      this.quality = s.quality;
      this.renderer.setPixelRatio(this.pixelRatioFor(s.quality));
      this.renderer.shadowMap.enabled = s.quality !== "low";
      this.scene.traverse((o) => {
        if (o instanceof THREE.DirectionalLight) o.castShadow = s.quality !== "low";
      });
    }
    this.crosshair.style.setProperty("--ch-scale", String(s.crosshairSize));
  }

  /* ------------------------------ input ------------------------------ */

  private onKeyDown = (e: KeyboardEvent) => {
    // allow digit keys (loadout selection) even when pointer lock is NOT active
    const allowedWhenUnlocked = ["Escape", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "KeyL"];
    if (!this.isLocked() && !allowedWhenUnlocked.includes(e.code)) return;
    if (["Tab", "Space", "ControlLeft", "KeyR", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5"].includes(e.code)) {
      e.preventDefault();
    }
    if (e.repeat) return;
    this.keys.add(e.code);
    if (e.code === "Tab") this.cb.onScoreboard?.(true);
    if (e.code === "KeyR") this.tryReload();
    const slotMatch = /^Digit([1-5])$/.exec(e.code);
    if (slotMatch) {
      const w = weaponBySlot(Number(slotMatch[1]));
      if (!w) return;
      // if alive, perform normal switch; if dead/unable to act, choose loadout
      if (this.alive && this.playing) {
        this.trySwitch(w);
      } else {
        // send loadout selection to server and update HUD so UI reflects choice
        net.send({ t: "choose_loadout", weapon: w });
        try {
          patchHud({ chosenWeaponPreview: w }, true);
        } catch (err) { }
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
    if (e.code === "Tab") this.cb.onScoreboard?.(false);
  };

  private onMouseMove = (e: MouseEvent) => {
    if (!this.isLocked()) return;
    const s = getSettings();
    const sens = 0.0016 * s.sensitivity * (this.adsAmount > 0.2 ? 0.72 : 1);
    this.yaw -= e.movementX * sens;
    this.pitch -= e.movementY * sens * (s.invertY ? -1 : 1);
    this.pitch = Math.max(-1.53, Math.min(1.53, this.pitch));
    this.swayTarget.x = THREE.MathUtils.clamp(this.swayTarget.x - e.movementX * 0.0012, -0.05, 0.05);
    this.swayTarget.y = THREE.MathUtils.clamp(this.swayTarget.y + e.movementY * 0.0012, -0.05, 0.05);
  };

  private onMouseDown = (e: MouseEvent) => {
    if (!this.isLocked()) return;
    if (e.button === 0) {
      this.mouseDown = true;
      this.tryFire();
    }
    // Disable ADS (right-click) while dead — eliminated screen is showing
    if (e.button === 2 && this.alive) this.adsHeld = true;
  };

  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.mouseDown = false;
    if (e.button === 2) this.adsHeld = false;
  };

  private onWheel = (e: WheelEvent) => {
    if (!this.isLocked()) return;
    const idx = WEAPON_ORDER.indexOf(this.weapon);
    const dir = e.deltaY > 0 ? 1 : -1;
    const next = WEAPON_ORDER[(idx + dir + WEAPON_ORDER.length) % WEAPON_ORDER.length]!;
    this.trySwitch(next);
  };

  private onContext = (e: Event) => e.preventDefault();

  private onPointerLockChange = () => {
    const locked = this.isLocked();
    if (!locked) {
      this.keys.clear();
      this.mouseDown = false;
      this.adsHeld = false;
    }
    // ensure system cursor visibility matches pointer lock state
    try {
      if (locked) document.body.style.cursor = "none";
      else document.body.style.cursor = "auto";
    } catch (e) {
      // ignore (document may be unavailable in some tests)
    }
    // if we have a cursor guard running, stop it now since pointer lock state is known
    if (this.cursorGuardTimer !== null) {
      window.clearInterval(this.cursorGuardTimer);
      this.cursorGuardTimer = null;
    }
    this.cb.onPointerLockChange?.(locked);
  };

  private onResize = () => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.vmCamera.aspect = w / h;
    this.vmCamera.updateProjectionMatrix();
  };

  private bindEvents() {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("mousemove", this.onMouseMove);
    window.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    window.addEventListener("wheel", this.onWheel, { passive: true });
    window.addEventListener("resize", this.onResize);
    document.addEventListener("pointerlockchange", this.onPointerLockChange);
    document.addEventListener("contextmenu", this.onContext);
  }

  isLocked() {
    return document.pointerLockElement === this.renderer.domElement;
  }

  requestPointerLock() {
    audio.resume();
    void this.renderer.domElement.requestPointerLock();
  }

  exitPointerLock() {
    if (this.isLocked()) document.exitPointerLock();
  }

  /* ------------------------------ actions ------------------------------ */

  private keyMask(): number {
    let k = 0;
    if (this.keys.has("KeyW")) k |= KEY_FWD;
    if (this.keys.has("KeyS")) k |= KEY_BACK;
    if (this.keys.has("KeyA")) k |= KEY_LEFT;
    if (this.keys.has("KeyD")) k |= KEY_RIGHT;
    if (this.keys.has("Space")) k |= KEY_JUMP;
    if (this.keys.has("ShiftLeft") || this.keys.has("ShiftRight")) k |= KEY_SPRINT;
    if (this.keys.has("ControlLeft") || this.keys.has("ControlRight") || this.keys.has("KeyC")) k |= KEY_CROUCH;
    if (this.adsHeld && !this.isSprinting()) k |= KEY_ADS;
    return k;
  }

  private isSprinting() {
    return (
      (this.keys.has("ShiftLeft") || this.keys.has("ShiftRight")) &&
      this.keys.has("KeyW") &&
      !this.keys.has("ControlLeft") &&
      !this.keys.has("ControlRight") &&
      !this.keys.has("KeyC") &&
      this.phys.onGround
    );
  }

  private isCrouching() {
    return this.keys.has("ControlLeft") || this.keys.has("ControlRight") || this.keys.has("KeyC") || this.phys.crouching;
  }

  private canAct() {
    return this.alive && this.playing;
  }

  private trySwitch(w: WeaponId) {
    if (!this.canAct() || w === this.weapon) return;
    const now = performance.now();
    if (now < this.switchingUntil) return;
    this.pendingSwitch = w;
    this.switchingUntil = now + WEAPONS[w].switchTimeMs;
    this.reloading = false;
    this.reloadEndsAt = 0;
    audio.play("switch");
    net.send({ t: "switch", weapon: w });
    // model swap happens at the midpoint of the lower/raise animation
    window.setTimeout(() => {
      if (this.disposed || this.pendingSwitch !== w) return;
      this.setWeaponModel(w);
      this.weapon = w;
      this.pendingSwitch = null;
      this.publishWeaponHud();
    }, WEAPONS[w].switchTimeMs * 0.45);
  }

  private setWeaponModel(w: WeaponId) {
    this.vmModels.forEach((m, id) => {
      m.visible = id === w;
    });
  }

  private tryReload() {
    if (!this.canAct()) return;
    const cfg = WEAPONS[this.weapon];
    if (this.reloading || this.mag >= cfg.magSize || this.reserve <= 0) return;
    if (performance.now() < this.switchingUntil) return;
    this.reloading = true;
    this.reloadEndsAt = performance.now() + cfg.reloadTimeMs;
    audio.play("reload");
    net.send({ t: "reload" });
    this.publishWeaponHud();
  }

  private tryFire() {
    if (!this.canAct()) return;
    const now = performance.now();
    const cfg = WEAPONS[this.weapon];
    if (now < this.switchingUntil || this.reloading) return;
    if (this.isSprinting() || this.isCrouching()) return;
    if (now - this.lastShotAt < fireIntervalMs(this.weapon)) return;
    if (this.mag <= 0) {
      audio.play("empty");
      this.lastShotAt = now;
      this.tryReload();
      return;
    }
    this.lastShotAt = now;
    this.mag -= 1;

    const origin = new THREE.Vector3(this.phys.x, this.phys.y + eyeHeight(this.phys), this.phys.z);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();

    net.send({
      t: "shoot",
      origin: [origin.x, origin.y, origin.z],
      dir: [dir.x, dir.y, dir.z],
      weapon: this.weapon,
      seq: this.seq,
    });

    // local feedback: spread visuals, tracer, impact
    const spreadDeg = this.adsAmount > 0.6 ? cfg.spreadAds : cfg.spreadHip;
    for (let i = 0; i < cfg.pellets; i++) {
      const d = dir.clone();
      if (spreadDeg > 0) {
        const r = (Math.random() * spreadDeg * Math.PI) / 180;
        const a = Math.random() * Math.PI * 2;
        d.x += Math.cos(a) * r;
        d.y += Math.sin(a) * r;
        d.normalize();
      }
      this.spawnTracer(origin, d, cfg.range);
    }

    // recoil (camera + viewmodel), reduced while aiming
    const scale = 1 - this.adsAmount * (1 - cfg.adsRecoilScale);
    const vert = (cfg.recoil.vertical * Math.PI) / 180;
    const horiz = (cfg.recoil.horizontal * Math.PI) / 180;
    this.recoilVelPitch += vert * scale * 14;
    this.recoilVelYaw += (Math.random() * 2 - 1) * horiz * scale * 14;
    this.vmRecoilPos.z += cfg.recoil.kickback * scale;
    this.vmRecoilRot.x -= 0.08 * scale * (cfg.recoil.vertical / 0.5);
    this.vmRecoilRot.z += (Math.random() * 2 - 1) * 0.015;
    this.crosshairOffsetY = Math.min(18, this.crosshairOffsetY + 4 + cfg.recoil.vertical * 2.4);
    this.crosshairKick = Math.min(24, this.crosshairKick + 6 + cfg.recoil.vertical * 4);
    // brief, small camera shake on top of the readable recoil kick
    this.shake = Math.min(1, this.shake + 0.18 + cfg.recoil.vertical * 0.06);

    this.muzzleUntil = now + 45;
    audio.playFire(this.weapon);
    this.publishWeaponHud();
  }

  private spawnTracer(origin: THREE.Vector3, dir: THREE.Vector3, range: number) {
    const dist = Math.min(raycastMap(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, range), range);
    const slot = this.tracers.find((t) => !t.mesh.visible) ?? this.tracers[0]!;
    const end = origin.clone().addScaledVector(dir, dist);
    const mid = origin.clone().add(end).multiplyScalar(0.5);
    slot.mesh.position.copy(mid);
    slot.mesh.lookAt(end);
    slot.mesh.scale.set(1, 1, dist);
    slot.mesh.visible = true;
    slot.until = performance.now() + 60;

    if (dist < range - 0.01 && this.quality !== "low") {
      for (let i = 0; i < (this.quality === "high" ? 4 : 2); i++) {
        const im = this.impacts.find((x) => !x.mesh.visible);
        if (!im) break;
        im.mesh.position.copy(end);
        im.mesh.visible = true;
        im.until = performance.now() + 420;
        im.vel.set(
          (Math.random() - 0.5) * 3 - dir.x * 2,
          Math.random() * 2.5,
          (Math.random() - 0.5) * 3 - dir.z * 2,
        );
      }
    }
  }

  /* --------------------------- server messages --------------------------- */

  /**
   * Applies a match_start payload. Public because the engine is mounted by
   * React *after* the message arrives, so GameUI replays the last one.
   */
  public applyMatchStart(m: Extract<ServerMessage, { t: "match_start" }>) {
    this.phys = createPhysicsState(m.spawn);
    this.yaw = m.yaw;
    this.pitch = 0;
    this.alive = true;
    this.playing = true;
    this.health = MAX_HEALTH;
    this.weapon = DEFAULT_WEAPON;
    this.setWeaponModel(DEFAULT_WEAPON);
    this.mag = WEAPONS[DEFAULT_WEAPON].magSize;
    this.reserve = WEAPONS[DEFAULT_WEAPON].reserveAmmo;
    this.reloading = false;
    this.mode = m.room.settings.mode;
    this.remoteMetas = m.room.players;
    const me = m.room.players.find((p) => p.id === net.playerId);
    this.team = me?.team ?? null;
    this.recolorRemotes(m.room.players);
  }

  private onServerMessage(m: ServerMessage) {
    switch (m.t) {
      case "match_start": {
        this.applyMatchStart(m);
        break;

      }
      case "self": {
        this.health = m.health;
        this.alive = m.alive;
        this.mag = m.weapons.mag;
        this.reserve = m.weapons.reserve;
        this.reloading = m.weapons.reloading;
        if (m.weapons.weapon !== this.weapon && this.pendingSwitch === null) {
          this.weapon = m.weapons.weapon;
          this.setWeaponModel(this.weapon);
        }
        this.reconcile(m.pos, m.vel, m.onGround, m.ack);
        break;
      }
      case "snapshot": {
        this.serverTimeOffset = Date.now() - m.ts;
        this.applySnapshot(m.players, m.ts);
        break;
      }
      case "shot_fired": {
        if (m.id === net.playerId) break;
        const o = new THREE.Vector3(...m.origin);
        const d = new THREE.Vector3(...m.dir);
        this.spawnTracer(o, d, WEAPONS[m.weapon].range);
        const dist = o.distanceTo(this.camera.position);
        audio.playFire(m.weapon, dist);
        const rp = this.remotes.get(m.id);
        if (rp) rp.bobPhase += 0.0;
        break;
      }
      case "hit_confirm": {
        this.hitUntil = performance.now() + (m.killed ? 260 : 140);
        this.hitmarker.dataset["kill"] = m.killed ? "1" : "0";
        audio.play(m.killed ? "elim" : "hitmarker");
        break;
      }
      case "damaged": {
        this.health = m.health;
        audio.play("hurt");
        const src = new THREE.Vector3(...m.dir);
        const ang = Math.atan2(src.x, src.z);
        patchHud({ health: m.health, damageFromDir: ang }, true);
        window.setTimeout(() => patchHud({ damageFromDir: null }), 900);
        break;
      }
      case "died": {
        this.alive = false;
        this.mouseDown = false;
        this.adsHeld = false; // drop ADS immediately
        // release pointer lock so the player can use the mouse to interact
        // with the respawn/loadout UI, and ensure the system cursor is visible
        this.exitPointerLock();
        try {
          // force the cursor visible immediately
          document.body.style.cursor = "auto";
          // start a short-lived guard that keeps the cursor visible while pointer lock is releasing
          if (this.cursorGuardTimer !== null) {
            window.clearInterval(this.cursorGuardTimer);
          }
          let guardTicks = 0;
          this.cursorGuardTimer = window.setInterval(() => {
            guardTicks += 1;
            try {
              if (document.pointerLockElement === this.renderer.domElement) {
                document.body.style.cursor = "none";
              } else {
                document.body.style.cursor = "auto";
              }
            } catch (e) {
              // ignore
            }
            // stop after 30 checks (~3s)
            if (guardTicks > 30 && this.cursorGuardTimer !== null) {
              window.clearInterval(this.cursorGuardTimer);
              this.cursorGuardTimer = null;
            }
          }, 100);
        } catch (e) {
          /* ignore */
        }
        patchHud({ alive: false, eliminatedBy: m.killer, respawnMs: m.respawnInMs }, true);
        break;
      }
      case "respawned": {
        this.phys = createPhysicsState(m.pos);
        this.yaw = m.yaw;
        this.pitch = 0;
        this.alive = true;
        this.health = m.health;
        // apply server-provided weapon selection so client and server agree
        this.weapon = m.weapon ?? DEFAULT_WEAPON;
        this.pendingSwitch = null;
        this.setWeaponModel(this.weapon);
        this.mag = WEAPONS[this.weapon].magSize;
        this.reserve = WEAPONS[this.weapon].reserveAmmo;
        this.reloading = false;
        this.recoilPitch = 0;
        this.recoilYaw = 0;
        patchHud({ alive: true, health: m.health, eliminatedBy: null, respawnMs: 0 }, true);
        break;
      }
      case "match_end": {
        this.playing = false;
        this.alive = false;
        this.exitPointerLock();
        break;
      }
      case "match_state": {
        if (m.state === "playing") this.playing = true;
        break;
      }
      case "room": {
        this.mode = m.room.settings.mode;
        this.remoteMetas = m.room.players;
        const me = m.room.players.find((p) => p.id === net.playerId);
        if (me) this.team = me.team;
        this.recolorRemotes(m.room.players);
        break;
      }
      default:
        break;
    }
  }

  private reconcile(pos: [number, number, number], vel: [number, number, number], onGround: boolean, ack: number) {
    const predicted = new THREE.Vector3(this.phys.x, this.phys.y, this.phys.z);
    // rewind to server state, then replay unacknowledged inputs
    this.phys.x = pos[0];
    this.phys.y = pos[1];
    this.phys.z = pos[2];
    this.phys.vx = vel[0];
    this.phys.vy = vel[1];
    this.phys.vz = vel[2];
    this.phys.onGround = onGround;
    this.unackedCmds = this.unackedCmds.filter((c) => c.seq > ack);
    for (const c of this.unackedCmds) {
      stepPlayer(this.phys, c.k, c.yaw, c.dt, WEAPONS[this.weapon].moveSpeedMultiplier);
    }
    const corrected = new THREE.Vector3(this.phys.x, this.phys.y, this.phys.z);
    const err = predicted.distanceTo(corrected);
    if (err > 3) {
      this.renderOffset.set(0, 0, 0);
    } else {
      // smooth the visible correction instead of snapping the camera
      this.renderOffset.add(predicted.sub(corrected));
      this.renderOffset.clampLength(0, 1.5);
    }
    this.lastServerPos.set(pos[0], pos[1], pos[2]);
  }

  private applySnapshot(players: PlayerSnapshot[], ts: number) {
    const seen = new Set<string>();
    for (const p of players) {
      seen.add(p.i);
      if (p.i === net.playerId) continue;
      let rp = this.remotes.get(p.i);
      if (!rp) {
        rp = this.createRemote(p.i);
        if (this.remoteMetas.length) this.recolorRemotes(this.remoteMetas);
      }
      const dead = (p.f & FLAG_DEAD) !== 0;
      rp.dead = dead;
      rp.invincible = (p.f & FLAG_INVINCIBLE) !== 0;
      rp.group.visible = !dead;
      rp.height = (p.f & FLAG_CROUCH) !== 0 ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;
      if (rp.weapon !== p.w) {
        rp.weapon = p.w;
        if (rp.weaponMesh) rp.parts.weaponMount.remove(rp.weaponMesh);
        const mesh = buildWeaponModel(p.w, true);
        mesh.scale.setScalar(WEAPONS[p.w].scale * 1.1);
        rp.parts.weaponMount.add(mesh);
        rp.weaponMesh = mesh;
      }
      rp.buffer.push({
        ts,
        pos: new THREE.Vector3(p.p[0], p.p[1], p.p[2]),
        yaw: p.y,
        pitch: p.t,
        crouch: (p.f & FLAG_CROUCH) !== 0,
        speed: p.a,
      });
      if (rp.buffer.length > 20) rp.buffer.shift();
    }
    for (const [id, rp] of this.remotes) {
      if (!seen.has(id)) {
        this.scene.remove(rp.group);
        this.remotes.delete(id);
      }
    }
  }

  private createRemote(id: string): RemotePlayer {
    const parts = buildPlayerModel(ENEMY_COLOR);
    this.scene.add(parts.group);
    const rp: RemotePlayer = {
      id,
      group: parts.group,
      parts,
      weapon: "rifle",
      weaponMesh: null,
      nameplate: null,
      buffer: [],
      dead: false,
      team: null,
      height: PLAYER_HEIGHT,
      bobPhase: 0,
      invincible: false,
    };
    this.remotes.set(id, rp);
    return rp;
  }

  private recolorRemotes(players: { id: string; team: TeamId; name: string }[]) {
    for (const meta of players) {
      const rp = this.remotes.get(meta.id);
      if (!rp) continue;
      rp.team = meta.team;
      let color: number;
      if (this.mode === "ffa") {
        color = colorForId(meta.id);
      } else {
        // TDM: teammate = always blue, enemy = always red
        const isTeammate = this.team !== null && meta.team === this.team;
        color =
          meta.team === null
            ? ENEMY_COLOR
            : isTeammate
              ? TEAM_A_COLOR   // teammates always blue
              : TEAM_B_COLOR;  // enemies always red
      }
      const mat = rp.parts.torso.material as THREE.MeshStandardMaterial;
      mat.color.setHex(color);
      const showNameplate = this.mode !== "ffa" && this.team !== null && meta.team === this.team;
      if (showNameplate && !rp.nameplate) {
        rp.nameplate = makeNameplate(meta.name);
        rp.nameplate.position.y = 2.1;
        rp.group.add(rp.nameplate);
      } else if (!showNameplate && rp.nameplate) {
        rp.group.remove(rp.nameplate);
        rp.nameplate = null;
      }
    }
  }

  /* ------------------------------ loop ------------------------------ */

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(this.clock.getDelta(), 0.1);
    const now = performance.now();

    this.updateLocal(dt, now);
    this.updateRemotes(now);
    this.updateEffects(now);
    this.updateViewmodel(dt, now);
    this.updateOverlay(now);
    this.render();

    this.frames++;
    this.fpsTime += dt;
    this.hudAccum += dt;
    if (this.hudAccum > 0.25) {
      this.hudAccum = 0;
      const fps = this.fpsTime > 0 ? Math.round(this.frames / this.fpsTime) : 0;
      if (this.fpsTime > 1) {
        this.frames = 0;
        this.fpsTime = 0;
      }
      patchHud({
        health: Math.round(this.health),
        alive: this.alive,
        weapon: this.weapon,
        mag: this.mag,
        reserve: this.reserve,
        reloading: this.reloading,
        switching: now < this.switchingUntil,
        fps,
        ping: net.ping,
      });
    }
  };

  private updateLocal(dt: number, now: number) {
    const keys = this.canAct() && this.isLocked() ? this.keyMask() : 0;
    const cfg = WEAPONS[this.weapon];

    if (this.canAct()) {
      const res = stepPlayer(this.phys, keys, this.yaw, dt * 1000, cfg.moveSpeedMultiplier);
      if (res.jumped) audio.play("jump");
      if (res.landed) audio.play("land");
      const speed = res.speed;
      if (this.phys.onGround && speed > 0.6) {
        this.stepAccum += speed * dt;
        const stride = this.phys.crouching ? 2.6 : this.isSprinting() ? 1.9 : 2.2;
        if (this.stepAccum > stride) {
          this.stepAccum = 0;
          audio.play("step");
        }
      }

      const cmd: InputCommand = {
        seq: this.seq++,
        k: keys,
        yaw: this.yaw,
        pitch: this.pitch,
        dt: Math.round(Math.min(dt * 1000, 60)),
      };
      this.cmdQueue.push(cmd);
      this.unackedCmds.push(cmd);
      if (this.unackedCmds.length > 90) this.unackedCmds.shift();
    }

    this.sendAccum += dt * 1000;
    if (this.sendAccum >= 1000 / INPUT_SEND_RATE && this.cmdQueue.length) {
      this.sendAccum = 0;
      net.send({ t: "input", cmds: this.cmdQueue.splice(0, 8) });
      if (this.cmdQueue.length > 20) this.cmdQueue = [];
    }

    // automatic fire
    if (this.mouseDown && cfg.automatic) this.tryFire();

    // reload completion (visual; server is authority via `self`)
    if (this.reloading && now >= this.reloadEndsAt) {
      const need = cfg.magSize - this.mag;
      const take = Math.min(need, this.reserve);
      this.mag += take;
      this.reserve -= take;
      this.reloading = false;
      this.publishWeaponHud();
    }

    // ADS interpolation
    const wantAds = this.adsHeld && this.canAct() && !this.isSprinting() && now >= this.switchingUntil;
    const adsSpeed = dt * (1000 / cfg.adsTimeMs);
    this.adsAmount = THREE.MathUtils.clamp(this.adsAmount + (wantAds ? adsSpeed : -adsSpeed), 0, 1);

    // recoil spring: separate offset added on top of mouse aim
    const rec = cfg.recoil.recoverySpeed;
    this.recoilPitch += this.recoilVelPitch * dt;
    this.recoilYaw += this.recoilVelYaw * dt;
    this.recoilVelPitch *= Math.max(0, 1 - 14 * dt);
    this.recoilVelYaw *= Math.max(0, 1 - 14 * dt);
    this.recoilPitch = THREE.MathUtils.damp(this.recoilPitch, 0, rec * 0.55, dt);
    this.recoilYaw = THREE.MathUtils.damp(this.recoilYaw, 0, rec * 0.55, dt);

    // camera placement
    this.renderOffset.multiplyScalar(Math.max(0, 1 - 9 * dt));
    const eye = eyeHeight(this.phys);
    this.camera.position.set(
      this.phys.x + this.renderOffset.x,
      this.phys.y + eye + this.renderOffset.y,
      this.phys.z + this.renderOffset.z,
    );
    this.camera.rotation.set(0, 0, 0, "YXZ");
    this.camera.rotation.y = this.yaw + this.recoilYaw;
    this.camera.rotation.x = this.pitch + this.recoilPitch;
    // subtle decaying camera shake, distinct from the readable recoil kick
    this.shake = Math.max(0, this.shake - 9 * dt);
    if (this.shake > 0.001) {
      this.camera.rotation.x += (Math.random() - 0.5) * 0.012 * this.shake;
      this.camera.rotation.z = (Math.random() - 0.5) * 0.018 * this.shake;
    } else {
      this.camera.rotation.z = 0;
    }

    // FOV: base -> sprint bump -> ADS
    const s = getSettings();
    const sprintBoost = this.isSprinting() ? 5 : 0;
    const targetFov = THREE.MathUtils.lerp(s.fov + sprintBoost, cfg.adsFov, this.adsAmount);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 12, dt);
      this.camera.updateProjectionMatrix();
    }
    this.muzzleLight.position.copy(this.camera.position);
    this.muzzleLight.intensity = now < this.muzzleUntil ? 6 : 0;
  }

  private updateRemotes(now: number) {
    const renderTime = Date.now() - this.serverTimeOffset - 110;
    for (const rp of this.remotes.values()) {
      const buf = rp.buffer;
      if (buf.length === 0) continue;
      let a = buf[0]!;
      let b = buf[buf.length - 1]!;
      for (let i = 0; i < buf.length - 1; i++) {
        if (buf[i]!.ts <= renderTime && buf[i + 1]!.ts >= renderTime) {
          a = buf[i]!;
          b = buf[i + 1]!;
          break;
        }
      }
      const span = Math.max(1, b.ts - a.ts);
      const t = THREE.MathUtils.clamp((renderTime - a.ts) / span, 0, 1);
      rp.group.position.lerpVectors(a.pos, b.pos, t);
      const yaw = a.yaw + shortestAngle(a.yaw, b.yaw) * t;
      rp.group.rotation.y = yaw;
      const crouch = b.crouch;
      rp.group.scale.y = THREE.MathUtils.damp(rp.group.scale.y, crouch ? 0.68 : 1, 12, 0.016);
      rp.parts.head.rotation.x = THREE.MathUtils.clamp(-b.pitch, -0.7, 0.7);
      rp.parts.weaponMount.rotation.x = THREE.MathUtils.clamp(-b.pitch, -1.1, 1.1);
      // leg animation from speed
      rp.bobPhase += b.speed * 0.35;
      const swing = Math.sin(rp.bobPhase) * 0.5 * b.speed;
      rp.parts.legL.rotation.x = swing;
      rp.parts.legR.rotation.x = -swing;
      if (rp.nameplate) rp.nameplate.visible = !rp.dead;

      // Spawn invincibility: pulse entire model opacity so it flickers ghost-like
      if (rp.invincible) {
        const pulse = 0.3 + Math.abs(Math.sin(now * 0.006)) * 0.7;
        rp.group.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            const mat = child.material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
            if (mat) {
              mat.transparent = true;
              mat.opacity = pulse;
            }
          }
        });
      } else {
        // Restore full opacity once invincibility ends
        rp.group.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            const mat = child.material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
            if (mat && mat.opacity < 0.99) {
              mat.transparent = false;
              mat.opacity = 1;
            }
          }
        });
      }
    }
    void now;
  }

  private updateEffects(now: number) {
    for (const t of this.tracers) {
      if (t.mesh.visible && now > t.until) t.mesh.visible = false;
    }
    for (const im of this.impacts) {
      if (!im.mesh.visible) continue;
      if (now > im.until) {
        im.mesh.visible = false;
        continue;
      }
      im.mesh.position.addScaledVector(im.vel, 0.016);
      im.vel.y -= 14 * 0.016;
    }
  }

  private updateViewmodel(dt: number, now: number) {
    const cfg = WEAPONS[this.weapon];
    const model = this.vmModels.get(this.weapon);
    if (!model) return;

    // sway follows mouse with spring damping
    this.sway.lerp(this.swayTarget, Math.min(1, 10 * dt));
    this.swayTarget.multiplyScalar(Math.max(0, 1 - 6 * dt));

    const speed = Math.hypot(this.phys.vx, this.phys.vz);
    const sprinting = this.isSprinting();
    this.bobTime += dt * (sprinting ? 13 : 9) * Math.min(1, speed / 5);
    const bobScale = (this.phys.onGround ? 1 : 0.2) * (1 - this.adsAmount * 0.85) * Math.min(1, speed / 5);
    const bobX = Math.cos(this.bobTime) * 0.016 * bobScale * (sprinting ? 1.5 : 1);
    const bobY = Math.abs(Math.sin(this.bobTime)) * 0.014 * bobScale * (sprinting ? 1.5 : 1);

    const opt = this.vmOptics.get(this.weapon);
    const hip = cfg.hipPos;
    const ads = opt ? opt.adsPos : cfg.adsPos;
    const a = this.adsAmount;
    const ease = a * a * (3 - 2 * a);
    // sniper hides the model while scoped (overlay is used instead)
    const sniperScoped = cfg.scopeOverlay && ease > 0.55;
    model.visible = !sniperScoped;

    const switchT = Math.max(0, (this.switchingUntil - now) / WEAPONS[this.weapon].switchTimeMs);
    const lower = Math.sin(Math.min(1, switchT) * Math.PI) * 0.28 + (sprinting ? 0.06 : 0);
    const sprintTilt = sprinting ? 0.35 : 0;

    this.vmRecoilPos.multiplyScalar(Math.max(0, 1 - cfg.recoil.recoverySpeed * dt));
    this.vmRecoilRot.multiplyScalar(Math.max(0, 1 - cfg.recoil.recoverySpeed * dt));

    this.vmGroup.position.set(
      THREE.MathUtils.lerp(hip[0]!, ads[0]!, ease) + this.sway.x * (1 - ease * 0.94) + bobX,
      THREE.MathUtils.lerp(hip[1]!, ads[1]!, ease) + this.sway.y * (1 - ease * 0.94) + bobY - lower,
      THREE.MathUtils.lerp(hip[2]!, ads[2]!, ease) + this.vmRecoilPos.z,
    );
    this.vmGroup.rotation.set(
      THREE.MathUtils.lerp(cfg.hipRot[0]!, cfg.adsRot[0]!, ease) + this.vmRecoilRot.x - this.sway.y * 2 * (1 - ease * 0.9),
      THREE.MathUtils.lerp(cfg.hipRot[1]!, cfg.adsRot[1]!, ease) - this.sway.x * 2 * (1 - ease * 0.9) - sprintTilt * 0.6,
      THREE.MathUtils.lerp(cfg.hipRot[2]!, cfg.adsRot[2]!, ease) + this.vmRecoilRot.z + sprintTilt * 0.5,
    );

    // holographic reticle only projects once the optic is in the line of sight
    if (opt) {
      const holo = Math.max(0, (ease - 0.25) / 0.75);
      opt.reticle.visible = holo > 0.01;
      opt.reticle.scale.setScalar(1);
      for (const c of opt.reticle.children as THREE.Mesh[]) {
        const mat = c.material as THREE.MeshBasicMaterial;
        if (!mat.userData['baseOpacity']) mat.userData['baseOpacity'] = mat.opacity;
        mat.opacity = (mat.userData['baseOpacity'] as number) * holo * (0.92 + Math.sin(now / 260) * 0.05);
      }
    }

    // muzzle flash sits at the barrel tip in viewmodel space
    if (now < this.muzzleUntil && model.visible) {
      const off = muzzleOffset(this.weapon).multiplyScalar(cfg.scale);
      this.muzzleFlash.position.copy(this.vmGroup.position).add(off.applyEuler(this.vmGroup.rotation));
      this.muzzleFlash.scale.setScalar(0.7 + Math.random() * 0.6);
      this.muzzleFlash.visible = true;
    } else {
      this.muzzleFlash.visible = false;
    }
  }

  private updateOverlay(now: number) {
    const s = getSettings();
    const speed = Math.hypot(this.phys.vx, this.phys.vz);
    this.crosshairKick = Math.max(0, this.crosshairKick - 0.55);
    this.crosshairOffsetY = Math.max(0, this.crosshairOffsetY - 0.38);
    this.crosshair.style.setProperty("--crosshair-offset", `${this.crosshairOffsetY.toFixed(2)}px`);
    // ring radius reflects live spread; ring is only visible while firing or moving fast
    const spread = (5 + speed * 1.4 + this.crosshairKick) * (1 - this.adsAmount * 0.75) * s.crosshairSize;
    this.crosshair.style.setProperty("--spread", `${spread.toFixed(1)}px`);
    // hip fire keeps the four-line crosshair; ADS hands over entirely to the 3D optic
    const chFade = Math.max(0, 1 - this.adsAmount / 0.35);
    this.crosshair.style.opacity = this.alive && this.playing ? chFade.toFixed(2) : "0";
    this.hitmarker.style.opacity = now < this.hitUntil ? "1" : "0";
    const scoped = WEAPONS[this.weapon].scopeOverlay ? Math.max(0, (this.adsAmount - 0.55) / 0.45) : 0;
    this.scope.style.opacity = scoped.toFixed(2);
  }

  private render() {
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.clearDepth();
    this.renderer.render(this.vmScene, this.vmCamera);
  }

  private publishWeaponHud() {
    patchHud(
      {
        weapon: this.weapon,
        mag: this.mag,
        reserve: this.reserve,
        reloading: this.reloading,
      },
      true,
    );
  }

  toggleFullscreen() {
    const el = this.container.parentElement ?? this.container;
    if (!document.fullscreenElement) void el.requestFullscreen?.();
    else void document.exitFullscreen();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.unsubSettings();
    this.unsubNet();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("mousemove", this.onMouseMove);
    window.removeEventListener("mousedown", this.onMouseDown);
    window.removeEventListener("mouseup", this.onMouseUp);
    window.removeEventListener("wheel", this.onWheel);
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("pointerlockchange", this.onPointerLockChange);
    document.removeEventListener("contextmenu", this.onContext);
    this.exitPointerLock();
    if (this.cursorGuardTimer !== null) {
      window.clearInterval(this.cursorGuardTimer);
      this.cursorGuardTimer = null;
    }
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        const m = o.material;
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else m.dispose();
      }
    });
    this.renderer.dispose();
    this.overlay.remove();
    this.renderer.domElement.remove();
  }
}

function shortestAngle(a: number, b: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function colorForId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  const c = new THREE.Color();
  c.setHSL((h % 360) / 360, 0.62, 0.5);
  return c.getHex();
}

function makeNameplate(name: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "rgba(20,40,45,0.55)";
  ctx.fillRect(0, 12, 256, 40);
  ctx.font = "600 28px system-ui, sans-serif";
  ctx.fillStyle = "#eafcf8";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(name.slice(0, 14), 128, 33);
  const tex = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sprite.scale.set(1.3, 0.33, 1);
  return sprite;
}

export { MAP_HALF, EYE_OFFSET };
