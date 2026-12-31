import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  Disc3,
  Heart,
  Home,
  Library,
  ListMusic,
  ListPlus,
  Maximize2,
  Minimize2,
  Moon,
  Music2,
  Pause,
  Play,
  Plus,
  Puzzle,
  Quote,
  Radio,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Users,
  Volume2,
  VolumeX,
  X,
  Youtube,
} from "lucide-react";
import {
  AUDIUS_GENRES,
  fetchAudiusTrending,
  searchAudius,
} from "./lib/audius";
import {
  extractYoutubeId,
  searchYoutubeApi,
  youtubeEmbedUrl,
  type YoutubeItem,
} from "./lib/youtube";
import {
  createDemoTracks,
  DualDeckEngine,
  EQ_LABELS,
  EQ_PRESETS,
} from "./lib/engine";
import { fetchLyrics, SteeredLyricClock } from "./lib/lyrics";
import { probeAddon, resolveAddonStream, searchAddon } from "./lib/addons";
import { emptyReplay, loadReplay, recordListen, saveReplay } from "./lib/replay";
import { readAudioTags } from "./lib/tags";
import type {
  AddonConfig,
  EqState,
  LyricsResult,
  Playlist,
  RepeatMode,
  ReplayStats,
  SidePanelTab,
  Track,
  ViewId,
  VizMode,
} from "./types";

const LS_ADDONS = "bc-web-addons-v1";
const LS_LIKES = "bc-web-likes-v1";
const LS_PLAYLISTS = "bc-web-playlists-v1";
const LS_EQ = "bc-web-eq-v1";
const LS_THEME = "bc-web-theme";
const LS_YT_KEY = "bc-web-yt-api-key";

function readJson<T>(k: string, fb: T): T {
  try {
    return (JSON.parse(localStorage.getItem(k) || "null") as T) ?? fb;
  } catch {
    return fb;
  }
}
function writeJson(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}
function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
function likeKey(t: Track): string {
  return `${t.artist.toLowerCase()}::${t.title.toLowerCase()}`;
}

