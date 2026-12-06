import json
from typing import Any, Dict

from .config import DATA_DIR

SETTINGS_FILE = DATA_DIR / "openrouter.json"

DEFAULT_SETTINGS: Dict[str, Any] = {
    "api_key": "",
    "base_url": "https://openrouter.ai/api/v1",
    "app_url": "",
    "app_name": "TgChatAutoAnswerer",
    "default_model": "",
    "image_model": "",
}


def load_settings() -> Dict[str, Any]:
    if SETTINGS_FILE.exists():
        try:
            data = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            data = {}
    else:
        data = {}
    merged = {**DEFAULT_SETTINGS, **data}
    return merged


def save_settings(settings: Dict[str, Any]) -> Dict[str, Any]:
    merged = {**DEFAULT_SETTINGS, **settings}
    SETTINGS_FILE.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf-8")
    return merged
