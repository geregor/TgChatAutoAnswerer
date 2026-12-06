from __future__ import annotations

import asyncio
import base64
import hashlib
import imghdr
import json
import logging
import os
import re
import shutil
import secrets
import tempfile
import time
from datetime import date, timedelta, datetime
from typing import List, Optional
from uuid import uuid4
from zoneinfo import ZoneInfo
from urllib.parse import urlencode

import httpx
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect, UploadFile, File, Form, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.sessions import SessionMiddleware

from .config import (
    DATA_DIR,
    OPENROUTER_MODEL,
    OPENROUTER_IMAGE_MODEL,
    WAVESPEED_API_KEY,
    WAVESPEED_BASE_URL,
    THREADS_GROK_MODEL,
    AUTH_REQUIRED,
    SESSION_SECRET,
    FRONTEND_URL,
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI,
    TELEGRAM_BOT_NAME,
    CORS_ORIGINS,
)
from .debug_store import store as debug_store, OPENROUTER_LOG
from .openrouter_settings import load_settings, save_settings
from .db import init_db
from .db_store import AccountStoreDB, UserStoreDB
from .realtime import hub
from .telegram import (
    start_login,
    confirm_code,
    confirm_password,
    list_dialogs,
    chat_history,
    download_media,
    send_text,
    send_typing,
    send_reaction,
    set_online_status,
    read_chat,
    send_document,
    send_photo,
    edit_message,
    delete_messages,
    forward_messages,
)
from .openrouter import OpenRouterError, chat_completions, chat_completions_full
from .gallery_db import (
    ASSETS_DIR,
    add_tag,
    create_asset,
    create_preset,
    create_prompt_build,
    delete_preset,
    delete_tag,
    ensure_default_presets,
    get_asset,
    list_assets,
    list_presets,
    list_prompt_builds,
    mark_assets_as_used,
    set_portrait,
    update_preset,
    update_tag,
)
from .model_profiles import (
    list_models,
    get_model,
    create_model,
    update_model,
    delete_model,
    append_prompts,
    remove_prompt,
    append_content_plan,
    replace_content_plan,
)
from .translate import TranslateError, list_languages, translate_text

app = FastAPI()
logger = logging.getLogger("tgchat")
AVATAR_DIR = DATA_DIR / "avatars"
AVATAR_DIR.mkdir(parents=True, exist_ok=True)
MEDIA_DIR = DATA_DIR / "media"
MEDIA_DIR.mkdir(parents=True, exist_ok=True)
MEDIA_INDEX_FILE = MEDIA_DIR / "index.json"
MEDIA_INDEX: dict[str, str] = {}
MEDIA_INDEX_LOCK = asyncio.Lock()
MEDIA_SEMAPHORES: dict[str, asyncio.Semaphore] = {}
MEDIA_LAST_REQUEST: dict[str, float] = {}
MEDIA_FLOOD_UNTIL: dict[str, float] = {}
MEDIA_MIN_INTERVAL = 0.35
MEDIA_MAX_CONCURRENT = 1

if MEDIA_INDEX_FILE.exists():
    try:
        MEDIA_INDEX = json.loads(MEDIA_INDEX_FILE.read_text(encoding="utf-8"))
    except Exception:
        MEDIA_INDEX = {}
store = AccountStoreDB()
user_store = UserStoreDB()

session_secret = SESSION_SECRET or "dev-secret-change-me"
if not SESSION_SECRET:
    logger.warning("SESSION_SECRET is not set; using insecure dev secret.")

app.add_middleware(
    SessionMiddleware,
    secret_key=session_secret,
    same_site="lax",
    https_only=False,
)


def _persist_media_index() -> None:
    try:
        MEDIA_INDEX_FILE.write_text(json.dumps(MEDIA_INDEX, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        logger.warning("failed to persist media index")


def _media_file_response(path: str) -> FileResponse:
    return FileResponse(path, headers={"Cache-Control": "no-store, max-age=0"})


def _media_cache_key(account_id: str, file_id: str) -> str:
    return f"{account_id}:{file_id}"


def _expected_media_path(account_id: str, file_id: str) -> str:
    return str((MEDIA_DIR / account_id / f"{hashlib.sha1(file_id.encode('utf-8')).hexdigest()}.bin").resolve())


def _coerce_chat_id(value) -> int:
    try:
        return int(str(value).strip())
    except Exception:
        raise HTTPException(status_code=400, detail="invalid chat_id")


def _is_obsolete_media_path(path: str) -> bool:
    # Previous buggy versions stored per-account media in a single file like data/media/<account_id>.
    # Treat those legacy targets as invalid cache paths to avoid avatar mixups.
    try:
        p = DATA_DIR / "media"
        target = os.path.abspath(path)
        media_root = os.path.abspath(str(p))
        if not target.startswith(media_root):
            return False
        base = os.path.basename(target)
        if base == "media.temp":
            return True
        return base.isdigit() and "." not in base
    except Exception:
        return False


@app.on_event("startup")
async def _startup() -> None:
    init_db()
    ensure_default_presets()
    dirty = False
    for key, path in list(MEDIA_INDEX.items()):
        if ":" not in key:
            MEDIA_INDEX.pop(key, None)
            dirty = True
            continue
        account_id, file_id = key.split(":", 1)
        expected_path = _expected_media_path(account_id, file_id)
        if (
            not path
            or not os.path.isfile(path)
            or os.path.getsize(path) <= 0
            or _is_obsolete_media_path(path)
            or os.path.abspath(path) != os.path.abspath(expected_path)
        ):
            MEDIA_INDEX.pop(key, None)
            dirty = True
    if dirty:
        _persist_media_index()


def _format_time(tz_name: str) -> str | None:
    if not tz_name:
        return None
    try:
        return datetime.now(ZoneInfo(tz_name)).strftime("%Y-%m-%d %H:%M")
    except Exception:
        return None


def _build_time_context(ai_settings: dict) -> str:
    if not ai_settings.get("use_time_context", True):
        return ""
    viewer_tz = str(ai_settings.get("viewer_timezone") or "Europe/Moscow").strip()
    persona_tz = str(ai_settings.get("persona_timezone") or "").strip()
    persona_location = str(ai_settings.get("persona_location") or "").strip()
    lines: list[str] = []
    viewer_time = _format_time(viewer_tz)
    if viewer_time:
        lines.append(f"Сейчас у оператора (часовой пояс {viewer_tz}): {viewer_time}.")
    if persona_tz:
        persona_time = _format_time(persona_tz)
        if persona_time:
            loc = f" ({persona_location})" if persona_location else ""
            lines.append(f"Локальное время персонажа{loc} [{persona_tz}]: {persona_time}.")
    if lines:
        lines.append(
            "Поведение и тон подстраивай под локальное время персонажа: ближе к ночи спокойнее и сонливее, утром чуть сонная. "
            "Если спрашивают текущее время/дату — отвечай строго по локальному времени персонажа (HH:MM), "
            "не используй время оператора. Не упоминай время напрямую, если об этом не спрашивают."
        )
    return "\n".join(lines)


def _build_system_prompt(ai_settings: dict) -> str:
    parts = []
    system_prompt = ai_settings.get("system_prompt") or ""
    tone = ai_settings.get("tone") or "нейтральный"
    style_notes = ai_settings.get("style_notes") or ""
    time_context = _build_time_context(ai_settings)
    if system_prompt:
        parts.append(system_prompt)
    parts.append(f"Тон общения: {tone}.")
    if style_notes:
        parts.append(f"Особенности стиля: {style_notes}.")
    if time_context:
        parts.append(time_context)
    return "\n".join(parts).strip()


def _build_generation_instructions(variants: int, draft: str) -> str:
    base = [
        "Ты помогаешь дописать сообщение, которое пользователь уже начал печатать.",
        f"Сгенерируй {variants} вариантов завершения черновика.",
        "Каждый вариант — итоговый текст сообщения, который включает исходный черновик и логично его завершает.",
        "Допускается 1-2 сообщения; если их два — верни массив строк.",
        "Верни строго JSON формата: {\"variants\":[{\"type\":\"completion\",\"text\":[\"...\",\"...\"]}]}",
        "Никаких пояснений, рассуждений или дополнительных ключей — только указанный JSON.",
    ]
    base.append(f"Черновик пользователя: {draft}")
    base.append("Сохрани смысл и стиль пользователя, не меняй первые слова без необходимости.")
    return "\n".join(base)


def _build_reply_instructions(variants: int) -> str:
    lines = [
        "Ты пишешь ответы в личных чатах Telegram от лица владельца аккаунта.",
        f"Сгенерируй ровно {variants} вариантов ответа, учитывая всю историю диалога и контекст последних сообщений.",
        "Каждый вариант состоит из 1-2 сообщений. Если сообщений два, верни массив строк.",
        "Избегай резких закрытий диалога и ультимативных формулировок.",
    ]
    if variants >= 5:
        lines.extend(
            [
                "Первые варианты (все, кроме последнего) должны поддерживать и продолжать диалог.",
                "Последний вариант — мягкое закругление/перевод в паузу без прямого прощания или закрытия.",
                "Типы вариантов: continue, continue_short, continue_alt, continue_question, soft_wrap.",
            ]
        )
    else:
        lines.extend(
            [
                "Все варианты должны поддерживать и продолжать диалог (без закрытия).",
                "Типы вариантов: continue, continue_short, continue_alt, continue_question.",
            ]
        )
    lines.append("Верни строго JSON формата: {\"variants\":[{\"type\":\"continue\",\"text\":[\"...\",\"...\"]}]}")
    lines.append("Никаких пояснений, рассуждений или дополнительных ключей — только указанный JSON.")
    return "\n".join(lines)


def _parse_variants(raw: str) -> list[dict]:
    def parse_from_text(text: str) -> list[dict]:
        text = (text or "").strip()
        if not text:
            return []
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            return [{"type": "raw", "text": text}]
        if isinstance(data, dict) and isinstance(data.get("variants"), list):
            parsed = normalize(data["variants"])
            if parsed:
                return parsed
        response_text = _extract_response_text(data)
        if response_text:
            return [{"type": "variant", "text": response_text.strip()}]
        if isinstance(data, dict) and isinstance(data.get("text"), str):
            return [{"type": "raw", "text": data["text"].strip()}]
        return [{"type": "raw", "text": text}]

    def _extract_response_text(data: dict) -> str:
        for key in ("response", "final", "answer", "output", "result"):
            value = data.get(key)
            if isinstance(value, str) and value.strip():
                return value
        if isinstance(data.get("content"), str) and data["content"].strip():
            return data["content"]
        message = data.get("message")
        if isinstance(message, dict) and isinstance(message.get("content"), str) and message["content"].strip():
            return message["content"]
        choices = data.get("choices")
        if isinstance(choices, list) and choices:
            first = choices[0] or {}
            if isinstance(first, dict):
                msg = first.get("message") or {}
                if isinstance(msg, dict) and isinstance(msg.get("content"), str) and msg["content"].strip():
                    return msg["content"]
                if isinstance(first.get("text"), str) and first["text"].strip():
                    return first["text"]
        return ""

    def normalize(items: list) -> list[dict]:
        result = []
        for item in items:
            if not isinstance(item, dict):
                continue
            text = item.get("text", "")
            if isinstance(text, list):
                text = "\n".join([str(t) for t in text if t])
            if not isinstance(text, str):
                continue
            result.append({
                "type": str(item.get("type") or "variant"),
                "text": text.strip(),
            })
        return result

    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", raw, re.DOTALL)
        if match:
            return parse_from_text(match.group(0))
        return [{"type": "raw", "text": raw.strip()}]

    if isinstance(data, dict) and isinstance(data.get("variants"), list):
        parsed = normalize(data["variants"])
        if parsed:
            return parsed
    if isinstance(data, dict):
        response_text = _extract_response_text(data)
        if response_text:
            parsed = parse_from_text(response_text)
            return parsed or [{"type": "variant", "text": response_text.strip()}]
        if isinstance(data.get("text"), str):
            return [{"type": "raw", "text": data["text"].strip()}]
    return [{"type": "raw", "text": raw.strip()}]


def _compact_history_for_selector(history: list[dict], limit: int = 8) -> str:
    if not history:
        return ""
    slice_history = history[-limit:]
    lines: list[str] = []
    for msg in slice_history:
        role = "You" if msg.get("outgoing") else "User"
        text = (msg.get("text") or msg.get("emoji") or "").strip()
        if not text:
            media = (msg.get("media") or {}).get("type")
            if media:
                text = f"[{media}]"
        if text:
            lines.append(f"{role}: {text}")
    return "\n".join(lines).strip()


def _build_auto_decision_prompt(dialog: str, auto_mode: str) -> str:
    lines = [
        "Ты решаешь, нужно ли отвечать на последнее входящее сообщение.",
        "Верни строго JSON: {\"action\":\"reply\"|\"skip\",\"reason\":\"...\"}.",
        "reply — если сообщение требует ответа, задаёт вопрос, продолжает диалог, или нужно поддержать разговор.",
        "skip — если собеседник завершил диалог, поблагодарил и попрощался, или ответ не нужен.",
        "Если сомневаешься — reply.",
    ]
    if auto_mode:
        lines.append(f"Режим автоответа: {auto_mode}.")
    if dialog:
        lines.append("Диалог:")
        lines.append(dialog)
    return "\n".join(lines)


def _parse_auto_decision(raw: str) -> tuple[str, str]:
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", raw, re.DOTALL)
        if match:
            try:
                data = json.loads(match.group(0))
            except json.JSONDecodeError:
                return "reply", ""
        else:
            return "reply", ""
    if isinstance(data, dict):
        action = str(data.get("action") or "").lower().strip()
        reason = str(data.get("reason") or "").strip()
        if action in {"reply", "skip"}:
            return action, reason
        should_reply = data.get("should_reply")
        if isinstance(should_reply, bool):
            return ("reply" if should_reply else "skip"), reason
    return "reply", ""


async def _select_best_variant(
    history: list[dict],
    variants: list[dict],
    selector_model: str,
    or_settings: dict,
    auto_mode: str,
) -> tuple[int | None, str]:
    if not selector_model or not variants:
        return None, ""
    dialog = _compact_history_for_selector(history)
    options = []
    for idx, item in enumerate(variants):
        text = str(item.get("text") or "").strip()
        if text:
            options.append(f"{idx + 1}. {text}")
    if not options:
        return None, ""
    mode_hint = "soft wrap" if auto_mode == "send" else "continue"
    prompt = (
        "Choose the single best reply candidate for this dialog. "
        "If it is late at night in the character's local time, prefer softer replies. "
        f"Mode hint: {mode_hint}.\n\n"
        f"Dialog:\n{dialog}\n\n"
        "Candidates:\n" + "\n".join(options) + "\n\n"
        "Return JSON: {\"index\": number, \"reason\": \"...\"} with 0-based index."
    )
    messages = [
        {"role": "system", "content": "You are a strict JSON classifier. Return only valid JSON."},
        {"role": "user", "content": prompt},
    ]
    try:
        raw = await chat_completions(
            messages=messages,
            model=selector_model,
            temperature=0.1,
            response_format={"type": "json_object"},
            api_key=or_settings.get("api_key"),
            base_url=or_settings.get("base_url"),
            app_url=or_settings.get("app_url"),
            app_name=or_settings.get("app_name"),
        )
    except Exception:
        return None, ""
    parsed = _try_parse_json(raw) or {}
    try:
        idx = int(parsed.get("index"))
    except Exception:
        return None, ""
    reason = str(parsed.get("reason") or "").strip()
    if idx < 0 or idx >= len(variants):
        return None, reason
    return idx, reason


def _select_photo_indices(history: list[dict], max_images: int) -> set[int]:
    if max_images <= 0:
        return set()
    indices = [idx for idx, msg in enumerate(history) if (msg.get("media") or {}).get("type") == "photo"]
    if not indices:
        return set()
    return set(indices[-max_images:])


def _guess_image_mime(data: bytes) -> str:
    kind = imghdr.what(None, data)
    if not kind:
        return "image/jpeg"
    if kind == "jpg":
        kind = "jpeg"
    return f"image/{kind}"


def _decode_data_url(data_url: str) -> tuple[bytes, str] | None:
    if not data_url or not isinstance(data_url, str):
        return None
    if not data_url.startswith("data:"):
        return None
    try:
        header, encoded = data_url.split(",", 1)
    except ValueError:
        return None
    mime = header.split(";")[0].replace("data:", "").strip()
    if not mime:
        mime = "image/png"
    try:
        data = base64.b64decode(encoded)
    except Exception:
        return None
    ext = mime.split("/")[-1].lower() or "png"
    if ext == "jpeg":
        ext = "jpg"
    return data, ext


def _file_to_data_url(path: str) -> str:
    with open(path, "rb") as handle:
        data = handle.read()
    mime = _guess_image_mime(data)
    encoded = base64.b64encode(data).decode("utf-8")
    return f"data:{mime};base64,{encoded}"


def _collect_image_urls(node: object, urls: list[str]) -> None:
    if isinstance(node, dict):
        if "image_url" in node:
            value = node.get("image_url")
            if isinstance(value, dict):
                url = value.get("url")
                if isinstance(url, str):
                    urls.append(url)
            elif isinstance(value, str):
                urls.append(value)
        if "image" in node:
            value = node.get("image")
            if isinstance(value, dict):
                url = value.get("url") or value.get("image_url")
                if isinstance(url, str):
                    urls.append(url)
                if isinstance(value.get("data"), str):
                    mime = value.get("mime_type") if isinstance(value.get("mime_type"), str) else "image/png"
                    urls.append(f"data:{mime};base64,{value['data']}")
            elif isinstance(value, str):
                urls.append(value)
        if "b64_json" in node and isinstance(node.get("b64_json"), str):
            urls.append(f"data:image/png;base64,{node['b64_json']}")
        if "image_base64" in node and isinstance(node.get("image_base64"), str):
            urls.append(f"data:image/png;base64,{node['image_base64']}")
        if "base64" in node and isinstance(node.get("base64"), str):
            mime = node.get("mime_type") if isinstance(node.get("mime_type"), str) else "image/png"
            urls.append(f"data:{mime};base64,{node['base64']}")
        if "data" in node and isinstance(node.get("data"), str):
            mime = node.get("mime_type") if isinstance(node.get("mime_type"), str) else None
            if mime and mime.startswith("image/"):
                urls.append(f"data:{mime};base64,{node['data']}")
        for value in node.values():
            _collect_image_urls(value, urls)
    elif isinstance(node, list):
        for item in node:
            _collect_image_urls(item, urls)
    elif isinstance(node, str):
        if node.startswith("data:image/"):
            urls.append(node)
        elif node.startswith("http://") or node.startswith("https://"):
            urls.append(node)


def _extract_image_urls(response: dict) -> list[str]:
    urls: list[str] = []
    message = None
    try:
        message = (response.get("choices") or [])[0].get("message") or {}
    except Exception:
        message = {}

    images = message.get("images") or response.get("images") or []
    for item in images:
        if isinstance(item, dict):
            url = (item.get("image_url") or {}).get("url") or item.get("url")
            if url:
                urls.append(url)
        elif isinstance(item, str):
            urls.append(item)

    content = message.get("content")
    if isinstance(content, str):
        for match in re.findall(r"!\[[^\]]*\]\(([^)]+)\)", content):
            urls.append(match)
        for match in re.findall(r"(data:image/[^\\s)]+)", content):
            urls.append(match)
        for match in re.findall(r"(https?://\\S+)", content):
            urls.append(match)
        if content.strip().startswith("{") or content.strip().startswith("["):
            try:
                parsed = json.loads(content)
                _collect_image_urls(parsed, urls)
            except json.JSONDecodeError:
                pass
    else:
        _collect_image_urls(content, urls)

    _collect_image_urls(message, urls)
    _collect_image_urls(response, urls)

    # de-duplicate while preserving order
    seen = set()
    unique_urls = []
    for url in urls:
        if url in seen:
            continue
        seen.add(url)
        unique_urls.append(url)
    return unique_urls


def _extract_text_response(response: dict) -> str:
    try:
        message = (response.get("choices") or [])[0].get("message") or {}
    except Exception:
        message = {}
    content = message.get("content")
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, dict) and item.get("type") in {"text", "output_text"}:
                text = item.get("text")
                if isinstance(text, str) and text.strip():
                    parts.append(text.strip())
        return "\n".join(parts).strip()
    return ""


async def _download_photo_data_url(
    account_id: str,
    api_id: int,
    api_hash: str,
    session_string: str,
    file_id: str,
    max_bytes: int,
    chat_id: int | None = None,
    message_id: int | None = None,
) -> str | None:
    if not file_id:
        return None
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=".jpg") as tmp:
            tmp_path = tmp.name
        await download_media(
            account_id,
            api_id,
            api_hash,
            session_string,
            file_id,
            tmp_path,
            chat_id=chat_id,
            message_id=message_id,
        )
        size = os.path.getsize(tmp_path)
        if size <= 0 or size > max_bytes:
            return None
        with open(tmp_path, "rb") as handle:
            data = handle.read()
        mime = _guess_image_mime(data)
        b64 = base64.b64encode(data).decode("ascii")
        return f"data:{mime};base64,{b64}"
    except Exception:
        return None
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def _build_message_content(text: str, image_url: str | None) -> str | list[dict]:
    cleaned = (text or "").strip()
    if not image_url:
        return cleaned
    parts: list[dict] = []
    parts.append({"type": "text", "text": cleaned or "Фото из чата."})
    parts.append({"type": "image_url", "image_url": {"url": image_url}})
    return parts