export function App() {
  const engineRef = useRef<DualDeckEngine | null>(null);
  if (!engineRef.current) engineRef.current = new DualDeckEngine();
  const clockRef = useRef<SteeredLyricClock>(new SteeredLyricClock());
  const listenedRef = useRef<{ track: Track | null; startSec: number }>({ track: null, startSec: 0 });
  const lyricReqRef = useRef(0);
  const crossfadeFiredRef = useRef<string | null>(null);
  const latestRef = useRef<{
    currentId: string | null;
    repeat: RepeatMode;
    shuffle: boolean;
    queue: Track[];
    tracks: Track[];
    crossfadeSec: number;
    playTrack: (t: Track, q?: Track[]) => Promise<void>;
  } | null>(null);
  const vizCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const [theme, setTheme] = useState<"dark" | "light">(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "dark"
  );
  const [view, setView] = useState<ViewId>("home");
  const [tracks, setTracks] = useState<Track[]>(() => createDemoTracks());
  const [queue, setQueue] = useState<Track[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [lyricMs, setLyricMs] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>("off");
  const [sideTab, setSideTab] = useState<SidePanelTab>("lyrics");
  const [fullscreen, setFullscreen] = useState(false);
  const [vizMode, setVizMode] = useState<VizMode>("bars");
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef(0);

  const [likes, setLikes] = useState<string[]>(() => readJson(LS_LIKES, []));
  const [playlists, setPlaylists] = useState<Playlist[]>(() => readJson(LS_PLAYLISTS, []));
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [newPlaylistName, setNewPlaylistName] = useState("");

  const [addons, setAddons] = useState<AddonConfig[]>(() => readJson(LS_ADDONS, []));
  const [addonUrlInput, setAddonUrlInput] = useState("");
  const [addonStatus, setAddonStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [allowLosslessOnly, setAllowLosslessOnly] = useState(true);
  const [addonSearching, setAddonSearching] = useState(false);

  const [eq, setEq] = useState<EqState>(() =>
    readJson(LS_EQ, { preset: "Flat", gains: Array(10).fill(0), preamp: 0, crossfadeSec: 3, speed: 1 })
  );
  const [replay, setReplay] = useState<ReplayStats>(() => loadReplay());
  const [lyrics, setLyrics] = useState<LyricsResult>({
    status: "idle",
    provider: "",
    lines: [],
    plain: "",
  });

  // Listen Together clock-probe state (user-supplied CORS server only)
  const [partyServer, setPartyServer] = useState("");
  const [partyStatus, setPartyStatus] = useState<string>("");
  const [isScrolled, setIsScrolled] = useState(false);

  // Live Audius online streaming state (CORS-enabled, zero API key)
  const [audiusGenre, setAudiusGenre] = useState("Trending");
  const [trending, setTrending] = useState<Track[]>([]);
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [audiusError, setAudiusError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);

  // Official YouTube IFrame Embed state (optional user-provided Data API key)
  const [ytInput, setYtInput] = useState("");
  const [ytVideoId, setYtVideoId] = useState<string | null>(null);
  const [ytApiKey, setYtApiKey] = useState<string>(() => {
    try { return localStorage.getItem(LS_YT_KEY) || ""; } catch { return ""; }
  });
  const [ytQuery, setYtQuery] = useState("");
  const [ytResults, setYtResults] = useState<YoutubeItem[]>([]);
  const [ytStatus, setYtStatus] = useState("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  const currentTrack = useMemo(
    () => tracks.find((t) => t.id === currentId) ?? queue.find((t) => t.id === currentId) ?? null,
    [tracks, queue, currentId]
  );

  // Sync theme
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    writeJson(LS_THEME, theme);
  }, [theme]);

  // Sync EQ & volume
  useEffect(() => {
    engineRef.current?.setEqAll(eq.gains);
    engineRef.current?.setPreamp(eq.preamp);
    engineRef.current?.setSpeed(eq.speed);
    writeJson(LS_EQ, eq);
  }, [eq]);

  useEffect(() => {
    engineRef.current?.setVolume(volume, muted);
  }, [volume, muted]);

  useEffect(() => {
    engineRef.current?.setVisualizer(vizCanvasRef.current, vizMode);
  }, [vizMode, view]);

  // Persist user collections
  useEffect(() => writeJson(LS_LIKES, likes), [likes]);
  useEffect(() => writeJson(LS_PLAYLISTS, playlists), [playlists]);
  useEffect(() => writeJson(LS_ADDONS, addons), [addons]);
  useEffect(() => {
    try { localStorage.setItem(LS_YT_KEY, ytApiKey); } catch { /* ignore */ }
  }, [ytApiKey]);

  // Load live Audius trending tracks on mount & genre switch
  useEffect(() => {
    let active = true;
    setTrendingLoading(true);
    setAudiusError(null);
    fetchAudiusTrending(audiusGenre, 12)
      .then((list) => {
        if (!active) return;
        setTrending(list);
      })
      .catch((err) => {
        if (!active) return;
        setAudiusError(err instanceof Error ? err.message : "Could not load Audius.");
      })
      .finally(() => {
        if (active) setTrendingLoading(false);
      });
    return () => { active = false; };
  }, [audiusGenre]);

  // Steered lyric clock animation loop
  useEffect(() => {
    if (!isPlaying) return;
    let raf = 0;
    const tick = () => {
      setLyricMs(clockRef.current.nowMs());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying]);

  const flushListen = useCallback(() => {
    const { track, startSec } = listenedRef.current;
    const deck = engineRef.current?.activeDeck;
    if (track && deck) {
      const listened = Math.max(0, deck.currentTime - startSec);
      if (listened >= 5) {
        setReplay((prev) => recordListen(prev, track, listened));
      }
      listenedRef.current = { track: null, startSec: 0 };
    }
  }, []);

  const attachDeckListeners = useCallback(
    (deck: HTMLAudioElement) => {
      const advance = () => {
        const cur = latestRef.current;
        if (!cur) return;
        const list = cur.queue.length ? cur.queue : cur.tracks;
        if (!list.length) { setIsPlaying(false); return; }
        const idx = list.findIndex((t) => t.id === cur.currentId);
        if (cur.shuffle && list.length > 1) {
          let nextIdx = idx;
          while (nextIdx === idx) nextIdx = Math.floor(Math.random() * list.length);
          void cur.playTrack(list[nextIdx], list);
        } else if (idx >= 0 && idx < list.length - 1) {
          void cur.playTrack(list[idx + 1], list);
        } else if (cur.repeat === "all") {
          void cur.playTrack(list[0], list);
        } else {
          setIsPlaying(false);
        }
      };

      deck.ontimeupdate = () => {
        setCurrentTime(deck.currentTime);
        clockRef.current.sample(deck.currentTime, !deck.paused);
        const cur = latestRef.current;
        if (
          cur &&
          cur.currentId &&
          !deck.paused &&
          cur.crossfadeSec > 0.5 &&
          cur.repeat !== "one" &&
          Number.isFinite(deck.duration) &&
          deck.duration > cur.crossfadeSec + 3 &&
          deck.currentTime >= deck.duration - cur.crossfadeSec &&
          crossfadeFiredRef.current !== cur.currentId
        ) {
          const list = cur.queue.length ? cur.queue : cur.tracks;
          const idx = list.findIndex((t) => t.id === cur.currentId);
          const hasNext = cur.shuffle || cur.repeat === "all" || (idx >= 0 && idx < list.length - 1);
          if (hasNext) {
            crossfadeFiredRef.current = cur.currentId;
            advance();
          }
        }
      };
      deck.onloadedmetadata = () => {
        if (Number.isFinite(deck.duration)) setDuration(deck.duration);
      };
      deck.onplay = () => {
        setIsPlaying(true);
        clockRef.current.sample(deck.currentTime, true);
        engineRef.current?.kickViz();
      };
      deck.onpause = () => {
        setIsPlaying(false);
        clockRef.current.sample(deck.currentTime, false);
      };
      deck.onended = () => {
        if (crossfadeFiredRef.current && crossfadeFiredRef.current === latestRef.current?.currentId) return;
        flushListen();
        if (latestRef.current?.repeat === "one") {
          deck.currentTime = 0;
          deck.play().catch(() => {});
          return;
        }
        advance();
      };
    },
    [flushListen]
  );

  const playTrack = useCallback(
    async (track: Track, nextQueue?: Track[]) => {
      flushListen();
      crossfadeFiredRef.current = null;
      const q = nextQueue ?? (queue.length ? queue : tracks);
      setQueue(q);
      setCurrentId(track.id);
      setDuration(track.duration || 0);
      setCurrentTime(0);
      clockRef.current.seek(0);

      let playUrl = track.url;
      if (track.source === "addon" && !playUrl) {
        showToast("Resolving addon stream…");
        try {
          const cfg = addons.find((a) => a.baseUrl === track.addonBaseUrl);
          playUrl = await resolveAddonStream(track, cfg);
          setTracks((prev) => prev.map((x) => (x.id === track.id ? { ...x, url: playUrl } : x)));
        } catch (err) {
          showToast(err instanceof Error ? err.message : "Could not load stream.");
          return;
        }
      }
      if (!playUrl) return;

      try {
        await engineRef.current!.playTrack(
          playUrl,
          track.source === "addon" || track.source === "audius",
          eq.crossfadeSec,
          eq.speed,
          attachDeckListeners
        );
        listenedRef.current = { track, startSec: 0 };
        setIsPlaying(true);
        setYtVideoId(null);
      } catch {
        showToast("Press Play to begin playback.");
      }

      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: track.title,
            artist: track.artist,
            album: track.album,
            artwork: track.artwork && track.artwork.startsWith("http")
              ? [{ src: track.artwork, sizes: "512x512" }]
              : [],
          });
        } catch {
          /* ignore */
        }
      }

      const reqId = ++lyricReqRef.current;
      setLyrics({ status: "loading", provider: "LRCLIB", lines: [], plain: "" });
      const lr = await fetchLyrics(track);
      if (lyricReqRef.current === reqId) setLyrics(lr);
    },
    [addons, attachDeckListeners, eq.crossfadeSec, eq.speed, flushListen, queue, showToast, tracks]
  );

  latestRef.current = {
    currentId,
    repeat,
    shuffle,
    queue,
    tracks,
    crossfadeSec: eq.crossfadeSec,
    playTrack,
  };

  const stepTrack = useCallback(
    (delta: number) => {
      const list = queue.length ? queue : tracks;
      if (!list.length) return;
      const idx = list.findIndex((t) => t.id === currentId);
      if (shuffle && delta > 0 && list.length > 1) {
        let ni = idx;
        while (ni === idx) ni = Math.floor(Math.random() * list.length);
        void playTrack(list[ni], list);
        return;
      }
      const nextIdx = (idx + delta + list.length) % list.length;
      void playTrack(list[nextIdx], list);
    },
    [currentId, playTrack, queue, shuffle, tracks]
  );

  const togglePlay = useCallback(() => {
    const deck = engineRef.current!.activeDeck;
    if (!currentTrack) {
      if (tracks.length) void playTrack(tracks[0], tracks);
      return;
    }
    engineRef.current!.ensureGraph();
    engineRef.current!.resume();
    if (deck.paused) deck.play().catch(() => {});
    else deck.pause();
  }, [currentTrack, playTrack, tracks]);

  const seekTo = useCallback((sec: number) => {
    const deck = engineRef.current?.activeDeck;
    if (!deck) return;
    deck.currentTime = sec;
    setCurrentTime(sec);
    clockRef.current.seek(sec);
    setLyricMs(sec * 1000);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowRight") seekTo(Math.min(duration, currentTime + 5));
      else if (e.key === "ArrowLeft") seekTo(Math.max(0, currentTime - 5));
      else if (e.key.toLowerCase() === "m") setMuted((v) => !v);
      else if (e.key.toLowerCase() === "n") stepTrack(1);
      else if (e.key.toLowerCase() === "p") stepTrack(-1);
      else if (e.key.toLowerCase() === "y") setSideTab((s) => (s === "lyrics" ? null : "lyrics"));
      else if (e.key.toLowerCase() === "q") setSideTab((s) => (s === "queue" ? null : "queue"));
      else if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [currentTime, duration, seekTo, stepTrack, togglePlay]);

  // Media Session actions
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler("play", togglePlay);
      navigator.mediaSession.setActionHandler("pause", togglePlay);
      navigator.mediaSession.setActionHandler("previoustrack", () => stepTrack(-1));
      navigator.mediaSession.setActionHandler("nexttrack", () => stepTrack(1));
      navigator.mediaSession.setActionHandler("seekto", (d) => {
        if (d.seekTime != null) seekTo(d.seekTime);
      });
    } catch {
      /* ignore */
    }
  }, [seekTo, stepTrack, togglePlay]);

  const ingestFiles = useCallback(
    async (fileList: FileList | null) => {
      const files = Array.from(fileList ?? []).filter(
        (f) => f.type.startsWith("audio/") || /\.(mp3|flac|m4a|wav|ogg|opus|aac)$/i.test(f.name)
      );
      if (!files.length) return showToast("No supported audio files found.");
      showToast(`Importing ${files.length} track${files.length === 1 ? "" : "s"}…`);
      const added: Track[] = [];
      for (const f of files) {
        const meta = await readAudioTags(f);
        const id = `local:${f.name}:${f.size}:${f.lastModified}`;
        if (tracks.some((t) => t.id === id)) continue;
        added.push({
          id,
          source: "local",
          sourceName: "Local File",
          title: meta.title,
          artist: meta.artist,
          album: meta.album,
          year: meta.year,
          duration: 0,
          artwork: meta.artwork,
          format: meta.format,
          lossless: meta.lossless,
          hiRes: meta.hiRes,
          url: URL.createObjectURL(f),
        });
      }
      setTracks((prev) => [...added, ...prev]);
      if (added.length) showToast(`Added ${added.length} local track${added.length === 1 ? "" : "s"}`);
    },
    [showToast, tracks]
  );

  const toggleLike = (t: Track) => {
    const k = likeKey(t);
    setLikes((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [k, ...prev]));
  };
  const isLiked = (t: Track | null) => (t ? likes.includes(likeKey(t)) : false);

  const loadAddonCatalog = async (cfg: AddonConfig) => {
    try {
      const res = await searchAddon(cfg, "", true);
      if (!res.length) return 0;
      let added = 0;
      setTracks((prev) => {
        const fresh = res.filter((r) => !prev.some((p) => p.id === r.id));
        added = fresh.length;
        return [...fresh, ...prev];
      });
      return added;
    } catch {
      return 0;
    }
  };

  const handleAddAddon = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddonStatus({ ok: true, msg: "Checking manifest.json & CORS…" });
    try {
      const cfg = await probeAddon(addonUrlInput);
      setAddons((prev) => [cfg, ...prev.filter((a) => a.baseUrl !== cfg.baseUrl)]);
      const loaded = await loadAddonCatalog(cfg);
      setAddonStatus({
        ok: true,
        msg: loaded
          ? `Connected ${cfg.name}${cfg.version ? ` v${cfg.version}` : ""} — loaded ${loaded} tracks.`
          : `Connected ${cfg.name}${cfg.version ? ` v${cfg.version}` : ""}. Use Search to query tracks.`,
      });
      setAddonUrlInput("");
    } catch (err) {
      setAddonStatus({ ok: false, msg: err instanceof Error ? err.message : "Could not connect." });
    }
  };

  const runOnlineSearch = async (rawQ: string) => {
    const q = rawQ.trim();
    if (!q) return;
    // Allow pasting any YouTube URL directly in Search
    const ytId = extractYoutubeId(q);
    if (ytId) {
      engineRef.current?.activeDeck.pause();
      setYtVideoId(ytId);
      setView("youtube");
      return;
    }
    setSearchLoading(true);
    setAddonSearching(true);
    const collected: Track[] = [];
    try {
      const aRows = await searchAudius(q, 20);
      collected.push(...aRows);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Audius search failed.");
    }
    const enabled = addons.filter((a) => a.enabled && (!a.checkValidLossless || allowLosslessOnly));
    for (const a of enabled) {
      try {
        const res = await searchAddon(a, q);
        collected.push(...res);
      } catch (err) {
        showToast(err instanceof Error ? err.message : `Addon error: ${a.name}`);
      }
    }
    setSearchResults(collected);
    setSearchLoading(false);
    setAddonSearching(false);
    showToast(collected.length ? `Found ${collected.length} streaming tracks` : "No online matches");
  };

  const openYoutubeVideo = (videoId: string) => {
    engineRef.current?.activeDeck.pause();
    setIsPlaying(false);
    setYtVideoId(videoId);
    setView("youtube");
  };

  const handleYoutubePlayInput = (e: React.FormEvent) => {
    e.preventDefault();
    const id = extractYoutubeId(ytInput);
    if (!id) {
      setYtStatus("Paste a valid YouTube / YouTube Music URL or 11-character video ID.");
      return;
    }
    setYtStatus("");
    openYoutubeVideo(id);
    setYtInput("");
  };

  const handleYoutubeSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ytApiKey.trim()) {
      setYtStatus("Paste your own YouTube Data API v3 key below to search, or paste a video link above.");
      return;
    }
    setYtStatus("Searching YouTube…");
    try {
      const items = await searchYoutubeApi(ytQuery, ytApiKey);
      setYtResults(items);
      setYtStatus(items.length ? `Found ${items.length} music videos.` : "No results found.");
    } catch (err) {
      setYtStatus(err instanceof Error ? err.message : "YouTube search failed.");
    }
  };

  const albums = useMemo(() => {
    const map = new Map<string, { album: string; artist: string; artwork?: string; tracks: Track[] }>();
    for (const t of tracks) {
      const key = `${t.artist}::${t.album}`;
      const cur = map.get(key) ?? { album: t.album, artist: t.artist, artwork: t.artwork, tracks: [] };
      cur.tracks.push(t);
      if (!cur.artwork && t.artwork) cur.artwork = t.artwork;
      map.set(key, cur);
    }
    return [...map.values()];
  }, [tracks]);

  const artists = useMemo(() => {
    const map = new Map<string, { artist: string; artwork?: string; tracks: Track[] }>();
    for (const t of tracks) {
      const cur = map.get(t.artist) ?? { artist: t.artist, artwork: t.artwork, tracks: [] };
      cur.tracks.push(t);
      if (!cur.artwork && t.artwork) cur.artwork = t.artwork;
      map.set(t.artist, cur);
    }
    return [...map.values()];
  }, [tracks]);

  const filteredTracks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tracks.filter((t) =>
      !q || `${t.title} ${t.artist} ${t.album} ${t.sourceName}`.toLowerCase().includes(q)
    );
  }, [query, tracks]);

  const activeLyricIdx = useMemo(() => {
    if (lyrics.status !== "synced") return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (lyrics.lines[i].timeMs <= lyricMs + 140) idx = i;
      else break;
    }
    return idx;
  }, [lyricMs, lyrics]);

  const probePartyServer = async () => {
    const base = partyServer.trim().replace(/\/+$/, "");
    if (!base) return setPartyStatus("Enter your BitChord Go party server URL.");
    setPartyStatus("Measuring server clock offset…");
    try {
      const t0 = performance.timeOrigin + performance.now();
      const res = await fetch(`${base}/api/time`);
      const t1 = performance.timeOrigin + performance.now();
      if (!res.ok) return setPartyStatus(`HTTP ${res.status} from /api/time`);
      const data = (await res.json()) as { serverMs?: number; nowMs?: number };
      const serverMs = Number(data.serverMs ?? data.nowMs ?? 0);
      const rtt = t1 - t0;
      const offset = serverMs - (t0 + t1) / 2;
      setPartyStatus(`Connected! RTT ${rtt.toFixed(1)} ms · Clock offset ${offset.toFixed(1)} ms`);
    } catch {
      setPartyStatus("Blocked by CORS or unreachable. Ensure your origin is in JAM_ALLOWED_ORIGINS.");
    }
  };

  const renderTrackTable = (list: Track[]) => (
    <div className="bc-rows">
      {list.map((t, i) => (
        <div
          key={t.id}
          className={`bc-row ${currentId === t.id ? "active" : ""}`}
          role="button"
          tabIndex={0}
          onClick={() => void playTrack(t, list)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              void playTrack(t, list);
            }
          }}
        >
          <span className="bc-row-num">{currentId === t.id && isPlaying ? "♪" : i + 1}</span>
          <div className="bc-row-art">
            {t.artwork ? <img src={t.artwork} alt="" loading="lazy" /> : <Music2 size={18} />}
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="bc-row-title">{t.title}</div>
            <div className="bc-row-sub">{t.artist}</div>
          </div>
          <div className="bc-row-sub bc-row-album">{t.album}</div>
          <span className={`bc-badge ${t.lossless ? "lossless" : ""}`}>
            {t.hiRes ? "HI-RES" : t.format}
          </span>
          <button
            className={`bc-icon-btn ${isLiked(t) ? "on" : ""}`}
            aria-label={isLiked(t) ? "Unlike track" : "Like track"}
            onClick={(e) => {
              e.stopPropagation();
              toggleLike(t);
            }}
          >
            <Heart size={15} fill={isLiked(t) ? "currentColor" : "none"} />
          </button>
          <span className="bc-row-dur">{t.duration > 0 ? fmt(t.duration) : "—"}</span>
        </div>
      ))}
    </div>
  );

  const activePlaylist = playlists.find((p) => p.id === selectedPlaylistId) ?? playlists[0] ?? null;

  return (
    <div className="bc-shell">
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.flac,.m4a,.wav,.ogg,.opus,.aac"
        multiple
        hidden
        onChange={(e) => {
          void ingestFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        accept="audio/*"
        multiple
        webkitdirectory=""
        hidden
        onChange={(e) => {
          void ingestFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Left Sidebar (Apple Music Web Player) */}
      <aside className="bc-sidebar" aria-label="Sidebar navigation">
        <div className="bc-brand">
          <div className="bc-brand-mark"><Music2 size={17} /></div>
          <span>BitChord</span>
        </div>

        <label className="bc-side-search">
          <Search size={15} />
          <input
            type="search"
            placeholder="Search or paste YT link"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (e.target.value.trim()) setView("search");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void runOnlineSearch(query);
            }}
          />
        </label>

        <nav className="bc-nav-group">
          <button className={`bc-nav-btn ${view === "home" ? "active" : ""}`} onClick={() => setView("home")}>
            <Home /> Home
          </button>
          <button className={`bc-nav-btn ${view === "search" ? "active" : ""}`} onClick={() => setView("search")}>
            <Compass /> Search
          </button>
          <button className={`bc-nav-btn ${view === "youtube" ? "active" : ""}`} onClick={() => setView("youtube")}>
            <Youtube /> YouTube
          </button>
        </nav>

        <nav className="bc-nav-group">
          <div className="bc-nav-label">Library</div>
          <button className={`bc-nav-btn ${view === "songs" ? "active" : ""}`} onClick={() => setView("songs")}>
            <Music2 /> Songs
          </button>
          <button className={`bc-nav-btn ${view === "albums" ? "active" : ""}`} onClick={() => setView("albums")}>
            <Disc3 /> Albums
          </button>
          <button className={`bc-nav-btn ${view === "artists" ? "active" : ""}`} onClick={() => setView("artists")}>
            <Radio /> Artists
          </button>
          <button className={`bc-nav-btn ${view === "favorites" ? "active" : ""}`} onClick={() => setView("favorites")}>
            <Heart /> Favorites
          </button>
          <button className={`bc-nav-btn ${view === "playlists" ? "active" : ""}`} onClick={() => setView("playlists")}>
            <ListMusic /> Playlists
          </button>
        </nav>

        <nav className="bc-nav-group">
          <div className="bc-nav-label">BitChord</div>
          <button className={`bc-nav-btn ${view === "replay" ? "active" : ""}`} onClick={() => setView("replay")}>
            <Sparkles /> Replay
          </button>
          <button className={`bc-nav-btn ${view === "equalizer" ? "active" : ""}`} onClick={() => setView("equalizer")}>
            <SlidersHorizontal /> Equalizer
          </button>
          <button className={`bc-nav-btn ${view === "addons" ? "active" : ""}`} onClick={() => setView("addons")}>
            <Puzzle /> Addons
          </button>
          <button className={`bc-nav-btn ${view === "party" ? "active" : ""}`} onClick={() => setView("party")}>
            <Users /> Listen Together
          </button>
        </nav>

        <div className="bc-side-foot">
          <span>GPL-3.0 Web Port</span>
          <button
            className="bc-icon-btn"
            aria-label="Toggle light or dark theme"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          >
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="bc-main-col">
        {/* Top Player Chrome */}
        <header className="bc-chrome">
          <div className="bc-transport">
            <button
              className={`bc-icon-btn ${shuffle ? "on" : ""}`}
              aria-label="Shuffle"
              onClick={() => setShuffle((v) => !v)}
            >
              <Shuffle size={15} />
            </button>
            <button className="bc-icon-btn" aria-label="Previous" onClick={() => stepTrack(-1)}>
              <SkipBack size={17} />
            </button>
            <button className="bc-play-btn" aria-label={isPlaying ? "Pause" : "Play"} onClick={togglePlay}>
              {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </button>
            <button className="bc-icon-btn" aria-label="Next" onClick={() => stepTrack(1)}>
              <SkipForward size={17} />
            </button>
            <button
              className={`bc-icon-btn ${repeat !== "off" ? "on" : ""}`}
              aria-label={`Repeat: ${repeat}`}
              onClick={() => setRepeat((r) => (r === "off" ? "all" : r === "all" ? "one" : "off"))}
            >
              {repeat === "one" ? <Repeat1 size={15} /> : <Repeat size={15} />}
            </button>
          </div>

          <div className="bc-lcd">
            <div className="bc-lcd-art">
              {currentTrack?.artwork ? <img src={currentTrack.artwork} alt="" /> : <Music2 size={18} />}
            </div>
            <div className="bc-lcd-text" onClick={() => currentTrack && setFullscreen(true)} title="Expand Now Playing">
              <div className="bc-lcd-title">{currentTrack?.title ?? "BitChord Web"}</div>
              <div className="bc-lcd-sub">
                {currentTrack ? `${currentTrack.artist} — ${currentTrack.album}` : "Ready to play · Local & CORS Addons"}
              </div>
            </div>
            <div className="bc-lcd-meta">
              <span>{fmt(currentTime)}</span>
              <span>/</span>
              <span>{fmt(duration)}</span>
            </div>
            <input
              className="bc-lcd-seek"
              type="range"
              min={0}
              max={duration || 100}
              step={0.1}
              value={Math.min(currentTime, duration || 100)}
              aria-label="Seek position"
              onChange={(e) => seekTo(Number(e.target.value))}
            />
          </div>

          <div className="bc-chrome-right">
            <button className="bc-play-btn bc-mob-play" aria-label={isPlaying ? "Pause" : "Play"} onClick={togglePlay}>
              {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
            </button>
            <button className="bc-icon-btn bc-vol-btn"
              aria-label={muted ? "Unmute" : "Mute"}
              onClick={() => setMuted((v) => !v)}
            >
              {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <input
              className="bc-vol"
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={muted ? 0 : volume}
              aria-label="Volume"
              onChange={(e) => {
                setVolume(Number(e.target.value));
                setMuted(false);
              }}
            />
            <button
              className={`bc-icon-btn bc-desk-only ${sideTab === "lyrics" ? "on" : ""}`}
              aria-label="Toggle lyrics"
              onClick={() => setSideTab((s) => (s === "lyrics" ? null : "lyrics"))}
            >
              <Quote size={16} />
            </button>
            <button
              className={`bc-icon-btn bc-desk-only ${sideTab === "queue" ? "on" : ""}`}
              aria-label="Toggle queue"
              onClick={() => setSideTab((s) => (s === "queue" ? null : "queue"))}
            >
              <ListMusic size={16} />
            </button>
            <button className="bc-icon-btn" aria-label="Fullscreen player" onClick={() => setFullscreen(true)}>
              <Maximize2 size={15} />
            </button>
          </div>
        </header>

        {/* Content + Side Panel */}
        <div className="bc-workspace">
          <main
            className="bc-content"
            onScroll={(e) => setIsScrolled(e.currentTarget.scrollTop > 28)}
          >
            {view === "home" && (
              <>
                <div className="bc-view-head">
                  <div>
                    <h1>Home</h1>
                    <p className="bc-view-sub">Apple Music–inspired web port of BitChord (DM Sans · GPL-3.0)</p>
                  </div>
                  <div className="bc-banner-actions">
                    <button className="bc-btn bc-btn-accent" onClick={() => fileInputRef.current?.click()}>
                      <Upload size={15} /> Add Audio
                    </button>
                    <button className="bc-btn bc-btn-soft" onClick={() => folderInputRef.current?.click()}>
                      Folder
                    </button>
                  </div>
                </div>

                <div className="bc-banner">
                  <div>
                    <h2>Stream free online — or play your own files.</h2>
                    <p>
                      Powered by <strong>Audius</strong> live streaming (full 10-band EQ, crossfade &amp; synced LRCLIB lyrics), official <strong>YouTube</strong> embed player, local MP3/FLAC playback, and CORS-enabled BitChord addons.
                    </p>
                  </div>
                  <div className="bc-banner-actions">
                    <button
                      className="bc-btn bc-btn-accent"
                      onClick={() => void playTrack(trending[0] ?? tracks[0], trending.length ? trending : tracks)}
                    >
                      <Play size={15} fill="currentColor" /> {trending.length ? "Play Trending" : "Play Soundcheck"}
                    </button>
                    <button className="bc-btn bc-btn-soft" onClick={() => setView("youtube")}>
                      <Youtube size={15} /> YouTube
                    </button>
                  </div>
                </div>

                <section className="bc-shelf">
                  <div className="bc-shelf-title">
                    <span>Trending Online · Audius</span>
                    <button className="bc-view-sub" onClick={() => setView("search")} style={{ color: "var(--accent)", fontWeight: 600 }}>
                      Search All <ChevronRight size={13} style={{ verticalAlign: "middle" }} />
                    </button>
                  </div>
                  <div className="bc-chips" style={{ marginBottom: 14 }}>
                    {AUDIUS_GENRES.map((g) => (
                      <button
                        key={g}
                        className={`bc-chip ${audiusGenre === g ? "active" : ""}`}
                        onClick={() => setAudiusGenre(g)}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                  {audiusError && <p className="bc-view-sub" style={{ marginBottom: 10 }}>{audiusError}</p>}
                  <div className="bc-grid">
                    {trendingLoading
                      ? Array.from({ length: 6 }).map((_, i) => <div key={i} className="bc-skel" />)
                      : trending.map((tr) => (
                          <div key={tr.id} className="bc-lockup" onClick={() => void playTrack(tr, trending)}>
                            <div className="bc-lockup-art">
                              {tr.artwork ? <img src={tr.artwork} alt={tr.title} loading="lazy" /> : <Disc3 size={42} />}
                              <span className="bc-lockup-play"><Play size={16} fill="currentColor" /></span>
                            </div>
                            <div className="bc-lockup-title">{tr.title}</div>
                            <div className="bc-lockup-sub">{tr.artist} · {fmt(tr.duration)}</div>
                          </div>
                        ))}
                  </div>
                </section>

                <section className="bc-shelf">
                  <div className="bc-shelf-title">
                    <span>Your Library &amp; Soundcheck</span>
                    <button className="bc-view-sub" onClick={() => setView("albums")} style={{ color: "var(--accent)", fontWeight: 600 }}>
                      See All <ChevronRight size={13} style={{ verticalAlign: "middle" }} />
                    </button>
                  </div>
                  <div className="bc-grid">
                    {albums.map((al) => (
                      <div key={`${al.artist}::${al.album}`} className="bc-lockup" onClick={() => void playTrack(al.tracks[0], al.tracks)}>
                        <div className="bc-lockup-art">
                          {al.artwork ? <img src={al.artwork} alt={al.album} loading="lazy" /> : <Disc3 size={42} />}
                          <span className="bc-lockup-play"><Play size={16} fill="currentColor" /></span>
                        </div>
                        <div className="bc-lockup-title">{al.album}</div>
                        <div className="bc-lockup-sub">{al.artist} · {al.tracks.length} {al.tracks.length === 1 ? "track" : "tracks"}</div>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="bc-shelf">
                  <div className="bc-shelf-title"><span>Quick Play</span></div>
                  {renderTrackTable(tracks.slice(0, 12))}
                </section>
              </>
            )}

            {view === "search" && (
              <>
                <div className="bc-view-head">
                  <div>
                    <h1>Search</h1>
                    <p className="bc-view-sub">Live Audius streaming, local library &amp; CORS addons — or paste any YouTube URL</p>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 10, marginBottom: 20, flexWrap: "wrap" }}>
                  <input
                    className="bc-input"
                    style={{ flex: 1, minWidth: 220 }}
                    placeholder="Search song/artist or paste youtube.com link…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void runOnlineSearch(query);
                    }}
                  />
                  <button className="bc-btn bc-btn-accent" disabled={addonSearching || searchLoading} onClick={() => void runOnlineSearch(query)}>
                    {searchLoading ? "Searching…" : "Search Online"}
                  </button>
                </div>
                {searchResults.length > 0 && (
                  <section className="bc-shelf">
                    <div className="bc-shelf-title"><span>Online Results ({searchResults.length})</span></div>
                    {renderTrackTable(searchResults)}
                  </section>
                )}
                {filteredTracks.length > 0 && (
                  <section className="bc-shelf">
                    <div className="bc-shelf-title"><span>In Your Library</span></div>
                    {renderTrackTable(filteredTracks)}
                  </section>
                )}
                {!searchResults.length && !filteredTracks.length && (
                  <p className="bc-view-sub">Type a song name and press Enter to stream live from Audius &amp; enabled addons.</p>
                )}
              </>
            )}

            {view === "youtube" && (
              <>
                <div className="bc-view-head">
                  <div>
                    <h1>YouTube Player</h1>
                    <p className="bc-view-sub">Official privacy-enhanced YouTube embed (<code>youtube-nocookie.com</code>)</p>
                  </div>
                </div>

                <div className="bc-card">
                  <form style={{ display: "flex", gap: 10, flexWrap: "wrap" }} onSubmit={handleYoutubePlayInput}>
                    <input
                      className="bc-input"
                      style={{ flex: 1, minWidth: 240, fontFamily: "var(--font-mono)" }}
                      placeholder="Paste YouTube / YouTube Music URL or video ID"
                      value={ytInput}
                      onChange={(e) => setYtInput(e.target.value)}
                    />
                    <button className="bc-btn bc-btn-accent" type="submit">Play Embed</button>
                  </form>
                </div>

                {ytVideoId && (
                  <div className="bc-card" style={{ padding: 12 }}>
                    <iframe
                      className="bc-yt-frame"
                      src={youtubeEmbedUrl(ytVideoId)}
                      title="YouTube Music Player"
                      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                      allowFullScreen
                    />
                    <p className="bc-view-sub" style={{ marginTop: 10 }}>
                      Playing via Google&apos;s official embed player (Web Audio EQ &amp; crossfade apply to Audius, local files, and CORS addons).
                    </p>
                  </div>
                )}

                <div className="bc-card">
                  <strong style={{ display: "block", marginBottom: 8 }}>Optional: Search YouTube directly</strong>
                  <p className="bc-view-sub" style={{ marginBottom: 12 }}>
                    Enter your own YouTube Data API v3 key (saved strictly in browser <code>localStorage</code>) to search music videos right here.
                  </p>
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
                    <input
                      className="bc-input"
                      style={{ flex: 1, minWidth: 220, fontFamily: "var(--font-mono)" }}
                      type="password"
                      placeholder="Your YouTube Data API v3 key"
                      value={ytApiKey}
                      onChange={(e) => setYtApiKey(e.target.value)}
                    />
                  </div>
                  <form style={{ display: "flex", gap: 10, flexWrap: "wrap" }} onSubmit={(e) => void handleYoutubeSearch(e)}>
                    <input
                      className="bc-input"
                      style={{ flex: 1, minWidth: 220 }}
                      placeholder="Search YouTube Music videos…"
                      value={ytQuery}
                      onChange={(e) => setYtQuery(e.target.value)}
                    />
                    <button className="bc-btn bc-btn-soft" type="submit">Search YT</button>
                  </form>
                  {ytStatus && <p className="bc-view-sub" style={{ marginTop: 10, color: "var(--accent)" }}>{ytStatus}</p>}
                  {ytResults.length > 0 && (
                    <div className="bc-grid" style={{ marginTop: 16 }}>
                      {ytResults.map((it) => (
                        <div key={it.videoId} className="bc-lockup" onClick={() => openYoutubeVideo(it.videoId)}>
                          <div className="bc-lockup-art" style={{ aspectRatio: "16 / 9" }}>
                            <img src={it.thumbnail} alt={it.title} loading="lazy" />
                            <span className="bc-lockup-play"><Play size={16} fill="currentColor" /></span>
                          </div>
                          <div className="bc-lockup-title">{it.title}</div>
                          <div className="bc-lockup-sub">{it.channel}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {view === "songs" && (
              <>
                <div className="bc-view-head">
                  <div>
                    <h1>Songs</h1>
                    <p className="bc-view-sub">{tracks.length} tracks in library</p>
                  </div>
                  <button className="bc-btn bc-btn-accent" onClick={() => fileInputRef.current?.click()}>
                    <Upload size={15} /> Import Files
                  </button>
                </div>
                {renderTrackTable(tracks)}
              </>
            )}

            {view === "albums" && (
              <>
                <div className="bc-view-head"><h1>Albums</h1></div>
                <div className="bc-grid">
                  {albums.map((al) => (
                    <div key={`${al.artist}::${al.album}`} className="bc-lockup" onClick={() => void playTrack(al.tracks[0], al.tracks)}>
                      <div className="bc-lockup-art">
                        {al.artwork ? <img src={al.artwork} alt={al.album} loading="lazy" /> : <Disc3 size={42} />}
                        <span className="bc-lockup-play"><Play size={16} fill="currentColor" /></span>
                      </div>
                      <div className="bc-lockup-title">{al.album}</div>
                      <div className="bc-lockup-sub">{al.artist} · {al.tracks.length}</div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {view === "artists" && (
              <>
                <div className="bc-view-head"><h1>Artists</h1></div>
                <div className="bc-grid">
                  {artists.map((ar) => (
                    <div key={ar.artist} className="bc-lockup" onClick={() => void playTrack(ar.tracks[0], ar.tracks)}>
                      <div className="bc-lockup-art" style={{ borderRadius: "50%" }}>
                        {ar.artwork ? <img src={ar.artwork} alt={ar.artist} loading="lazy" /> : <Radio size={40} />}
                      </div>
                      <div className="bc-lockup-title" style={{ textAlign: "center" }}>{ar.artist}</div>
                      <div className="bc-lockup-sub" style={{ textAlign: "center" }}>{ar.tracks.length} tracks</div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {view === "favorites" && (
              <>
                <div className="bc-view-head">
                  <div>
                    <h1>Favorites</h1>
                    <p className="bc-view-sub">{likes.length} liked tracks</p>
                  </div>
                </div>
                {renderTrackTable(tracks.filter((t) => isLiked(t)))}
              </>
            )}

            {view === "playlists" && (
              <>
                <div className="bc-view-head">
                  <div>
                    <h1>Playlists</h1>
                    <p className="bc-view-sub">Stored locally in your browser</p>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      className="bc-input"
                      placeholder="New playlist name"
                      value={newPlaylistName}
                      onChange={(e) => setNewPlaylistName(e.target.value)}
                    />
                    <button
                      className="bc-btn bc-btn-accent"
                      onClick={() => {
                        const name = newPlaylistName.trim();
                        if (!name) return;
                        const pl: Playlist = { id: `pl:${Date.now()}`, name, description: "", trackIds: [], createdAt: Date.now() };
                        setPlaylists((p) => [pl, ...p]);
                        setSelectedPlaylistId(pl.id);
                        setNewPlaylistName("");
                      }}
                    >
                      <Plus size={15} /> Create
                    </button>
                  </div>
                </div>

                {!playlists.length ? (
                  <p className="bc-view-sub">Create your first playlist above, then add the currently playing track with one click.</p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                    <div className="bc-chips">
                      {playlists.map((p) => (
                        <button
                          key={p.id}
                          className={`bc-chip ${activePlaylist?.id === p.id ? "active" : ""}`}
                          onClick={() => setSelectedPlaylistId(p.id)}
                        >
                          {p.name} ({p.trackIds.length})
                        </button>
                      ))}
                    </div>
                    {activePlaylist && (
                      <div className="bc-card">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                          <strong>{activePlaylist.name}</strong>
                          <div style={{ display: "flex", gap: 8 }}>
                            {currentTrack && (
                              <button
                                className="bc-btn bc-btn-soft"
                                onClick={() => {
                                  setPlaylists((prev) =>
                                    prev.map((p) =>
                                      p.id === activePlaylist.id && !p.trackIds.includes(currentTrack.id)
                                        ? { ...p, trackIds: [...p.trackIds, currentTrack.id] }
                                        : p
                                    )
                                  );
                                  showToast(`Added "${currentTrack.title}"`);
                                }}
                              >
                                <ListPlus size={15} /> Add Playing
                              </button>
                            )}
                            <button
                              className="bc-icon-btn"
                              aria-label="Delete playlist"
                              onClick={() => {
                                setPlaylists((prev) => prev.filter((p) => p.id !== activePlaylist.id));
                                setSelectedPlaylistId(null);
                              }}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                        {renderTrackTable(tracks.filter((t) => activePlaylist.trackIds.includes(t.id)))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {view === "equalizer" && (
              <>
                <div className="bc-view-head">
                  <div>
                    <h1>Equalizer &amp; Audio Pipeline</h1>
                    <p className="bc-view-sub">Shared Web Audio graph with dual-deck crossfade (0–12 s)</p>
                  </div>
                  <button
                    className="bc-btn bc-btn-soft"
                    onClick={() => setEq({ preset: "Flat", gains: Array(10).fill(0), preamp: 0, crossfadeSec: 3, speed: 1 })}
                  >
                    Reset
                  </button>
                </div>

                <div className="bc-card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                    <strong>Live Spectrum</strong>
                    <div className="bc-chips">
                      {(["bars", "wave", "off"] as VizMode[]).map((m) => (
                        <button key={m} className={`bc-chip ${vizMode === m ? "active" : ""}`} onClick={() => setVizMode(m)}>
                          {m[0].toUpperCase() + m.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="bc-viz-box">
                    <canvas ref={vizCanvasRef} />
                  </div>

                  <div className="bc-chips" style={{ marginBottom: 12 }}>
                    {Object.keys(EQ_PRESETS).map((name) => (
                      <button
                        key={name}
                        className={`bc-chip ${eq.preset === name ? "active" : ""}`}
                        onClick={() => setEq((prev) => ({ ...prev, preset: name, gains: [...EQ_PRESETS[name]] }))}
                      >
                        {name}
                      </button>
                    ))}
                  </div>

                  <div className="bc-eq-grid">
                    {EQ_LABELS.map((lbl, idx) => (
                      <div key={lbl} className="bc-eq-col">
                        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--accent)" }}>
                          {eq.gains[idx] > 0 ? "+" : ""}{eq.gains[idx]}
                        </span>
                        <div className="bc-eq-wrap">
                          <input
                            className="bc-eq-slider"
                            type="range"
                            min={-12}
                            max={12}
                            step={0.5}
                            value={eq.gains[idx]}
                            aria-label={`${lbl} Hz`}
                            onChange={(e) => {
                              const next = [...eq.gains];
                              next[idx] = Number(e.target.value);
                              setEq((prev) => ({ ...prev, preset: "Custom", gains: next }));
                            }}
                          />
                        </div>
                        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)" }}>{lbl}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bc-card" style={{ display: "grid", gap: 14 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                    <label htmlFor="xfade" style={{ minWidth: 120, fontWeight: 600, fontSize: 13.5 }}>Crossfade</label>
                    <input
                      id="xfade"
                      type="range"
                      min={0}
                      max={12}
                      step={0.5}
                      value={eq.crossfadeSec}
                      style={{ flex: 1, accentColor: "var(--accent)" }}
                      onChange={(e) => setEq((p) => ({ ...p, crossfadeSec: Number(e.target.value) }))}
                    />
                    <span className="bc-badge">{eq.crossfadeSec}s</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                    <label htmlFor="preamp" style={{ minWidth: 120, fontWeight: 600, fontSize: 13.5 }}>Preamp</label>
                    <input
                      id="preamp"
                      type="range"
                      min={-12}
                      max={6}
                      step={0.5}
                      value={eq.preamp}
                      style={{ flex: 1, accentColor: "var(--accent)" }}
                      onChange={(e) => setEq((p) => ({ ...p, preamp: Number(e.target.value) }))}
                    />
                    <span className="bc-badge">{eq.preamp > 0 ? "+" : ""}{eq.preamp} dB</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                    <label htmlFor="speed" style={{ minWidth: 120, fontWeight: 600, fontSize: 13.5 }}>Speed</label>
                    <select
                      id="speed"
                      className="bc-input"
                      value={eq.speed}
                      onChange={(e) => setEq((p) => ({ ...p, speed: Number(e.target.value) }))}
                    >
                      {[0.75, 0.9, 1, 1.1, 1.25, 1.5].map((s) => (
                        <option key={s} value={s}>{s}×</option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}

            {view === "addons" && (
              <>
                <div className="bc-view-head">
                  <div>
                    <h1>Addons</h1>
                    <p className="bc-view-sub">BitChord open HTTP protocol (<code>manifest.json</code>, <code>search</code>, <code>stream</code>) — CORS-enabled endpoints only</p>
                  </div>
                </div>

                <div className="bc-card">
                  <form style={{ display: "flex", gap: 10, flexWrap: "wrap" }} onSubmit={(e) => void handleAddAddon(e)}>
                    <input
                      className="bc-input"
                      style={{ flex: 1, minWidth: 240, fontFamily: "var(--font-mono)" }}
                      type="url"
                      placeholder="https://your-cors-addon.example/manifest.json"
                      value={addonUrlInput}
                      onChange={(e) => setAddonUrlInput(e.target.value)}
                      required
                    />
                    <button className="bc-btn bc-btn-accent" type="submit">Add Source</button>
                  </form>
                  {addonStatus && (
                    <p style={{ marginTop: 10, fontSize: 13, color: addonStatus.ok ? "var(--accent)" : "#ff453a" }}>
                      {addonStatus.msg}
                    </p>
                  )}
                  <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 14, fontSize: 13, color: "var(--ink-2)" }}>
                    <input type="checkbox" checked={allowLosslessOnly} onChange={(e) => setAllowLosslessOnly(e.target.checked)} />
                    My output supports lossless (<code>checkValidLossless</code>)
                  </label>
                </div>

                <div className="bc-notice" style={{ marginBottom: 16 }}>
                  <strong>Browser CORS boundary:</strong> BitChord Web stores URLs strictly in localStorage and sends direct browser requests only (zero proxy or header spoofing). Addons without <code>Access-Control-Allow-Origin</code> work in native Android BitChord /{" "}
                  <a href="https://github.com/07essi/Vers-Spotify" style={{ color: "var(--accent)", textDecoration: "underline" }}>
                    Vers-Spotify
                  </a>.
                </div>

                {addons.map((a) => (
                  <div key={a.baseUrl} className="bc-card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                    <div>
                      <strong>{a.name}</strong> {a.version && <span className="bc-badge">{a.version}</span>}
                      <div className="bc-view-sub">{a.host} · {a.resources.join(", ") || "search"}</div>
                    </div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      {a.qualityOptions.length > 0 && (
                        <select
                          className="bc-input"
                          value={a.quality}
                          onChange={(e) =>
                            setAddons((prev) => prev.map((x) => (x.baseUrl === a.baseUrl ? { ...x, quality: e.target.value } : x)))
                          }
                        >
                          {a.qualityOptions.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                      )}
                      <button
                        className="bc-btn bc-btn-soft"
                        onClick={async () => {
                          const n = await loadAddonCatalog(a);
                          showToast(n ? `Loaded ${n} tracks from ${a.name}` : `No tracks returned from ${a.name}`);
                        }}
                      >
                        Load
                      </button>
                      <button
                        className="bc-btn bc-btn-soft"
                        onClick={() => setAddons((prev) => prev.map((x) => (x.baseUrl === a.baseUrl ? { ...x, enabled: !x.enabled } : x)))}
                      >
                        {a.enabled ? "Enabled" : "Off"}
                      </button>
                      <button className="bc-icon-btn" aria-label="Remove addon" onClick={() => setAddons((prev) => prev.filter((x) => x.baseUrl !== a.baseUrl))}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}

            {view === "replay" && (
              <>
                <div className="bc-view-head">
                  <div>
                    <h1>Replay</h1>
                    <p className="bc-view-sub">Local listening stats recorded directly in your browser</p>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      className="bc-btn bc-btn-soft"
                      onClick={() => {
                        const blob = new Blob([JSON.stringify(replay, null, 2)], { type: "application/json" });
                        const a = document.createElement("a");
                        a.href = URL.createObjectURL(blob);
                        a.download = "bitchord-replay-backup.json";
                        a.click();
                      }}
                    >
                      Export JSON
                    </button>
                    <button
                      className="bc-btn bc-btn-soft"
                      onClick={() => {
                        const empty = emptyReplay();
                        saveReplay(empty);
                        setReplay(empty);
                        showToast("Replay stats cleared");
                      }}
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="bc-stats-grid">
                  <div className="bc-card bc-stat"><b>{replay.totalPlays}</b><span>Total plays</span></div>
                  <div className="bc-card bc-stat"><b>{Math.round(replay.totalSeconds / 60)}</b><span>Minutes listened</span></div>
                  <div className="bc-card bc-stat"><b>{Object.keys(replay.artists).length}</b><span>Artists</span></div>
                </div>

                <div className="bc-card">
                  <strong style={{ display: "block", marginBottom: 12 }}>Top Songs</strong>
                  {Object.values(replay.tracks).length === 0 ? (
                    <p className="bc-view-sub">Play any song for at least 5 seconds to start building your Replay.</p>
                  ) : (
                    Object.values(replay.tracks)
                      .sort((a, b) => b.seconds - a.seconds)
                      .slice(0, 10)
                      .map((tr) => (
                        <div key={`${tr.artist}::${tr.title}`} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 13.5 }}>
                          <span><strong>{tr.title}</strong> · <span style={{ color: "var(--ink-3)" }}>{tr.artist}</span></span>
                          <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink-3)" }}>{tr.plays}× · {Math.round(tr.seconds / 60)}m</span>
                        </div>
                      ))
                  )}
                </div>
              </>
            )}

            {view === "party" && (
              <>
                <div className="bc-view-head">
                  <div>
                    <h1>Listen Together</h1>
                    <p className="bc-view-sub">Anchor-and-offset clock sync tester for your BitChord Go party server</p>
                  </div>
                </div>
                <div className="bc-card">
                  <p style={{ fontSize: 13.5, color: "var(--ink-2)", marginBottom: 14 }}>
                    Point this at your self-hosted BitChord Go server (with this site&apos;s origin listed in <code>JAM_ALLOWED_ORIGINS</code>) to verify <code>/api/time</code> RTT and clock offset.
                  </p>
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                    <input
                      className="bc-input"
                      style={{ flex: 1, minWidth: 240, fontFamily: "var(--font-mono)" }}
                      placeholder="https://party.your-domain.example"
                      value={partyServer}
                      onChange={(e) => setPartyServer(e.target.value)}
                    />
                    <button className="bc-btn bc-btn-accent" onClick={() => void probePartyServer()}>Test Clock Sync</button>
                  </div>
                  {partyStatus && <p style={{ marginTop: 12, fontFamily: "var(--font-mono)", fontSize: 12.5, color: "var(--accent)" }}>{partyStatus}</p>}
                </div>
              </>
            )}
          </main>

          {/* Right Side Panel: Synced Lyrics / Up Next Queue */}
          {sideTab && (
            <aside className="bc-side-panel" aria-label="Lyrics and queue">
              <div className="bc-panel-tabs">
                <button className={`bc-panel-tab ${sideTab === "lyrics" ? "active" : ""}`} onClick={() => setSideTab("lyrics")}>
                  Lyrics
                </button>
                <button className={`bc-panel-tab ${sideTab === "queue" ? "active" : ""}`} onClick={() => setSideTab("queue")}>
                  Up Next ({queue.length})
                </button>
              </div>
              <div className="bc-panel-body">
                {sideTab === "lyrics" ? (
                  lyrics.status === "synced" ? (
                    lyrics.lines.map((ln, idx) => (
                      <button
                        key={`${ln.timeMs}-${idx}`}
                        className={`bc-lyric ${idx === activeLyricIdx ? "active" : ""}`}
                        onClick={() => seekTo(ln.timeMs / 1000)}
                      >
                        {ln.text}
                      </button>
                    ))
                  ) : lyrics.status === "plain" ? (
                    <pre style={{ whiteSpace: "pre-wrap", fontFamily: "var(--font-sans)", fontSize: 14, color: "var(--ink-2)", lineHeight: 1.7 }}>
                      {lyrics.plain}
                    </pre>
                  ) : (
                    <p className="bc-view-sub">
                      {lyrics.status === "loading"
                        ? "Fetching lyrics from LRCLIB…"
                        : lyrics.status === "none"
                        ? "No lyrics found for this track."
                        : "Play a track to view steered synced lyrics."}
                    </p>
                  )
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {queue.map((t, i) => (
                      <div
                        key={`${t.id}-${i}`}
                        className={`bc-row ${t.id === currentId ? "active" : ""}`}
                        style={{ gridTemplateColumns: "36px minmax(0, 1fr) auto", borderBottom: 0, cursor: "pointer" }}
                        onClick={() => void playTrack(t, queue)}
                      >
                        <div className="bc-row-art" style={{ width: 34, height: 34 }}>
                          {t.artwork ? <img src={t.artwork} alt="" /> : <Music2 size={14} />}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="bc-row-title" style={{ fontSize: 13 }}>{t.title}</div>
                          <div className="bc-row-sub">{t.artist}</div>
                        </div>
                        <button
                          className="bc-icon-btn"
                          aria-label="Remove from queue"
                          onClick={(e) => {
                            e.stopPropagation();
                            setQueue((prev) => prev.filter((_, idx) => idx !== i));
                          }}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>
      </div>

      {/* Mobile BitChord Phone Liquid Glass Stacked Navigation Bar */}
      <div className={`bc-mob-glass ${isScrolled ? "scrolled" : ""}`} aria-label="Mobile glass navigation">
        <div className="bc-glass-mini" data-mg-press-radius="22">
          <div className="bc-mini-art" onClick={() => setFullscreen(true)}>
            {currentTrack?.artwork ? <img src={currentTrack.artwork} alt="" /> : <Music2 size={18} />}
          </div>
          <button className="bc-mini-text" type="button" onClick={() => setFullscreen(true)}>
            <div className="bc-mini-title">{currentTrack?.title ?? "BitChord Web"}</div>
            <div className="bc-mini-sub">{currentTrack ? currentTrack.artist : "Tap play · Audius & Local"}</div>
          </button>
          <button className="bc-mini-btn" type="button" aria-label={isPlaying ? "Pause" : "Play"} onClick={togglePlay}>
            {isPlaying ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
          </button>
          <button className="bc-mini-btn" type="button" aria-label="Next track" onClick={() => stepTrack(1)}>
            <SkipForward size={19} />
          </button>
        </div>

        <div className="bc-glass-row">
          <nav className="bc-glass-pill" aria-label="Primary tabs">
            {[
              { id: "home", label: "Home", Icon: Home },
              { id: "songs", label: "Library", Icon: Library },
              { id: "youtube", label: "YouTube", Icon: Youtube },
              { id: "equalizer", label: "EQ", Icon: SlidersHorizontal },
            ].map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                className={`bc-glass-tab ${view === id ? "active" : ""}`}
                onClick={() => setView(id as ViewId)}
              >
                <Icon size={18} />
                <span>{label}</span>
              </button>
            ))}
          </nav>

          <button
            type="button"
            className={`bc-glass-circle ${view === "search" ? "active" : ""}`}
            aria-label="Search"
            onClick={() => setView("search")}
            data-mg-press-radius="20"
          >
            <Search size={21} />
          </button>
        </div>
      </div>

      {/* Fullscreen Now Playing Overlay — Liquid Glass blurred artwork backdrop */}
      {fullscreen && (
        <div className="bc-fs" role="dialog" aria-label="Fullscreen player">
          {currentTrack?.artwork ? (
            <img className="bc-fs-bg" src={currentTrack.artwork} alt="" aria-hidden="true" />
          ) : (
            <div className="bc-fs-fallback-bg" aria-hidden="true" />
          )}
          <button
            className="bc-icon-btn"
            aria-label="Close fullscreen"
            style={{ position: "absolute", top: 18, right: 18, color: "#fff" }}
            onClick={() => setFullscreen(false)}
          >
            <Minimize2 size={20} />
          </button>
          <div style={{ textAlign: "center" }}>
            <div className="bc-fs-art">
              {currentTrack?.artwork ? <img src={currentTrack.artwork} alt={currentTrack.title} /> : <Music2 size={72} color="#fff" opacity={0.4} />}
            </div>
            <h2 style={{ fontSize: 28, fontWeight: 700, letterSpacing: "-0.025em" }}>{currentTrack?.title ?? "BitChord Web"}</h2>
            <p style={{ color: "rgba(255,255,255,0.72)", marginTop: 4 }}>{currentTrack?.artist ?? "Ready to play"}</p>
            <div className="bc-fs-controls">
              <button className="bc-icon-btn" style={{ color: "#fff" }} onClick={() => stepTrack(-1)} aria-label="Previous"><ChevronLeft size={22} /></button>
              <button className="bc-play-btn" style={{ width: 52, height: 52, background: "#fff", color: "#000" }} onClick={togglePlay} aria-label={isPlaying ? "Pause" : "Play"}>
                {isPlaying ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" />}
              </button>
              <button className="bc-icon-btn" style={{ color: "#fff" }} onClick={() => stepTrack(1)} aria-label="Next"><ChevronRight size={22} /></button>
            </div>
          </div>
          <div className="bc-fs-lyrics">
            {lyrics.status === "synced" ? (
              lyrics.lines.map((ln, idx) => (
                <button key={`${ln.timeMs}-${idx}`} className={`bc-lyric ${idx === activeLyricIdx ? "active" : ""}`} onClick={() => seekTo(ln.timeMs / 1000)}>
                  {ln.text}
                </button>
              ))
            ) : (
              <p style={{ color: "rgba(255,255,255,0.6)" }}>Play any track to view synced lyrics here.</p>
            )}
          </div>
        </div>
      )}

      {toast && <div className="bc-toast" role="status">{toast}</div>}
    </div>
  );
}
