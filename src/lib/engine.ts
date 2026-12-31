import type { Track, VizMode } from "../types";

export const EQ_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_LABELS = ["32", "64", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"];
export const EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  "Apple Warm": [2.5, 2, 1, 0, 0, 0.5, 1.5, 2, 2, 1.5],
  "Bass Boost": [6, 5.5, 4, 2, 0.5, 0, 0, 0.5, 1, 1],
  Vocal: [-2, -1.5, -0.5, 1, 3.5, 4, 3, 1.5, 0, -1],
  Acoustic: [2.5, 2, 1.5, 0.5, 1, 1.5, 2.5, 3, 2, 1.5],
  Electronic: [4.5, 4, 1.5, -1, -1.5, 0, 1.5, 3, 4, 4.5],
  "Late Night": [-3, -1.5, 0, 1.5, 2, 2, 1, -1, -2.5, -4],
};

/**
 * Dual-deck Web Audio engine supporting true 0–12s crossfade,
 * shared 10-band BiquadFilter EQ, preamp, and live analyser.
 */
export class DualDeckEngine {
  private ctx: AudioContext | null = null;
  private decks: [HTMLAudioElement, HTMLAudioElement];
  private gains: [GainNode | null, GainNode | null] = [null, null];
  private preamp: GainNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private analyser: AnalyserNode | null = null;
  private activeIdx: 0 | 1 = 0;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private timeBuf: Uint8Array<ArrayBuffer> | null = null;
  private vizCanvas: HTMLCanvasElement | null = null;
  private vizMode: VizMode = "bars";
  private vizRaf = 0;
  private fadeTimer = 0;
  private volume = 0.85;
  private muted = false;
  private eqGains = Array(10).fill(0);
  private preampDb = 0;
  private graphReady = false;

  constructor() {
    const a = new Audio();
    const b = new Audio();
    a.preload = "metadata";
    b.preload = "metadata";
    this.decks = [a, b];
  }

  get activeDeck(): HTMLAudioElement {
    return this.decks[this.activeIdx];
  }

