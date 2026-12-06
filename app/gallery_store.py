from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Dict, List

from .config import DATA_DIR

GALLERY_FILE = DATA_DIR / "gallery.json"
GALLERY_DIR = DATA_DIR / "gallery"
GALLERY_DIR.mkdir(parents=True, exist_ok=True)


def _now_iso() -> str:
    return datetime.utcnow().isoformat() + "Z"


def _load() -> Dict[str, Any]:
    if GALLERY_FILE.exists():
        try:
            data = json.loads(GALLERY_FILE.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            data = {}
    else:
        data = {}
    if "items" not in data:
        data["items"] = []
    return data


def _save(data: Dict[str, Any]) -> None:
    GALLERY_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def list_items() -> List[Dict[str, Any]]:
    data = _load()
    return list(data["items"])


def add_item(item: Dict[str, Any]) -> Dict[str, Any]:
    data = _load()
    item.setdefault("created_at", _now_iso())
    data["items"].insert(0, item)
    _save(data)
    return item


def replace_items(items: List[Dict[str, Any]]) -> None:
    data = _load()
    data["items"] = items
    _save(data)
