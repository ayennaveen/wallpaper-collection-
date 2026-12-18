#!/usr/bin/env python3
"""
Local threaded HTTP server for Aesthetic Wallpapers with /api/upscale powered by Upscayl.
"""

import hashlib
import http.server
import json
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
UPSCAYL_BIN = ROOT / "tools" / "upscayl" / "bin" / "upscayl-bin.exe"
UPSCAYL_MODELS = ROOT / "tools" / "upscayl" / "models"
UPSCALED_DIR = ROOT / "upscaled"

ALLOWED_MODELS = {
    "realesr-animevideov3-x2": 2,
    "upscayl-lite-4x": 4,
    "upscayl-standard-4x": 4,
    "digital-art-4x": 4,
    "ultrasharp-4x": 4,
    "high-fidelity-4x": 4,
    "remacri-4x": 4,
    "ultramix-balanced-4x": 4,
}


def resolve_local_image(rel_src: str) -> Path | None:
    decoded = unquote(rel_src).lstrip("/")
    candidate = (ROOT / decoded).resolve()
    try:
        candidate.relative_to(ROOT.resolve())
    except ValueError:
        return None
    if not candidate.is_file():
        return None
    if candidate.suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp"}:
        return None
    return candidate


class WallpaperHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def _send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split("?")[0] == "/api/capabilities":
            available = UPSCAYL_BIN.exists() and UPSCAYL_MODELS.exists()
            self._send_json(200, {
                "upscayl": available,
                "models": list(ALLOWED_MODELS.keys()),
            })
            return
        super().do_GET()

    def do_POST(self):
        if self.path.split("?")[0] != "/api/upscale":
            self._send_json(404, {"error": "Not found"})
            return

        if not UPSCAYL_BIN.exists() or not UPSCAYL_MODELS.exists():
            self._send_json(503, {"error": "Upscayl binary or models not found in tools/upscayl/"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            req = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": "Invalid JSON request"})
            return

        src_rel = str(req.get("src", "")).strip()
        model = str(req.get("model", "realesr-animevideov3-x2")).strip()
        scale = int(req.get("scale", 2))

        if model not in ALLOWED_MODELS:
            self._send_json(400, {"error": f"Unsupported model: {model}"})
            return
        if scale not in (2, 4):
            self._send_json(400, {"error": "Scale must be 2 or 4"})
            return

        src_path = resolve_local_image(src_rel)
        if not src_path:
            self._send_json(400, {"error": "Unsupported or missing image file (GIFs cannot be upscaled)"})
            return

        UPSCALED_DIR.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha1(f"{src_path.relative_to(ROOT).as_posix()}|{model}|{scale}".encode("utf-8")).hexdigest()[:14]
        out_name = f"{src_path.stem}_{model}_{scale}x_{digest}.png"
        out_path = UPSCALED_DIR / out_name

        if not out_path.exists():
            model_scale = ALLOWED_MODELS[model]
            cmd = [
                str(UPSCAYL_BIN),
                "-i", str(src_path),
                "-o", str(out_path),
                "-m", str(UPSCAYL_MODELS),
                "-n", model,
                "-z", str(model_scale),
                "-s", str(scale),
                "-f", "png",
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
            if proc.returncode != 0 or not out_path.exists():
                self._send_json(500, {
                    "error": "Upscayl failed to process image",
                    "details": (proc.stderr or proc.stdout or "")[-400:],
                })
                return

        with Image.open(out_path) as im:
            w, h = im.size
        size_bytes = out_path.stat().st_size

        self._send_json(200, {
            "url": f"upscaled/{out_name}",
            "filename": out_name,
            "width": w,
            "height": h,
            "sizeBytes": size_bytes,
            "model": model,
            "scale": scale,
            "engine": "upscayl-ai",
        })


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    bind = os.environ.get("BIND_HOST", "127.0.0.1")
    server = http.server.ThreadingHTTPServer((bind, port), WallpaperHandler)
    print(f"Serving Aesthetic Wallpapers + Upscayl API at http://{bind}:{port}/")
    server.serve_forever()


if __name__ == "__main__":
    main()