def _redact_image_payload(messages: list[dict]) -> list[dict]:
    sanitized: list[dict] = []
    for msg in messages:
        content = msg.get("content")
        if isinstance(content, list):
            next_content = []
            for part in content:
                if isinstance(part, dict) and part.get("type") == "image_url":
                    url = (part.get("image_url") or {}).get("url", "")
                    if isinstance(url, str) and url.startswith("data:"):
                        next_content.append({"type": "image_url", "image_url": {"url": "data:... (omitted)"}})
                    else:
                        next_content.append(part)
                else:
                    next_content.append(part)
            sanitized.append({**msg, "content": next_content})
        else:
            sanitized.append(msg)
    return sanitized


def _strip_image_payload(messages: list[dict]) -> list[dict]:
    stripped: list[dict] = []
    for msg in messages:
        content = msg.get("content")
        if isinstance(content, list):
            text_parts = [part.get("text", "") for part in content if isinstance(part, dict) and part.get("type") == "text"]
            text = "\n".join([t for t in text_parts if t]).strip()
            if not text:
                continue
            stripped.append({**msg, "content": text})
        else:
            stripped.append(msg)
    return stripped


def _profile_prompt(profile: dict) -> str:
    lines: list[str] = []
    if profile.get("name"):
        lines.append(f"Имя: {profile.get('name')}")
    if profile.get("handle"):
        lines.append(f"Handle: {profile.get('handle')}")
    if profile.get("bio"):
        lines.append(f"Био: {profile.get('bio')}")
    if profile.get("voice"):
        lines.append(f"Голос/манера речи: {profile.get('voice')}")
    if profile.get("audience"):
        lines.append(f"Аудитория: {profile.get('audience')}")
    if profile.get("themes"):
        lines.append(f"Темы: {profile.get('themes')}")
    if profile.get("taboos"):
        lines.append(f"Табу/запреты: {profile.get('taboos')}")
    if profile.get("style_notes"):
        lines.append(f"Стиль/заметки: {profile.get('style_notes')}")
    sections = profile.get("sections") or {}
    for section_title, fields in sections.items():
        if not fields:
            continue
        lines.append(f"\n{section_title}")
        for label, value in (fields or {}).items():
            value = str(value or "").strip()
            if value:
                lines.append(f"- {label}: {value}")
    return "\n".join(lines).strip()


def _coerce_start_date(value: str | None) -> date:
    if value:
        try:
            return date.fromisoformat(value)
        except ValueError:
            pass
    return date.today()


def _extract_portrait_description(asset: dict) -> str:
    tags = asset.get("tags") if isinstance(asset, dict) else []
    if not isinstance(tags, list):
        return ""
    for tag in tags:
        if not isinstance(tag, dict):
            continue
        tag_type = str(tag.get("type") or "").strip().lower()
        if tag_type != "portrait_desc":
            continue
        label = str(tag.get("label") or "").strip()
        if label:
            return re.sub(r"\s+", " ", label)
    return ""


def _try_parse_json(raw: str):
    if raw is None:
        return None
    if isinstance(raw, (dict, list)):
        return raw
    text = str(raw).strip()
    if not text:
        return None

    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", text, flags=re.IGNORECASE)
    candidates = [text]
    if fence_match:
        fenced = str(fence_match.group(1) or "").strip()
        if fenced:
            candidates.insert(0, fenced)

    decoder = json.JSONDecoder()
    for candidate in candidates:
        try:
            return json.loads(candidate)
        except (json.JSONDecodeError, TypeError):
            pass

        for marker in re.finditer(r"[\{\[]", candidate):
            start = marker.start()
            try:
                parsed, _ = decoder.raw_decode(candidate[start:])
                return parsed
            except (json.JSONDecodeError, ValueError, TypeError):
                continue

    return None


def _extract_calendar_days(payload):
    def _walk(node, depth: int = 0):
        if depth > 6:
            return None
        if isinstance(node, dict):
            days = node.get("days")
            if isinstance(days, list):
                return days
            if isinstance(days, str):
                parsed_days = _try_parse_json(days)
                found = _walk(parsed_days, depth + 1)
                if found is not None:
                    return found
            for key in ("calendar", "content_plan", "plan", "result", "data", "output"):
                if key in node:
                    found = _walk(node.get(key), depth + 1)
                    if found is not None:
                        return found
            for value in node.values():
                found = _walk(value, depth + 1)
                if found is not None:
                    return found
            return None
        if isinstance(node, list):
            if node and all(isinstance(item, dict) for item in node):
                has_calendar_shape = any(
                    ("date" in item) or ("instagram" in item) or ("threads" in item) or ("theme" in item)
                    for item in node
                )
                if has_calendar_shape:
                    return node
            for item in node:
                found = _walk(item, depth + 1)
                if found is not None:
                    return found
            return None
        if isinstance(node, str):
            parsed = _try_parse_json(node)
            return _walk(parsed, depth + 1)
        return None

    return _walk(payload, 0)


def _normalize_media_prompts(value, fallback: str = "") -> list[str]:
    prompts: list[str] = []
    if isinstance(value, list):
        for entry in value:
            text = str(entry or "").strip()
            if text:
                prompts.append(text)
    elif isinstance(value, str):
        text = value.strip()
        if text:
            prompts.append(text)
    fallback_text = str(fallback or "").strip()
    if fallback_text and not prompts:
        prompts.append(fallback_text)
    deduped: list[str] = []
    for prompt in prompts:
        if prompt not in deduped:
            deduped.append(prompt)
    return deduped[:2]


def _ensure_linked_pair_prompts(prompts: list[str], caption: str = "") -> list[str]:
    cleaned = [str(item or "").strip() for item in (prompts or []) if str(item or "").strip()]
    if len(cleaned) >= 2:
        return cleaned[:2]

    base = cleaned[0] if cleaned else (
        f"Photorealistic portrait of a beautiful woman, cinematic lighting, social-media ready. Caption context: {caption}"
        if caption
        else "Photorealistic portrait of a beautiful woman, cinematic lighting, social-media ready."
    )
    alt = (
        f"{base} Variant B: same outfit, same location, same mood; minor camera shift only "
        "(small angle change / closer crop), visibly connected to the first shot."
    )
    if not cleaned:
        return [base, alt]
    return [cleaned[0], alt]


def _normalize_calendar_thread_item(item) -> dict:
    if isinstance(item, str):
        caption = item.strip()
        media_prompts = _normalize_media_prompts([], f"Create a photo for this Threads post: {caption}" if caption else "")
        return {"caption": caption, "hashtags": [], "media_prompts": media_prompts, "media_prompt": media_prompts[0] if media_prompts else ""}
    if not isinstance(item, dict):
        return {"caption": "", "hashtags": [], "media_prompts": [], "media_prompt": ""}
    caption = _normalize_masked_bait_text(str(item.get("caption") or "").strip())
    hashtags = item.get("hashtags")
    if isinstance(hashtags, str):
        hashtags = [part for part in re.split(r"[\s,]+", hashtags) if part.strip()]
    if not isinstance(hashtags, list):
        hashtags = []
    hashtags = [_normalize_masked_bait_text(str(tag).strip()) for tag in hashtags if str(tag).strip()]
    media_prompts = _normalize_media_prompts(item.get("media_prompts"), str(item.get("media_prompt") or ""))
    if not media_prompts and caption:
        media_prompts = [f"Create a photo for this Threads post: {caption}"]
    media_prompts = _ensure_linked_pair_prompts(media_prompts, caption=caption)
    return {
        "caption": caption,
        "hashtags": hashtags,
        "media_prompts": media_prompts,
        "media_prompt": media_prompts[0] if media_prompts else "",
    }


def _normalize_masked_bait_text(text: str) -> str:
    value = str(text or "")
    if not value:
        return value

    # Convert per-letter masking like h|a|r|d or f|u|ck into one masked span: |hard|, |fuck|.
    def _collapse(match: re.Match) -> str:
        token = match.group(0)
        merged = token.replace("|", "")
        if not merged:
            return token
        return f"|{merged}|"

    return re.sub(r"\b[A-Za-z0-9]+(?:\|[A-Za-z0-9]+){1,}\b", _collapse, value)


async def _rewrite_threads_with_grok(
    *,
    days: list[dict],
    profile_text: str,
    start_date_str: str,
    threads_per_day: int,
    safety_level: str,
    api_key: str | None,
    base_url: str | None,
    app_url: str | None,
    app_name: str | None,
) -> list[dict]:
    if not days:
        return days

    prompt_days: list[dict] = []
    for day in days:
        prompt_days.append(
            {
                "date": str(day.get("date") or ""),
                "theme": str(day.get("theme") or ""),
                "instagram_caption": str(((day.get("instagram") or {}).get("caption")) if isinstance(day.get("instagram"), dict) else ""),
                "threads": [
                    {
                        "caption": str((item or {}).get("caption") or ""),
                        "hashtags": (item or {}).get("hashtags") if isinstance(item, dict) else [],
                    }
                    for item in (day.get("threads") or [])
                    if isinstance(item, dict)
                ][: max(1, threads_per_day)],
            }
        )

    system_text = (
        "You are Grok writing provocative high-engagement Threads text and photo prompts. "
        "Return strict JSON only: {\"days\":[{\"date\":\"YYYY-MM-DD\",\"threads\":[{\"caption\":\"...\","
        "\"hashtags\":[\"#...\"],\"media_prompts\":[\"...\",\"...\"]}]}]}. "
        "For each thread post, create exactly 2 media_prompts for still photos (no video). "
        "Both prompts must be visually linked: same outfit and same location, only minor camera change "
        "(same camera position or very small angle/crop shift). "
        "Write in English. "
        "Caption style: spicy, suggestive, clickbait-like, but still SFW. "
        "Use masked bait words with one continuous hidden span in vertical bars, e.g. |fuck|, |puck|, |hard|. "
        "Do NOT use per-letter masking like h|a|r|d or f|u|ck."
    )
    user_text = (
        f"Profile:\n{profile_text}\n\n"
        f"Start date: {start_date_str}\n"
        f"Threads per day: {threads_per_day}\n"
        f"Safety level: {safety_level}\n\n"
        "Output policy:\n"
        "- Keep text platform-safe; do not produce explicit sexual acts.\n"
        "- Prefer innuendo and masked-letter bait.\n"
        "- Masking rule is strict: only one pair of bars for one hidden span (|word|), never split by letter.\n"
        "- Keep the woman visually attractive and photorealistic in media prompts.\n"
        "- Ensure two media_prompts per Threads post are clearly a linked pair.\n\n"
        f"Input days JSON:\n{json.dumps(prompt_days, ensure_ascii=False)}"
    )
    raw = await chat_completions(
        messages=[
            {"role": "system", "content": system_text},
            {"role": "user", "content": user_text},
        ],
        model=THREADS_GROK_MODEL,
        temperature=0.85,
        response_format={"type": "json_object"},
        api_key=api_key,
        base_url=base_url,
        app_url=app_url,
        app_name=app_name,
    )
    parsed = _try_parse_json(raw)
    if not isinstance(parsed, dict):
        return days
    grok_days_raw = parsed.get("days")
    if not isinstance(grok_days_raw, list):
        return days

    grok_by_date: dict[str, dict] = {}
    for item in grok_days_raw:
        if not isinstance(item, dict):
            continue
        date_key = str(item.get("date") or "").strip()
        if not date_key:
            continue
        grok_by_date[date_key] = item

    merged: list[dict] = []
    for day in days:
        current = dict(day)
        date_key = str(day.get("date") or "").strip()
        grok_day = grok_by_date.get(date_key)
        if not grok_day:
            merged.append(current)
            continue
        threads_raw = grok_day.get("threads")
        if isinstance(threads_raw, list):
            current["threads"] = [_normalize_calendar_thread_item(item) for item in threads_raw][: max(1, threads_per_day)]
        merged.append(current)
    return merged


def _google_enabled() -> bool:
    return bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)


def _get_current_user(request: Request) -> dict | None:
    user_id = request.session.get("user_id")
    if not user_id:
        return None
    return user_store.get_user(user_id)


def _require_user(request: Request) -> dict:
    user = _get_current_user(request)
    if not user:
        if AUTH_REQUIRED:
            raise HTTPException(status_code=401, detail="auth_required")
        user = user_store.ensure_local_user()
    return user


def _require_account(request: Request, account_id: str) -> dict:
    user = _require_user(request)
    account = store.get_account(user["id"], account_id)
    if not account:
        raise HTTPException(status_code=404, detail="account not found")
    return store.ensure_defaults(account)


def _frontend_redirect() -> str:
    return FRONTEND_URL or "/"

cors_defaults = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS or cors_defaults,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

FRONTEND_DIST_DIR = os.path.join("web-ui", "dist")
FRONTEND_DIST_INDEX = os.path.join(FRONTEND_DIST_DIR, "index.html")
FRONTEND_DIST_ASSETS = os.path.join(FRONTEND_DIST_DIR, "assets")

