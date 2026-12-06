from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Dict, List
from uuid import uuid4

from .config import MODELS_FILE


def _now_iso() -> str:
    return datetime.utcnow().isoformat() + "Z"


def _load() -> Dict[str, Any]:
    if MODELS_FILE.exists():
        try:
            data = json.loads(MODELS_FILE.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            data = {}
    else:
        data = {}
    if "models" not in data:
        data["models"] = []
    return data


def _save(data: Dict[str, Any]) -> None:
    MODELS_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def list_models() -> List[Dict[str, Any]]:
    data = _load()
    return list(data["models"])


def get_model(model_id: str) -> Dict[str, Any] | None:
    data = _load()
    for model in data["models"]:
        if str(model.get("id")) == str(model_id):
            return model
    return None


def create_model(payload: Dict[str, Any]) -> Dict[str, Any]:
    data = _load()
    model = {
        "id": payload.get("id") or str(uuid4()),
        "name": payload.get("name", "").strip(),
        "handle": payload.get("handle", "").strip(),
        "bio": payload.get("bio", "").strip(),
        "voice": payload.get("voice", "").strip(),
        "audience": payload.get("audience", "").strip(),
        "themes": payload.get("themes", "").strip(),
        "taboos": payload.get("taboos", "").strip(),
        "style_notes": payload.get("style_notes", "").strip(),
        "prompt_model": payload.get("prompt_model", "").strip(),
        "sections": payload.get("sections", {}) or {},
        "saved_prompts": payload.get("saved_prompts", []) or [],
        "content_plan": payload.get("content_plan", []) or [],
        "traffic_settings": payload.get("traffic_settings", {}) or {},
        "threads_presets": payload.get("threads_presets", []) or [],
        "sales_settings": payload.get("sales_settings", {}) or {},
        "saved_outfits": payload.get("saved_outfits", []) or [],
        "saved_locations": payload.get("saved_locations", []) or [],
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
    }
    data["models"].append(model)
    _save(data)
    return model


def update_model(model_id: str, payload: Dict[str, Any]) -> Dict[str, Any] | None:
    data = _load()
    for idx, model in enumerate(data["models"]):
        if str(model.get("id")) == str(model_id):
            model.update(
                {
                    "name": payload.get("name", "").strip(),
                    "handle": payload.get("handle", "").strip(),
                    "bio": payload.get("bio", "").strip(),
                    "voice": payload.get("voice", "").strip(),
                    "audience": payload.get("audience", "").strip(),
                    "themes": payload.get("themes", "").strip(),
                    "taboos": payload.get("taboos", "").strip(),
                    "style_notes": payload.get("style_notes", "").strip(),
                    "prompt_model": payload.get("prompt_model", "").strip(),
                    "sections": payload.get("sections", {}) or {},
                    "saved_prompts": payload.get("saved_prompts", model.get("saved_prompts", [])) or [],
                    "content_plan": payload.get("content_plan", model.get("content_plan", [])) or [],
                    "traffic_settings": payload.get("traffic_settings", model.get("traffic_settings", {})) or {},
                    "threads_presets": payload.get("threads_presets", model.get("threads_presets", [])) or [],
                    "sales_settings": payload.get("sales_settings", model.get("sales_settings", {})) or {},
                    "saved_outfits": payload.get("saved_outfits", model.get("saved_outfits", [])) or [],
                    "saved_locations": payload.get("saved_locations", model.get("saved_locations", [])) or [],
                    "updated_at": _now_iso(),
                }
            )
            data["models"][idx] = model
            _save(data)
            return model
    return None


def delete_model(model_id: str) -> bool:
    data = _load()
    before = len(data["models"])
    data["models"] = [m for m in data["models"] if str(m.get("id")) != str(model_id)]
    if len(data["models"]) == before:
        return False
    _save(data)
    return True


def append_prompts(model_id: str, prompts: List[Dict[str, Any]]) -> Dict[str, Any] | None:
    data = _load()
    for idx, model in enumerate(data["models"]):
        if str(model.get("id")) == str(model_id):
            existing = model.get("saved_prompts", [])
            model["saved_prompts"] = existing + prompts
            model["updated_at"] = _now_iso()
            data["models"][idx] = model
            _save(data)
            return model
    return None


def remove_prompt(model_id: str, prompt_id: str) -> Dict[str, Any] | None:
    data = _load()
    for idx, model in enumerate(data["models"]):
        if str(model.get("id")) == str(model_id):
            prompts = model.get("saved_prompts", [])
            model["saved_prompts"] = [p for p in prompts if str(p.get("id")) != str(prompt_id)]
            model["updated_at"] = _now_iso()
            data["models"][idx] = model
            _save(data)
            return model
    return None


def append_content_plan(model_id: str, days: List[Dict[str, Any]]) -> Dict[str, Any] | None:
    data = _load()
    for idx, model in enumerate(data["models"]):
        if str(model.get("id")) == str(model_id):
            existing = model.get("content_plan", [])
            model["content_plan"] = existing + days
            model["updated_at"] = _now_iso()
            data["models"][idx] = model
            _save(data)
            return model
    return None


def replace_content_plan(model_id: str, days: List[Dict[str, Any]]) -> Dict[str, Any] | None:
    data = _load()
    for idx, model in enumerate(data["models"]):
        if str(model.get("id")) == str(model_id):
            model["content_plan"] = days
            model["updated_at"] = _now_iso()
            data["models"][idx] = model
            _save(data)
            return model
    return None
