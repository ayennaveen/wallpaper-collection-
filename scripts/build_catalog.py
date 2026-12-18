#!/usr/bin/env python3
"""
Builds data/wallpapers.json, data/wallpapers.js, and WebP thumbnails in thumbs/
from pages/*.md, images/*, and +++/**/* (including .zip packs in +++/).
"""

import colorsys
import hashlib
import json
import os
import re
import zipfile
from pathlib import Path
from urllib.parse import quote
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
IMAGES_DIR = ROOT / "images"
PLUS_DIR = ROOT / "+++"
PAGES_DIR = ROOT / "pages"
THUMBS_DIR = ROOT / "thumbs"
DATA_DIR = ROOT / "data"

GITHUB_RAW_BASE = "https://raw.githubusercontent.com/D3Ext/aesthetic-wallpapers/main/images"

SUPPORTED_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}

UNIX_THEMES = {
    "linux",
    "windows",
    "nord",
    "gruvbox",
    "catppuccin",
    "tokyo-night",
    "one-dark",
    "decay",
}


def extract_plus_zips() -> None:
    """Extract any .zip archives inside +++/ into +++/<zip-stem>/ if files are missing or updated."""
    if not PLUS_DIR.exists():
        return

    for zpath in sorted(PLUS_DIR.glob("*.zip")):
        target_dir = PLUS_DIR / zpath.stem
        target_dir.mkdir(parents=True, exist_ok=True)
        extracted = 0
        with zipfile.ZipFile(zpath) as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                # Guard against zip-slip paths
                dest = (target_dir / info.filename).resolve()
                if not str(dest).startswith(str(target_dir.resolve())):
                    continue
                if not dest.exists() or dest.stat().st_size != info.file_size:
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    with zf.open(info) as src, open(dest, "wb") as out:
                        out.write(src.read())
                    extracted += 1
        if extracted:
            print(f"Extracted {extracted} files from {zpath.name} -> {target_dir}")


def parse_pages():
    """Parse markdown pages to extract ordered categories and tags per image filename."""
    entries = {}
    ordered_files = []

    page_files = []
    for i in range(1, 30):
        p = PAGES_DIR / f"Page{i}.md"
        if p.exists():
            page_files.append(("Desktop", f"Page {i}", p))
    for name in ["Unix", "Mobile", "Live", "UltraWide"]:
        p = PAGES_DIR / f"{name}.md"
        if p.exists():
            page_files.append((name, name, p))

    for category, source_page, path in page_files:
        text = path.read_text(encoding="utf-8", errors="replace")
        last_tags = []
        for line in text.splitlines():
            stripped = line.strip()
            if stripped.startswith("tags:"):
                last_tags = [t.strip().lower() for t in re.findall(r"`([^`]+)`", stripped) if t.strip()]
                continue
            m = re.search(r"images/([^\"\s>]+)", stripped)
            if m:
                fname = m.group(1)
                if fname not in entries:
                    entries[fname] = {
                        "categories": [],
                        "tags": [],
                        "pages": [],
                        "order": len(ordered_files),
                    }
                    ordered_files.append(fname)
                info = entries[fname]
                if category not in info["categories"]:
                    info["categories"].append(category)
                if source_page not in info["pages"]:
                    info["pages"].append(source_page)
                for tag in last_tags:
                    if tag not in info["tags"]:
                        info["tags"].append(tag)
                last_tags = []

    return entries


def humanize_title(filename: str) -> str:
    stem = Path(filename).stem
    cleaned = re.sub(r"[_-]+", " ", stem).strip()
    return cleaned or filename


def infer_filename_tags(filename: str) -> list[str]:
    stem = Path(filename).stem.lower()
    tokens = [t for t in re.split(r"[-_.\s]+", stem) if len(t) >= 2 and not t.isdigit()]
    stop = {"4k", "hd", "img", "wall", "wallpaper", "live", "wide"}
    return [t for t in tokens if t not in stop][:6]


def classify_color_family(rgb: tuple[int, int, int]) -> str:
    r, g, b = [c / 255.0 for c in rgb]
    h, s, v = colorsys.rgb_to_hsv(r, g, b)
    if v < 0.16 or s < 0.14:
        return "monochrome"
    deg = h * 360.0
    if deg < 18 or deg >= 342:
        return "red"
    if deg < 45:
        return "orange"
    if deg < 72:
        return "yellow"
    if deg < 160:
        return "green"
    if deg < 200:
        return "cyan"
    if deg < 258:
        return "blue"
    if deg < 305:
        return "purple"
    return "pink"


