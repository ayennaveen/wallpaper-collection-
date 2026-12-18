#!/usr/bin/env python3
"""
Sync wallpapers, thumbnails, web files, and optional .zip archives to a Backblaze B2 bucket.

Reads credentials from environment variables (or a local .env file):
  B2_KEY_ID          - Backblaze B2 applicationKeyId
  B2_APPLICATION_KEY - Backblaze B2 applicationKey
  B2_BUCKET_NAME     - Target bucket name (default: wallpaper-collection)
"""

import argparse
import base64
import hashlib
import json
import mimetypes
import os
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent

LARGE_FILE_THRESHOLD = 100 * 1024 * 1024  # 100 MB
PART_SIZE = 50 * 1024 * 1024              # 50 MB parts for large files

SYNC_TARGETS = [
    "index.html",
    "styles.css",
    "app.js",
    "upscaler.js",
    "favicon.ico",
    "assets",
    "data",
    "thumbs",
    "images",
    "+++/Wallpapers-main",
    "+++/Wallpapers-master",
    "+++/Wallpapers-pack-3",
    "+++/mylinuxforwork-wallpaper",
]

EXTRA_MIMES = {
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".json": "application/json",
    ".js": "application/javascript",
    ".css": "text/css",
    ".html": "text/html",
    ".zip": "application/zip",
    ".md": "text/markdown",
}


