from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy import select

from .config import ACCOUNTS_FILE
from .crypto import decrypt_value, encrypt_value
from .db import SessionLocal
from .db_models import TelegramAccount, User


def _now() -> datetime:
    return datetime.utcnow()


def _now_iso() -> str:
    return _now().isoformat() + "Z"


def _dt_to_iso(value: datetime | None) -> str:
    if not value:
        return _now_iso()
    return value.isoformat() + "Z"


class UserStoreDB:
    def list_users(self) -> List[Dict[str, Any]]:
        with SessionLocal() as session:
            rows = session.scalars(select(User)).all()
            return [self._to_dict(row) for row in rows]

    def get_user(self, user_id: str) -> Dict[str, Any] | None:
        with SessionLocal() as session:
            row = session.get(User, user_id)
            return self._to_dict(row) if row else None

    def get_user_by_provider(self, provider: str, provider_id: str) -> Dict[str, Any] | None:
        with SessionLocal() as session:
            row = session.scalar(
                select(User).where(User.provider == provider, User.provider_id == str(provider_id))
            )
            return self._to_dict(row) if row else None

    def upsert_oauth_user(
        self,
        provider: str,
        provider_id: str,
        email: str,
        name: str,
        avatar: str,
    ) -> Dict[str, Any]:
        with SessionLocal() as session:
            row = session.scalar(
                select(User).where(User.provider == provider, User.provider_id == str(provider_id))
            )
            if row:
                row.email = email
                row.name = name
                row.avatar = avatar
                row.updated_at = _now()
                row.last_login_at = _now()
                session.add(row)
                session.commit()
                return self._to_dict(row)

            user = User(
                id=_uuid(),
                provider=provider,
                provider_id=str(provider_id),
                email=email,
                name=name,
                avatar=avatar,
                settings={},
                created_at=_now(),
                updated_at=_now(),
                last_login_at=_now(),
            )
            session.add(user)
            session.commit()
            return self._to_dict(user)

    def ensure_local_user(self) -> Dict[str, Any]:
        with SessionLocal() as session:
            row = session.get(User, "local")
            if row:
                return self._to_dict(row)
            user = User(
                id="local",
                provider="local",
                provider_id="local",
                email="",
                name="Local",
                avatar="",
                settings={},
                created_at=_now(),
                updated_at=_now(),
                last_login_at=_now(),
            )
            session.add(user)
            session.commit()
            return self._to_dict(user)

    def _to_dict(self, row: User) -> Dict[str, Any]:
        return {
            "id": row.id,
            "provider": row.provider,
            "provider_id": row.provider_id,
            "email": row.email,
            "name": row.name,
            "avatar": row.avatar,
            "created_at": _dt_to_iso(row.created_at),
            "updated_at": _dt_to_iso(row.updated_at),
            "last_login_at": _dt_to_iso(row.last_login_at),
        }


