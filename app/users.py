import json
from datetime import datetime
from typing import Any, Dict, List
from uuid import uuid4

from .config import USERS_FILE


def _now_iso() -> str:
    return datetime.utcnow().isoformat() + "Z"


class UserStore:
    def __init__(self) -> None:
        self._cache: Dict[str, Any] = {}
        self._loaded = False

    def _load(self) -> None:
        if self._loaded:
            return
        if USERS_FILE.exists():
            try:
                self._cache = json.loads(USERS_FILE.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                self._cache = {}
        if "users" not in self._cache:
            self._cache["users"] = []
        self._loaded = True

    def _save(self) -> None:
        USERS_FILE.write_text(json.dumps(self._cache, ensure_ascii=False, indent=2), encoding="utf-8")

    def list_users(self) -> List[Dict[str, Any]]:
        self._load()
        return list(self._cache["users"])

    def get_user(self, user_id: str) -> Dict[str, Any] | None:
        self._load()
        for user in self._cache["users"]:
            if str(user.get("id")) == str(user_id):
                return user
        return None

    def get_user_by_provider(self, provider: str, provider_id: str) -> Dict[str, Any] | None:
        self._load()
        for user in self._cache["users"]:
            if user.get("provider") == provider and str(user.get("provider_id")) == str(provider_id):
                return user
        return None

    def upsert_oauth_user(
        self,
        provider: str,
        provider_id: str,
        email: str,
        name: str,
        avatar: str,
    ) -> Dict[str, Any]:
        self._load()
        for idx, user in enumerate(self._cache["users"]):
            if user.get("provider") == provider and str(user.get("provider_id")) == str(provider_id):
                user.update(
                    {
                        "email": email,
                        "name": name,
                        "avatar": avatar,
                        "updated_at": _now_iso(),
                        "last_login_at": _now_iso(),
                    }
                )
                self._cache["users"][idx] = user
                self._save()
                return user
        user = {
            "id": str(uuid4()),
            "provider": provider,
            "provider_id": str(provider_id),
            "email": email,
            "name": name,
            "avatar": avatar,
            "created_at": _now_iso(),
            "updated_at": _now_iso(),
            "last_login_at": _now_iso(),
        }
        self._cache["users"].append(user)
        self._save()
        return user


store = UserStore()
