import { getSettings } from "./settings";

type SfxName =
  | "fire_rifle"
  | "fire_smg"
  | "fire_shotgun"
  | "fire_sniper"
  | "fire_pistol"
  | "reload"
  | "switch"
  | "step"
  | "jump"
  | "land"
  | "hitmarker"
  | "hurt"
  | "elim"
  | "countdown"
  | "go"
  | "victory"
  | "defeat"
  | "ui"
  | "empty";

/**
 * Fully synthesised audio (no third-party samples). Uses WebAudio and respects
 * volume settings + browser autoplay policy (resumes on first gesture).
 */
class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private musicTimer: number | null = null;
  private lastPlay = new Map<string, number>();

  init() {
    if (this.ctx || typeof window === "undefined") return;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.sfxBus = this.ctx.createGain();
    this.musicBus = this.ctx.createGain();
    this.sfxBus.connect(this.master);
    this.musicBus.connect(this.master);
    this.master.connect(this.ctx.destination);
    this.applyVolumes();

    const len = this.ctx.sampleRate * 1.2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;
  }

  resume() {
    this.init();
    if (this.ctx?.state === "suspended") void this.ctx.resume();
  }

  applyVolumes() {
    const s = getSettings();
    if (this.master) this.master.gain.value = s.masterVolume;
    if (this.sfxBus) this.sfxBus.gain.value = s.effectsVolume;
    if (this.musicBus) this.musicBus.gain.value = s.musicVolume * 0.3;
  }

  private now() {
    return this.ctx?.currentTime ?? 0;
  }

  private noiseBurst(dur: number, gain: number, freq: number, q = 1, type: BiquadFilterType = "bandpass") {
    if (!this.ctx || !this.noise || !this.sfxBus) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = this.ctx.createGain();
    const t = this.now();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    src.connect(filter).connect(g).connect(this.sfxBus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  private tone(
    freq: number,
    dur: number,
    gain: number,
    type: OscillatorType = "sine",
    endFreq?: number,
    bus: "sfx" | "music" = "sfx",
  ) {
    if (!this.ctx) return;
    const dest = bus === "music" ? this.musicBus : this.sfxBus;
    if (!dest) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const t = this.now();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    osc.connect(g).connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /** distance attenuation for remote events */
  play(name: SfxName, distance = 0) {
    this.init();
    if (!this.ctx || this.ctx.state !== "running") return;
    const att = distance > 0 ? Math.max(0, 1 - distance / 70) ** 1.6 : 1;
    if (att <= 0.01) return;
    const key = `${name}`;
    const now = performance.now();
    const last = this.lastPlay.get(key) ?? 0;
    if (name === "step" && now - last < 90) return;
    this.lastPlay.set(key, now);

    switch (name) {
      case "fire_rifle":
        this.noiseBurst(0.13, 0.5 * att, 1500, 0.7);
        this.tone(150, 0.12, 0.35 * att, "square", 60);
        break;
      case "fire_smg":
        this.noiseBurst(0.09, 0.38 * att, 2200, 0.8);
        this.tone(210, 0.08, 0.25 * att, "square", 90);
        break;
      case "fire_shotgun":
        this.noiseBurst(0.3, 0.6 * att, 700, 0.4, "lowpass");
        this.tone(90, 0.26, 0.4 * att, "sawtooth", 40);
        break;
      case "fire_sniper":
        this.noiseBurst(0.5, 0.55 * att, 1000, 0.5);
        this.tone(120, 0.4, 0.4 * att, "square", 45);
        break;
      case "fire_pistol":
        this.noiseBurst(0.11, 0.4 * att, 1800, 0.9);
        this.tone(190, 0.09, 0.28 * att, "square", 80);
        break;
      case "reload":
        this.noiseBurst(0.06, 0.25 * att, 900, 3);
        window.setTimeout(() => this.noiseBurst(0.07, 0.22 * att, 600, 3), 190);
        window.setTimeout(() => this.noiseBurst(0.05, 0.2 * att, 1400, 3), 420);
        break;
      case "switch":
        this.noiseBurst(0.07, 0.2 * att, 1100, 2);
        break;
      case "step":
        this.noiseBurst(0.07, 0.14 * att, 420, 1.2, "lowpass");
        break;
      case "jump":
        this.tone(320, 0.1, 0.14 * att, "triangle", 180);
        break;
      case "land":
        this.noiseBurst(0.1, 0.22 * att, 260, 1, "lowpass");
        break;
      case "hitmarker":
        this.tone(1400, 0.05, 0.22, "square", 1100);
        break;
      case "hurt":
        this.noiseBurst(0.16, 0.3, 400, 0.8, "lowpass");
        this.tone(140, 0.18, 0.2, "sawtooth", 70);
        break;
      case "elim":
        this.tone(880, 0.09, 0.2, "triangle");
        window.setTimeout(() => this.tone(1320, 0.12, 0.2, "triangle"), 80);
        break;
      case "countdown":
        this.tone(660, 0.14, 0.22, "triangle");
        break;
      case "go":
        this.tone(520, 0.12, 0.25, "triangle");
        window.setTimeout(() => this.tone(780, 0.22, 0.25, "triangle"), 110);
        break;
      case "victory":
        [523, 659, 784, 1046].forEach((f, i) =>
          window.setTimeout(() => this.tone(f, 0.35, 0.22, "triangle"), i * 150),
        );
        break;
      case "defeat":
        [440, 392, 330, 262].forEach((f, i) =>
          window.setTimeout(() => this.tone(f, 0.4, 0.2, "sine"), i * 170),
        );
        break;
      case "ui":
        this.tone(900, 0.05, 0.12, "square", 700);
        break;
      case "empty":
        this.noiseBurst(0.05, 0.16, 2600, 4);
        break;
    }
  }

  playFire(weapon: string, distance = 0) {
    const map: Record<string, SfxName> = {
      rifle: "fire_rifle",
      smg: "fire_smg",
      shotgun: "fire_shotgun",
      sniper: "fire_sniper",
      pistol: "fire_pistol",
    };
    this.play(map[weapon] ?? "fire_rifle", distance);
  }

  startMenuMusic() {
    this.init();
    if (!this.ctx || this.musicTimer !== null) return;
    const notes = [110, 146.8, 164.8, 130.8];
    let i = 0;
    const tickFn = () => {
      const n = notes[i % notes.length]!;
      this.tone(n, 1.8, 0.16, "sine", n * 0.98, "music");
      this.tone(n * 2, 1.2, 0.05, "triangle", n * 2, "music");
      i++;
    };
    tickFn();
    this.musicTimer = window.setInterval(tickFn, 2000);
  }

  stopMenuMusic() {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }
}

export const audio = new AudioManager();