if os.path.isdir(FRONTEND_DIST_ASSETS):
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST_ASSETS), name="frontend-assets")


def _frontend_shell(title: str) -> HTMLResponse:
    return HTMLResponse(
        f"""
        <!doctype html>
        <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title}</title>
          <style>
            body {{
              margin: 0;
              font-family: Arial, sans-serif;
              background: #101722;
              color: #e6edf7;
              display: grid;
              min-height: 100vh;
              place-items: center;
            }}
            .card {{
              width: min(560px, calc(100vw - 32px));
              background: #182131;
              border: 1px solid #263246;
              border-radius: 16px;
              padding: 24px;
              box-sizing: border-box;
            }}
            h1 {{
              margin: 0 0 12px;
              font-size: 24px;
            }}
            p {{
              margin: 0 0 12px;
              line-height: 1.5;
              color: #b7c2d4;
            }}
            code {{
              color: #52e0c4;
            }}
          </style>
        </head>
        <body>
          <div class="card">
            <h1>{title}</h1>
            <p>Legacy frontend removed. Build the Vite app in <code>web-ui</code> and serve <code>web-ui/dist</code>.</p>
            <p>For development, run the backend and start Vite separately with <code>npm run dev</code> inside <code>web-ui</code>.</p>
          </div>
        </body>
        </html>
        """
    )


@app.get("/")
async def index():
    if os.path.isfile(FRONTEND_DIST_INDEX):
        return FileResponse(FRONTEND_DIST_INDEX)
    return _frontend_shell("Frontend build not found")


@app.get("/debug")
async def debug_page():
    if os.path.isfile(FRONTEND_DIST_INDEX):
        return FileResponse(FRONTEND_DIST_INDEX)
    return _frontend_shell("Debug UI moved to Vite frontend")


@app.get("/api/debug/openrouter_log")
async def api_openrouter_log():
    if not OPENROUTER_LOG.exists():
        raise HTTPException(status_code=404, detail="log not found")
    return FileResponse(str(OPENROUTER_LOG), media_type="text/plain")


@app.get("/api/health")
async def health():
    return {"status": "ok"}


@app.get("/api/auth/config")
async def auth_config():
    return {
        "auth_required": AUTH_REQUIRED,
        "google_enabled": _google_enabled(),
        "telegram_enabled": bool(TELEGRAM_BOT_NAME),
    }


@app.get("/api/auth/me")
async def auth_me(request: Request):
    user = _get_current_user(request)
    if not user:
        if AUTH_REQUIRED:
            raise HTTPException(status_code=401, detail="auth_required")
        return {"user": None}
    return {"user": user}


@app.post("/api/auth/logout")
async def auth_logout(request: Request):
    request.session.clear()
    return {"status": "ok"}


@app.get("/api/auth/google/login")
async def auth_google_login(request: Request):
    if not _google_enabled():
        raise HTTPException(status_code=400, detail="google_auth_not_configured")
    state = secrets.token_urlsafe(24)
    request.session["oauth_state"] = state
    params = {
        "client_id": GOOGLE_CLIENT_ID,
        "redirect_uri": GOOGLE_REDIRECT_URI,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "access_type": "online",
        "prompt": "consent",
    }
    url = "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(params)
    return {"url": url}


@app.get("/api/auth/google/callback")
async def auth_google_callback(request: Request, code: str | None = None, state: str | None = None):
    if not _google_enabled():
        raise HTTPException(status_code=400, detail="google_auth_not_configured")
    if not code:
        raise HTTPException(status_code=400, detail="missing_code")
    expected_state = request.session.get("oauth_state")
    if expected_state and state != expected_state:
        raise HTTPException(status_code=400, detail="invalid_state")
    token_payload = {
        "code": code,
        "client_id": GOOGLE_CLIENT_ID,
        "client_secret": GOOGLE_CLIENT_SECRET,
        "redirect_uri": GOOGLE_REDIRECT_URI,
        "grant_type": "authorization_code",
    }
    async with httpx.AsyncClient(timeout=20) as client:
        token_resp = await client.post("https://oauth2.googleapis.com/token", data=token_payload)
        if token_resp.status_code >= 400:
            raise HTTPException(status_code=400, detail="token_exchange_failed")
        token_data = token_resp.json()
        access_token = token_data.get("access_token")
        if not access_token:
            raise HTTPException(status_code=400, detail="missing_access_token")
        userinfo_resp = await client.get(
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if userinfo_resp.status_code >= 400:
            raise HTTPException(status_code=400, detail="userinfo_failed")
        profile = userinfo_resp.json()
    provider_id = str(profile.get("sub") or "")
    if not provider_id:
        raise HTTPException(status_code=400, detail="invalid_profile")
    email = str(profile.get("email") or "")
    name = str(profile.get("name") or "")
    avatar = str(profile.get("picture") or "")
    user = user_store.upsert_oauth_user("google", provider_id, email, name, avatar)
    request.session["user_id"] = user["id"]
    request.session.pop("oauth_state", None)
    return RedirectResponse(_frontend_redirect())


@app.get("/api/accounts")
async def accounts(request: Request):
    user = _require_user(request)
    results = []
    for account in store.list_accounts(user["id"]):
        account = store.ensure_defaults(account)
        results.append({
            "id": account["id"],
            "name": account.get("name", ""),
            "phone": account.get("phone", ""),
            "username": account.get("username", ""),
            "ai_settings": account.get("ai_settings", {}),
        })
    return {"accounts": results}


@app.delete("/api/accounts/{account_id}")
async def delete_account(request: Request, account_id: str):
    user = _require_user(request)
    deleted = store.delete_account(user["id"], account_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Account not found")
    return {"status": "ok"}


@app.get("/api/models")
async def api_models():
    return {"models": list_models()}


@app.post("/api/models")
async def api_create_model(payload: dict):
    model = create_model(payload or {})
    return {"model": model}


@app.get("/api/models/{model_id}")
async def api_get_model(model_id: str):
    model = get_model(model_id)
    if not model:
        raise HTTPException(status_code=404, detail="model not found")
    return {"model": model}


@app.put("/api/models/{model_id}")
async def api_update_model(model_id: str, payload: dict):
    model = update_model(model_id, payload or {})
    if not model:
        raise HTTPException(status_code=404, detail="model not found")
    return {"model": model}


@app.delete("/api/models/{model_id}")
async def api_delete_model(model_id: str):
    if not delete_model(model_id):
        raise HTTPException(status_code=404, detail="model not found")
    return {"status": "ok"}


@app.get("/api/models/{model_id}/prompts")
async def api_list_prompts(model_id: str):
    model = get_model(model_id)
    if not model:
        raise HTTPException(status_code=404, detail="model not found")
    return {"prompts": model.get("saved_prompts", [])}


@app.delete("/api/models/{model_id}/prompts/{prompt_id}")
async def api_delete_prompt(model_id: str, prompt_id: str):
    model = remove_prompt(model_id, prompt_id)
    if not model:
        raise HTTPException(status_code=404, detail="model not found")
    return {"prompts": model.get("saved_prompts", [])}


@app.post("/api/models/{model_id}/generate")
async def api_generate_model_prompt(model_id: str, payload: dict):
    model = get_model(model_id)
    if not model:
        raise HTTPException(status_code=404, detail="model not found")

    kind = str(payload.get("kind") or "image").strip().lower()
    try:
        days = int(payload.get("days", 7))
    except (TypeError, ValueError):
        days = 7
    days = max(1, min(days, 60))
    try:
        posts_per_day = int(payload.get("posts_per_day", 1))
    except (TypeError, ValueError):
        posts_per_day = 1
    posts_per_day = max(1, min(posts_per_day, 10))
    try:
        threads_per_day = int(payload.get("threads_per_day", 3))
    except (TypeError, ValueError):
        threads_per_day = 3
    threads_per_day = max(3, min(threads_per_day, 4))
    raw_platforms = payload.get("platforms")
    platforms = raw_platforms if isinstance(raw_platforms, list) and raw_platforms else ["instagram", "threads"]
    save_mode = str(payload.get("save_mode") or "append").strip().lower()
    start_date = _coerce_start_date(payload.get("start_date"))
    threads_provider = str(payload.get("threads_provider") or model.get("threads_provider") or "default").strip().lower()
    threads_safety_level = str(payload.get("threads_safety_level") or model.get("threads_safety_level") or "suggestive").strip().lower()
    if threads_provider not in {"default", "grok"}:
        threads_provider = "default"
    if threads_safety_level not in {"safe", "suggestive", "nsfw_soft"}:
        threads_safety_level = "suggestive"

    or_settings = load_settings()
    model_name = payload.get("model") or or_settings.get("default_model") or OPENROUTER_MODEL
    if not model_name:
        raise HTTPException(status_code=400, detail="OpenRouter model is not configured")
    temperature = float(payload.get("temperature", 0.6))

    profile_text = _profile_prompt(model)

    if kind == "image":
        instruction = (
            "Ты — промпт-инженер для генерации изображений (Nano Banana Pro). "
            "Сформируй 5 промптов для генерации, отражающих личность и визуальный стиль. "
            "Смысл каждого промпта: домашняя, естественная, непостановочная сцена; избегай студийного, рекламного и чрезмерно отполированного вида. "
            "Обязательно добавляй акцент на spontaneity/candid feel и допускай легкие бытовые несовершенства кадра (мягкий свет, легкий шум/blur, живой момент). "
            "Каждый prompt должен содержать: capture device (phone/camera), camera grip/holding style, ISO/light sensitivity, lighting setup, indoor room description, "
            "and shooting mode: either selfie (model holds camera/phone and looks into camera) OR fixed camera/tripod (model looks into camera or slightly aside). "
            "Добавляй quality/time tags в сам prompt: ultrarealistic, 8K, day/night/midday (выбирать уместно по сцене). "
            "Для каждого промпта верни JSON: title, prompt, negative_prompt, aspect_ratio, notes. "
            "Все поля (title/prompt/negative_prompt/notes) должны быть на английском языке. "
            "aspect_ratio должен быть одним из: 9:16, 4:3, 3:4."
        )
        response_format = {"type": "json_object"}
        user_task = f"Профиль:\n{profile_text}\n\nВерни JSON: {{\"prompts\":[...]}}"
    elif kind == "scene":
        outfit = str(payload.get("outfit") or "").strip()
        location = str(payload.get("location") or "").strip()
        aspect_ratio = str(payload.get("aspect_ratio") or "3:4").strip()
        instruction = (
            "You are a prompt engineer for image generation. "
            "Create ONE prompt that combines the character identity with a specific location and outfit. "
            "The prompt MUST explicitly instruct: use the FIRST reference image for identity and the SECOND reference image for location/background. "
            "Keep identity, face, and hairstyle consistent with the profile. "
            "The scene should look candid, home-made, spontaneous, and non-studio; avoid polished commercial/studio aesthetics. "
            "Include a natural imperfect snapshot feeling (everyday lighting, lived-in environment, slight realism imperfections). "
            "Return JSON: {\"location\":\"...\",\"outfit\":\"...\",\"prompt\":\"...\",\"negative_prompt\":\"...\",\"notes\":\"...\"}. "
            "All fields must be in English."
        )
        preference_lines = []
        if outfit:
            preference_lines.append(f"Outfit preference: {outfit}. Use it and keep it consistent.")
        else:
            preference_lines.append("Propose a suitable outfit and return it in the outfit field.")
        if location:
            preference_lines.append(f"Location preference: {location}. Use it and keep it consistent.")
        else:
            preference_lines.append("Propose a suitable location and return it in the location field.")
        if aspect_ratio:
            preference_lines.append(f"Aspect ratio: {aspect_ratio}.")
        user_task = (
            f"Character profile:\n{profile_text}\n\n"
            f"{' '.join(preference_lines)}\n"
            "Make sure the prompt is concrete, visual, and ready for a photorealistic image model."
        )
        response_format = {"type": "json_object"}
    elif kind == "calendar":
        start_date_str = start_date.isoformat()
        instruction = (
            "Ты — контент-стратег. Сформируй план публикаций для Instagram и Threads. "
            "Верни JSON с массивом days. Каждый элемент day содержит date, theme, instagram и threads. "
            "instagram: объект с caption, hashtags, media_prompt. "
            "threads: массив из 3-4 элементов, каждый с caption, hashtags, media_prompts. "
            "media_prompts must be an array of 1-2 photo prompts for the same text. "
            "Photo direction for all media prompts: candid home snapshots, spontaneous mood, non-professional phone-like realism, avoid studio/commercial look. "
            "Every media prompt must explicitly carry the idea of spontaneity and natural everyday imperfection. "
            "For each media prompt, include capture details: device, camera grip/holding style, ISO/light sensitivity, lighting, room/interior description, and camera placement. "
            "Camera placement must be either selfie (model holding camera/phone and looking into lens) or fixed camera/tripod (model looks into lens or slightly away). "
            "Include quality/time tags directly inside media prompts: ultrarealistic, 8K, and a fitting time tag (day/night/midday). "
            "Все тексты должны быть на английском языке. Контент строго фото (без видео/клипов/рилс)."
        )
        response_format = {"type": "json_object"}
        user_task = (
            f"Профиль:\n{profile_text}\n\n"
            f"Стартовая дата: {start_date_str}.\n"
            f"Платформы: {', '.join(platforms)}. "
            f"Горизонт: {days} дней. "
            f"Instagram: 1 фото в день (media_prompt обязателен). "
            f"Threads: {threads_per_day} поста в день, и для каждого поста 1-2 photo prompts в поле media_prompts.\n"
            "Все описания — только для фотографии (single photo). Не упоминай видео, клипы, reels.\n"
            "Все поля на английском языке.\n"
            "Даты должны быть последовательными, начиная со стартовой даты.\n"
            "Верни JSON: {\"days\":[{\"date\":\"YYYY-MM-DD\",\"theme\":\"...\",\"instagram\":{...},\"threads\":[...]}, ...]}"
        )
    else:
        instruction = (
            "Ты — креативный редактор. Составь style guide для модели: "
            "тон, ключевые слова, визуальные правила, запреты, примеры caption. "
            "Верни JSON: {\"style_guide\": \"...\", \"keywords\": [...], \"hashtags\": [...]}."
        )
        response_format = {"type": "json_object"}
        user_task = f"Профиль:\n{profile_text}\n\nВерни JSON."

    messages = [
        {"role": "system", "content": instruction},
        {"role": "user", "content": user_task},
    ]

    try:
        raw = await chat_completions(
            messages=messages,
            model=model_name,
            temperature=temperature,
            response_format=response_format,
            api_key=or_settings.get("api_key"),
            base_url=or_settings.get("base_url"),
            app_url=or_settings.get("app_url"),
            app_name=or_settings.get("app_name"),
        )
    except OpenRouterError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.exception("openrouter failed")
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")

    parsed = _try_parse_json(raw)
    if kind == "calendar":
        extracted_days = _extract_calendar_days(parsed)
        if extracted_days is None:
            fallback_parsed = _try_parse_json(raw)
            extracted_days = _extract_calendar_days(fallback_parsed)
            if parsed is None:
                parsed = fallback_parsed

        if extracted_days is None:
            extracted_days = []

        while len(extracted_days) < days:
            extracted_days.append({})

        normalized = []
        for idx in range(min(len(extracted_days), days)):
            item = extracted_days[idx]
            if not isinstance(item, dict):
                item = {}
            raw_threads = item.get("threads")
            thread_items = raw_threads if isinstance(raw_threads, list) else ([raw_threads] if raw_threads else [])
            item["threads"] = [_normalize_calendar_thread_item(entry) for entry in thread_items][: max(1, threads_per_day)]
            item["date"] = (start_date + timedelta(days=idx)).isoformat()
            normalized.append(item)

        if not isinstance(parsed, dict):
            parsed = {}
        parsed["days"] = normalized
        if "threads" in platforms and threads_provider == "grok":
            try:
                parsed["days"] = await _rewrite_threads_with_grok(
                    days=parsed["days"],
                    profile_text=profile_text,
                    start_date_str=start_date_str,
                    threads_per_day=threads_per_day,
                    safety_level=threads_safety_level,
                    api_key=or_settings.get("api_key"),
                    base_url=or_settings.get("base_url"),
                    app_url=or_settings.get("app_url"),
                    app_name=or_settings.get("app_name"),
                )
            except Exception:
                logger.exception("grok threads rewrite failed; fallback to default calendar threads")
    saved_prompts = None
    if kind == "image" and isinstance(parsed, dict) and isinstance(parsed.get("prompts"), list):
        prompts_payload = []
        allowed_ratios = {"9:16", "4:3", "3:4"}
        for item in parsed["prompts"]:
            if not isinstance(item, dict):
                continue
            ratio = str(item.get("aspect_ratio") or "").strip()
            if ratio not in allowed_ratios:
                ratio = "9:16"
            prompts_payload.append({
                "id": str(item.get("id") or os.urandom(6).hex()),
                "title": str(item.get("title") or "").strip(),
                "prompt": str(item.get("prompt") or "").strip(),
                "negative_prompt": str(item.get("negative_prompt") or "").strip(),
                "aspect_ratio": ratio,
                "notes": str(item.get("notes") or "").strip(),
            })
        if prompts_payload:
            updated = append_prompts(model_id, prompts_payload)
            if updated:
                saved_prompts = updated.get("saved_prompts", [])

    if kind == "calendar" and isinstance(parsed, dict) and isinstance(parsed.get("days"), list):
        if save_mode == "replace":
            replace_content_plan(model_id, parsed["days"])
        elif save_mode == "append":
            append_content_plan(model_id, parsed["days"])
    debug_store.add_openrouter_exchange(
        payload={"model": model_name, "temperature": temperature, "messages": messages},
        response_text=raw,
        meta={
            "mode": f"model:{kind}",
            "profile_id": model_id,
            "threads_provider": threads_provider if kind == "calendar" else "",
            "threads_safety_level": threads_safety_level if kind == "calendar" else "",
        },
    )
    return {"raw": raw, "data": parsed, "saved_prompts": saved_prompts}


@app.get("/api/gallery")
async def api_gallery_list(request: Request):
    user = _require_user(request)
    items = list_assets(user["id"])
    for item in items:
        item["url"] = f"/api/gallery/assets/{item['id']}/file"
    return {"items": items}


@app.post("/api/gallery/assets")
async def api_gallery_upload(request: Request, file: UploadFile = File(...)):
    user = _require_user(request)
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="file is required")
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="empty file")
    _, ext = os.path.splitext(file.filename)
    ext = ext.lstrip(".").lower() or "bin"
    filename = f"{uuid4().hex}.{ext}"
    storage_path = str((ASSETS_DIR / filename).resolve())
    with open(storage_path, "wb") as handle:
        handle.write(data)
    asset = create_asset(
        user_id=user["id"],
        file_name=filename,
        original_name=file.filename,
        mime=file.content_type or "",
        size=len(data),
        storage_path=storage_path,
    )
    asset["url"] = f"/api/gallery/assets/{asset['id']}/file"
    return {"item": asset, "items": list_assets(user["id"])}


