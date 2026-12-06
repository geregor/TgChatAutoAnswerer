from __future__ import annotations

from typing import Dict, List, Optional

try:
    from argostranslate import translate as ar_translate
except Exception:  # pragma: no cover - runtime import
    ar_translate = None


class TranslateError(RuntimeError):
    pass


def _ensure_available() -> None:
    if ar_translate is None:
        raise TranslateError("argos-translate is not installed")


def _contains_cyrillic(text: str) -> bool:
    return any("А" <= ch <= "я" or ch == "ё" or ch == "Ё" for ch in text)


def _guess_source(text: str) -> str:
    if _contains_cyrillic(text):
        return "ru"
    return "en"


def list_languages() -> List[Dict[str, str]]:
    _ensure_available()
    languages = ar_translate.get_installed_languages()
    return [{"code": lang.code, "name": lang.name} for lang in languages]


def translate_text(text: str, source_lang: Optional[str], target_lang: str) -> str:
    _ensure_available()
    if not text.strip():
        return ""
    if not target_lang:
        raise TranslateError("target_lang is required")
    source = (source_lang or "").strip().lower()
    if source in ("", "auto"):
        source = _guess_source(text)

    languages = ar_translate.get_installed_languages()
    source_obj = None
    target_obj = None
    for lang in languages:
        if lang.code == source:
            source_obj = lang
        if lang.code == target_lang:
            target_obj = lang
    if not source_obj:
        raise TranslateError(f"source language not installed: {source}")
    if not target_obj:
        raise TranslateError(f"target language not installed: {target_lang}")

    translation = source_obj.get_translation(target_obj)
    if translation is None:
        raise TranslateError(f"translation not installed: {source}->{target_lang}")
    return translation.translate(text)
