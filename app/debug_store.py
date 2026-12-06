from collections import deque
from datetime import datetime
from typing import Any, Deque, Dict, List

from .config import DATA_DIR


_MAX_ITEMS = 50
LOG_DIR = DATA_DIR / "logs"
LOG_DIR.mkdir(parents=True, exist_ok=True)
OPENROUTER_LOG = LOG_DIR / "openrouter.jsonl"


class DebugStore:
    def __init__(self) -> None:
        self._items: Deque[Dict[str, Any]] = deque(maxlen=_MAX_ITEMS)

    def add_openrouter_exchange(self, payload: Dict[str, Any], response_text: str, meta: Dict[str, Any]) -> None:
        entry = {
            "id": len(self._items) + 1,
            "ts": datetime.utcnow().isoformat() + "Z",
            "payload": payload,
            "response_text": response_text,
            **meta,
        }
        self._items.append(entry)
        try:
            import json

            with OPENROUTER_LOG.open("a", encoding="utf-8") as handle:
                handle.write(json.dumps(entry, ensure_ascii=False) + "\n")
        except Exception:
            pass

    def list_openrouter(self) -> List[Dict[str, Any]]:
        if self._items:
            return list(self._items)[::-1]
        if not OPENROUTER_LOG.exists():
            return []
        recent: Deque[Dict[str, Any]] = deque(maxlen=_MAX_ITEMS)
        try:
            import json

            with OPENROUTER_LOG.open("r", encoding="utf-8") as handle:
                for line in handle:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        recent.append(json.loads(line))
                    except json.JSONDecodeError:
                        continue
        except Exception:
            return []
        self._items.extend(recent)
        return list(self._items)[::-1]


store = DebugStore()