  ensureGraph() {
    if (this.graphReady) return;
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      const ctx = new AC();
      this.ctx = ctx;
      const preamp = ctx.createGain();
      preamp.gain.value = Math.pow(10, this.preampDb / 20);
      this.preamp = preamp;

      this.filters = EQ_BANDS.map((freq, idx) => {
        const f = ctx.createBiquadFilter();
        f.type = idx === 0 ? "lowshelf" : idx === EQ_BANDS.length - 1 ? "highshelf" : "peaking";
        f.frequency.value = freq;
        f.Q.value = 1.15;
        f.gain.value = this.eqGains[idx] ?? 0;
        return f;
      });
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;
      this.analyser = analyser;
      this.freqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      this.timeBuf = new Uint8Array(new ArrayBuffer(analyser.fftSize));

      let node: AudioNode = preamp;
      for (const f of this.filters) {
        node.connect(f);
        node = f;
      }
      node.connect(analyser);
      analyser.connect(ctx.destination);

      [0, 1].forEach((i) => {
        const src = ctx.createMediaElementSource(this.decks[i]);
        const g = ctx.createGain();
        g.gain.value = i === this.activeIdx ? (this.muted ? 0 : this.volume) : 0;
        src.connect(g);
        g.connect(preamp);
        this.gains[i as 0 | 1] = g;
      });
      this.graphReady = true;
    } catch {
      /* gracefully fall back to direct element playback */
    }
  }

  resume() {
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  async playTrack(
    url: string,
    isRemote: boolean,
    crossfadeSec: number,
    speed: number,
    onAttachDeck: (el: HTMLAudioElement) => void
  ) {
    window.clearTimeout(this.fadeTimer);
    this.ensureGraph();
    this.resume();

    const doFade = crossfadeSec > 0.25 && !this.activeDeck.paused && Boolean(this.activeDeck.src);
    const oldIdx = this.activeIdx;
    const newIdx: 0 | 1 = doFade ? ((1 - oldIdx) as 0 | 1) : oldIdx;
    const oldDeck = this.decks[oldIdx];
    const newDeck = this.decks[newIdx];
    const targetVol = this.muted ? 0 : this.volume;

    if (isRemote) newDeck.crossOrigin = "anonymous";
    else newDeck.removeAttribute("crossorigin");

    newDeck.src = url;
    newDeck.playbackRate = speed;
    newDeck.currentTime = 0;

    if (!this.graphReady) {
      oldDeck.pause();
      newDeck.volume = targetVol;
      this.activeIdx = newIdx;
      onAttachDeck(newDeck);
      await newDeck.play();
      this.kickViz();
      return;
    }

    const ctx = this.ctx!;
    const newGain = this.gains[newIdx]!;
    const oldGain = this.gains[oldIdx]!;
    const now = ctx.currentTime;

    if (doFade) {
      newGain.gain.cancelScheduledValues(now);
      oldGain.gain.cancelScheduledValues(now);
      newGain.gain.setValueAtTime(0.0001, now);
      newGain.gain.linearRampToValueAtTime(Math.max(0.0001, targetVol), now + crossfadeSec);
      oldGain.gain.setValueAtTime(Math.max(0.0001, oldGain.gain.value), now);
      oldGain.gain.linearRampToValueAtTime(0.0001, now + crossfadeSec);
      this.fadeTimer = window.setTimeout(() => {
        oldDeck.pause();
      }, crossfadeSec * 1000 + 80);
    } else {
      oldDeck.pause();
      oldGain.gain.setTargetAtTime(0, now, 0.015);
      newGain.gain.setTargetAtTime(targetVol, now, 0.02);
    }

    this.activeIdx = newIdx;
    onAttachDeck(newDeck);
    await newDeck.play();
    this.kickViz();
  }

  setVolume(vol: number, muted: boolean) {
    this.volume = Math.max(0, Math.min(1, vol));
    this.muted = muted;
    const v = muted ? 0 : this.volume;
    if (this.graphReady && this.ctx) {
      this.gains[this.activeIdx]?.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
    } else {
      this.activeDeck.volume = v;
    }
  }

  setSpeed(speed: number) {
    this.decks.forEach((d) => {
      d.playbackRate = speed;
    });
  }

  setEqBand(index: number, db: number) {
    const val = Math.max(-12, Math.min(12, db));
    this.eqGains[index] = val;
    if (this.filters[index] && this.ctx) {
      this.filters[index].gain.setTargetAtTime(val, this.ctx.currentTime, 0.02);
    }
  }

  setEqAll(gains: number[]) {
    gains.forEach((g, i) => this.setEqBand(i, g));
  }

  setPreamp(db: number) {
    this.preampDb = Math.max(-12, Math.min(6, db));
    if (this.preamp && this.ctx) {
      this.preamp.gain.setTargetAtTime(Math.pow(10, this.preampDb / 20), this.ctx.currentTime, 0.02);
    }
  }

  setVisualizer(canvas: HTMLCanvasElement | null, mode: VizMode) {
    this.vizCanvas = canvas;
    this.vizMode = mode;
    if (canvas && mode === "off") {
      const c = canvas.getContext("2d");
      c?.clearRect(0, 0, canvas.width, canvas.height);
    }
    this.kickViz();
  }

  kickViz() {
    if (this.vizRaf || !this.vizCanvas || this.vizMode === "off") return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const draw = () => {
      this.vizRaf = 0;
      const canvas = this.vizCanvas;
      if (!canvas || this.vizMode === "off") return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth || 280;
      const h = canvas.clientHeight || 52;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const c = canvas.getContext("2d");
      if (!c) return;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, h);

      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#FA2D48";
      const playing = !this.activeDeck.paused && !this.activeDeck.ended;

      if (this.vizMode === "bars") {
        const count = Math.min(40, Math.max(20, Math.floor(w / 9)));
        const gap = 3;
        const bw = (w - gap * (count - 1)) / count;
        if (this.analyser && this.freqBuf && playing && !reduced) {
          this.analyser.getByteFrequencyData(this.freqBuf);
        }
        c.fillStyle = accent;
        for (let i = 0; i < count; i++) {
          const bin = Math.floor((i / count) * (this.freqBuf ? this.freqBuf.length * 0.68 : 1));
          const norm = this.analyser && this.freqBuf && playing && !reduced
            ? this.freqBuf[bin] / 255
            : 0.1 + 0.05 * Math.sin(i * 0.6);
          const bh = Math.max(3, norm * (h - 6));
          c.globalAlpha = 0.25 + norm * 0.75;
          c.beginPath();
          c.roundRect(i * (bw + gap), h - bh, bw, bh, Math.min(bw / 2, 3));
          c.fill();
        }
        c.globalAlpha = 1;
      } else if (this.vizMode === "wave") {
        if (this.analyser && this.timeBuf && playing && !reduced) {
          this.analyser.getByteTimeDomainData(this.timeBuf);
        }
        c.strokeStyle = accent;
        c.lineWidth = 2;
        c.lineCap = "round";
        c.beginPath();
        const mid = h / 2;
        const len = this.timeBuf?.length ?? 128;
        for (let i = 0; i < len; i++) {
          const x = (i / (len - 1)) * w;
          const v = this.analyser && this.timeBuf && playing && !reduced
            ? (this.timeBuf[i] - 128) / 128
            : 0.05 * Math.sin(i * 0.14);
          const y = mid + v * (h * 0.42);
          if (i === 0) c.moveTo(x, y);
          else c.lineTo(x, y);
        }
        c.stroke();
      }
      if (playing && !reduced) {
        this.vizRaf = requestAnimationFrame(draw);
      }
    };
    this.vizRaf = requestAnimationFrame(draw);
  }
}