@app.get("/api/gallery/assets/{asset_id}/file")
async def api_gallery_asset_file(request: Request, asset_id: str):
    user = _require_user(request)
    asset = get_asset(user["id"], asset_id)
    if not asset:
        raise HTTPException(status_code=404, detail="asset not found")
    if not asset.storage_path or not os.path.isfile(asset.storage_path):
        raise HTTPException(status_code=404, detail="file not found")
    return FileResponse(asset.storage_path, headers={"Cache-Control": "no-store, max-age=0"})


@app.put("/api/gallery/assets/{asset_id}/portrait")
async def api_gallery_set_portrait(request: Request, asset_id: str, payload: dict):
    user = _require_user(request)
    is_portrait = bool(payload.get("is_portrait", True))
    updated = set_portrait(user["id"], asset_id, is_portrait)
    if not updated:
        raise HTTPException(status_code=404, detail="asset not found")
    updated["url"] = f"/api/gallery/assets/{asset_id}/file"
    return {"item": updated}


@app.post("/api/gallery/assets/{asset_id}/tags")
async def api_gallery_add_tag(request: Request, asset_id: str, payload: dict):
    user = _require_user(request)
    tag_type = str(payload.get("type") or "").strip().lower()
    label = str(payload.get("label") or "").strip()
    source = str(payload.get("source") or "manual").strip().lower() or "manual"
    if not tag_type or not label:
        raise HTTPException(status_code=400, detail="type and label are required")
    updated = add_tag(user["id"], asset_id, tag_type, label, source)
    if not updated:
        raise HTTPException(status_code=404, detail="asset not found")
    updated["url"] = f"/api/gallery/assets/{asset_id}/file"
    return {"item": updated}


@app.delete("/api/gallery/assets/{asset_id}/tags/{tag_id}")
async def api_gallery_delete_tag(request: Request, asset_id: str, tag_id: str):
    user = _require_user(request)
    updated = delete_tag(user["id"], asset_id, tag_id)
    if not updated:
        raise HTTPException(status_code=404, detail="asset not found")
    updated["url"] = f"/api/gallery/assets/{asset_id}/file"
    return {"item": updated}


@app.put("/api/gallery/assets/{asset_id}/tags/{tag_id}")
async def api_gallery_update_tag(request: Request, asset_id: str, tag_id: str, payload: dict):
    user = _require_user(request)
    tag_type = str(payload.get("type") or "").strip().lower()
    label = str(payload.get("label") or "").strip()
    if not tag_type or not label:
        raise HTTPException(status_code=400, detail="type and label are required")
    updated = update_tag(user["id"], asset_id, tag_id, tag_type, label)
    if not updated:
        raise HTTPException(status_code=404, detail="asset or tag not found")
    updated["url"] = f"/api/gallery/assets/{asset_id}/file"
    return {"item": updated}


@app.post("/api/gallery/assets/{asset_id}/analyze")
async def api_gallery_analyze_asset(request: Request, asset_id: str, payload: dict):
    user = _require_user(request)
    kind = str(payload.get("kind") or "").strip().lower()
    model_id = str(payload.get("model_id") or "").strip()
    requested_model_name = "openrouter/auto"
    save_tag = bool(payload.get("save", True))
    if kind not in {"outfit", "location", "environment"}:
        raise HTTPException(status_code=400, detail="kind must be outfit, location, or environment")
    asset = get_asset(user["id"], asset_id)
    if not asset:
        raise HTTPException(status_code=404, detail="asset not found")
    if not asset.storage_path or not os.path.isfile(asset.storage_path):
        raise HTTPException(status_code=404, detail="file not found")
    image = _file_to_data_url(asset.storage_path)

    or_settings = load_settings()
    image_model = str(or_settings.get("image_model") or "").strip() or OPENROUTER_IMAGE_MODEL
    default_model = str(or_settings.get("default_model") or "").strip() or OPENROUTER_MODEL
    model_candidates: list[str] = []
    for candidate in (requested_model_name, image_model, default_model):
        candidate = str(candidate or "").strip()
        if candidate and candidate not in model_candidates:
            model_candidates.append(candidate)
    if not model_candidates:
        raise HTTPException(status_code=400, detail="OpenRouter model is not configured")

    profile_text = ""
    if model_id:
        model = get_model(model_id)
        if not model:
            raise HTTPException(status_code=404, detail="model not found")
        profile_text = _profile_prompt(model)

    if kind == "outfit":
        instruction = (
            "You are a fashion analyst. Describe only clothing, accessories, footwear, colors, materials, and patterns. "
            "Do NOT describe the face, body, pose, or background. Output JSON: {\"outfit\":\"...\"} in English."
        )
        user_text = "Describe the outfit seen in the image."
    elif kind == "environment":
        instruction = (
            "You are an environment analyst. Describe only the surroundings: place, interior/exterior, objects, lighting, "
            "time of day, weather, colors, and atmosphere. Do NOT describe the person or clothing. "
            "Output JSON: {\"environment\":\"...\"} in English."
        )
        user_text = "Describe the environment/background seen in the image."
    else:
        instruction = (
            "You are a location analyst. Describe only the environment/background: place, architecture, lighting, time of day, "
            "weather, colors, and atmosphere. Do NOT describe the person or clothing. Output JSON: {\"location\":\"...\"} in English."
        )
        user_text = "Describe the location/background seen in the image."

    if profile_text:
        instruction = f"{instruction}\nCharacter profile (for consistency):\n{profile_text}"

    messages = [
        {"role": "system", "content": instruction},
        {
            "role": "user",
            "content": [
                {"type": "text", "text": user_text},
                {"type": "image_url", "image_url": {"url": image}},
            ],
        },
    ]

    started = time.monotonic()
    attempted_models: list[str] = []
    used_model: str | None = None
    raw: dict | None = None
    last_exc: Exception | None = None
    try:
        for candidate in model_candidates:
            attempted_models.append(candidate)
            try:
                raw = await chat_completions_full(
                    messages=messages,
                    model=candidate,
                    temperature=0.2,
                    response_format={"type": "json_object"},
                    api_key=or_settings.get("api_key"),
                    base_url=or_settings.get("base_url"),
                    app_url=or_settings.get("app_url"),
                    app_name=or_settings.get("app_name"),
                )
                used_model = candidate
                break
            except OpenRouterError as exc:
                last_exc = exc
                message = str(exc).lower()
                if "no endpoints found that support image input" in message or "image input" in message:
                    continue
                raise HTTPException(status_code=400, detail=str(exc))
        if raw is None:
            detail = str(last_exc) if last_exc else "No vision model can process image input"
            raise HTTPException(status_code=400, detail=detail)
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("openrouter vision failed")
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")

    duration_ms = int((time.monotonic() - started) * 1000)
    debug_store.add_openrouter_exchange(
        payload={
            "model": used_model,
            "temperature": 0.2,
            "messages": _redact_image_payload(messages),
            "response_format": {"type": "json_object"},
        },
        response_text=str(raw),
        meta={
            "mode": f"gallery:{kind}",
            "profile_id": model_id,
            "duration_ms": duration_ms,
            "requested_model": requested_model_name,
            "attempted_models": attempted_models,
        },
    )

    parsed = _try_parse_json(_extract_text_response(raw if isinstance(raw, dict) else {}) or "")
    result: dict = {}
    if isinstance(parsed, dict):
        result = parsed
    tag_value = ""
    if kind == "outfit":
        tag_value = str(result.get("outfit") or "").strip()
        if not tag_value:
            tag_value = _extract_text_response(raw if isinstance(raw, dict) else {}) or ""
        result = {"outfit": tag_value.strip() if tag_value else ""}
    elif kind == "environment":
        tag_value = str(result.get("environment") or "").strip()
        if not tag_value:
            tag_value = _extract_text_response(raw if isinstance(raw, dict) else {}) or ""
        result = {"environment": tag_value.strip() if tag_value else ""}
    else:
        tag_value = str(result.get("location") or "").strip()
        if not tag_value:
            tag_value = _extract_text_response(raw if isinstance(raw, dict) else {}) or ""
        result = {"location": tag_value.strip() if tag_value else ""}

    updated = None
    if save_tag and tag_value:
        updated = add_tag(user["id"], asset_id, kind, tag_value.strip(), source="llm")
        if updated:
            updated["url"] = f"/api/gallery/assets/{asset_id}/file"
    return {"result": result, "model": used_model, "item": updated, "attempted_models": attempted_models}


def _normalize_auto_preset_sections(sections_raw, has_portrait: bool) -> list[dict]:
    allowed_tag_types = {"outfit", "location", "phone", "environment"}
    label_map = {
        "portrait": "Портрет",
        "outfit": "Одежда",
        "location": "Локация",
        "phone": "Телефон",
        "environment": "Окружение",
    }
    normalized: list[dict] = []
    used_keys: set[str] = set()

    for idx, entry in enumerate(sections_raw or []):
        if not isinstance(entry, dict):
            continue
        raw_type = str(entry.get("type") or "").strip().lower()
        raw_tag_type = str(entry.get("tag_type") or "").strip().lower()
        if raw_type == "portrait":
            section_type = "portrait"
            tag_type = ""
        else:
            section_type = "tag"
            tag_type = raw_tag_type or raw_type
            if tag_type not in allowed_tag_types:
                continue

        key = str(entry.get("key") or "").strip().lower().replace(" ", "_")
        if not key:
            key = "portrait" if section_type == "portrait" else tag_type
        if not key:
            key = f"section_{idx + 1}"
        base_key = key
        suffix = 2
        while key in used_keys:
            key = f"{base_key}_{suffix}"
            suffix += 1
        used_keys.add(key)

        label = str(entry.get("label") or "").strip()
        if not label:
            label = label_map["portrait"] if section_type == "portrait" else label_map.get(tag_type, key)

        try:
            max_items = int(entry.get("max", 1))
        except Exception:
            max_items = 1
        max_items = max(1, min(max_items, 3))

        normalized_entry = {
            "key": key,
            "label": label,
            "type": section_type,
            "required": bool(entry.get("required", False)),
            "max": max_items,
        }
        if section_type == "tag":
            normalized_entry["tag_type"] = tag_type
        normalized.append(normalized_entry)

    if has_portrait and not any(item.get("type") == "portrait" for item in normalized):
        normalized.insert(0, {"key": "portrait", "label": "Портрет", "type": "portrait", "required": True, "max": 1})

    if not normalized:
        fallback = []
        if has_portrait:
            fallback.append({"key": "portrait", "label": "Портрет", "type": "portrait", "required": True, "max": 1})
        fallback.append({"key": "location", "label": "Локация", "type": "tag", "tag_type": "location", "required": False, "max": 1})
        fallback.append({"key": "outfit", "label": "Одежда", "type": "tag", "tag_type": "outfit", "required": False, "max": 1})
        normalized = fallback

    return normalized


def _has_meaningful_text(value: str) -> bool:
    text = str(value or "").strip().lower()
    if not text:
        return False
    negative_markers = {
        "none",
        "n/a",
        "na",
        "null",
        "unknown",
        "not visible",
        "no phone",
        "no smartphone",
        "нет",
        "не видно",
        "не виден",
        "не определяется",
        "отсутствует",
    }
    if text in negative_markers:
        return False
    for marker in negative_markers:
        if marker in text and len(text) <= 48:
            return False
    return True


def _looks_minimal_environment(value: str) -> bool:
    text = str(value or "").strip().lower()
    if not text:
        return True
    minimal_markers = (
        "plain wall",
        "blank wall",
        "solid wall",
        "wall only",
        "крупный план",
        "только лицо",
        "однотонная стена",
        "только стена",
        "close-up",
    )
    if any(marker in text for marker in minimal_markers) and len(text) <= 120:
        return True
    return False


def _should_keep_optional_section(tag_type: str, analysis: dict | None, tag_hints: dict | None) -> bool:
    details = analysis if isinstance(analysis, dict) else {}
    hints = tag_hints if isinstance(tag_hints, dict) else {}
    tag_key = str(tag_type or "").strip().lower()
    analysis_value = str(details.get(tag_key) or "")
    has_analysis_signal = _has_meaningful_text(analysis_value)
    has_tag_signal = bool(hints.get(tag_key)) if isinstance(hints.get(tag_key), list) else False
    if tag_key == "environment" and has_analysis_signal and not has_tag_signal:
        if _looks_minimal_environment(analysis_value):
            return False
    return has_analysis_signal or has_tag_signal


def _filter_auto_sections_by_signals(
    sections: list[dict],
    analysis: dict | None = None,
    tag_hints: dict | None = None,
) -> list[dict]:
    if not sections:
        return sections
    keep_phone = _should_keep_optional_section("phone", analysis, tag_hints)
    keep_environment = _should_keep_optional_section("environment", analysis, tag_hints)
    return [
        section
        for section in sections
        if not (
            (str(section.get("tag_type") or "").strip().lower() == "phone" and not keep_phone)
            or (str(section.get("tag_type") or "").strip().lower() == "environment" and not keep_environment)
        )
    ]


def _build_auto_default_prompt(sections: list[dict], core_action: str = "") -> str:
    seed = (
        (core_action or "").strip()
        or "Use the preset source photo as the base shot and perform character replacement."
    )
    lines = [
        seed,
        "Keep pose, action, camera angle, framing, and scene layout from the preset source photo.",
        "Do not describe clothing, location, environment, phone, colors, lighting, or background objects here; these come from tagged references.",
    ]
    has_portrait = any(str(item.get("type") or "") == "portrait" for item in sections)
    if has_portrait:
        lines.append("Identity consistency must come from the portrait reference section only.")
    return "\n".join(lines)


def _normalize_format_note(raw_value: str) -> str:
    value = str(raw_value or "").strip()
    if not value:
        return ""
    ratio_match = re.fullmatch(r"(\d+)\s*[xX:/]\s*(\d+)", value)
    if ratio_match:
        value = f"{ratio_match.group(1)}:{ratio_match.group(2)}"
    value = re.sub(r"^\s*format\s*note\s*:\s*", "", value, flags=re.IGNORECASE).strip()
    return value


def _default_format_note_for_sections(sections_raw: list[dict] | None) -> str:
    sections = sections_raw or []
    has_phone = False
    has_portrait = False
    for section in sections:
        if not isinstance(section, dict):
            continue
        section_type = str(section.get("type") or "").strip().lower()
        section_tag_type = str(section.get("tag_type") or "").strip().lower()
        if section_type == "portrait":
            has_portrait = True
        if section_tag_type == "phone":
            has_phone = True
    if has_phone:
        return "3:4 vertical"
    if has_portrait and len(sections) <= 2:
        return "4:5 vertical"
    return "2:3 vertical"


def _extract_preset_format_note(schema: dict | None, sections_raw: list[dict] | None = None) -> str:
    data = schema if isinstance(schema, dict) else {}
    for key in ("format_note", "output_format", "frame_format", "aspect_ratio", "ratio"):
        value = _normalize_format_note(str(data.get(key) or ""))
        if value:
            return value
    return _default_format_note_for_sections(sections_raw)