class AccountStoreDB:
    def __init__(self) -> None:
        self._migrated_for: set[str] = set()

    def list_accounts(self, user_id: str) -> List[Dict[str, Any]]:
        self._maybe_migrate(user_id)
        with SessionLocal() as session:
            rows = session.scalars(
                select(TelegramAccount).where(TelegramAccount.user_id == user_id)
            ).all()
            return [self._to_dict(row, include_secrets=True) for row in rows]

    def upsert_account(self, user_id: str, account: Dict[str, Any]) -> Dict[str, Any]:
        account_id = str(account.get("id") or "").strip()
        if not account_id:
            raise ValueError("account id is required")
        with SessionLocal() as session:
            row = session.get(TelegramAccount, account_id)
            if row and row.user_id != user_id:
                raise ValueError("account belongs to another user")
            if not row:
                row = TelegramAccount(
                    id=account_id,
                    user_id=user_id,
                    created_at=_now(),
                )
            row.name = str(account.get("name") or "")
            row.phone = str(account.get("phone") or "")
            row.username = str(account.get("username") or "")
            row.api_id = account.get("api_id") or row.api_id
            api_hash = str(account.get("api_hash") or "")
            session_string = str(account.get("session_string") or "")
            if api_hash:
                row.api_hash_enc = encrypt_value(api_hash)
            if session_string:
                row.session_string_enc = encrypt_value(session_string)
            row.ai_settings = account.get("ai_settings") or row.ai_settings or {}
            row.ui_state = account.get("ui_state") or row.ui_state or {}
            row.chat_settings = account.get("chat_settings") or row.chat_settings or {}
            row.updated_at = _now()
            session.add(row)
            session.commit()
            return self._to_dict(row, include_secrets=True)

    def get_account(self, user_id: str, account_id: str) -> Dict[str, Any] | None:
        self._maybe_migrate(user_id)
        with SessionLocal() as session:
            row = session.get(TelegramAccount, str(account_id))
            if not row or row.user_id != user_id:
                return None
            return self._to_dict(row, include_secrets=True)

    def update_ai_settings(self, user_id: str, account_id: str, settings: Dict[str, Any]) -> Dict[str, Any] | None:
        with SessionLocal() as session:
            row = session.get(TelegramAccount, str(account_id))
            if not row or row.user_id != user_id:
                return None
            row.ai_settings = settings or {}
            row.updated_at = _now()
            session.add(row)
            session.commit()
            return self._to_dict(row, include_secrets=True)

    def update_ui_state(self, user_id: str, account_id: str, ui_state: Dict[str, Any]) -> Dict[str, Any] | None:
        with SessionLocal() as session:
            row = session.get(TelegramAccount, str(account_id))
            if not row or row.user_id != user_id:
                return None
            row.ui_state = ui_state or {}
            row.updated_at = _now()
            session.add(row)
            session.commit()
            return self._to_dict(row, include_secrets=True)

    def update_chat_settings(
        self, user_id: str, account_id: str, chat_id: str, settings: Dict[str, Any]
    ) -> Dict[str, Any] | None:
        with SessionLocal() as session:
            row = session.get(TelegramAccount, str(account_id))
            if not row or row.user_id != user_id:
                return None
            chat_settings = row.chat_settings or {}
            chat_settings[str(chat_id)] = settings or {}
            row.chat_settings = chat_settings
            row.updated_at = _now()
            session.add(row)
            session.commit()
            return self._to_dict(row, include_secrets=True)

    def delete_account(self, user_id: str, account_id: str) -> bool:
        with SessionLocal() as session:
            row = session.get(TelegramAccount, str(account_id))
            if not row or row.user_id != user_id:
                return False
            session.delete(row)
            session.commit()
            return True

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

    def _to_dict(self, row: TelegramAccount, include_secrets: bool) -> Dict[str, Any]:
        api_hash = decrypt_value(row.api_hash_enc) if row.api_hash_enc else ""
        session_string = decrypt_value(row.session_string_enc) if row.session_string_enc else ""
        data = {
            "id": row.id,
            "name": row.name or "",
            "phone": row.phone or "",
            "username": row.username or "",
            "api_id": row.api_id,
            "ai_settings": row.ai_settings or {},
            "ui_state": row.ui_state or {},
            "chat_settings": row.chat_settings or {},
            "created_at": _dt_to_iso(row.created_at),
            "updated_at": _dt_to_iso(row.updated_at),
        }
        if include_secrets:
            data["api_hash"] = api_hash
            data["session_string"] = session_string
        return data

    def _maybe_migrate(self, user_id: str) -> None:
        if user_id in self._migrated_for:
            return
        if not ACCOUNTS_FILE.exists():
            self._migrated_for.add(user_id)
            return
        try:
            raw = json.loads(ACCOUNTS_FILE.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            self._migrated_for.add(user_id)
            return
        accounts = raw.get("accounts") if isinstance(raw, dict) else None
        if not isinstance(accounts, list) or not accounts:
            self._migrated_for.add(user_id)
            return
        with SessionLocal() as session:
            existing = session.scalar(
                select(TelegramAccount).where(TelegramAccount.user_id == user_id).limit(1)
            )
            if existing:
                self._migrated_for.add(user_id)
                return
            for account in accounts:
                account_id = str(account.get("id") or "").strip()
                if not account_id:
                    continue
                row = TelegramAccount(
                    id=account_id,
                    user_id=user_id,
                    name=str(account.get("name") or ""),
                    phone=str(account.get("phone") or ""),
                    username=str(account.get("username") or ""),
                    api_id=account.get("api_id"),
                    api_hash_enc=encrypt_value(str(account.get("api_hash") or "")),
                    session_string_enc=encrypt_value(str(account.get("session_string") or "")),
                    ai_settings=account.get("ai_settings") or {},
                    ui_state=account.get("ui_state") or {},
                    chat_settings=account.get("chat_settings") or {},
                    created_at=_now(),
                    updated_at=_now(),
                )
                session.add(row)
            session.commit()
        ACCOUNTS_FILE.rename(ACCOUNTS_FILE.with_suffix(".migrated.json"))
        self._migrated_for.add(user_id)


def _uuid() -> str:
    from uuid import uuid4

    return str(uuid4())