def load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def b2_json_post(url: str, token: str, payload: dict, timeout: int = 30) -> dict:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": token, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def authorize(key_id: str, app_key: str) -> dict:
    auth = base64.b64encode(f"{key_id}:{app_key}".encode("utf-8")).decode("ascii")
    req = urllib.request.Request(
        "https://api.backblazeb2.com/b2api/v2/b2_authorize_account",
        headers={"Authorization": f"Basic {auth}"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def find_bucket(api_url: str, token: str, account_id: str, bucket_name: str) -> dict:
    res = b2_json_post(
        f"{api_url}/b2api/v2/b2_list_buckets",
        token,
        {"accountId": account_id, "bucketName": bucket_name},
    )
    for b in res.get("buckets", []):
        if b["bucketName"] == bucket_name:
            return b
    raise RuntimeError(f"Bucket '{bucket_name}' not found in Backblaze B2 account.")


def list_existing_files(api_url: str, token: str, bucket_id: str) -> dict[str, int]:
    existing: dict[str, int] = {}
    start_file_name = None
    while True:
        payload = {"bucketId": bucket_id, "maxFileCount": 10000}
        if start_file_name:
            payload["startFileName"] = start_file_name
        res = b2_json_post(f"{api_url}/b2api/v2/b2_list_file_names", token, payload, timeout=45)
        for f in res.get("files", []):
            existing[f["fileName"]] = f.get("contentLength", -1)
        start_file_name = res.get("nextFileName")
        if not start_file_name:
            break
    return existing


def guess_mime(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in EXTRA_MIMES:
        return EXTRA_MIMES[ext]
    mt, _ = mimetypes.guess_type(str(path))
    return mt or "b2/x-auto"


def collect_files(include_zips: bool) -> list[tuple[Path, str]]:
    files: list[tuple[Path, str]] = []
    for target in SYNC_TARGETS:
        p = ROOT / target
        if not p.exists():
            continue
        if p.is_file():
            files.append((p, p.relative_to(ROOT).as_posix()))
        else:
            for sub in sorted(p.rglob("*")):
                if sub.is_file() and sub.name not in {".DS_Store", "Thumbs.db"}:
                    files.append((sub, sub.relative_to(ROOT).as_posix()))

    if include_zips:
        plus_dir = ROOT / "+++"
        if plus_dir.exists():
            for zp in sorted(plus_dir.glob("*.zip")):
                files.append((zp, zp.relative_to(ROOT).as_posix()))

    return files


class Uploader:
    def __init__(self, api_url: str, token: str, bucket_id: str):
        self.api_url = api_url
        self.token = token
        self.bucket_id = bucket_id
        self._tls = threading.local()

    def _get_upload_target(self, refresh: bool = False) -> tuple[str, str]:
        if refresh or not hasattr(self._tls, "target"):
            res = b2_json_post(
                f"{self.api_url}/b2api/v2/b2_get_upload_url",
                self.token,
                {"bucketId": self.bucket_id},
            )
            self._tls.target = (res["uploadUrl"], res["authorizationToken"])
        return self._tls.target

    def upload_small(self, local_path: Path, remote_name: str) -> int:
        data = local_path.read_bytes()
        sha1 = hashlib.sha1(data).hexdigest()
        mime = guess_mime(local_path)
        encoded_name = quote(remote_name, safe="/")

        for attempt in range(5):
            upload_url, upload_token = self._get_upload_target(refresh=(attempt > 0))
            req = urllib.request.Request(
                upload_url,
                data=data,
                headers={
                    "Authorization": upload_token,
                    "X-Bz-File-Name": encoded_name,
                    "Content-Type": mime,
                    "Content-Length": str(len(data)),
                    "X-Bz-Content-Sha1": sha1,
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=120) as resp:
                    resp.read()
                return len(data)
            except urllib.error.HTTPError as e:
                body = e.read().decode("utf-8", errors="replace")
                if e.code in (401, 408, 429, 500, 503) and attempt < 4:
                    time.sleep(min(2 ** attempt, 10))
                    continue
                raise RuntimeError(f"HTTP {e.code} uploading {remote_name}: {body}") from e
            except Exception as e:
                if attempt < 4:
                    time.sleep(min(2 ** attempt, 10))
                    continue
                raise RuntimeError(f"Failed uploading {remote_name}: {e}") from e
        return 0

    def _find_unfinished_large(self, remote_name: str) -> tuple[str, dict[int, tuple[int, str]]] | None:
        res = b2_json_post(
            f"{self.api_url}/b2api/v2/b2_list_unfinished_large_files",
            self.token,
            {"bucketId": self.bucket_id},
        )
        for uf in res.get("files", []):
            if uf["fileName"] == remote_name:
                file_id = uf["fileId"]
                parts: dict[int, tuple[int, str]] = {}
                start_part = 1
                while True:
                    pres = b2_json_post(
                        f"{self.api_url}/b2api/v2/b2_list_parts",
                        self.token,
                        {"fileId": file_id, "startPartNumber": start_part, "maxPartCount": 1000},
                    )
                    for p in pres.get("parts", []):
                        parts[p["partNumber"]] = (p["contentLength"], p["contentSha1"])
                    next_part = pres.get("nextPartNumber")
                    if not next_part:
                        break
                    start_part = next_part
                return file_id, parts
        return None

    def upload_large(self, local_path: Path, remote_name: str) -> int:
        file_size = local_path.stat().st_size
        mime = guess_mime(local_path)

        resumed = self._find_unfinished_large(remote_name)
        if resumed:
            file_id, existing_parts = resumed
            print(f"  [large] Resuming {remote_name} ({len(existing_parts)} parts already uploaded)")
        else:
            started = b2_json_post(
                f"{self.api_url}/b2api/v2/b2_start_large_file",
                self.token,
                {
                    "bucketId": self.bucket_id,
                    "fileName": remote_name,
                    "contentType": mime,
                },
            )
            file_id = started["fileId"]
            existing_parts = {}

        part_sha1s: list[str] = []

        with open(local_path, "rb") as f:
            part_num = 1
            while True:
                chunk = f.read(PART_SIZE)
                if not chunk:
                    break
                sha1 = hashlib.sha1(chunk).hexdigest()
                part_sha1s.append(sha1)

                prev = existing_parts.get(part_num)
                if prev and prev[0] == len(chunk) and prev[1] == sha1:
                    print(f"  [large] {remote_name}: skipped verified part {part_num}")
                    part_num += 1
                    continue

                for attempt in range(5):
                    part_target = b2_json_post(
                        f"{self.api_url}/b2api/v2/b2_get_upload_part_url",
                        self.token,
                        {"fileId": file_id},
                    )
                    req = urllib.request.Request(
                        part_target["uploadUrl"],
                        data=chunk,
                        headers={
                            "Authorization": part_target["authorizationToken"],
                            "X-Bz-Part-Number": str(part_num),
                            "Content-Length": str(len(chunk)),
                            "X-Bz-Content-Sha1": sha1,
                        },
                        method="POST",
                    )
                    try:
                        with urllib.request.urlopen(req, timeout=300) as resp:
                            resp.read()
                        break
                    except Exception as exc:
                        if attempt < 4:
                            time.sleep(min(2 ** attempt, 10))
                            continue
                        raise RuntimeError(f"Part {part_num} failed for {remote_name}: {exc}") from exc

                print(f"  [large] {remote_name}: uploaded part {part_num} ({len(chunk)/1024/1024:.1f} MB)")
                part_num += 1

        b2_json_post(
            f"{self.api_url}/b2api/v2/b2_finish_large_file",
            self.token,
            {"fileId": file_id, "partSha1Array": part_sha1s},
        )
        return file_size


def main() -> None:
    load_dotenv(ROOT / ".env")

    parser = argparse.ArgumentParser(description="Sync wallpaper gallery assets to Backblaze B2")
    parser.add_argument("--bucket", default=os.environ.get("B2_BUCKET_NAME", "wallpaper-collection"))
    parser.add_argument("--workers", type=int, default=12)
    parser.add_argument("--include-zips", action="store_true", help="Also upload +++/*.zip archives")
    parser.add_argument("--make-public", action="store_true", help="Attempt to switch bucket to allPublic")
    args = parser.parse_args()

    key_id = os.environ.get("B2_KEY_ID", "").strip()
    app_key = os.environ.get("B2_APPLICATION_KEY", "").strip()
    if not key_id or not app_key:
        raise SystemExit("Missing B2_KEY_ID or B2_APPLICATION_KEY environment variables.")

    auth = authorize(key_id, app_key)
    api_url = auth["apiUrl"]
    account_id = auth["accountId"]
    token = auth["authorizationToken"]
    download_url = auth["downloadUrl"]

    bucket = find_bucket(api_url, token, account_id, args.bucket)
    bucket_id = bucket["bucketId"]
    print(f"Connected to B2 bucket '{args.bucket}' (type={bucket['bucketType']})")
    print(f"Public base URL: {download_url}/file/{args.bucket}")

    if args.make_public and bucket["bucketType"] != "allPublic":
        try:
            updated = b2_json_post(
                f"{api_url}/b2api/v2/b2_update_bucket",
                token,
                {"accountId": account_id, "bucketId": bucket_id, "bucketType": "allPublic"},
            )
            print(f"Updated bucket type to {updated['bucketType']}")
        except urllib.error.HTTPError as e:
            print(f"[WARN] Could not switch bucket to allPublic (HTTP {e.code}): {e.read().decode()}")

    existing = list_existing_files(api_url, token, bucket_id)
    print(f"Existing files already in bucket: {len(existing)}")

    all_files = collect_files(include_zips=args.include_zips)
    pending: list[tuple[Path, str]] = []
    skipped = 0
    for local_path, remote_name in all_files:
        sz = local_path.stat().st_size
        if existing.get(remote_name) == sz:
            skipped += 1
        else:
            pending.append((local_path, remote_name))

    print(f"Total local files: {len(all_files)} | Skipping unchanged: {skipped} | To upload: {len(pending)}")
    if not pending:
        print("Everything is already synced to Backblaze B2.")
        return

    uploader = Uploader(api_url, token, bucket_id)
    small_files = [(lp, rn) for lp, rn in pending if lp.stat().st_size <= LARGE_FILE_THRESHOLD]
    large_files = [(lp, rn) for lp, rn in pending if lp.stat().st_size > LARGE_FILE_THRESHOLD]

    uploaded_count = 0
    uploaded_bytes = 0
    errors: list[str] = []
    start = time.time()

    if small_files:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futures = {
                pool.submit(uploader.upload_small, lp, rn): rn
                for lp, rn in small_files
            }
            for fut in as_completed(futures):
                rn = futures[fut]
                try:
                    nbytes = fut.result()
                    uploaded_count += 1
                    uploaded_bytes += nbytes
                    if uploaded_count % 100 == 0 or uploaded_count == len(small_files):
                        elapsed = max(time.time() - start, 0.1)
                        mb = uploaded_bytes / 1024 / 1024
                        print(f"[{uploaded_count}/{len(small_files)}] Uploaded {mb:.1f} MB ({mb/elapsed:.1f} MB/s)")
                except Exception as exc:
                    errors.append(f"{rn}: {exc}")
                    print(f"[ERROR] {rn}: {exc}")

    for lp, rn in large_files:
        try:
            print(f"Uploading large file: {rn} ({lp.stat().st_size/1024/1024:.1f} MB)...")
            nbytes = uploader.upload_large(lp, rn)
            uploaded_count += 1
            uploaded_bytes += nbytes
        except Exception as exc:
            errors.append(f"{rn}: {exc}")
            print(f"[ERROR] {rn}: {exc}")

    elapsed = max(time.time() - start, 0.1)
    print(f"Sync finished in {elapsed:.1f}s: uploaded {uploaded_count} files ({uploaded_bytes/1024/1024:.1f} MB), errors={len(errors)}")
    if errors:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
