export type ViewId =
  | "home"
  | "search"
  | "youtube"
  | "songs"
  | "albums"
  | "artists"
  | "favorites"
  | "playlists"
  | "replay"
  | "equalizer"
  | "addons"
  | "party";

export type RepeatMode = "off" | "all" | "one";
export type SidePanelTab = "lyrics" | "queue" | null;
export type VizMode = "bars" | "wave" | "off";

export interface Track {
  id: string;
  source: "local" | "addon" | "demo" | "audius";
  sourceName: string;
  title: string;
  artist: string;
  album: string;
  year?: string;
  duration: number;
  artwork?: string;
  accent?: string;
  format: string;
  lossless?: boolean;
  hiRes?: boolean;
  url?: string;
  addonTrackId?: string;
  addonBaseUrl?: string;
  addonQuality?: string;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: number;
}

export interface AddonQualityOption {
  value: string;
  label: string;
}

export interface AddonConfig {
  id: string;
  name: string;
  version: string;
  baseUrl: string;
  host: string;
  resources: string[];
  settingsDefaults: Record<string, string>;
  qualityOptions: AddonQualityOption[];
  quality: string;
  enabled: boolean;
  checkValidLossless: boolean;
  allowDownloads: boolean;
  addedAt: number;
}

export interface LyricLine {
  timeMs: number;
  text: string;
}

export interface LyricsResult {
  status: "idle" | "loading" | "synced" | "plain" | "none" | "error";
  provider: string;
  lines: LyricLine[];
  plain: string;
}

export interface EqState {
  preset: string;
  gains: number[];
  preamp: number;
  crossfadeSec: number;
  speed: number;
}

export interface ReplayStats {
  totalPlays: number;
  totalSeconds: number;
  tracks: Record<string, { title: string; artist: string; album: string; plays: number; seconds: number; artwork?: string }>;
  artists: Record<string, { plays: number; seconds: number }>;
  hours: number[];
}