def _normalize_seedream_size(value: str) -> str:
    normalized = str(value or "").strip().lower().replace("x", "*").replace(":", "*")
    match = re.fullmatch(r"(\d{3,5})\*(\d{3,5})", normalized)
    if not match:
        return ""
    width = int(match.group(1))
    height = int(match.group(2))
    if width < 256 or height < 256:
        return ""
    return f"{width}*{height}"


def _seedream_size_from_format_note(format_note: str) -> str:
    note = _normalize_format_note(format_note)
    if note == "2:3":
        return "1664*2432"
    if note == "3:4":
        return "1536*2048"
    if note == "4:5":
        return "1536*1920"
    if note == "9:16":
        return "1536*2736"
    return "1664*2432"


def _decode_data_url_bytes(value: str) -> tuple[bytes, str]:
    raw = str(value or "").strip()
    match = re.fullmatch(r"data:([^;,]+)?;base64,(.+)", raw, re.IGNORECASE | re.DOTALL)
    if not match:
        raise HTTPException(status_code=400, detail="OpenRouter returned unsupported image payload")
    mime = str(match.group(1) or "").strip().lower() or "image/png"
    try:
        data = base64.b64decode(match.group(2), validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid OpenRouter image payload: {type(exc).__name__}: {exc}")
    if not data:
        raise HTTPException(status_code=400, detail="OpenRouter returned an empty image payload")
    return data, mime


def _extract_openrouter_image_payload(data: dict) -> tuple[str, str]:
    choices = data.get("choices") if isinstance(data, dict) else None
    first_choice = choices[0] if isinstance(choices, list) and choices else {}
    message = first_choice.get("message") if isinstance(first_choice, dict) else {}

    images = message.get("images") if isinstance(message, dict) else None
    if isinstance(images, list):
        for item in images:
            if not isinstance(item, dict):
                continue
            image_url = item.get("image_url")
            if isinstance(image_url, dict):
                raw_url = str(image_url.get("url") or "").strip()
                if raw_url:
                    return raw_url, "message.images"
            raw_url = str(item.get("url") or item.get("data") or "").strip()
            if raw_url:
                return raw_url, "message.images"

    content = message.get("content") if isinstance(message, dict) else None
    if isinstance(content, list):
        for item in content:
            if not isinstance(item, dict):
                continue
            item_type = str(item.get("type") or "").strip().lower()
            if item_type not in {"image_url", "output_image", "image"}:
                continue
            image_url = item.get("image_url")
            if isinstance(image_url, dict):
                raw_url = str(image_url.get("url") or "").strip()
                if raw_url:
                    return raw_url, "message.content"
            raw_url = str(item.get("url") or item.get("data") or "").strip()
            if raw_url:
                return raw_url, "message.content"

    raise HTTPException(status_code=400, detail="OpenRouter response does not contain a generated image")


async def _openrouter_generate_image(
    prompt: str,
    image_refs: list[str],
    size: str,
    *,
    api_key: str,
    base_url: str,
    app_url: str,
    app_name: str,
    model: str,
) -> tuple[bytes, str, str | None]:
    if not api_key:
        raise HTTPException(status_code=400, detail="OpenRouter API key is not configured")
    if not model:
        raise HTTPException(status_code=400, detail="OpenRouter image model is not configured")
    if not prompt.strip():
        raise HTTPException(status_code=400, detail="Prompt is empty")
    if not image_refs:
        raise HTTPException(status_code=400, detail="No references available for this prompt")

    user_content: list[dict] = [{"type": "text", "text": prompt.strip()}]
    for ref in image_refs:
        user_content.append({"type": "image_url", "image_url": {"url": ref}})

    messages = [{"role": "user", "content": user_content}]
    attempts = (
        {"modalities": ["image", "text"], "image_config": {"size": size}},
        {"modalities": ["image"], "image_config": {"size": size}},
    )

    last_exc: Exception | None = None
    for attempt in attempts:
        try:
            response = await chat_completions_full(
                messages=messages,
                model=model,
                temperature=0.2,
                modalities=attempt["modalities"],
                image_config=attempt["image_config"],
                timeout_seconds=180,
                api_key=api_key,
                base_url=base_url,
                app_url=app_url,
                app_name=app_name,
            )
            image_payload, source = _extract_openrouter_image_payload(response if isinstance(response, dict) else {})
            if image_payload.startswith("data:"):
                data, mime = _decode_data_url_bytes(image_payload)
                return data, mime, None
            if image_payload.startswith("http://") or image_payload.startswith("https://"):
                async with httpx.AsyncClient(timeout=httpx.Timeout(120.0)) as client:
                    downloaded = await client.get(image_payload)
                if downloaded.status_code >= 400:
                    raise HTTPException(status_code=400, detail=f"Failed to download OpenRouter image: HTTP {downloaded.status_code}")
                mime = str(downloaded.headers.get("content-type") or "").split(";")[0].strip().lower()
                data = downloaded.content or b""
                if not data:
                    raise HTTPException(status_code=400, detail="Downloaded OpenRouter image is empty")
                if not mime.startswith("image/"):
                    mime = _guess_image_mime(data)
                return data, mime, image_payload
            raise HTTPException(status_code=400, detail=f"Unsupported OpenRouter image payload from {source}")
        except HTTPException:
            raise
        except OpenRouterError as exc:
            last_exc = exc
            continue
        except Exception as exc:
            last_exc = exc
            continue

    raise HTTPException(status_code=400, detail=f"OpenRouter image generation failed: {last_exc or 'unknown error'}")


async def _wavespeed_generate_image(
    prompt: str,
    image_refs: list[str],
    size: str,
) -> str:
    if not WAVESPEED_API_KEY:
        raise HTTPException(status_code=400, detail="WAVESPEED_API_KEY is not configured")
    if not prompt.strip():
        raise HTTPException(status_code=400, detail="Prompt is empty")
    if not image_refs:
        raise HTTPException(status_code=400, detail="No references available for this prompt")

    submit_payload = {
        "enable_base64_output": False,
        "enable_sync_mode": False,
        "images": image_refs,
        "prompt": prompt.strip(),
        "size": size,
    }
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {WAVESPEED_API_KEY}",
    }
    timeout = httpx.Timeout(90.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        try:
            submit = await client.post(
                f"{WAVESPEED_BASE_URL}/bytedance/seedream-v5.0-lite/edit",
                headers=headers,
                content=json.dumps(submit_payload),
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"WaveSpeed submit failed: {type(exc).__name__}: {exc}")

        if submit.status_code >= 400:
            detail = submit.text[:600]
            raise HTTPException(status_code=400, detail=f"WaveSpeed submit error {submit.status_code}: {detail}")

        submit_json = submit.json()
        submit_data = submit_json.get("data") if isinstance(submit_json, dict) else None
        request_id = str((submit_data or {}).get("id") or "").strip()
        if not request_id:
            raise HTTPException(status_code=400, detail="WaveSpeed response has no request id")

        poll_url = f"{WAVESPEED_BASE_URL}/predictions/{request_id}/result"
        started = time.monotonic()
        last_status = ""
        while time.monotonic() - started <= 180:
            await asyncio.sleep(0.35)
            try:
                poll = await client.get(poll_url, headers={"Authorization": f"Bearer {WAVESPEED_API_KEY}"})
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"WaveSpeed poll failed: {type(exc).__name__}: {exc}")
            if poll.status_code >= 400:
                detail = poll.text[:400]
                raise HTTPException(status_code=400, detail=f"WaveSpeed poll error {poll.status_code}: {detail}")
            poll_json_raw = poll.json()
            poll_json = poll_json_raw if isinstance(poll_json_raw, dict) else {}
            result = poll_json.get("data") if isinstance(poll_json, dict) else {}
            status = str((result or {}).get("status") or "").strip().lower()
            if status:
                last_status = status
            if status == "completed":
                outputs = (result or {}).get("outputs") or []
                first = outputs[0] if isinstance(outputs, list) and outputs else ""
                output_url = str(first or "").strip()
                if not output_url:
                    raise HTTPException(status_code=400, detail="WaveSpeed completed without output URL")
                return output_url
            if status == "failed":
                err = str((result or {}).get("error") or "unknown error")
                raise HTTPException(status_code=400, detail=f"WaveSpeed generation failed: {err}")
        raise HTTPException(status_code=400, detail=f"WaveSpeed timeout, last status: {last_status or 'processing'}")


def _collect_asset_tag_hints(asset_data: dict) -> dict:
    hints = {"outfit": [], "location": [], "environment": [], "phone": []}
    for tag in asset_data.get("tags", []) or []:
        if not isinstance(tag, dict):
            continue
        t_type = str(tag.get("type") or "").strip().lower()
        label = str(tag.get("label") or "").strip()
        if t_type in hints and label:
            hints[t_type].append(label)
    return hints


@app.post("/api/gallery/assets/{asset_id}/analyze_to_preset")
async def api_gallery_analyze_to_preset(request: Request, asset_id: str, payload: dict):
    user = _require_user(request)
    action = str(payload.get("action") or "preview").strip().lower()
    if action not in {"preview", "accept"}:
        raise HTTPException(status_code=400, detail="action must be preview or accept")

    if action == "accept":
        confirm = bool(payload.get("confirm", False))
        if not confirm:
            raise HTTPException(status_code=400, detail="confirmation required")
        raw_draft = payload.get("draft")
        if not isinstance(raw_draft, dict):
            raise HTTPException(status_code=400, detail="draft is required")

        raw_schema = raw_draft.get("schema") if isinstance(raw_draft.get("schema"), dict) else {}
        raw_sections = raw_schema.get("sections") if isinstance(raw_schema.get("sections"), list) else []
        raw_analysis = raw_draft.get("analysis") if isinstance(raw_draft.get("analysis"), dict) else {}
        accept_asset_data = next((item for item in list_assets(user["id"]) if item.get("id") == asset_id), None) or {}
        accept_tag_hints = _collect_asset_tag_hints(accept_asset_data)
        has_portrait = bool(raw_analysis.get("portrait_hint", False))
        normalized_sections = _normalize_auto_preset_sections(raw_sections, has_portrait=has_portrait)
        normalized_sections = _filter_auto_sections_by_signals(
            normalized_sections,
            analysis=raw_analysis,
            tag_hints=accept_tag_hints,
        )
        core_action = str(raw_analysis.get("core_action") or "").strip()
        default_prompt = str(raw_schema.get("default_prompt") or "").strip() or _build_auto_default_prompt(normalized_sections, core_action=core_action)
        format_note = _extract_preset_format_note(raw_schema, normalized_sections)
        preset_name = str(raw_draft.get("name") or "").strip() or "Авто пресет"
        preset_description = str(raw_draft.get("description") or "").strip() or "Сгенерирован автоматически из анализа изображения."

        schema = {
            "version": 1,
            "default_prompt": default_prompt,
            "format_note": format_note,
            "pose_ref_asset_id": asset_id,
            "pose_ref_label": "Поза (из пресета)",
            "json_seed": {
                "source_asset_id": asset_id,
                "pose_ref_label": "Поза (из пресета)",
                "analysis": raw_analysis,
            },
            "sections": normalized_sections,
        }
        preset_id = f"preset_auto_{datetime.utcnow().strftime('%Y%m%d_%H%M%S')}_{uuid4().hex[:6]}"
        created_preset = create_preset(
            preset_id=preset_id,
            name=preset_name,
            description=preset_description,
            schema=schema,
        )
        used_marked = 0
        try:
            used_marked = mark_assets_as_used(user["id"], [asset_id])
        except Exception:
            logger.exception("failed to mark source asset as used for analyze_to_preset")
        return {"stage": "accepted", "preset": created_preset, "used_marked": used_marked}

    asset = get_asset(user["id"], asset_id)
    if not asset:
        raise HTTPException(status_code=404, detail="asset not found")
    if not asset.storage_path or not os.path.isfile(asset.storage_path):
        raise HTTPException(status_code=404, detail="file not found")

    asset_data = next((item for item in list_assets(user["id"]) if item.get("id") == asset_id), None) or {}
    tag_hints = _collect_asset_tag_hints(asset_data)
    is_portrait = bool(asset_data.get("is_portrait") or asset.is_portrait)
    image = _file_to_data_url(asset.storage_path)

    or_settings = load_settings()
    requested_model_name = "openrouter/auto"
    image_model = str(or_settings.get("image_model") or "").strip() or OPENROUTER_IMAGE_MODEL
    default_model = str(or_settings.get("default_model") or "").strip() or OPENROUTER_MODEL

    vision_models: list[str] = []
    for candidate in (requested_model_name, image_model, default_model):
        candidate = str(candidate or "").strip()
        if candidate and candidate not in vision_models:
            vision_models.append(candidate)

    phase1_messages = [
        {
            "role": "system",
            "content": (
                "You are a multimodal analyst for image prompt engineering. "
                "Analyze the image and return strict JSON in English with keys: "
                "{\"summary\":\"...\",\"portrait_hint\":true|false,"
                "\"outfit\":\"...\",\"location\":\"...\",\"environment\":\"...\",\"phone\":\"...\"}. "
                "Set phone/environment to empty string if they are not clearly visible."
            ),
        },
        {
            "role": "user",
            "content": [
                {"type": "text", "text": "Analyze this image and produce structured fields for a future prompt preset."},
                {"type": "image_url", "image_url": {"url": image}},
            ],
        },
    ]

    attempted_models: list[str] = []
    used_vision_model: str | None = None
    phase1_parsed: dict = {}
    phase1_raw: dict | None = None
    last_exc: Exception | None = None

    try:
        for candidate in vision_models:
            attempted_models.append(candidate)
            try:
                phase1_raw = await chat_completions_full(
                    messages=phase1_messages,
                    model=candidate,
                    temperature=0.2,
                    response_format={"type": "json_object"},
                    api_key=or_settings.get("api_key"),
                    base_url=or_settings.get("base_url"),
                    app_url=or_settings.get("app_url"),
                    app_name=or_settings.get("app_name"),
                )
                used_vision_model = candidate
                text = _extract_text_response(phase1_raw if isinstance(phase1_raw, dict) else {}) or str(phase1_raw or "")
                parsed = _try_parse_json(text)
                if isinstance(parsed, dict):
                    phase1_parsed = parsed
                break
            except OpenRouterError as exc:
                last_exc = exc
                message = str(exc).lower()
                if "no endpoints found that support image input" in message or "image input" in message:
                    continue
                continue
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("analyze_to_preset phase1 failed")
        last_exc = exc

    descriptor = {
        "summary": str(phase1_parsed.get("summary") or "").strip(),
        "portrait_hint": bool(phase1_parsed.get("portrait_hint", False) or is_portrait),
        "outfit": str(phase1_parsed.get("outfit") or "").strip(),
        "location": str(phase1_parsed.get("location") or "").strip(),
        "environment": str(phase1_parsed.get("environment") or "").strip(),
        "phone": str(phase1_parsed.get("phone") or "").strip(),
    }

    if not descriptor["outfit"] and tag_hints["outfit"]:
        descriptor["outfit"] = tag_hints["outfit"][0]
    if not descriptor["location"] and tag_hints["location"]:
        descriptor["location"] = tag_hints["location"][0]
    if not descriptor["environment"] and tag_hints["environment"]:
        descriptor["environment"] = tag_hints["environment"][0]
    if not descriptor["phone"] and tag_hints["phone"]:
        descriptor["phone"] = tag_hints["phone"][0]

    text_models: list[str] = []
    for candidate in (default_model, OPENROUTER_MODEL, used_vision_model):
        candidate = str(candidate or "").strip()
        if candidate and candidate not in text_models:
            text_models.append(candidate)

    core_action = ""
    core_messages = [
        {
            "role": "system",
            "content": (
                "Extract only core action/pose/composition from the input. "
                "Return strict JSON: {\"core_action\":\"...\"}. "
                "Rules: one short English sentence; mention only pose/action/framing; "
                "do NOT mention clothing, location, environment, phone, colors, lighting, or background objects."
            ),
        },
        {
            "role": "user",
            "content": (
                "Summary:\n"
                f"{descriptor['summary']}\n\n"
                "Structured fields (must be excluded from core_action):\n"
                f"{json.dumps({'outfit': descriptor['outfit'], 'location': descriptor['location'], 'environment': descriptor['environment'], 'phone': descriptor['phone']}, ensure_ascii=False)}"
            ),
        },
    ]
    for candidate in text_models:
        try:
            core_raw = await chat_completions(
                messages=core_messages,
                model=candidate,
                temperature=0.1,
                response_format={"type": "json_object"},
                api_key=or_settings.get("api_key"),
                base_url=or_settings.get("base_url"),
                app_url=or_settings.get("app_url"),
                app_name=or_settings.get("app_name"),
            )
            core_parsed = _try_parse_json(core_raw)
            if isinstance(core_parsed, dict):
                core_action = str(core_parsed.get("core_action") or "").strip()
            if core_action:
                break
        except Exception:
            continue
    if not core_action:
        core_action = "Recreate the same pose and framing from the identity reference."
    descriptor["core_action"] = core_action

    phase2_prompt = {
        "portrait_hint": descriptor["portrait_hint"],
        "summary": descriptor["summary"],
        "core_action_seed": core_action,
        "fields": {
            "outfit": descriptor["outfit"],
            "location": descriptor["location"],
            "environment": descriptor["environment"],
            "phone": descriptor["phone"],
        },
        "requirements": {
            "sections_format": "Use section type portrait or tag; tag_type must be one of outfit/location/phone/environment.",
            "language": "name/description should be Russian; default_prompt should be English.",
            "default_prompt_focus": "default_prompt must describe only pose/action/framing and must avoid outfit/location/environment/phone details.",
            "max_per_section": "1..3",
        },
    }

    phase2_messages = [
        {
            "role": "system",
            "content": (
                "You create prompt preset schemas. "
                "Return strict JSON with keys: "
                "{\"name\":\"...\",\"description\":\"...\",\"default_prompt\":\"...\","
                "\"sections\":[{\"key\":\"...\",\"label\":\"...\",\"type\":\"portrait|tag\","
                "\"tag_type\":\"outfit|location|phone|environment\",\"required\":true,\"max\":1}]}. "
                "If section type is portrait, omit tag_type. "
                "Keep schema practical and concise. "
                "Include phone section only if analysis.phone clearly indicates a visible phone. "
                "Include environment section only if analysis.environment clearly indicates visible surrounding details. "
                "Very important: default_prompt must contain only core pose/action/framing and must NOT duplicate "
                "details from outfit/location/environment/phone fields."
            ),
        },
        {
            "role": "user",
            "content": (
                "Build a robust preset schema using this analysis JSON:\n"
                f"{json.dumps(phase2_prompt, ensure_ascii=False)}"
            ),
        },
    ]

    phase2_parsed: dict = {}
    used_text_model: str | None = None
    phase2_raw = ""

    for candidate in text_models:
        try:
            phase2_raw = await chat_completions(
                messages=phase2_messages,
                model=candidate,
                temperature=0.3,
                response_format={"type": "json_object"},
                api_key=or_settings.get("api_key"),
                base_url=or_settings.get("base_url"),
                app_url=or_settings.get("app_url"),
                app_name=or_settings.get("app_name"),
            )
            used_text_model = candidate
            parsed = _try_parse_json(phase2_raw)
            if isinstance(parsed, dict):
                phase2_parsed = parsed
            break
        except OpenRouterError:
            continue
        except Exception:
            continue

    normalized_sections = _normalize_auto_preset_sections(
        phase2_parsed.get("sections") if isinstance(phase2_parsed.get("sections"), list) else [],
        has_portrait=bool(descriptor["portrait_hint"]),
    )
    normalized_sections = _filter_auto_sections_by_signals(normalized_sections, analysis=descriptor, tag_hints=tag_hints)
    default_prompt = str(phase2_parsed.get("default_prompt") or "").strip() or _build_auto_default_prompt(normalized_sections, core_action=core_action)
    format_note = _extract_preset_format_note(phase2_parsed, normalized_sections)
    preset_name = str(phase2_parsed.get("name") or "").strip()
    if not preset_name:
        base_name = asset_data.get("original_name") or asset_data.get("file_name") or asset_id[:8]
        preset_name = f"Авто пресет: {base_name}"
    preset_description = str(phase2_parsed.get("description") or "").strip()
    if not preset_description:
        preset_description = "Сгенерирован автоматически из анализа изображения."

    draft_payload = {
        "name": preset_name,
        "description": preset_description,
        "schema": {
            "version": 1,
            "default_prompt": default_prompt,
            "format_note": format_note,
            "pose_ref_asset_id": asset_id,
            "pose_ref_label": "Поза (из пресета)",
            "json_seed": {
                "source_asset_id": asset_id,
                "pose_ref_label": "Поза (из пресета)",
                "analysis": descriptor,
            },
            "sections": normalized_sections,
        },
        "analysis": descriptor,
    }

    debug_store.add_openrouter_exchange(
        payload={
            "phase1_model": used_vision_model,
            "phase2_model": used_text_model,
            "asset_id": asset_id,
            "attempted_models": attempted_models,
            "messages": _redact_image_payload(phase1_messages),
        },
        response_text=str({"phase1": phase1_parsed, "phase2": phase2_parsed}),
        meta={
            "mode": "gallery:analyze_to_preset_preview",
            "user_id": user["id"],
            "asset_id": asset_id,
            "fallback_used": not bool(phase2_parsed),
            "phase1_error": str(last_exc) if last_exc else "",
        },
    )

    return {
        "stage": "preview",
        "draft": draft_payload,
        "analysis": descriptor,
        "models": {
            "vision": used_vision_model,
            "text": used_text_model,
            "attempted_vision": attempted_models,
        },
    }


