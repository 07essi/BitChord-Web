export interface ParsedTags {
  title: string;
  artist: string;
  album: string;
  year: string;
  artwork: string;
  format: string;
  lossless: boolean;
  hiRes: boolean;
}

function syncsafe(b: Uint8Array, o: number): number {
  return ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
}
function u32be(b: Uint8Array, o: number): number {
  return (((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]) >>> 0;
}
function u32le(b: Uint8Array, o: number): number {
  return (b[o] + (b[o + 1] << 8) + (b[o + 2] << 16) + ((b[o + 3] << 24) >>> 0)) >>> 0;
}
function u24be(b: Uint8Array, o: number): number {
  return (b[o] << 16) | (b[o + 1] << 8) | b[o + 2];
}

function decodeText(bytes: Uint8Array, enc: number): string {
  try {
    if (enc === 1 || enc === 2) return new TextDecoder(enc === 2 ? "utf-16be" : "utf-16").decode(bytes);
    if (enc === 3) return new TextDecoder("utf-8").decode(bytes);
    return new TextDecoder("latin1").decode(bytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
}

function parseTextFrame(data: Uint8Array): string {
  if (!data.length) return "";
  return decodeText(data.subarray(1), data[0]).replace(/\0+/g, "").trim();
}

function parseApic(data: Uint8Array): string | undefined {
  if (data.length < 16) return undefined;
  const enc = data[0];
  let p = 1;
  let mimeEnd = p;
  while (mimeEnd < data.length && data[mimeEnd] !== 0) mimeEnd++;
  const mime = new TextDecoder("latin1").decode(data.subarray(p, mimeEnd)) || "image/jpeg";
  p = mimeEnd + 2;
  if (enc === 1 || enc === 2) {
    while (p + 1 < data.length && !(data[p] === 0 && data[p + 1] === 0)) p += 2;
    p += 2;
  } else {
    while (p < data.length && data[p] !== 0) p++;
    p += 1;
  }
  if (p >= data.length) return undefined;
  return URL.createObjectURL(new Blob([data.slice(p)], { type: mime }));
}

function parseID3v2(buf: ArrayBuffer): Partial<ParsedTags> {
  const b = new Uint8Array(buf);
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return {};
  const ver = b[3];
  const flags = b[5];
  const tagSize = Math.min(b.length, 10 + syncsafe(b, 6));
  let off = 10;
  if (flags & 0x40 && ver >= 3) {
    off += ver === 4 ? syncsafe(b, off) : 4 + u32be(b, off);
  }
  const out: Partial<ParsedTags> = {};
  while (off + (ver === 2 ? 6 : 10) <= tagSize) {
    const idLen = ver === 2 ? 3 : 4;
    const id = String.fromCharCode(...b.subarray(off, off + idLen));
    if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
    const size = ver === 2 ? u24be(b, off + 3) : ver === 4 ? syncsafe(b, off + 4) : u32be(b, off + 4);
    const hdr = ver === 2 ? 6 : 10;
    if (size <= 0 || off + hdr + size > b.length) break;
    const frame = b.subarray(off + hdr, off + hdr + size);
    if (id === "TIT2" || id === "TT2") out.title = parseTextFrame(frame);
    else if (id === "TPE1" || id === "TP1") out.artist = parseTextFrame(frame);
    else if (id === "TALB" || id === "TAL") out.album = parseTextFrame(frame);
    else if ((id === "TYER" || id === "TDRC" || id === "TYE") && !out.year) out.year = parseTextFrame(frame).slice(0, 4);
    else if (id === "APIC" && !out.artwork) out.artwork = parseApic(frame);
    off += hdr + size;
  }
  return out;
}

function parseFlac(buf: ArrayBuffer): Partial<ParsedTags> {
  const b = new Uint8Array(buf);
  if (b.length < 8 || String.fromCharCode(b[0], b[1], b[2], b[3]) !== "fLaC") return {};
  const out: Partial<ParsedTags> = { lossless: true };
  let off = 4;
  while (off + 4 <= b.length) {
    const isLast = (b[off] & 0x80) !== 0;
    const type = b[off] & 0x7f;
    const len = u24be(b, off + 1);
    const start = off + 4;
    if (start + len > b.length) break;
    const block = b.subarray(start, start + len);
    if (type === 0 && block.length >= 14) {
      // STREAMINFO: sample rate (20 bits at byte 10..12), bps (5 bits)
      const sr = (block[10] << 12) | (block[11] << 4) | (block[12] >> 4);
      const bps = (((block[12] & 0x01) << 4) | (block[13] >> 4)) + 1;
      if (sr > 48000 || bps > 16) out.hiRes = true;
    } else if (type === 4) {
      let p = 0;
      p += 4 + u32le(block, p);
      if (p + 4 <= block.length) {
        const count = u32le(block, p);
        p += 4;
        const dec = new TextDecoder("utf-8");
        for (let i = 0; i < count && p + 4 <= block.length; i++) {
          const clen = u32le(block, p);
          p += 4;
          if (p + clen > block.length) break;
          const entry = dec.decode(block.subarray(p, p + clen));
          p += clen;
          const eq = entry.indexOf("=");
          if (eq === -1) continue;
          const k = entry.slice(0, eq).toUpperCase();
          const v = entry.slice(eq + 1).trim();
          if (k === "TITLE" && !out.title) out.title = v;
          else if (k === "ARTIST" && !out.artist) out.artist = v;
          else if (k === "ALBUM" && !out.album) out.album = v;
          else if (k === "DATE" && !out.year) out.year = v.slice(0, 4);
        }
      }
    } else if (type === 6 && !out.artwork) {
      let p = 4;
      const mimeLen = u32be(block, p);
      p += 4;
      const mime = new TextDecoder("latin1").decode(block.subarray(p, p + mimeLen)) || "image/jpeg";
      p += mimeLen;
      const descLen = u32be(block, p);
      p += 4 + descLen + 16;
      if (p + 4 <= block.length) {
        const picLen = u32be(block, p);
        p += 4;
        if (p + picLen <= block.length && picLen > 0) {
          out.artwork = URL.createObjectURL(new Blob([block.slice(p, p + picLen)], { type: mime }));
        }
      }
    }
    off = start + len;
    if (isLast) break;
  }
  return out;
}

export function fromFilename(name: string): { artist: string; title: string } {
  const clean = (name || "Untitled").replace(/\.[^.]+$/, "").replace(/_/g, " ").replace(/^\d+[\s._-]+/, "").trim();
  const parts = clean.split(/\s+-\s+/);
  if (parts.length >= 2) return { artist: parts[0].trim(), title: parts.slice(1).join(" - ").trim() };
  return { artist: "Local Library", title: clean || "Untitled" };
}

export async function readAudioTags(file: File): Promise<ParsedTags> {
  const fb = fromFilename(file.name);
  let parsed: Partial<ParsedTags> = {};
  try {
    const slice = await file.slice(0, Math.min(file.size, 2 * 1024 * 1024)).arrayBuffer();
    const head = new Uint8Array(slice);
    if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) parsed = parseID3v2(slice);
    else if (head[0] === 0x66 && head[1] === 0x4c && head[2] === 0x61 && head[3] === 0x43) parsed = parseFlac(slice);
  } catch {
    /* fallback to filename */
  }
  const ext = (file.name.split(".").pop() || "AUDIO").toUpperCase();
  const lossless = Boolean(parsed.lossless || ext === "FLAC" || ext === "WAV" || ext === "ALAC");
  return {
    title: parsed.title || fb.title,
    artist: parsed.artist || fb.artist,
    album: parsed.album || "Local Library",
    year: parsed.year || "",
    artwork: parsed.artwork || "",
    format: ext,
    lossless,
    hiRes: Boolean(parsed.hiRes),
  };
}
