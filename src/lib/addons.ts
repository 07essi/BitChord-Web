import type { AddonConfig, AddonQualityOption, Track } from "../types";

/**
 * Faithful TypeScript port of BitChord's open HTTP Addon protocol
 * (`AddonClient.kt` + `AddonModels.kt`). Direct browser fetch only:
 * no proxy, no CORS bypass, no attestation spoofing.
 */

export function normalizeBaseUrl(raw: string): string {
  let url = raw.trim();
  if (!url) return "";
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url.replace(/[?#].*$/, "").replace(/\/manifest\.json$/i, "").replace(/\/+$/, "");
}

function asFlag(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") {
    const low = v.trim().toLowerCase();
    if (["true", "1", "yes"].includes(low)) return true;
    if (["false", "0", "no"].includes(low)) return false;
  }
  return undefined;
}

function asQueryValue(v: unknown): string | undefined {
  if (v === null || v === undefined) return undefined;
  if (typeof v === "string") return v.trim() || undefined;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return undefined;
}

export function matchTier(options: AddonQualityOption[], preferred: string): string {
  if (!options.length) return preferred;
  const exact = options.find((o) => o.value.toLowerCase() === preferred.toLowerCase());
  if (exact) return exact.value;
  if (preferred === "LOSSLESS") {
    return (
      options.find((o) => /hi[-_ ]?res|lossless|flac/i.test(`${o.value} ${o.label}`))?.value ??
      options[0].value
    );
  }
  return options[0].value;
}

export async function probeAddon(rawUrl: string): Promise<AddonConfig> {
  const baseUrl = normalizeBaseUrl(rawUrl);
  if (!baseUrl) throw new Error("Enter a valid https:// addon manifest URL.");
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error("Invalid URL format.");
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error("Only http:// or https:// URLs are supported.");

  let res: Response;
  try {
    res = await fetch(`${baseUrl}/manifest.json`, { headers: { Accept: "application/json" } });
  } catch {
    throw new Error(
      `Browser blocked request to ${parsed.host} (CORS or network error). BitChord Web can only call addons that send Access-Control-Allow-Origin. Use the native BitChord / Vers-Spotify Android app for non-CORS addons.`
    );
  }
  if (!res.ok) throw new Error(`Addon returned HTTP ${res.status} on /manifest.json.`);
  const manifest = (await res.json()) as Record<string, unknown>;
  const id = String(manifest?.id ?? "").trim();
  if (!id) throw new Error("Manifest is missing a valid addon id.");

  const resources = Array.isArray(manifest.resources) ? manifest.resources.map(String) : [];
  if (resources.length > 0 && !resources.some((r) => r.toLowerCase() === "search")) {
    throw new Error(`This addon declares [${resources.join(", ")}] — search is required.`);
  }
  if (asFlag(manifest.bitchordAuth) === true) {
    throw new Error("This addon requires native BitChord app attestation and cannot run in a browser.");
  }

  const rawSettings = Array.isArray(manifest.settings) ? manifest.settings : [];
  const settingsDefaults: Record<string, string> = {};
  let qualityOptions: AddonQualityOption[] = [];
  let defaultQuality = "";

  for (const s of rawSettings) {
    if (!s || typeof s !== "object") continue;
    const obj = s as Record<string, unknown>;
    const key = String(obj.key ?? "").trim();
    if (!key) continue;
    const defVal = asQueryValue(obj.default);
    if (defVal) settingsDefaults[key] = defVal;
    if (key === "quality" && Array.isArray(obj.options)) {
      const opts: AddonQualityOption[] = [];
      for (const opt of obj.options) {
        if (!opt || typeof opt !== "object") continue;
        const oo = opt as Record<string, unknown>;
        const value = asQueryValue(oo.value);
        if (!value) continue;
        opts.push({ value, label: asQueryValue(oo.label) ?? value });
      }
      if (opts.length > 1) qualityOptions = opts;
      defaultQuality = defVal ?? opts[0]?.value ?? "";
    }
  }

  return {
    id,
    name: String(manifest.name || id),
    version: String(manifest.version || ""),
    baseUrl,
    host: parsed.host,
    resources,
    settingsDefaults,
    qualityOptions,
    quality: defaultQuality,
    enabled: true,
    checkValidLossless: asFlag(manifest.checkValidLossless) ?? false,
    allowDownloads: asFlag(manifest.allowDownloads) ?? true,
    addedAt: Date.now(),
  };
}

function buildParams(addon: AddonConfig, extra?: Record<string, string>): URLSearchParams {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(addon.settingsDefaults)) {
    if (k !== "quality") p.set(k, v);
  }
  if (addon.quality) p.set("quality", addon.quality);
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v) p.set(k, v);
    }
  }
  return p;
}

export async function searchAddon(addon: AddonConfig, query: string, allowEmpty = false): Promise<Track[]> {
  const q = query.trim();
  if ((!q && !allowEmpty) || !addon.enabled) return [];
  const params = buildParams(addon, q ? { q } : undefined);
  const res = await fetch(`${addon.baseUrl}/search?${params}`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${addon.name}: HTTP ${res.status}`);
  const data = (await res.json()) as { tracks?: Record<string, unknown>[] };
  const rows = Array.isArray(data?.tracks) ? data.tracks : [];
  return rows.map((r) => {
    const qText = `${String(r.audioQuality ?? "")} ${String(r.format ?? "")}`;
    return {
      id: `addon:${addon.baseUrl}:${String(r.id ?? "")}`,
      source: "addon",
      sourceName: addon.name,
      addonTrackId: String(r.id ?? ""),
      addonBaseUrl: addon.baseUrl,
      addonQuality: addon.quality,
      title: String(r.title || "Untitled"),
      artist: String(r.artist || "Unknown artist"),
      album: String(r.album || addon.name),
      duration: Number(r.duration) > 0 ? Number(r.duration) : 0,
      artwork: String(r.artworkURL || r.albumArtworkURL || ""),
      format: String(r.audioQuality || r.format || "STREAM").toUpperCase(),
      lossless: /lossless|flac|alac|wav/i.test(qText),
      hiRes: /hi[-_ ]?res|24[-_ ]?bit/i.test(qText),
      url: typeof r.streamURL === "string" && r.streamURL ? r.streamURL : undefined,
    };
  });
}

export async function resolveAddonStream(track: Track, addon?: AddonConfig): Promise<string> {
  if (track.url) return track.url;
  if (!track.addonBaseUrl || !track.addonTrackId) throw new Error("Missing addon stream reference.");
  const params = addon ? buildParams(addon) : new URLSearchParams(track.addonQuality ? { quality: track.addonQuality } : {});
  const qs = params.toString();
  const res = await fetch(`${track.addonBaseUrl}/stream/${encodeURIComponent(track.addonTrackId)}${qs ? `?${qs}` : ""}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Stream lookup failed (HTTP ${res.status}).`);
  const data = (await res.json()) as Record<string, unknown>;
  const enc = data.encrypted;
  if (enc && enc !== false && String(enc).toLowerCase() !== "false") {
    throw new Error("Encrypted/DRM stream refused by BitChord Web.");
  }
  const codec = String(data.codec ?? data.fileCodec ?? data.format ?? "").toLowerCase();
  if (/^(dsd|ac-?4|ec-?3|eac3)/.test(codec)) {
    throw new Error(`Unsupported browser codec (${codec.toUpperCase()}).`);
  }
  const url = String(data.url ?? "");
  if (!url) throw new Error(String(data.error || "Addon returned no playable stream URL."));
  return url;
}
