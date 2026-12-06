import json
from datetime import datetime
from typing import Any, Dict, List

from .config import ACCOUNTS_FILE


def _now_iso() -> str:
    return datetime.utcnow().isoformat() + "Z"


class AccountStore:
    def __init__(self) -> None:
        self._cache: Dict[str, Any] = {}
        self._loaded = False

    def _load(self) -> None:
        if self._loaded:
            return
        if ACCOUNTS_FILE.exists():
            try:
                self._cache = json.loads(ACCOUNTS_FILE.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                self._cache = {}
        if "accounts" not in self._cache:
            self._cache["accounts"] = []
        self._loaded = True

    def _save(self) -> None:
        ACCOUNTS_FILE.write_text(json.dumps(self._cache, ensure_ascii=False, indent=2), encoding="utf-8")

    def list_accounts(self) -> List[Dict[str, Any]]:
        self._load()
        return list(self._cache["accounts"])

    def upsert_account(self, account: Dict[str, Any]) -> None:
        self._load()
        accounts = self._cache["accounts"]
        for idx, existing in enumerate(accounts):
            if str(existing.get("id")) == str(account.get("id")):
                accounts[idx] = account
                self._save()
                return
        accounts.append(account)
        self._save()

    def get_account(self, account_id: str) -> Dict[str, Any] | None:
        self._load()
        for account in self._cache["accounts"]:
            if str(account.get("id")) == str(account_id):
                return account
        return None

    def update_ai_settings(self, account_id: str, settings: Dict[str, Any]) -> Dict[str, Any] | None:
        self._load()
        for idx, account in enumerate(self._cache["accounts"]):
            if str(account.get("id")) == str(account_id):
                account["ai_settings"] = settings
                account["updated_at"] = _now_iso()
                self._cache["accounts"][idx] = account
                self._save()
                return account
        return None

    def ensure_defaults(self, account: Dict[str, Any]) -> Dict[str, Any]:
        default_ai = {
            "system_prompt": "",
            "tone": "нейтральный",
            "style_notes": "",
            "history_limit": 20,
            "variants": 4,
            "model": "",
            "selector_model": "",
            "temperature": 0.7,
            "include_images": True,
            "max_images": 3,
            "persona_timezone": "",
            "persona_location": "",
            "viewer_timezone": "Europe/Moscow",
            "use_time_context": True,
        }
        if "ai_settings" not in account or not isinstance(account["ai_settings"], dict):
            account["ai_settings"] = {**default_ai}
        else:
            for key, value in default_ai.items():
                account["ai_settings"].setdefault(key, value)
        if "created_at" not in account:
            account["created_at"] = _now_iso()
        if "updated_at" not in account:
            account["updated_at"] = _now_iso()
        if "ui_state" not in account or not isinstance(account["ui_state"], dict):
            account["ui_state"] = {}
        if "chat_settings" not in account or not isinstance(account["chat_settings"], dict):
            account["chat_settings"] = {}
        return account

    def update_ui_state(self, account_id: str, ui_state: Dict[str, Any]) -> Dict[str, Any] | None:
        self._load()
        for idx, account in enumerate(self._cache["accounts"]):
            if str(account.get("id")) == str(account_id):
                account["ui_state"] = ui_state
                account["updated_at"] = _now_iso()
                self._cache["accounts"][idx] = account
                self._save()
                return account
        return None

    def update_chat_settings(self, account_id: str, chat_id: str, settings: Dict[str, Any]) -> Dict[str, Any] | None:
        self._load()
        for idx, account in enumerate(self._cache["accounts"]):
            if str(account.get("id")) == str(account_id):
                chat_settings = account.get("chat_settings")
                if not isinstance(chat_settings, dict):
                    chat_settings = {}
                chat_settings[str(chat_id)] = settings
                account["chat_settings"] = chat_settings
                account["updated_at"] = _now_iso()
                self._cache["accounts"][idx] = account
                self._save()
                return account
        return None

    def delete_account(self, account_id: str) -> bool:
        self._load()
        accounts = self._cache["accounts"]
        before = len(accounts)
        accounts = [acc for acc in accounts if str(acc.get("id")) != str(account_id)]
        if len(accounts) == before:
            return False
        self._cache["accounts"] = accounts
        self._save()
        return True


store = AccountStore()