def extract_palette(img: Image.Image, count: int = 4) -> tuple[list[str], str]:
    """Extract representative hex palette and primary color family from a small copy."""
    sample = img.convert("RGB")
    sample.thumbnail((64, 64))
    quantized = sample.quantize(colors=6, method=Image.Quantize.MEDIANCUT)
    palette_data = quantized.getpalette() or []
    color_counts = quantized.getcolors() or []
    color_counts.sort(reverse=True, key=lambda x: x[0])

    hex_colors = []
    dominant_rgb = (24, 28, 36)
    best_vibrant_rgb = None
    best_score = -1.0

    for idx, (pixel_count, color_idx) in enumerate(color_counts):
        base = color_idx * 3
        if base + 2 >= len(palette_data):
            continue
        r, g, b = palette_data[base], palette_data[base + 1], palette_data[base + 2]
        if idx == 0:
            dominant_rgb = (r, g, b)
        _, s, v = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
        score = (pixel_count ** 0.5) * (0.35 + s * 1.3) * (0.3 + v)
        if s >= 0.22 and v >= 0.2 and score > best_score:
            best_score = score
            best_vibrant_rgb = (r, g, b)

        hx = f"#{r:02x}{g:02x}{b:02x}"
        if hx not in hex_colors:
            hex_colors.append(hx)
        if len(hex_colors) >= count:
            break

    if not hex_colors:
        hex_colors = ["#1e2430"]

    family = classify_color_family(best_vibrant_rgb or dominant_rgb)
    return hex_colors, family


def resolution_tier(width: int, height: int, is_gif: bool) -> str:
    if is_gif:
        return "Animated"
    px = max(width, height)
    if width >= 3840 or height >= 2160:
        return "4K+"
    if width >= 2560 or height >= 1440:
        return "2K / QHD"
    if width >= 1920 or height >= 1080:
        return "1080p"
    if px >= 1280:
        return "HD"
    return "Compact"


def orientation_label(width: int, height: int) -> str:
    ratio = width / max(height, 1)
    if ratio >= 2.15:
        return "ultrawide"
    if ratio >= 1.15:
        return "landscape"
    if ratio <= 0.85:
        return "portrait"
    return "square"


def get_image_info_and_thumb(src_path: Path, thumb_name: str, is_gif: bool, rel_url: str):
    """Read image dimensions, generate thumbnail if needed, and extract palette quickly."""
    with Image.open(src_path) as raw_img:
        exif = raw_img.getexif()
        orientation_tag = exif.get(274, 1) if exif else 1
        width, height = raw_img.size
        if orientation_tag in (5, 6, 7, 8):
            width, height = height, width

        if is_gif:
            palette, color_family = extract_palette(raw_img)
            return width, height, palette, color_family, rel_url

        thumb_path = THUMBS_DIR / thumb_name
        if not thumb_path.exists() or thumb_path.stat().st_mtime < src_path.stat().st_mtime:
            img = ImageOps.exif_transpose(raw_img)
            thumb_img = img.convert("RGBA") if img.mode in ("RGBA", "LA", "P") else img.convert("RGB")
            thumb_img.thumbnail((640, 640), Image.Resampling.LANCZOS)
            thumb_img.save(thumb_path, format="WEBP", quality=82, method=4)
            palette, color_family = extract_palette(thumb_img)
        else:
            with Image.open(thumb_path) as t_img:
                palette, color_family = extract_palette(t_img)

        return width, height, palette, color_family, f"thumbs/{quote(thumb_name)}"


def process_repo_images(page_entries: dict) -> list[dict]:
    items = []
    used_thumbs = set()
    all_files = sorted(
        [f for f in os.listdir(IMAGES_DIR) if Path(f).suffix.lower() in SUPPORTED_EXTS],
        key=lambda f: (page_entries[f]["order"] if f in page_entries else 10_000, f.lower()),
    )

    for fname in all_files:
        fpath = IMAGES_DIR / fname
        ext = fpath.suffix.lower()
        is_gif = ext == ".gif"
        size_bytes = fpath.stat().st_size

        try:
            thumb_name = f"{fpath.stem}.webp"
            if thumb_name in used_thumbs:
                thumb_name = f"{fpath.stem}_{ext.lstrip('.')}.webp"
            used_thumbs.add(thumb_name)

            src_url = f"images/{quote(fname)}"
            width, height, palette, color_family, thumb_rel = get_image_info_and_thumb(
                fpath, thumb_name, is_gif, src_url
            )
        except Exception as exc:
            print(f"[WARN] Skipping {fpath}: {exc}")
            continue

        orient = orientation_label(width, height)
        meta = page_entries.get(fname)
        if meta:
            categories = list(meta["categories"])
            tags = list(meta["tags"])
            pages = list(meta["pages"])
        else:
            pages = []
            tags = []
            if is_gif:
                categories = ["Live"]
            elif orient == "portrait" or "mobile" in fname.lower():
                categories = ["Mobile"]
            elif orient == "ultrawide" or "wide" in fname.lower():
                categories = ["UltraWide"]
            elif any(k in fname.lower() for k in ("arch", "linux", "ubuntu", "fedora", "mint", "nix", "void", "zorin", "tux", "windows", "win-11")):
                categories = ["Unix"]
            else:
                categories = ["Desktop"]

        if not tags:
            tags = infer_filename_tags(fname)

        items.append({
            "filename": fname,
            "title": humanize_title(fname),
            "src": src_url,
            "thumb": thumb_rel,
            "rawUrl": f"{GITHUB_RAW_BASE}/{quote(fname)}",
            "collection": "Aesthetic Repo",
            "pack": "Aesthetic Repo",
            "theme": "",
            "categories": categories,
            "primaryCategory": categories[0],
            "pages": pages,
            "tags": tags,
            "width": width,
            "height": height,
            "aspect": round(width / max(height, 1), 3),
            "orientation": orient,
            "tier": resolution_tier(width, height, is_gif),
            "format": ext.lstrip(".").upper(),
            "sizeBytes": size_bytes,
            "palette": palette,
            "colorFamily": color_family,
        })

    return items


