import type { Track } from "../types";

const API_BASE = "https://api.audius.co";
const APP_NAME = "bitchord_web";

export const AUDIUS_GENRES = [
  "Trending",
  "Electronic",
  "Lo-fi",
  "Hip-Hop/Rap",
  "Pop",
  "Rock",
  "Ambient",
];

interface AudiusRawTrack {
  id?: string;
  title?: string;
  duration?: number;
  genre?: string;
  is_streamable?: boolean;
  is_stream_gated?: boolean;
  artwork?: { "150x150"?: string; "480x480"?: string; "1000x1000"?: string } | null;
  user?: { name?: string; handle?: string } | null;
}

function mapTrack(t: AudiusRawTrack): Track | null {
  if (!t?.id || t.is_streamable === false || t.is_stream_gated === true) return null;
  const art = t.artwork?.["480x480"] || t.artwork?.["1000x1000"] || t.artwork?.["150x150"] || "";
  return {
    id: `audius:${t.id}`,
    source: "audius",
    sourceName: "Audius",
    title: String(t.title || "Untitled"),
    artist: String(t.user?.name || t.user?.handle || "Audius Artist"),
    album: String(t.genre || "Audius"),
    duration: Number(t.duration) > 0 ? Number(t.duration) : 0,
    artwork: art || undefined,
    format: "MP3",
    url: `${API_BASE}/v1/tracks/${encodeURIComponent(t.id)}/stream?app_name=${APP_NAME}`,
  };
}

export async function fetchAudiusTrending(genre = "Trending", limit = 16): Promise<Track[]> {
  const params = new URLSearchParams({ limit: String(limit), app_name: APP_NAME });
  if (genre && genre !== "Trending") params.set("genre", genre);
  const res = await fetch(`${API_BASE}/v1/tracks/trending?${params}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Audius HTTP ${res.status}`);
  const json = (await res.json()) as { data?: AudiusRawTrack[] };
  const rows = Array.isArray(json?.data) ? json.data : [];
  return rows.map(mapTrack).filter((x): x is Track => x !== null).slice(0, limit);
}

export async function searchAudius(query: string, limit = 20): Promise<Track[]> {
  const q = query.trim();
  if (!q) return [];
  const params = new URLSearchParams({ query: q, limit: String(limit), app_name: APP_NAME });
  const res = await fetch(`${API_BASE}/v1/tracks/search?${params}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Audius search HTTP ${res.status}`);
  const json = (await res.json()) as { data?: AudiusRawTrack[] };
  const rows = Array.isArray(json?.data) ? json.data : [];
  return rows.map(mapTrack).filter((x): x is Track => x !== null).slice(0, limit);
}
