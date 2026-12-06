import json
from typing import Dict, Set

from fastapi import WebSocket


class RealtimeHub:
    def __init__(self) -> None:
        self._subs: Dict[str, Set[WebSocket]] = {}

    async def connect(self, account_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self._subs.setdefault(account_id, set()).add(websocket)

    def disconnect(self, account_id: str, websocket: WebSocket) -> None:
        if account_id in self._subs:
            self._subs[account_id].discard(websocket)
            if not self._subs[account_id]:
                self._subs.pop(account_id, None)

    async def broadcast(self, account_id: str, message: dict) -> None:
        if account_id not in self._subs:
            return
        payload = json.dumps(message, ensure_ascii=False)
        to_remove = []
        for ws in list(self._subs[account_id]):
            try:
                await ws.send_text(payload)
            except Exception:
                to_remove.append(ws)
        for ws in to_remove:
            self._subs[account_id].discard(ws)


hub = RealtimeHub()