@app.get("/api/prompt/presets")
async def api_prompt_presets():
    return {"presets": list_presets()}


@app.delete("/api/prompt/presets/{preset_id}")
async def api_prompt_delete_preset(preset_id: str):
    ok, reason = delete_preset(str(preset_id or "").strip())
    if ok:
        return {"ok": True, "mode": reason}
    raise HTTPException(status_code=404, detail="preset not found")


@app.put("/api/prompt/presets/{preset_id}")
async def api_prompt_update_preset(preset_id: str, payload: dict):
    raw_schema = payload.get("schema")
    raw_name = payload.get("name")
    raw_description = payload.get("description")
    if raw_schema is not None and not isinstance(raw_schema, dict):
        raise HTTPException(status_code=400, detail="schema must be an object")
    updated = update_preset(
        str(preset_id or "").strip(),
        name=raw_name if raw_name is not None else None,
        description=raw_description if raw_description is not None else None,
        schema=raw_schema if raw_schema is not None else None,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="preset not found")
    return {"preset": updated}


@app.get("/api/prompt/builds")
async def api_prompt_builds(request: Request):
    user = _require_user(request)
    return {"builds": list_prompt_builds(user["id"])}


@app.post("/api/prompt/build")
async def api_prompt_build(request: Request, payload: dict):
    user = _require_user(request)
    preset_id = str(payload.get("preset_id") or "").strip()
    title = str(payload.get("title") or "").strip()
    user_prompt = str(payload.get("prompt") or "").strip()
    selections = payload.get("selections") or {}
    model_name = str(payload.get("model") or "").strip()
    build_mode = str(payload.get("build_mode") or "refs").strip().lower()
    if not preset_id:
        raise HTTPException(status_code=400, detail="preset_id is required")
    if not isinstance(selections, dict):
        raise HTTPException(status_code=400, detail="selections must be an object")
    if build_mode not in {"refs", "text"}:
        raise HTTPException(status_code=400, detail="build_mode must be refs or text")

    presets = {preset["id"]: preset for preset in list_presets()}
    preset = presets.get(preset_id)
    if not preset:
        raise HTTPException(status_code=404, detail="preset not found")
    preset_schema = preset.get("schema") if isinstance(preset.get("schema"), dict) else {}
    preset_default_prompt = str((preset_schema or {}).get("default_prompt") or "").strip()
    preset_format_note = _extract_preset_format_note(preset_schema, preset_schema.get("sections"))
    if not user_prompt and not preset_default_prompt:
        raise HTTPException(status_code=400, detail="prompt is required")
    effective_prompt = user_prompt
    if preset_default_prompt:
        if user_prompt:
            effective_prompt = (
                f"{preset_default_prompt}\n\n"
                f"Дополнительные требования пользователя:\n{user_prompt}"
            )
        else:
            effective_prompt = preset_default_prompt

    assets = list_assets(user["id"])
    asset_map = {asset["id"]: asset for asset in assets}
    refs_payload = []
    ref_index = 0
    for section in preset.get("schema", {}).get("sections", []):
        key = str(section.get("key") or "").strip()
        if not key:
            continue
        raw_selected = selections.get(key) or []
        if not isinstance(raw_selected, list):
            continue
        for entry in raw_selected:
            if not isinstance(entry, dict):
                continue
            asset_id = str(entry.get("asset_id") or "").strip()
            if not asset_id:
                continue
            asset = asset_map.get(asset_id)
            if not asset:
                continue
            tag_id = str(entry.get("tag_id") or "").strip()
            tag_label = ""
            if tag_id:
                for tag in asset.get("tags", []):
                    if str(tag.get("id")) == tag_id:
                        tag_label = str(tag.get("label") or "").strip()
                        break
            if not tag_label:
                tag_label = str(entry.get("label") or "").strip()
            portrait_description = _extract_portrait_description(asset)
            ref_index += 1
            refs_payload.append(
                {
                    "ref_index": ref_index,
                    "section": key,
                    "label": str(section.get("label") or key),
                    "type": str(section.get("type") or "tag"),
                    "tag_type": str(section.get("tag_type") or ""),
                    "asset_id": asset_id,
                    "tag_label": tag_label,
                    "portrait_description": portrait_description,
                    "is_portrait": bool(asset.get("is_portrait")),
                }
            )

    pose_ref_asset_id = str(preset_schema.get("pose_ref_asset_id") or "").strip()
    pose_ref_label = str(preset_schema.get("pose_ref_label") or "Поза (из пресета)").strip() or "Поза (из пресета)"
    if pose_ref_asset_id:
        pose_asset = asset_map.get(pose_ref_asset_id)
        if pose_asset:
            ref_index += 1
            refs_payload.append(
                {
                    "ref_index": ref_index,
                    "section": "__pose_ref",
                    "label": pose_ref_label,
                    "type": "pose_ref",
                    "tag_type": "pose",
                    "asset_id": pose_ref_asset_id,
                    "tag_label": "pose and framing reference",
                    "portrait_description": _extract_portrait_description(pose_asset),
                    "is_portrait": bool(pose_asset.get("is_portrait")),
                }
            )
    has_pose_ref = any(ref.get("type") == "pose_ref" or ref.get("section") == "__pose_ref" for ref in refs_payload)

    or_settings = load_settings()
    model_name = model_name or or_settings.get("default_model") or OPENROUTER_MODEL
    if not model_name:
        raise HTTPException(status_code=400, detail="OpenRouter model is not configured")

    lines = ["You are a prompt engineer for Nano Banana Pro."]
    lines.append("Use the user's base prompt and the reference descriptions to craft a final prompt.")
    lines.append(
        "The final prompt must be highly detailed and technical: include capture device (phone/camera), camera grip/holding style, "
        "ISO/light sensitivity, lighting behavior, and concrete indoor room details."
    )
    lines.append(
        "Enforce one camera setup per prompt: either selfie (girl holds camera/phone and looks into lens) "
        "or fixed camera/tripod (girl looks into lens or slightly to the side)."
    )
    lines.append(
        "Include quality/time tags directly in the prompt text: ultrarealistic, 8K, and one suitable time tag (day/night/midday)."
    )
    lines.append("Priority style: spontaneous, candid, home-made, non-professional, avoid studio/commercial polish.")
    if build_mode == "refs":
        if has_pose_ref:
            lines.append("A pose reference is provided and must be treated as the base shot plate.")
            lines.append("Keep exact pose, action, camera angle, lens perspective, framing, subject placement, and scene layout from the pose reference.")
            lines.append("Perform character replacement: replace only the person identity using portrait reference details.")
            lines.append("Do not take pose or framing from portrait references when pose reference exists.")
        else:
            lines.append("If a portrait reference is provided, explicitly state it is the identity reference.")
        lines.append("For location/environment references, state they should be used for background or surroundings while preserving base shot composition when pose reference exists.")
        lines.append("For outfit/phone references, use only those elements and keep the same composition.")
        lines.append("Each reference has a fixed marker like [REF 1], [REF 2], etc.")
        lines.append("When using details from a reference, include its exact marker [REF N] in that clause.")
        lines.append("Keep reference numbering exactly as provided; never renumber or swap markers.")
        lines.append("If one reference is used in multiple places, reuse the same marker each time.")
    else:
        lines.append("Generate a fully text-based prompt with no [REF N] markers.")
        lines.append("Merge all selected descriptions into one coherent scene description.")
        lines.append("Keep identity details from portrait references, and merge outfit/location/environment/phone details into the same final prompt.")
        lines.append("Do not output any URLs, filenames, or reference numbers.")
    lines.append("If a portrait reference has a portrait description, use it as mandatory identity details.")
    lines.append(f"Final prompt must end with exact line: Format note: {preset_format_note}")
    lines.append("Return JSON: {\"prompt\":\"...\"} in English.")
    system_text = "\n".join(lines)

    ref_lines = []
    text_only_lines = []
    for ref in refs_payload:
        ref_marker = f"[REF {ref.get('ref_index')}]"
        label = str(ref.get("tag_label") or "").strip()
        portrait_description = str(ref.get("portrait_description") or "").strip()
        section_label = str(ref.get("label") or ref.get("section") or "").strip()
        tag_type = str(ref.get("tag_type") or "").strip().lower()

        if ref.get("type") == "pose_ref" or ref.get("section") == "__pose_ref":
            ref_lines.append(
                f"- {ref_marker} {section_label}: base shot reference image. Keep pose/action/camera/framing/background layout from this image; replace person identity only."
            )
            text_only_lines.append(
                "- Base shot: keep pose/action/camera framing/background composition from the preset source image."
            )
            continue

        if ref.get("type") == "portrait" or ref.get("is_portrait"):
            if portrait_description:
                ref_lines.append(
                    f"- {ref_marker} {section_label}: portrait reference image (identity source). "
                    f"Identity details to preserve: {portrait_description}"
                )
                text_only_lines.append(f"- Identity details: {portrait_description}")
            else:
                ref_lines.append(f"- {ref_marker} {section_label}: portrait reference image (identity source).")
                text_only_lines.append("- Identity source: portrait reference.")
            continue

        if label:
            ref_lines.append(f"- {ref_marker} {section_label}: {label}")
            prefix = tag_type or "scene detail"
            text_only_lines.append(f"- {prefix}: {label}")
        else:
            ref_lines.append(f"- {ref_marker} {section_label}: reference image.")

    refs_text = "\n".join(ref_lines) if ref_lines else "No references selected."
    scene_text = "\n".join(text_only_lines) if text_only_lines else "No scene details selected."

    messages = [
        {"role": "system", "content": system_text},
        {
            "role": "user",
            "content": (
                f"User prompt:\n{effective_prompt}\n\nReferences:\n{refs_text}"
                if build_mode == "refs"
                else f"User prompt:\n{effective_prompt}\n\nScene details to merge:\n{scene_text}"
            ),
        },
    ]

    try:
        raw = await chat_completions(
            messages=messages,
            model=model_name,
            temperature=0.4,
            response_format={"type": "json_object"},
            api_key=or_settings.get("api_key"),
            base_url=or_settings.get("base_url"),
            app_url=or_settings.get("app_url"),
            app_name=or_settings.get("app_name"),
        )
    except OpenRouterError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.exception("openrouter prompt build failed")
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")

    parsed = _try_parse_json(raw) or {}
    prompt_text = str(parsed.get("prompt") or "").strip()
    if not prompt_text:
        prompt_text = raw.strip()
    format_line = f"Format note: {preset_format_note}"
    if format_line.lower() not in prompt_text.lower():
        prompt_text = f"{prompt_text.rstrip()}\n\n{format_line}"

    raw_meta = payload.get("meta")
    build_meta = raw_meta if isinstance(raw_meta, dict) else {}

    build_payload = {
        "prompt": effective_prompt,
        "user_prompt": user_prompt,
        "preset_default_prompt": preset_default_prompt,
        "preset_format_note": preset_format_note,
        "selections": selections,
        "build_mode": build_mode,
        "references": refs_payload,
        "model": model_name,
        "meta": build_meta,
    }
    build = create_prompt_build(
        user_id=user["id"],
        preset_id=preset_id,
        title=title,
        prompt_text=prompt_text,
        payload=build_payload,
    )
    used_asset_ids = list({
        str(ref.get("asset_id") or "").strip()
        for ref in refs_payload
        if str(ref.get("asset_id") or "").strip()
    })
    if used_asset_ids:
        try:
            mark_assets_as_used(user["id"], used_asset_ids)
        except Exception:
            logger.exception("failed to mark used assets for prompt build")

    debug_store.add_openrouter_exchange(
        payload={
            "model": model_name,
            "temperature": 0.4,
            "messages": messages,
            "response_format": {"type": "json_object"},
        },
        response_text=raw,
        meta={"mode": "prompt_build", "preset_id": preset_id, "user_id": user["id"]},
    )

    return {"prompt": prompt_text, "build": build}


