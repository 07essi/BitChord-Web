# BitChord Web

Apple Music Web–inspired **React 19 + Vite + TypeScript** port of **BitChord**, following the layout, design tokens (`DM Sans`, `#FA2D48` accent, light/dark modes), and open protocols documented in BitChord's `docs/web-app-build-prompt.md`.

Live site: **https://07essi.github.io/BitChord-Web/**

## Features Included
- **Live Online Streaming (Audius):** Real trending shelves by genre (`Trending`, `Electronic`, `Lo-fi`, `Hip-Hop/Rap`, `Pop`, `Rock`, `Ambient`) and instant online search — zero API key, `206` Range seeking, CORS-enabled MP3 audio straight through the 10-band EQ, crossfade, and visualizer.
- **Official YouTube Embed Player:** Paste any `youtube.com` / `music.youtube.com` / `youtu.be` link to play via `youtube-nocookie.com/embed`. Optional: enter your own YouTube Data API v3 key (stored only in browser `localStorage`) for direct music video search.
- **Apple Music Web Player Shell:** Left sidebar navigation, frosted top player chrome with centered LCD scrubber capsule, side Lyrics/Up Next panel, fullscreen Now Playing overlay, and responsive mobile bottom nav.
- **Dual-Deck Web Audio Engine:** True **0–12 s crossfade** between two decks, shared **10-band EQ (`32 Hz–16 kHz`)**, preamp, 7 presets, playback speed (`0.75×–1.5×`), and live Canvas visualizer (`Bars` / `Wave` / `Off`).
- **Local Music Library (`MP3/FLAC/M4A/WAV/OGG/OPUS/AAC`):** Zero-dependency client-side ID3v2 & FLAC tag/artwork reader, albums/artists/favorites/playlists persisted locally in `localStorage`.
- **Built-in Soundcheck Album:** 3 copyright-free synthesized stereo WAV tracks so you can immediately test shelves, albums, dual-deck crossfade, EQ, visualizer, and steered lyrics.
- **Steered Synced Lyrics (`LRCLIB`):** Sample-stamped rAF clock smoothing between `timeupdate` events (snapping cleanly on seek) with click-to-seek lines and offline cache.
- **BitChord Open HTTP Addons (`Sources`):** Faithful port of `AddonClient.kt` / `AddonModels.kt` (`manifest.json`, `search?q=`, `stream/{id}`, `settings[]` defaults, `encrypted` refusal, `checkValidLossless`, codec guard) for **CORS-enabled** endpoints — zero proxy, zero header spoofing, zero tokens committed.
- **Replay & Listen Together:** Local listening stats with JSON backup export, plus an `/api/time` clock-offset tester for self-hosted BitChord Go party servers (`JAM_ALLOWED_ORIGINS`).

## Local PC Library Addon Server (optional)
Run the zero-dependency loopback server to connect `https://07essi.github.io/BitChord-Web/` directly to **your own local music folder** (no cloud upload, no third-party proxy):

```bash
python3 scripts/local_addon_server.py --dir ~/Music --port 8787
```

Then open **Addons** on BitChord Web and paste `http://127.0.0.1:8787/manifest.json`. It also serves `/api/time` for the **Listen Together** clock-sync test.

## Scope Note
This static web port intentionally excludes any browser extension that rewrites third-party `Origin`/`Referer`/CORS headers or reads browser session cookies from YouTube Music, Spotify, or Discord. For non-CORS addons or native integrations, use the Android app ([Vers-Spotify](https://github.com/07essi/Vers-Spotify) / BitChord).

## License
Licensed under **GPL-3.0** — see [LICENSE](LICENSE). Based on [`kushagrasinghx/BitChord`](https://github.com/kushagrasinghx/BitChord) and [`07essi/Vers-Spotify`](https://github.com/07essi/Vers-Spotify). Liquid Glass spring physics adapted from [`Rahkeen/MaterialGlass`](https://github.com/Rahkeen/MaterialGlass) (MIT); glass chrome proportions inspired by BitChord Android's `GlassNavBar.kt` / `LiquidGlass.kt`.
