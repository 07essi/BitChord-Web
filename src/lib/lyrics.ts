import type { LyricLine, LyricsResult, Track } from "../types";

const CACHE_KEY = "bc-web-lyrics-v1";

function loadCache(): Record<string, LyricsResult> {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveCache(map: Record<string, LyricsResult>) {
  try {
    const keys = Object.keys(map);
    if (keys.length > 50) {
      keys.slice(0, keys.length - 50).forEach((k) => delete map[k]);
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(map));
  } catch {
    /* ignore quota */
  }
}

export function parseLrc(raw: string): LyricLine[] {
  const out: LyricLine[] = [];
  for (const row of raw.split(/\r?\n/)) {
    const matches = [...row.matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!matches.length) continue;
    const text = row.replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, "").trim();
    if (!text) continue;
    for (const m of matches) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const ms = parseInt((m[3] || "0").padEnd(3, "0").slice(0, 3), 10);
      out.push({ timeMs: (min * 60 + sec) * 1000 + ms, text });
    }
  }
  return out.sort((a, b) => a.timeMs - b.timeMs);
}

const DEMO_LYRICS: Record<string, LyricLine[]> = {
  "demo:night-transit": [
    { timeMs: 0, text: "[Instrumental — midnight city hum]" },
    { timeMs: 4200, text: "Soft neon drifting past the glass" },
    { timeMs: 8800, text: "Stereo chords in fading blue" },
    { timeMs: 13200, text: "Press seek on any line to jump" },
  ],
  "demo:glass-horizon": [
    { timeMs: 0, text: "[Synthesized demo track · lossless WAV]" },
    { timeMs: 4500, text: "Try dragging crossfade up to 6s" },
    { timeMs: 9200, text: "Hear both decks blend seamlessly" },
    { timeMs: 13600, text: "Tune the 10-band EQ anytime" },
  ],
  "demo:warm-tape": [
    { timeMs: 0, text: "[Built-in sample · zero network]" },
    { timeMs: 4500, text: "Drop your own MP3 or FLAC files" },
    { timeMs: 9000, text: "LRCLIB loads real synced lyrics" },
    { timeMs: 13500, text: "Everything stays private on device" },
  ],
};

export async function fetchLyrics(track: Track): Promise<LyricsResult> {
  if (track.source === "demo") {
    return {
      status: "synced",
      provider: "BitChord Demo",
      lines: DEMO_LYRICS[track.id] ?? [],
      plain: "",
    };
  }
  const artist = track.artist === "Local Library" ? "" : track.artist.trim();
  const title = track.title.trim();
  if (!title) return { status: "none", provider: "", lines: [], plain: "" };
  const key = `${artist.toLowerCase()}::${title.toLowerCase()}`;
  const cache = loadCache();
  if (cache[key]) return cache[key];

  try {
    const p = new URLSearchParams({ track_name: title });
    if (artist) p.set("artist_name", artist);
    if (track.album && track.album !== "Local Library") p.set("album_name", track.album);
    if (track.duration > 5) p.set("duration", String(Math.round(track.duration)));

    let res = await fetch(`https://lrclib.net/api/get?${p}`);
    let data = res.ok ? ((await res.json()) as Record<string, unknown>) : null;
    if (!data) {
      const sp = new URLSearchParams({ q: `${artist} ${title}`.trim() });
      res = await fetch(`https://lrclib.net/api/search?${sp}`);
      if (res.ok) {
        const list = (await res.json()) as Record<string, unknown>[];
        data = Array.isArray(list) ? list.find((x) => x.syncedLyrics) ?? list[0] ?? null : null;
      }
    }
    const syncedRaw = typeof data?.syncedLyrics === "string" ? data.syncedLyrics : "";
    const plainRaw = typeof data?.plainLyrics === "string" ? data.plainLyrics : "";
    if (!syncedRaw && !plainRaw) {
      return { status: "none", provider: "LRCLIB", lines: [], plain: "" };
    }
    const result: LyricsResult = syncedRaw
      ? { status: "synced", provider: "LRCLIB", lines: parseLrc(syncedRaw), plain: plainRaw }
      : { status: "plain", provider: "LRCLIB", lines: [], plain: plainRaw };
    cache[key] = result;
    saveCache(cache);
    return result;
  } catch {
    return { status: "error", provider: "LRCLIB", lines: [], plain: "" };
  }
}

/**
 * Steered playback clock (`docs/web-app-build-prompt.md` section 10.2):
 * stamps each media time reading with sample time and advances smoothly
 * via rAF deltas between updates; snaps cleanly on explicit seeks.
 */
export class SteeredLyricClock {
  private anchorMediaMs = 0;
  private anchorWallMs = performance.now();
  private playing = false;

  sample(mediaSec: number, isPlaying: boolean) {
    this.anchorMediaMs = Math.max(0, mediaSec * 1000);
    this.anchorWallMs = performance.now();
    this.playing = isPlaying;
  }

  seek(mediaSec: number) {
    this.anchorMediaMs = Math.max(0, mediaSec * 1000);
    this.anchorWallMs = performance.now();
  }

  nowMs(): number {
    if (!this.playing) return this.anchorMediaMs;
    const elapsed = Math.max(0, performance.now() - this.anchorWallMs);
    // Clamp drift between samples so background tabs never overshoot wildly
    return this.anchorMediaMs + Math.min(elapsed, 600);
  }
}