@app.post("/api/prompt/builds/{build_id}/generate")
async def api_prompt_build_generate(request: Request, build_id: str, payload: dict):
    user = _require_user(request)
    builds = list_prompt_builds(user["id"])
    build = next((item for item in builds if str(item.get("id") or "") == build_id), None)
    if not build:
        raise HTTPException(status_code=404, detail="build not found")

    prompt_text = str(payload.get("prompt") or build.get("prompt_text") or "").strip()
    if not prompt_text:
        raise HTTPException(status_code=400, detail="prompt is empty")

    requested_size = _normalize_seedream_size(str(payload.get("size") or ""))
    if requested_size:
        size = requested_size
    else:
        preset_format_note = str((build.get("payload") or {}).get("preset_format_note") or "")
        size = _seedream_size_from_format_note(preset_format_note)

    refs_raw = (build.get("payload") or {}).get("references") or []
    if not isinstance(refs_raw, list):
        refs_raw = []
    refs = sorted(
        [ref for ref in refs_raw if isinstance(ref, dict)],
        key=lambda row: int(row.get("ref_index") or 0),
    )
    if not refs:
        raise HTTPException(status_code=400, detail="build has no references")

    asset_map = {asset.get("id"): asset for asset in list_assets(user["id"])}
    image_refs: list[str] = []
    for ref in refs:
        asset_id = str(ref.get("asset_id") or "").strip()
        if not asset_id:
            continue
        asset = asset_map.get(asset_id)
        if not asset:
            continue
        storage_path = str(asset.get("storage_path") or "").strip()
        if not storage_path or not os.path.isfile(storage_path):
            continue
        image_refs.append(_file_to_data_url(storage_path))
    if not image_refs:
        raise HTTPException(status_code=400, detail="reference files are not accessible")

    or_settings = load_settings()
    image_model = str(or_settings.get("image_model") or "").strip() or OPENROUTER_IMAGE_MODEL
    if not image_model:
        raise HTTPException(status_code=400, detail="OpenRouter image model is not configured")
    data, mime, output_url = await _openrouter_generate_image(
        prompt_text,
        image_refs,
        size=size,
        api_key=str(or_settings.get("api_key") or "").strip(),
        base_url=str(or_settings.get("base_url") or "").strip(),
        app_url=str(or_settings.get("app_url") or "").strip(),
        app_name=str(or_settings.get("app_name") or "").strip(),
        model=image_model,
    )

    ext = mime.split("/")[-1].lower() if "/" in mime else ""
    if ext == "jpeg":
        ext = "jpg"
    if not ext:
        guessed = imghdr.what(None, data) or "jpg"
        ext = "jpg" if guessed == "jpeg" else guessed
    file_name = f"generated_{datetime.utcnow().strftime('%Y%m%d_%H%M%S')}_{uuid4().hex[:8]}.{ext}"
    storage_path = str((ASSETS_DIR / file_name).resolve())
    with open(storage_path, "wb") as handle:
        handle.write(data)

    created = create_asset(
        user_id=user["id"],
        file_name=file_name,
        original_name=file_name,
        mime=mime,
        size=len(data),
        storage_path=storage_path,
    )
    generated_asset_id = str(created.get("id") or "")
    if generated_asset_id:
        updated = add_tag(user["id"], generated_asset_id, "generated", "Сгенерировано", source="openrouter")
        if updated:
            created = updated
    created["url"] = f"/api/gallery/assets/{created['id']}/file"

    debug_store.add_openrouter_exchange(
        payload={
            "model": image_model,
            "mode": "image_generation",
            "size": size,
            "references": len(image_refs),
            "prompt_preview": prompt_text[:1200],
        },
        response_text=json.dumps(
            {
                "asset_id": created.get("id"),
                "output_url": output_url,
                "mime": mime,
                "size": size,
            },
            ensure_ascii=False,
        ),
        meta={"mode": "prompt_build_generate", "build_id": build_id, "user_id": user["id"]},
    )

    return {
        "ok": True,
        "build_id": build_id,
        "size": size,
        "image_model_used": image_model,
        "output_url": output_url,
        "asset": created,
    }


@app.get("/api/accounts/{account_id}/ui_state")
async def api_get_ui_state(request: Request, account_id: str):
    account = _require_account(request, account_id)
    return {"ui_state": account.get("ui_state", {})}


@app.put("/api/accounts/{account_id}/ui_state")
async def api_update_ui_state(request: Request, account_id: str, payload: dict):
    user = _require_user(request)
    ui_state = {
        "last_chat_id": payload.get("last_chat_id"),
        "last_view": payload.get("last_view"),
        "last_app": payload.get("last_app"),
    }
    account = store.update_ui_state(user["id"], account_id, ui_state)
    if not account:
        raise HTTPException(status_code=404, detail="account not found")
    return {"status": "ok", "ui_state": ui_state}


@app.get("/api/accounts/{account_id}/chat_settings/{chat_id}")
async def api_get_chat_settings(request: Request, account_id: str, chat_id: str):
    account = _require_account(request, account_id)
    settings = (account.get("chat_settings") or {}).get(str(chat_id)) or {"auto_mode": "off"}
    return {"settings": settings}


@app.put("/api/accounts/{account_id}/chat_settings/{chat_id}")
async def api_update_chat_settings(request: Request, account_id: str, chat_id: str, payload: dict):
    user = _require_user(request)
    settings = {
        "auto_mode": str(payload.get("auto_mode") or "off"),
    }
    account = store.update_chat_settings(user["id"], account_id, chat_id, settings)
    if not account:
        raise HTTPException(status_code=404, detail="account not found")
    return {"status": "ok", "settings": settings}


@app.get("/api/translate/languages")
async def api_translate_languages():
    try:
        return {"languages": list_languages()}
    except TranslateError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/translate")
async def api_translate(payload: dict):
    text = str(payload.get("text") or "")
    source_lang = payload.get("source_lang")
    target_lang = payload.get("target_lang")
    try:
        translated = translate_text(text, source_lang=source_lang, target_lang=target_lang)
    except TranslateError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"text": translated}


@app.post("/api/telegram/start_login")
async def api_start_login(request: Request, payload: dict):
    _require_user(request)
    phone = str(payload.get("phone") or "").strip()
    api_id_raw = payload.get("api_id")
    api_hash = str(payload.get("api_hash") or "").strip()
    if not phone or api_id_raw is None or api_hash == "":
        raise HTTPException(status_code=400, detail="phone, api_id, api_hash required")
    try:
        api_id = int(str(api_id_raw).strip())
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="api_id must be an integer")
    try:
        state = await start_login(phone=phone, api_id=api_id, api_hash=api_hash)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")
    return {"status": "code_sent", "phone": state.phone}


@app.post("/api/telegram/confirm_code")
async def api_confirm_code(request: Request, payload: dict):
    user_ctx = _require_user(request)
    phone = payload.get("phone")
    code = payload.get("code")
    if not phone or not code:
        raise HTTPException(status_code=400, detail="phone and code required")
    try:
        result = await confirm_code(phone=phone, code=code)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if result.get("status") == "password_required":
        return result
    user = result["user"]
    account = store.ensure_defaults({
        "id": str(user["id"]),
        "name": (" ".join([user.get("first_name", ""), user.get("last_name", "")])).strip(),
        "phone": user.get("phone", ""),
        "username": user.get("username", ""),
        "api_id": result["api_id"],
        "api_hash": result["api_hash"],
        "session_string": result["session_string"],
    })
    store.upsert_account(user_ctx["id"], account)
    return {"status": "ok", "account": {"id": account["id"], "name": account["name"], "phone": account["phone"], "username": account.get("username", "")}}


@app.post("/api/telegram/confirm_password")
async def api_confirm_password(request: Request, payload: dict):
    user_ctx = _require_user(request)
    phone = payload.get("phone")
    password = payload.get("password")
    if not phone or not password:
        raise HTTPException(status_code=400, detail="phone and password required")
    try:
        result = await confirm_password(phone=phone, password=password)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    user = result["user"]
    account = store.ensure_defaults({
        "id": str(user["id"]),
        "name": (" ".join([user.get("first_name", ""), user.get("last_name", "")])).strip(),
        "phone": user.get("phone", ""),
        "username": user.get("username", ""),
        "api_id": result["api_id"],
        "api_hash": result["api_hash"],
        "session_string": result["session_string"],
    })
    store.upsert_account(user_ctx["id"], account)
    return {"status": "ok", "account": {"id": account["id"], "name": account["name"], "phone": account["phone"], "username": account.get("username", "")}}


