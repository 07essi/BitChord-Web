import type { ReplayStats, Track } from "../types";

const KEY = "bc-web-replay-v1";

export function emptyReplay(): ReplayStats {
  return {
    totalPlays: 0,
    totalSeconds: 0,
    tracks: {},
    artists: {},
    hours: Array(24).fill(0),
  };
}

export function loadReplay(): ReplayStats {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "null") as ReplayStats | null;
    if (!raw || !Array.isArray(raw.hours)) return emptyReplay();
    return raw;
  } catch {
    return emptyReplay();
  }
}

export function saveReplay(stats: ReplayStats) {
  try {
    localStorage.setItem(KEY, JSON.stringify(stats));
  } catch {
    /* ignore */
  }
}

export function recordListen(stats: ReplayStats, track: Track, listenedSec: number): ReplayStats {
  const sec = Math.max(0, Math.round(listenedSec));
  if (sec < 5) return stats;
  const countedPlay = sec >= 15 || (track.duration > 0 && sec >= track.duration * 0.5);
  const key = `${track.artist.toLowerCase()}::${track.title.toLowerCase()}`;
  const prevT = stats.tracks[key] ?? {
    title: track.title,
    artist: track.artist,
    album: track.album,
    plays: 0,
    seconds: 0,
    artwork: track.source === "addon" ? track.artwork : undefined,
  };
  const prevA = stats.artists[track.artist] ?? { plays: 0, seconds: 0 };
  const hours = [...stats.hours];
  hours[new Date().getHours()] = (hours[new Date().getHours()] ?? 0) + sec;
  const next: ReplayStats = {
    totalPlays: stats.totalPlays + (countedPlay ? 1 : 0),
    totalSeconds: stats.totalSeconds + sec,
    tracks: {
      ...stats.tracks,
      [key]: { ...prevT, plays: prevT.plays + (countedPlay ? 1 : 0), seconds: prevT.seconds + sec },
    },
    artists: {
      ...stats.artists,
      [track.artist]: { plays: prevA.plays + (countedPlay ? 1 : 0), seconds: prevA.seconds + sec },
    },
    hours,
  };
  saveReplay(next);
  return next;
}
