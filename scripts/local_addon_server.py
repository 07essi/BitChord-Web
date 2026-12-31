#!/usr/bin/env python3
"""
BitChord Web — Local PC Library Addon Server (zero dependencies, Python 3).

Serves ONLY your own local audio folder (default: ~/Music) over loopback
127.0.0.1:8787 using BitChord's open HTTP addon protocol (/manifest.json,
/search, /stream/{id}, /audio/{id}) plus /api/time for clock-sync checks.

Not a proxy: never fetches, relays, or bypasses third-party servers.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import os
import re
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

AUDIO_EXTS = {".mp3", ".flac", ".m4a", ".wav", ".ogg", ".opus", ".aac"}
ALLOWED_ORIGINS = {
    "https://07essi.github.io",
    "http://127.0.0.1:4176",
    "http://127.0.0.1:4177",
    "http://localhost:4177",
    "http://localhost:5173",
}


def split_filename(path: Path) -> tuple[str, str]:
    stem = re.sub(r"^\d+[\s._-]+", "", path.stem.replace("_", " ")).strip()
    parts = re.split(r"\s+-\s+", stem, maxsplit=1)
    if len(parts) == 2:
        return parts[0].strip(), parts[1].strip()
    return "My PC", stem or path.stem


def scan_library(root: Path) -> dict[str, dict]:
    index: dict[str, dict] = {}
    if not root.exists():
        return index
    resolved_root = root.resolve()
    for p in sorted(resolved_root.rglob("*")):
        if not p.is_file() or p.suffix.lower() not in AUDIO_EXTS:
            continue
        real = p.resolve()
        if not str(real).startswith(str(resolved_root) + os.sep):
            continue
        rel = str(real.relative_to(resolved_root))
        tid = hashlib.sha256(rel.encode("utf-8")).hexdigest()[:16]
        artist, title = split_filename(real)
        index[tid] = {
            "id": tid,
            "path": real,
            "title": title,
            "artist": artist,
            "album": real.parent.name if real.parent != resolved_root else "Local Music",
            "format": real.suffix.lstrip(".").upper(),
            "size": real.stat().st_size,
        }
    return index


def make_handler(root: Path, port: int):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args) -> None:
            print(f"[local-addon] {fmt % args}")

        def _cors(self) -> None:
            origin = self.headers.get("Origin", "")
            if origin in ALLOWED_ORIGINS:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Accept, Range, Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges")

        def _send_json(self, code: int, payload: dict) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self._cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._cors()
            self.end_headers()

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            qs = urllib.parse.parse_qs(parsed.query)
            base = f"http://127.0.0.1:{port}"

            if path == "/manifest.json":
                return self._send_json(200, {
                    "id": "local.bitchord.pc",
                    "name": "My PC Library",
                    "version": "1.0.0",
                    "resources": ["search", "stream"],
                    "allowDownloads": False,
                    "bitchordAuth": False,
                })

            if path == "/api/time":
                now_ms = int(time.time() * 1000)
                return self._send_json(200, {"serverMs": now_ms, "nowMs": now_ms})

            lib = scan_library(root)

            if path == "/search":
                q = (qs.get("q", [""])[0] or "").strip().lower()
                tracks = []
                for item in lib.values():
                    hay = f"{item['title']} {item['artist']} {item['album']}".lower()
                    if not q or q in hay:
                        tracks.append({
                            "id": item["id"],
                            "title": item["title"],
                            "artist": item["artist"],
                            "album": item["album"],
                            "format": item["format"],
                            "streamURL": f"{base}/audio/{item['id']}",
                        })
                return self._send_json(200, {"tracks": tracks[:100]})

            if path.startswith("/stream/"):
                tid = urllib.parse.unquote(path[len("/stream/"):])
                item = lib.get(tid)
                if not item:
                    return self._send_json(404, {"error": "Track not found in local folder."})
                return self._send_json(200, {
                    "url": f"{base}/audio/{tid}",
                    "format": item["format"].lower(),
                    "encrypted": False,
                })

            if path.startswith("/audio/"):
                tid = urllib.parse.unquote(path[len("/audio/"):])
                item = lib.get(tid)
                if not item:
                    return self._send_json(404, {"error": "Track not found."})
                fp: Path = item["path"]
                size = fp.stat().st_size
                ctype = mimetypes.guess_type(str(fp))[0] or "application/octet-stream"
                rng = self.headers.get("Range")
                start, end = 0, size - 1
                status = 200
                if rng and rng.startswith("bytes="):
                    m = re.match(r"bytes=(\d*)-(\d*)", rng)
                    if m:
                        if m.group(1):
                            start = int(m.group(1))
                        if m.group(2):
                            end = min(size - 1, int(m.group(2)))
                        if start <= end < size:
                            status = 206
                length = max(0, end - start + 1)
                self.send_response(status)
                self._cors()
                self.send_header("Content-Type", ctype)
                self.send_header("Accept-Ranges", "bytes")
                if status == 206:
                    self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                self.send_header("Content-Length", str(length))
                self.end_headers()
                with fp.open("rb") as fh:
                    fh.seek(start)
                    rem = length
                    while rem > 0:
                        chunk = fh.read(min(65536, rem))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        rem -= len(chunk)
                return

            return self._send_json(404, {"error": "Not found"})

    return Handler


def main() -> None:
    ap = argparse.ArgumentParser(description="Serve local audio folder to BitChord Web via open addon API.")
    ap.add_argument("--dir", default=str(Path.home() / "Music"), help="Local music folder (default: ~/Music)")
    ap.add_argument("--port", type=int, default=8787, help="Loopback port (default: 8787)")
    args = ap.parse_args()
    root = Path(args.dir).expanduser().resolve()
    srv = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(root, args.port))
    count = len(scan_library(root))
    print(f"Serving {count} local audio files from {root} at http://127.0.0.1:{args.port}/manifest.json")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