@app.get("/api/chats")
async def api_chats(request: Request, account_id: str, limit: int = 200):
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")
    try:
        dialogs = await list_dialogs(account_id, account["api_id"], account["api_hash"], account["session_string"], limit=limit)
    except Exception as exc:
        logger.exception("list_dialogs failed for account %s", account_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")
    return {"chats": dialogs}


@app.get("/api/chats/{chat_id}/history")
async def api_history(request: Request, account_id: str, chat_id: int, limit: int = 50):
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")
    try:
        messages = await chat_history(account_id, account["api_id"], account["api_hash"], account["session_string"], chat_id=chat_id, limit=limit)
    except Exception as exc:
        logger.exception("chat_history failed for account %s chat %s", account_id, chat_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")
    return {"messages": messages}


@app.post("/api/chats/{chat_id}/read")
async def api_read_chat(request: Request, account_id: str, chat_id: int):
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")
    try:
        await read_chat(account_id, account["api_id"], account["api_hash"], account["session_string"], chat_id)
    except Exception as exc:
        logger.exception("read_chat failed for account %s chat %s", account_id, chat_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")
    await hub.broadcast(account_id, {"type": "read", "chat_id": chat_id})
    return {"status": "ok"}


@app.post("/api/chats/{chat_id}/send")
async def api_send_message(
    request: Request,
    chat_id: int,
    account_id: str,
    text: str = Form(""),
    reply_to_id: int = Form(0),
    files: Optional[List[UploadFile]] = File(None),
    media_mode: str = Form("document"),
):
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")
    try:
        reply_id = reply_to_id if reply_to_id > 0 else None
        if files:
            last_id = None
            for idx, upload in enumerate(files):
                if not upload:
                    continue
                if upload.file is None:
                    raise ValueError("upload file is empty")
                caption = text if idx == 0 and text else None
                suffix = ""
                if upload.filename and "." in upload.filename:
                    suffix = f".{upload.filename.split('.')[-1]}"
                with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
                    shutil.copyfileobj(upload.file, tmp)
                    tmp_path = tmp.name
                try:
                    if media_mode == "photo":
                        last_id = await send_photo(
                            account_id,
                            account["api_id"],
                            account["api_hash"],
                            account["session_string"],
                            chat_id,
                            photo=tmp_path,
                            caption=caption,
                            reply_to_id=reply_id if idx == 0 else None,
                        )
                    else:
                        last_id = await send_document(
                            account_id,
                            account["api_id"],
                            account["api_hash"],
                            account["session_string"],
                            chat_id,
                            document=tmp_path,
                            caption=caption,
                            reply_to_id=reply_id if idx == 0 else None,
                            file_name=upload.filename,
                        )
                finally:
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        pass
            msg_id = last_id or 0
        else:
            if not text:
                raise HTTPException(status_code=400, detail="text or file required")
            msg_id = await send_text(
                account_id,
                account["api_id"],
                account["api_hash"],
                account["session_string"],
                chat_id,
                text,
                reply_to_id=reply_id,
            )
    except Exception as exc:
        logger.exception("send_text failed for account %s chat %s", account_id, chat_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")
    return {"status": "ok", "message_id": msg_id}


@app.post("/api/chats/{chat_id}/edit")
async def api_edit_message(request: Request, account_id: str, chat_id: int, payload: dict):
    message_id = payload.get("message_id")
    text = str(payload.get("text") or "")
    if not message_id or not text:
        raise HTTPException(status_code=400, detail="message_id and text required")
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")
    try:
        await edit_message(account_id, account["api_id"], account["api_hash"], account["session_string"], chat_id, int(message_id), text)
    except Exception as exc:
        logger.exception("edit_message failed for account %s chat %s", account_id, chat_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")
    await hub.broadcast(account_id, {"type": "edit", "chat_id": chat_id, "message_id": int(message_id), "text": text})
    return {"status": "ok"}


@app.post("/api/chats/{chat_id}/delete")
async def api_delete_message(request: Request, account_id: str, chat_id: int, payload: dict):
    message_id = payload.get("message_id")
    if not message_id:
        raise HTTPException(status_code=400, detail="message_id required")
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")
    try:
        await delete_messages(account_id, account["api_id"], account["api_hash"], account["session_string"], chat_id, [int(message_id)])
    except Exception as exc:
        logger.exception("delete_messages failed for account %s chat %s", account_id, chat_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")
    await hub.broadcast(account_id, {"type": "delete", "chat_id": chat_id, "message_id": int(message_id)})
    return {"status": "ok"}


@app.post("/api/chats/{chat_id}/forward")
async def api_forward_message(request: Request, account_id: str, chat_id: int, payload: dict):
    message_id = payload.get("message_id")
    target_chat_id = payload.get("target_chat_id")
    if not message_id or target_chat_id is None:
        raise HTTPException(status_code=400, detail="message_id and target_chat_id required")
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")
    try:
        ids = await forward_messages(
            account_id,
            account["api_id"],
            account["api_hash"],
            account["session_string"],
            chat_id,
            int(target_chat_id),
            [int(message_id)],
        )
    except Exception as exc:
        logger.exception("forward_messages failed for account %s chat %s", account_id, chat_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")
    return {"status": "ok", "forwarded_ids": ids}


@app.post("/api/chats/{chat_id}/typing")
async def api_typing(request: Request, account_id: str, chat_id: int, payload: dict):
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")
    typing = bool(payload.get("typing", False))
    try:
        await send_typing(account_id, account["api_id"], account["api_hash"], account["session_string"], chat_id, typing)
    except Exception as exc:
        logger.exception("send_typing failed for account %s chat %s", account_id, chat_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")
    return {"status": "ok"}


@app.post("/api/chats/{chat_id}/react")
async def api_react(request: Request, account_id: str, chat_id: int, payload: dict):
    message_id = payload.get("message_id")
    emoji = payload.get("emoji")
    remove = bool(payload.get("remove", False))
    if not message_id:
        raise HTTPException(status_code=400, detail="message_id required")
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")
    try:
        await send_reaction(
            account_id,
            account["api_id"],
            account["api_hash"],
            account["session_string"],
            chat_id,
            int(message_id),
            emoji,
            remove=remove,
        )
    except Exception as exc:
        logger.exception("send_reaction failed for account %s chat %s", account_id, chat_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")
    return {"status": "ok"}


@app.post("/api/telegram/online")
async def api_online(request: Request, payload: dict):
    account_id = payload.get("account_id")
    online = bool(payload.get("online", True))
    if not account_id:
        raise HTTPException(status_code=400, detail="account_id required")
    account = _require_account(request, str(account_id))
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")
    try:
        await set_online_status(account_id, account["api_id"], account["api_hash"], account["session_string"], online=online)
    except Exception as exc:
        logger.exception("set_online_status failed for account %s", account_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")
    return {"status": "ok"}


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    account_id = websocket.query_params.get("account_id")
    if not account_id:
        await websocket.close(code=1008)
        return
    await hub.connect(account_id, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        hub.disconnect(account_id, websocket)


@app.post("/api/ai/generate")
async def api_ai_generate(request: Request, payload: dict):
    account_id = str(payload.get("account_id") or "")
    chat_id = payload.get("chat_id")
    draft = str(payload.get("draft") or "").strip()
    if not account_id or chat_id is None:
        raise HTTPException(status_code=400, detail="account_id and chat_id required")
    chat_id = _coerce_chat_id(chat_id)
    if not draft:
        raise HTTPException(status_code=400, detail="draft is required for completion")
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")

    ai_settings = account.get("ai_settings", {})
    variants = max(1, min(int(ai_settings.get("variants", 4)), 6))
    or_settings = load_settings()
    model = ai_settings.get("model") or or_settings.get("default_model") or OPENROUTER_MODEL
    temperature = float(ai_settings.get("temperature", 0.7))
    include_images = bool(ai_settings.get("include_images", True))
    max_images = max(0, min(int(ai_settings.get("max_images", 3)), 10))
    max_image_bytes = 1_500_000

    total_started = time.monotonic()
    history_limit = int(ai_settings.get("history_limit", 20))
    try:
        history_started = time.monotonic()
        history = await chat_history(account_id, account["api_id"], account["api_hash"], account["session_string"], chat_id=chat_id, limit=history_limit)
        history_ms = int((time.monotonic() - history_started) * 1000)
    except Exception as exc:
        logger.exception("chat_history failed for account %s chat %s", account_id, chat_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")

    messages = []
    system_prompt = _build_system_prompt(ai_settings)
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "system", "content": _build_generation_instructions(variants, draft)})

    photo_indices = _select_photo_indices(history, max_images) if include_images else set()
    image_ms = 0
    image_count = 0
    for idx, msg in enumerate(history):
        text = (msg.get("text") or "").strip()
        image_url = None
        if include_images and idx in photo_indices:
            media = msg.get("media") or {}
            file_id = media.get("file_id")
            if media.get("type") == "photo" and file_id:
                image_count += 1
                image_started = time.monotonic()
                msg_id_raw = msg.get("id")
                msg_id = int(msg_id_raw) if isinstance(msg_id_raw, (int, str)) and str(msg_id_raw).lstrip("-").isdigit() else None
                image_url = await _download_photo_data_url(
                    account_id,
                    account["api_id"],
                    account["api_hash"],
                    account["session_string"],
                    file_id,
                    max_image_bytes,
                    chat_id=chat_id,
                    message_id=msg_id,
                )
                image_ms += int((time.monotonic() - image_started) * 1000)
                if not image_url and not text:
                    text = "Фото из чата (не приложено)."
        content = _build_message_content(text, image_url)
        if isinstance(content, str):
            if not content:
                continue
            role = "assistant" if msg.get("outgoing") else "user"
            messages.append({"role": role, "content": content})
        else:
            role = "assistant" if msg.get("outgoing") else "user"
            messages.append({"role": role, "content": content})

    if draft:
        messages.append({"role": "user", "content": draft})

    used_fallback = False
    started = time.monotonic()
    try:
        raw = await chat_completions(
            messages=messages,
            model=model,
            temperature=temperature,
            response_format={"type": "json_object"},
            api_key=or_settings.get("api_key"),
            base_url=or_settings.get("base_url"),
            app_url=or_settings.get("app_url"),
            app_name=or_settings.get("app_name"),
        )
    except OpenRouterError as exc:
        if "image input" in str(exc).lower():
            fallback_messages = _strip_image_payload(messages)
            used_fallback = True
            raw = await chat_completions(
                messages=fallback_messages,
                model=model,
                temperature=temperature,
                response_format={"type": "json_object"},
                api_key=or_settings.get("api_key"),
                base_url=or_settings.get("base_url"),
                app_url=or_settings.get("app_url"),
                app_name=or_settings.get("app_name"),
            )
            messages = fallback_messages
        else:
            raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.exception("openrouter failed")
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")

    duration_ms = int((time.monotonic() - started) * 1000)
    variants_payload = _parse_variants(raw)
    auto_mode = str(payload.get("auto_mode") or "").strip().lower()
    select_best = bool(payload.get("select_best") or auto_mode)
    recommended_index = None
    recommended_reason = ""
    selector_ms = None
    if select_best:
        selector_model = (
            str(payload.get("selector_model") or ai_settings.get("selector_model") or "").strip()
            or model
        )
        selector_started = time.monotonic()
        recommended_index, recommended_reason = await _select_best_variant(
            history=history,
            variants=variants_payload,
            selector_model=selector_model,
            or_settings=or_settings,
            auto_mode=auto_mode,
        )
        selector_ms = int((time.monotonic() - selector_started) * 1000)
    total_ms = int((time.monotonic() - total_started) * 1000)
    debug_store.add_openrouter_exchange(
        payload={
            "model": model,
            "temperature": temperature,
            "messages": _redact_image_payload(messages),
            "response_format": {"type": "json_object"},
        },
        response_text=raw,
        meta={
            "mode": "completion",
            "account_id": account_id,
            "chat_id": chat_id,
            "image_fallback": used_fallback,
            "duration_ms": duration_ms,
            "history_ms": history_ms,
            "image_ms": image_ms,
            "image_count": image_count,
            "selector_ms": selector_ms,
            "total_ms": total_ms,
        },
    )
    response = {
        "variants": variants_payload,
        "timings": {
            "history_ms": history_ms,
            "openrouter_ms": duration_ms,
            "image_ms": image_ms,
            "image_count": image_count,
            "selector_ms": selector_ms,
            "total_ms": total_ms,
        },
    }
    if recommended_index is not None:
        response["recommended_index"] = recommended_index
        if recommended_reason:
            response["recommended_reason"] = recommended_reason
        response["selector_model_used"] = selector_model
    return response


@app.post("/api/ai/reply")
async def api_ai_reply(request: Request, payload: dict):
    account_id = str(payload.get("account_id") or "")
    chat_id = payload.get("chat_id")
    if not account_id or chat_id is None:
        raise HTTPException(status_code=400, detail="account_id and chat_id required")
    chat_id = _coerce_chat_id(chat_id)
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")

    ai_settings = account.get("ai_settings", {})
    variants = max(1, min(int(ai_settings.get("variants", 4)), 6))
    or_settings = load_settings()
    model = ai_settings.get("model") or or_settings.get("default_model") or OPENROUTER_MODEL
    temperature = float(ai_settings.get("temperature", 0.7))
    include_images = bool(ai_settings.get("include_images", True))
    max_images = max(0, min(int(ai_settings.get("max_images", 3)), 10))
    max_image_bytes = 1_500_000
    total_started = time.monotonic()
    history_limit = int(ai_settings.get("history_limit", 20))
    try:
        history_started = time.monotonic()
        history = await chat_history(account_id, account["api_id"], account["api_hash"], account["session_string"], chat_id=chat_id, limit=history_limit)
        history_ms = int((time.monotonic() - history_started) * 1000)
    except Exception as exc:
        logger.exception("chat_history failed for account %s chat %s", account_id, chat_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")

    messages = []
    system_prompt = _build_system_prompt(ai_settings)
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "system", "content": _build_reply_instructions(variants)})
    photo_indices = _select_photo_indices(history, max_images) if include_images else set()
    image_ms = 0
    image_count = 0
    for idx, msg in enumerate(history):
        text = (msg.get("text") or "").strip()
        image_url = None
        if include_images and idx in photo_indices:
            media = msg.get("media") or {}
            file_id = media.get("file_id")
            if media.get("type") == "photo" and file_id:
                image_count += 1
                image_started = time.monotonic()
                msg_id_raw = msg.get("id")
                msg_id = int(msg_id_raw) if isinstance(msg_id_raw, (int, str)) and str(msg_id_raw).lstrip("-").isdigit() else None
                image_url = await _download_photo_data_url(
                    account_id,
                    account["api_id"],
                    account["api_hash"],
                    account["session_string"],
                    file_id,
                    max_image_bytes,
                    chat_id=chat_id,
                    message_id=msg_id,
                )
                image_ms += int((time.monotonic() - image_started) * 1000)
                if not image_url and not text:
                    text = "Фото из чата (не приложено)."
        content = _build_message_content(text, image_url)
        if isinstance(content, str):
            if not content:
                continue
            role = "assistant" if msg.get("outgoing") else "user"
            messages.append({"role": role, "content": content})
        else:
            role = "assistant" if msg.get("outgoing") else "user"
            messages.append({"role": role, "content": content})

    used_fallback = False
    started = time.monotonic()
    try:
        raw = await chat_completions(
            messages=messages,
            model=model,
            temperature=temperature,
            response_format={"type": "json_object"},
            api_key=or_settings.get("api_key"),
            base_url=or_settings.get("base_url"),
            app_url=or_settings.get("app_url"),
            app_name=or_settings.get("app_name"),
        )
    except OpenRouterError as exc:
        if "image input" in str(exc).lower():
            fallback_messages = _strip_image_payload(messages)
            used_fallback = True
            raw = await chat_completions(
                messages=fallback_messages,
                model=model,
                temperature=temperature,
                response_format={"type": "json_object"},
                api_key=or_settings.get("api_key"),
                base_url=or_settings.get("base_url"),
                app_url=or_settings.get("app_url"),
                app_name=or_settings.get("app_name"),
            )
            messages = fallback_messages
        else:
            raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.exception("openrouter failed")
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")

    duration_ms = int((time.monotonic() - started) * 1000)
    variants_payload = _parse_variants(raw)
    auto_mode = str(payload.get("auto_mode") or "").strip().lower()
    select_best = bool(payload.get("select_best") or auto_mode)
    recommended_index = None
    recommended_reason = ""
    selector_ms = None
    if select_best:
        selector_model = (
            str(payload.get("selector_model") or ai_settings.get("selector_model") or "").strip()
            or model
        )
        selector_started = time.monotonic()
        recommended_index, recommended_reason = await _select_best_variant(
            history=history,
            variants=variants_payload,
            selector_model=selector_model,
            or_settings=or_settings,
            auto_mode=auto_mode,
        )
        selector_ms = int((time.monotonic() - selector_started) * 1000)
    total_ms = int((time.monotonic() - total_started) * 1000)
    debug_store.add_openrouter_exchange(
        payload={
            "model": model,
            "temperature": temperature,
            "messages": _redact_image_payload(messages),
            "response_format": {"type": "json_object"},
        },
        response_text=raw,
        meta={
            "mode": "reply",
            "account_id": account_id,
            "chat_id": chat_id,
            "image_fallback": used_fallback,
            "duration_ms": duration_ms,
            "history_ms": history_ms,
            "image_ms": image_ms,
            "image_count": image_count,
            "selector_ms": selector_ms,
            "total_ms": total_ms,
        },
    )
    response = {
        "variants": variants_payload,
        "timings": {
            "history_ms": history_ms,
            "openrouter_ms": duration_ms,
            "image_ms": image_ms,
            "image_count": image_count,
            "selector_ms": selector_ms,
            "total_ms": total_ms,
        },
    }
    if recommended_index is not None:
        response["recommended_index"] = recommended_index
        if recommended_reason:
            response["recommended_reason"] = recommended_reason
        response["selector_model_used"] = selector_model
    return response


@app.post("/api/ai/auto_decide")
async def api_ai_auto_decide(request: Request, payload: dict):
    account_id = str(payload.get("account_id") or "")
    chat_id = payload.get("chat_id")
    if not account_id or chat_id is None:
        raise HTTPException(status_code=400, detail="account_id and chat_id required")
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")

    ai_settings = account.get("ai_settings", {})
    or_settings = load_settings()
    selector_model = str(payload.get("selector_model") or ai_settings.get("selector_model") or "").strip()
    base_model = ai_settings.get("model") or or_settings.get("default_model") or OPENROUTER_MODEL
    model = selector_model or base_model
    history_limit = int(ai_settings.get("history_limit", 20))
    try:
        history = await chat_history(
            account_id,
            account["api_id"],
            account["api_hash"],
            account["session_string"],
            chat_id=chat_id,
            limit=history_limit,
        )
    except Exception as exc:
        logger.exception("chat_history failed for account %s chat %s", account_id, chat_id)
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")

    dialog = _compact_history_for_selector(history, limit=12)
    auto_mode = str(payload.get("auto_mode") or "").strip().lower()
    messages = [
        {"role": "system", "content": _build_system_prompt(ai_settings)},
        {"role": "system", "content": _build_auto_decision_prompt(dialog, auto_mode)},
    ]
    used_fallback = False
    started = time.monotonic()
    try:
        raw = await chat_completions(
            messages=messages,
            model=model,
            temperature=0.2,
            response_format={"type": "json_object"},
            api_key=or_settings.get("api_key"),
            base_url=or_settings.get("base_url"),
            app_url=or_settings.get("app_url"),
            app_name=or_settings.get("app_name"),
        )
    except OpenRouterError as exc:
        if "image input" in str(exc).lower():
            fallback_messages = _strip_image_payload(messages)
            used_fallback = True
            raw = await chat_completions(
                messages=fallback_messages,
                model=model,
                temperature=0.2,
                response_format={"type": "json_object"},
                api_key=or_settings.get("api_key"),
                base_url=or_settings.get("base_url"),
                app_url=or_settings.get("app_url"),
                app_name=or_settings.get("app_name"),
            )
            messages = fallback_messages
        else:
            raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.exception("openrouter failed")
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")

    duration_ms = int((time.monotonic() - started) * 1000)
    debug_store.add_openrouter_exchange(
        payload={
            "model": model,
            "temperature": 0.2,
            "messages": _redact_image_payload(messages),
            "response_format": {"type": "json_object"},
        },
        response_text=raw,
        meta={
            "mode": "auto_decide",
            "account_id": account_id,
            "chat_id": chat_id,
            "image_fallback": used_fallback,
            "duration_ms": duration_ms,
        },
    )
    action, reason = _parse_auto_decision(raw)
    return {"action": action, "reason": reason, "model": model}


@app.get("/api/openrouter/settings")
async def api_get_openrouter_settings():
    return {"settings": load_settings()}


@app.put("/api/openrouter/settings")
async def api_update_openrouter_settings(payload: dict):
    settings = {
        "api_key": str(payload.get("api_key") or ""),
        "base_url": str(payload.get("base_url") or "https://openrouter.ai/api/v1"),
        "app_url": str(payload.get("app_url") or ""),
        "app_name": str(payload.get("app_name") or "TgChatAutoAnswerer"),
        "default_model": str(payload.get("default_model") or ""),
        "image_model": str(payload.get("image_model") or ""),
    }
    return {"settings": save_settings(settings)}


@app.get("/api/debug/openrouter")
async def api_debug_openrouter():
    return {"items": debug_store.list_openrouter()}


@app.get("/api/media")
async def api_media(
    request: Request,
    account_id: str,
    file_id: str,
    chat_id: int | None = None,
    message_id: int | None = None,
):
    account = _require_account(request, account_id)
    if not account.get("api_id") or not account.get("api_hash") or not account.get("session_string"):
        raise HTTPException(status_code=400, detail="account session is missing, please relogin")
    now = time.time()
    flood_until = MEDIA_FLOOD_UNTIL.get(account_id)
    if flood_until and flood_until > now:
        retry_after = max(1, int(flood_until - now))
        raise HTTPException(status_code=429, detail=f"flood_wait:{retry_after}")

    cache_key = _media_cache_key(account_id, file_id)
    media_bucket = MEDIA_DIR / account_id
    expected_path = _expected_media_path(account_id, file_id)
    async with MEDIA_INDEX_LOCK:
        cached_path = MEDIA_INDEX.get(cache_key)
        # Drop obsolete legacy keys eagerly to avoid old broken mappings.
        if file_id in MEDIA_INDEX:
            MEDIA_INDEX.pop(file_id, None)
            _persist_media_index()
        if cached_path and (
            not os.path.isfile(cached_path)
            or os.path.getsize(cached_path) <= 0
            or _is_obsolete_media_path(cached_path)
            or os.path.abspath(cached_path) != os.path.abspath(expected_path)
        ):
            MEDIA_INDEX.pop(cache_key, None)
            cached_path = None
            _persist_media_index()
    if cached_path and os.path.isfile(cached_path) and os.path.getsize(cached_path) > 0:
        return _media_file_response(cached_path)

    sem = MEDIA_SEMAPHORES.get(account_id)
    if not sem:
        sem = asyncio.Semaphore(MEDIA_MAX_CONCURRENT)
        MEDIA_SEMAPHORES[account_id] = sem

    async with sem:
        last = MEDIA_LAST_REQUEST.get(account_id, 0.0)
        delta = now - last
        if delta < MEDIA_MIN_INTERVAL:
            await asyncio.sleep(MEDIA_MIN_INTERVAL - delta)
        MEDIA_LAST_REQUEST[account_id] = time.time()
        if media_bucket.exists() and media_bucket.is_file():
            # Cleanup broken artifact from old code path.
            try:
                media_bucket.unlink()
            except Exception:
                pass
            async with MEDIA_INDEX_LOCK:
                for key, path in list(MEDIA_INDEX.items()):
                    if os.path.abspath(path) == os.path.abspath(str(media_bucket)):
                        MEDIA_INDEX.pop(key, None)
                _persist_media_index()
        media_bucket.mkdir(parents=True, exist_ok=True)
        media_target = media_bucket / f"{hashlib.sha1(file_id.encode('utf-8')).hexdigest()}.bin"
        try:
            downloaded_path = await download_media(
                account_id,
                account["api_id"],
                account["api_hash"],
                account["session_string"],
                file_id,
                str(media_target),
                chat_id=chat_id,
                message_id=message_id,
            )
        except Exception as exc:
            name = type(exc).__name__
            wait = None
            if name == "FloodWait":
                wait = getattr(exc, "value", None) or getattr(exc, "x", None)
                if wait is None:
                    match = re.search(r"(\d+)", str(exc))
                    if match:
                        wait = int(match.group(1))
                if wait:
                    MEDIA_FLOOD_UNTIL[account_id] = time.time() + int(wait)
                    logger.warning("media flood wait for account %s: %s", account_id, wait)
                    raise HTTPException(status_code=429, detail=f"flood_wait:{int(wait)}")
            logger.exception("download_media failed for account %s", account_id)
            raise HTTPException(status_code=400, detail=f"{name}: {exc}")

    if not downloaded_path or not os.path.isfile(downloaded_path):
        raise HTTPException(status_code=404, detail="media_not_found")

    async with MEDIA_INDEX_LOCK:
        MEDIA_INDEX[cache_key] = downloaded_path
        MEDIA_INDEX.pop(file_id, None)
        _persist_media_index()
    return _media_file_response(downloaded_path)


@app.get("/api/accounts/{account_id}/ai_settings")
async def api_get_ai_settings(request: Request, account_id: str):
    account = _require_account(request, account_id)
    return {"ai_settings": account.get("ai_settings", {})}


@app.put("/api/accounts/{account_id}/ai_settings")
async def api_update_ai_settings(request: Request, account_id: str, payload: dict):
    user = _require_user(request)
    settings = {
        "system_prompt": payload.get("system_prompt", ""),
        "tone": payload.get("tone", "нейтральный"),
        "style_notes": payload.get("style_notes", ""),
        "history_limit": int(payload.get("history_limit", 20)),
        "variants": int(payload.get("variants", 4)),
        "model": payload.get("model", ""),
        "selector_model": payload.get("selector_model", ""),
        "temperature": float(payload.get("temperature", 0.7)),
        "include_images": bool(payload.get("include_images", True)),
        "max_images": int(payload.get("max_images", 3)),
        "persona_timezone": payload.get("persona_timezone", ""),
        "persona_location": payload.get("persona_location", ""),
        "viewer_timezone": payload.get("viewer_timezone", "Europe/Moscow"),
        "use_time_context": bool(payload.get("use_time_context", True)),
    }
    account = store.update_ai_settings(user["id"], account_id, settings)
    if not account:
        raise HTTPException(status_code=404, detail="account not found")
    return {"status": "ok", "ai_settings": settings}