function makeDemoWav(chords: number[][], dur = 18): string {
  const sr = 22050;
  const samples = sr * dur;
  const buffer = new ArrayBuffer(44 + samples * 4);
  const view = new DataView(buffer);
  const wStr = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i));
  };
  wStr(0, "RIFF");
  view.setUint32(4, 36 + samples * 4, true);
  wStr(8, "WAVE");
  wStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  wStr(36, "data");
  view.setUint32(40, samples * 4, true);

  const segLen = dur / chords.length;
  let p = 44;
  for (let i = 0; i < samples; i++) {
    const t = i / sr;
    const ci = Math.min(chords.length - 1, Math.floor(t / segLen));
    const lt = t - ci * segLen;
    const env = Math.sin(Math.min(1, lt / 0.85) * (Math.PI / 2)) *
                Math.sin(Math.min(1, (segLen - lt) / 0.85) * (Math.PI / 2));
    const fade = Math.min(1, t / 0.4) * Math.min(1, (dur - t) / 0.5);
    const ch = chords[ci];
    let l = 0;
    let r = 0;
    for (let k = 0; k < ch.length; k++) {
      const f = ch[k];
      const w = 1 / (1 + k * 0.36);
      l += Math.sin(2 * Math.PI * f * t) * w;
      r += Math.sin(2 * Math.PI * f * (k % 2 === 0 ? 1.002 : 0.998) * t + 0.35) * w;
    }
    const arpF = ch[(Math.floor(t * 2.2) + ci) % ch.length] * 2;
    const arp = Math.sin(2 * Math.PI * arpF * t) * Math.exp(-((t * 2.2) % 1) * 4.2) * 0.14;
    l = Math.max(-0.92, Math.min(0.92, (l * 0.18 + arp) * env * fade));
    r = Math.max(-0.92, Math.min(0.92, (r * 0.18 + arp * 0.85) * env * fade));
    view.setInt16(p, Math.round(l * 32767), true);
    p += 2;
    view.setInt16(p, Math.round(r * 32767), true);
    p += 2;
  }
  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
}

function makeCoverSvg(a: string, b: string, label: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${a}"/>
        <stop offset="100%" stop-color="${b}"/>
      </linearGradient>
    </defs>
    <rect width="400" height="400" fill="url(#g)"/>
    <circle cx="310" cy="95" r="140" fill="white" opacity="0.14"/>
    <circle cx="90" cy="325" r="120" fill="black" opacity="0.18"/>
    <text x="34" y="362" fill="white" opacity="0.92" font-family="system-ui,sans-serif" font-size="30" font-weight="700" letter-spacing="-0.8">${label}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function createDemoTracks(): Track[] {
  return [
    {
      id: "demo:night-transit",
      source: "demo",
      sourceName: "Soundcheck",
      title: "Night Transit",
      artist: "BitChord Synth",
      album: "BitChord Soundcheck",
      year: "2026",
      duration: 18,
      artwork: makeCoverSvg("#FA2D48", "#3B0A45", "Night Transit"),
      accent: "#FA2D48",
      format: "WAV 16-BIT",
      lossless: true,
      url: makeDemoWav([
        [130.81, 164.81, 196.0, 246.94],
        [110.0, 164.81, 196.0, 261.63],
        [87.31, 130.81, 174.61, 220.0],
        [98.0, 146.83, 196.0, 293.66],
      ]),
    },
    {
      id: "demo:glass-horizon",
      source: "demo",
      sourceName: "Soundcheck",
      title: "Glass Horizon",
      artist: "BitChord Synth",
      album: "BitChord Soundcheck",
      year: "2026",
      duration: 18,
      artwork: makeCoverSvg("#0EA5E9", "#1E1B4B", "Glass Horizon"),
      accent: "#38BDF8",
      format: "WAV 16-BIT",
      lossless: true,
      url: makeDemoWav([
        [146.83, 185.0, 220.0, 277.18],
        [123.47, 146.83, 185.0, 220.0],
        [98.0, 123.47, 146.83, 196.0],
        [110.0, 146.83, 164.81, 220.0],
      ]),
    },
    {
      id: "demo:warm-tape",
      source: "demo",
      sourceName: "Soundcheck",
      title: "Warm Tape",
      artist: "BitChord Synth",
      album: "After Hours EP",
      year: "2026",
      duration: 18,
      artwork: makeCoverSvg("#F59E0B", "#7C2D12", "Warm Tape"),
      accent: "#F59E0B",
      format: "WAV 16-BIT",
      lossless: true,
      url: makeDemoWav([
        [116.54, 146.83, 174.61, 220.0],
        [130.81, 155.56, 196.0, 233.08],
        [98.0, 116.54, 146.83, 174.61],
        [110.0, 130.81, 164.81, 196.0],
      ]),
    },
  ];
}
