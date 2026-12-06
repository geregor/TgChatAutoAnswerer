from __future__ import annotations

import base64
import hashlib
import logging

from cryptography.fernet import Fernet, InvalidToken

from .config import K_MASTER

logger = logging.getLogger("tgchat")


def _build_key() -> bytes:
    if not K_MASTER:
        raise RuntimeError("K_MASTER is not set")
    digest = hashlib.sha256(K_MASTER.encode("utf-8")).digest()
    return base64.urlsafe_b64encode(digest)


def _get_fernet() -> Fernet:
    return Fernet(_build_key())


def encrypt_value(value: str) -> str:
    if not value:
        return ""
    return _get_fernet().encrypt(value.encode("utf-8")).decode("utf-8")


def decrypt_value(value: str) -> str:
    if not value:
        return ""
    try:
        return _get_fernet().decrypt(value.encode("utf-8")).decode("utf-8")
    except InvalidToken as exc:
        logger.error("Failed to decrypt value, check K_MASTER: %s", exc)
        raise RuntimeError("Unable to decrypt stored secrets. Check K_MASTER.") from exc