def parse_pack3_themes() -> tuple[dict[str, str], set[str]]:
    """Parse theme markdown pages for +++/Wallpapers-pack-3/Wallpapers-main/pages/*.md."""
    theme_map: dict[str, str] = {}
    favorites_set: set[str] = set()
    pages_dir = PLUS_DIR / "Wallpapers-pack-3" / "Wallpapers-main" / "pages"
    if not pages_dir.exists():
        return theme_map, favorites_set

    for md_path in sorted(pages_dir.glob("*.md")):
        stem = md_path.stem.lower()
        if stem == "all":
            continue
        text = md_path.read_text(encoding="utf-8", errors="replace")
        for m in re.finditer(r"\(/images/([^)]+)\)", text):
            fname = m.group(1).strip()
            if stem == "favorites":
                favorites_set.add(fname)
            elif fname not in theme_map:
                theme_map[fname] = stem

    return theme_map, favorites_set


def process_plus_collection() -> list[dict]:
    if not PLUS_DIR.exists():
        return []

    pack3_themes, pack3_favorites = parse_pack3_themes()
    plus_files = sorted(
        [
            p for p in PLUS_DIR.rglob("*")
            if p.is_file() and p.suffix.lower() in SUPPORTED_EXTS
        ],
        key=lambda p: p.relative_to(PLUS_DIR).as_posix().lower(),
    )

    items = []
    for fpath in plus_files:
        rel_from_root = fpath.relative_to(ROOT).as_posix()
        rel_from_plus = fpath.relative_to(PLUS_DIR)
        parts = rel_from_plus.parts
        pack = parts[0] if len(parts) >= 2 else "+++ Collection"
        theme = parts[-2] if len(parts) >= 2 else "general"
        if pack == "Wallpapers-pack-3" and theme == "images":
            theme = pack3_themes.get(fpath.name, "others")
        theme_slug = theme.lower()

        ext = fpath.suffix.lower()
        is_gif = ext == ".gif"
        size_bytes = fpath.stat().st_size

        try:
            digest = hashlib.sha1(rel_from_root.encode("utf-8")).hexdigest()[:12]
            thumb_name = f"plus_{digest}.webp"
            src_url = quote(rel_from_root, safe="/")
            width, height, palette, color_family, thumb_rel = get_image_info_and_thumb(
                fpath, thumb_name, is_gif, src_url
            )
        except Exception as exc:
            print(f"[WARN] Skipping {fpath}: {exc}")
            continue

        orient = orientation_label(width, height)
        categories = ["+++ Collection"]

        if is_gif or theme_slug == "animated":
            categories.append("Live")
        elif theme_slug == "vertical-wallpapers" or orient == "portrait":
            categories.append("Mobile")
        elif orient == "ultrawide":
            categories.append("UltraWide")
        elif theme_slug in UNIX_THEMES:
            categories.append("Unix")
        else:
            categories.append("Desktop")

        tags = [theme_slug]
        for t in infer_filename_tags(fpath.name):
            if t not in tags:
                tags.append(t)

        items.append({
            "filename": fpath.name,
            "title": humanize_title(fpath.name),
            "src": src_url,
            "thumb": thumb_rel,
            "rawUrl": "",
            "collection": "+++ Collection",
            "pack": pack,
            "theme": theme,
            "categories": categories,
            "primaryCategory": categories[1] if len(categories) > 1 else categories[0],
            "pages": [],
            "tags": tags,
            "width": width,
            "height": height,
            "aspect": round(width / max(height, 1), 3),
            "orientation": orient,
            "tier": resolution_tier(width, height, is_gif),
            "format": ext.lstrip(".").upper(),
            "sizeBytes": size_bytes,
            "palette": palette,
            "colorFamily": color_family,
        })

    return items


def main():
    THUMBS_DIR.mkdir(parents=True, exist_ok=True)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    extract_plus_zips()
    page_entries = parse_pages()
    items = process_repo_images(page_entries) + process_plus_collection()

    for idx, item in enumerate(items, start=1):
        item["id"] = idx

    catalog = {
        "title": "Aesthetic Wallpapers",
        "repo": "https://github.com/D3Ext/aesthetic-wallpapers",
        "count": len(items),
        "wallpapers": items,
    }

    json_path = DATA_DIR / "wallpapers.json"
    json_path.write_text(json.dumps(catalog, indent=2), encoding="utf-8")

    js_path = DATA_DIR / "wallpapers.js"
    js_path.write_text(
        "window.__WALLPAPER_CATALOG__ = " + json.dumps(catalog) + ";\n",
        encoding="utf-8",
    )

    print(f"Built catalog with {len(items)} wallpapers -> {json_path}")


if __name__ == "__main__":
    main()
