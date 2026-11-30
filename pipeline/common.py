"""Shared utilities for immutable raw capture, provenance hashing, and normalization."""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import tldextract

ROOT_DIR = Path(__file__).resolve().parent.parent
CONFIG_DIR = ROOT_DIR / "config"
DATA_DIR = ROOT_DIR / "data"
RAW_DIR = DATA_DIR / "raw"
DB_DIR = DATA_DIR / "db"
AUDITS_DIR = DATA_DIR / "audits"
WEB_DATA_DIR = ROOT_DIR / "web" / "data"

for _d in (RAW_DIR, DB_DIR, AUDITS_DIR, WEB_DATA_DIR):
    _d.mkdir(parents=True, exist_ok=True)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_text(text: str) -> str:
    return sha256_bytes(text.encode("utf-8"))


def save_raw_artifact(
    subdir: str,
    filename: str,
    content: bytes | str | dict[str, Any] | list[Any],
    source_url: str,
    extra_meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Save raw payload immutably alongside a provenance sidecar with SHA-256 and UTC timestamp."""
    out_dir = RAW_DIR / subdir
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / filename

    if isinstance(content, (dict, list)):
        raw_bytes = json.dumps(content, ensure_ascii=False, indent=2).encode("utf-8")
    elif isinstance(content, str):
        raw_bytes = content.encode("utf-8")
    else:
        raw_bytes = content

    digest = sha256_bytes(raw_bytes)
    fetched_at = utc_now_iso()
    out_path.write_bytes(raw_bytes)

    meta = {
        "file": str(out_path.relative_to(ROOT_DIR)),
        "source_url": source_url,
        "fetched_at": fetched_at,
        "sha256": digest,
        "bytes": len(raw_bytes),
    }
    if extra_meta:
        meta.update(extra_meta)

    meta_path = out_dir / f"{filename}.meta.json"
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return meta


def normalize_url(url: str | None) -> str | None:
    if not url:
        return None
    u = url.strip()
    if not u or u.lower().startswith(("javascript:", "mailto:", "tel:", "#")):
        return None
    if not re.match(r"^https?://", u, re.I):
        if "." in u and " " not in u:
            u = "https://" + u
        else:
            return None
    return u


def extract_root_domain(url: str | None) -> str | None:
    u = normalize_url(url)
    if not u:
        return None
    try:
        parsed = urlparse(u)
        host = (parsed.hostname or "").lower().strip(".")
        if not host or "." not in host:
            return None
        ext = tldextract.extract(host)
        if ext.domain and ext.suffix:
            return f"{ext.domain}.{ext.suffix}".lower()
        return host
    except Exception:
        return None


_LEGAL_SUFFIXES = re.compile(
    r"\b(inc\.?|incorporated|llc\.?|l\.l\.c\.?|ltd\.?|limited|corp\.?|corporation|"
    r"co\.?|company|lp|l\.p\.?|llp|pllc|gmbh|plc|technologies|technology|solutions|"
    r"systems|software|services|group|holdings|healthcare|health\s*care|medical|labs?)\b",
    re.I,
)


def normalize_name(name: str | None) -> str:
    if not name:
        return ""
    s = name.lower().strip()
    s = re.sub(r"[®™©]", "", s)
    s = re.sub(r"\([^)]*\)", " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def normalize_vendor_core(name: str | None) -> str:
    s = normalize_name(name)
    s = _LEGAL_SUFFIXES.sub(" ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s or normalize_name(name)


def clean_text(text: str | None) -> str:
    if not text:
        return ""
    return re.sub(r"\s+", " ", str(text)).strip()
