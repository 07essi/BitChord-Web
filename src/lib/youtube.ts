export interface YoutubeItem {
  videoId: string;
  title: string;
  channel: string;
  thumbnail: string;
}

export function extractYoutubeId(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    const host = u.hostname.replace(/^www\.|^m\.|^music\./, "");
    if (host === "youtu.be") {
      const id = u.pathname.replace(/^\/+/, "").slice(0, 11);
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com") {
      const v = u.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = u.pathname.split("/").filter(Boolean);
      const embedIdx = parts.findIndex((p) => p === "embed" || p === "shorts" || p === "live");
      if (embedIdx >= 0 && parts[embedIdx + 1] && /^[A-Za-z0-9_-]{11}$/.test(parts[embedIdx + 1].slice(0, 11))) {
        return parts[embedIdx + 1].slice(0, 11);
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function youtubeEmbedUrl(videoId: string): string {
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0&modestbranding=1`;
}

export function youtubeThumbUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
}

interface YtApiItem {
  id?: { videoId?: string };
  snippet?: {
    title?: string;
    channelTitle?: string;
    thumbnails?: { medium?: { url?: string }; high?: { url?: string } };
  };
}

export async function searchYoutubeApi(query: string, apiKey: string): Promise<YoutubeItem[]> {
  const q = query.trim();
  const key = apiKey.trim();
  if (!q || !key) return [];
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoCategoryId: "10", // Music
    maxResults: "12",
    q,
    key,
  });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`);
  if (!res.ok) {
    const errText = res.status === 403 ? "API key rejected or quota exceeded." : `YouTube API HTTP ${res.status}`;
    throw new Error(errText);
  }
  const data = (await res.json()) as { items?: YtApiItem[] };
  return (data.items ?? [])
    .map((it) => {
      const id = it.id?.videoId;
      if (!id) return null;
      return {
        videoId: id,
        title: it.snippet?.title ?? "Untitled",
        channel: it.snippet?.channelTitle ?? "YouTube",
        thumbnail: it.snippet?.thumbnails?.medium?.url || it.snippet?.thumbnails?.high?.url || youtubeThumbUrl(id),
      };
    })
    .filter((x): x is YoutubeItem => x !== null);
}
