from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import hashlib
from pathlib import Path
import re
from typing import Any, Dict, List

from pyrogram import Client, utils
from pyrogram import raw
from pyrogram.enums import ChatAction, UserStatus
from pyrogram.errors import SessionPasswordNeeded
from pyrogram.handlers import MessageHandler, RawUpdateHandler, UserStatusHandler
from pyrogram import filters

from .realtime import hub


class LoginState:
    def __init__(self, phone: str, api_id: int, api_hash: str, phone_code_hash: str, client: Client) -> None:
        self.phone = phone
        self.api_id = api_id
        self.api_hash = api_hash
        self.phone_code_hash = phone_code_hash
        self.client = client


pending_logins: Dict[str, LoginState] = {}
active_clients: Dict[str, Client] = {}
client_locks: Dict[str, asyncio.Lock] = {}
client_sessions: Dict[str, str] = {}
client_handlers: Dict[str, bool] = {}


def _normalize_phone(phone: str) -> str:
    cleaned = re.sub(r"[^\d+]", "", phone or "")
    if cleaned and not cleaned.startswith("+") and cleaned.isdigit():
        cleaned = f"+{cleaned}"
    return cleaned or phone


async def _get_client(account_id: str, api_id: int, api_hash: str, session_string: str) -> Client:
    client = active_clients.get(account_id)
    if client and client_sessions.get(account_id) != session_string:
        try:
            await client.stop()
        except Exception:
            pass
        active_clients.pop(account_id, None)
        client_locks.pop(account_id, None)
        client_sessions.pop(account_id, None)
        client_handlers.pop(account_id, None)
        client = None
    if not client:
        client = Client(
            f"account_{account_id}",
            api_id=api_id,
            api_hash=api_hash,
            session_string=session_string,
            in_memory=True,
        )
        active_clients[account_id] = client
        client_locks[account_id] = asyncio.Lock()
        client_sessions[account_id] = session_string
    if not client.is_connected:
        await client.start()
    if not client_handlers.get(account_id):
        async def _on_message(_, message):
            if not message or not getattr(message, "chat", None):
                return
            chat = message.chat
            msg_payload = _serialize_message(message)
            payload = {
                "type": "message",
                "chat_id": chat.id,
                "chat": {
                    "id": chat.id,
                    "title": chat.title or getattr(chat, "first_name", "") or "",
                    "type": chat.type.value if hasattr(chat.type, "value") else str(chat.type),
                },
                "message": msg_payload,
            }
            await hub.broadcast(account_id, payload)

        account_user_id = None
        try:
            account_user_id = int(account_id)
        except (TypeError, ValueError):
            account_user_id = None

        async def _on_raw(_, update, users, chats):
            chat_id = None
            action = None
            if isinstance(update, raw.types.UpdateUserTyping):
                if account_user_id is not None and update.user_id == account_user_id:
                    return
                chat_id = update.user_id
                action = update.action
            elif isinstance(update, raw.types.UpdateChatUserTyping):
                chat_id = utils.get_peer_id(raw.types.PeerChat(chat_id=update.chat_id))
                action = update.action
            elif isinstance(update, raw.types.UpdateChannelUserTyping):
                try:
                    chat_id = utils.get_peer_id(raw.types.PeerChannel(channel_id=update.channel_id))
                except Exception:
                    chat_id = None
                action = update.action

            if chat_id is None:
                return

            is_typing = isinstance(action, raw.types.SendMessageTypingAction)
            payload = {
                "type": "action",
                "chat_id": chat_id,
                "action": "typing" if is_typing else "none",
            }
            await hub.broadcast(account_id, payload)

        async def _on_status(_, user):
            if not user:
                return
            status = user.status
            payload = {
                "type": "status",
                "chat_id": user.id,
                "status": status.name if status else None,
                "is_online": status == UserStatus.ONLINE,
                "last_online": user.last_online_date.isoformat() if user.last_online_date else None,
            }
            await hub.broadcast(account_id, payload)

        client.add_handler(MessageHandler(_on_message, filters=filters.all))
        client.add_handler(RawUpdateHandler(_on_raw))
        client.add_handler(UserStatusHandler(_on_status))
        client_handlers[account_id] = True
    return client


async def _with_client(account_id: str, api_id: int, api_hash: str, session_string: str):
    client = await _get_client(account_id, api_id, api_hash, session_string)
    lock = client_locks[account_id]
    return client, lock


async def start_login(phone: str, api_id: int, api_hash: str) -> LoginState:
    phone_clean = _normalize_phone(phone)
    if phone_clean in pending_logins:
        try:
            await pending_logins[phone_clean].client.disconnect()
        except Exception:
            pass
        pending_logins.pop(phone_clean, None)
    client = Client(":memory:", api_id=api_id, api_hash=api_hash, in_memory=True)
    await client.connect()
    sent = await client.send_code(phone_clean)
    state = LoginState(
        phone=phone_clean,
        api_id=api_id,
        api_hash=api_hash,
        phone_code_hash=sent.phone_code_hash,
        client=client,
    )
    pending_logins[phone_clean] = state
    return state


async def confirm_code(phone: str, code: str) -> Dict[str, Any]:
    phone_clean = _normalize_phone(phone)
    state = pending_logins.get(phone_clean)
    if not state:
        raise ValueError("login_not_started")
    client = state.client
    if not client.is_connected:
        await client.connect()
    try:
        user = await client.sign_in(phone_number=state.phone, phone_code_hash=state.phone_code_hash, phone_code=code)
    except SessionPasswordNeeded:
        return {"status": "password_required"}

    session_string = await client.export_session_string()
    await client.disconnect()
    pending_logins.pop(phone_clean, None)
    return {
        "status": "ok",
        "user": {
            "id": user.id,
            "first_name": user.first_name or "",
            "last_name": user.last_name or "",
            "username": user.username or "",
            "phone": user.phone_number or phone,
        },
        "api_id": state.api_id,
        "api_hash": state.api_hash,
        "session_string": session_string,
    }


async def confirm_password(phone: str, password: str) -> Dict[str, Any]:
    phone_clean = _normalize_phone(phone)
    state = pending_logins.get(phone_clean)
    if not state:
        raise ValueError("login_not_started")
    client = state.client
    if not client.is_connected:
        await client.connect()
    await client.check_password(password)
    me = await client.get_me()
    session_string = await client.export_session_string()
    await client.disconnect()
    pending_logins.pop(phone_clean, None)
    return {
        "status": "ok",
        "user": {
            "id": me.id,
            "first_name": me.first_name or "",
            "last_name": me.last_name or "",
            "username": me.username or "",
            "phone": me.phone_number or phone,
        },
        "api_id": state.api_id,
        "api_hash": state.api_hash,
        "session_string": session_string,
    }


@asynccontextmanager
async def client_from_session(account_id: str, api_id: int, api_hash: str, session_string: str):
    client, lock = await _with_client(account_id, api_id, api_hash, session_string)
    async with lock:
        yield client


async def list_dialogs(account_id: str, api_id: int, api_hash: str, session_string: str, limit: int = 200) -> List[Dict[str, Any]]:
    dialogs: List[Dict[str, Any]] = []
    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        user_ids: List[int] = []
        async for dialog in client.get_dialogs(limit=limit):
            chat = dialog.chat
            chat_type = chat.type.value if hasattr(chat.type, "value") else str(chat.type)
            last_message_date = None
            top_message = getattr(dialog, "message", None)
            if top_message is None:
                top_message = getattr(dialog, "top_message", None)
            if top_message and getattr(top_message, "date", None):
                try:
                    last_message_date = top_message.date.isoformat()
                except Exception:
                    last_message_date = None
            last_message_text = ""
            last_message_outgoing = None
            if top_message:
                last_message_outgoing = bool(getattr(top_message, "outgoing", False))
                text = getattr(top_message, "text", None) or getattr(top_message, "caption", None) or ""
                if text:
                    last_message_text = text
                elif getattr(top_message, "sticker", None):
                    last_message_text = top_message.sticker.emoji or "Стикер"
                elif getattr(top_message, "dice", None):
                    last_message_text = top_message.dice.emoji or "🎲"
                elif getattr(top_message, "photo", None):
                    last_message_text = "📷 Фото"
                elif getattr(top_message, "video", None):
                    last_message_text = "🎥 Видео"
                elif getattr(top_message, "animation", None):
                    last_message_text = "🎞️ GIF"
                elif getattr(top_message, "document", None):
                    last_message_text = top_message.document.file_name or "📎 Файл"
            title = chat.title or ""
            if not title and chat_type in ("private", "bot"):
                first_name = chat.first_name or ""
                last_name = chat.last_name or ""
                title = (" ".join([p for p in [first_name, last_name] if p])).strip()
                if not title:
                    title = chat.username or ""
            if not title:
                title = "Без названия"
            photo_id = None
            if getattr(chat, "photo", None):
                photo_id = getattr(chat.photo, "small_file_id", None) or getattr(chat.photo, "big_file_id", None)
            entry = {
                "id": chat.id,
                "title": title,
                "type": chat_type,
                "photo_id": photo_id,
                "is_verified": chat.is_verified,
                "is_scam": chat.is_scam,
                "is_fake": chat.is_fake,
                "unread_count": dialog.unread_messages_count,
                "last_message_date": last_message_date,
                "last_message_text": last_message_text,
                "last_message_outgoing": last_message_outgoing,
            }
            dialogs.append(entry)
            if chat_type == "private":
                user_ids.append(chat.id)

        if user_ids:
            try:
                users = await client.get_users(user_ids)
                user_map = {u.id: u for u in users}
                for entry in dialogs:
                    if entry["type"] != "private":
                        continue
                    user = user_map.get(entry["id"])
                    if not user:
                        continue
                    status = user.status
                    entry["is_online"] = status == UserStatus.ONLINE
                    entry["status"] = status.name if status else None
                    entry["last_online"] = user.last_online_date.isoformat() if user.last_online_date else None
            except Exception:
                pass
    return dialogs


async def chat_history(account_id: str, api_id: int, api_hash: str, session_string: str, chat_id: int, limit: int = 50) -> List[Dict[str, Any]]:
    messages: List[Dict[str, Any]] = []
    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        async for msg in client.get_chat_history(chat_id, limit=limit):
            messages.append(_serialize_message(msg))
    messages.reverse()
    return messages


def _serialize_message(msg) -> Dict[str, Any]:
    sender = msg.from_user
    text = msg.text or msg.caption or ""
    emoji = None
    media = None
    if getattr(msg, "sticker", None):
        emoji = msg.sticker.emoji or "🙂"
        media = {"type": "sticker", "file_id": msg.sticker.file_id}
    elif getattr(msg, "dice", None):
        emoji = msg.dice.emoji or "🎲"
    elif getattr(msg, "photo", None):
        media = {"type": "photo", "file_id": msg.photo.file_id}
    elif getattr(msg, "animation", None):
        media = {"type": "animation", "file_id": msg.animation.file_id}
    elif getattr(msg, "video", None):
        media = {"type": "video", "file_id": msg.video.file_id}
    elif getattr(msg, "document", None):
        media = {"type": "document", "file_id": msg.document.file_id, "file_name": msg.document.file_name}

    reply_to_id = getattr(msg, "reply_to_message_id", None)
    reply_to_text = None
    if getattr(msg, "reply_to_message", None):
        reply_src = msg.reply_to_message
        reply_to_text = reply_src.text or reply_src.caption or ""
        if not reply_to_text and getattr(reply_src, "sticker", None):
            reply_to_text = reply_src.sticker.emoji or "🙂"

    reactions: List[Dict[str, Any]] = []
    raw_reactions = getattr(getattr(msg, "reactions", None), "reactions", None) or []
    for entry in raw_reactions:
        emoji = getattr(entry, "emoji", None)
        if not emoji:
            reaction = getattr(entry, "reaction", None)
            emoji = getattr(reaction, "emoji", None) if reaction else None
        if not emoji:
            continue
        count = getattr(entry, "count", 0) or 0
        chosen = getattr(entry, "is_chosen", None)
        if chosen is None:
            chosen = getattr(entry, "chosen", False)
        reactions.append({"emoji": emoji, "count": int(count), "chosen": bool(chosen)})

    return {
        "id": msg.id,
        "date": msg.date.isoformat() if msg.date else None,
        "text": text,
        "emoji": emoji,
        "media": media,
        "reply_to_id": reply_to_id,
        "reply_to_text": reply_to_text,
        "reactions": reactions,
        "outgoing": msg.outgoing,
        "from": {
            "id": sender.id if sender else None,
            "name": (" ".join([p for p in [(sender.first_name if sender else ""), (sender.last_name if sender else "")] if p])).strip() if sender else "",
            "username": sender.username if sender else "",
        },
    }


async def download_media(
    account_id: str,
    api_id: int,
    api_hash: str,
    session_string: str,
    file_id: str,
    file_path: str,
    chat_id: int | None = None,
    message_id: int | None = None,
) -> str:
    def _pick_source_message(value):
        if isinstance(value, list):
            return value[0] if value else None
        return value

    def _extract_file_id(message) -> str | None:
        if not message:
            return None
        for attr in ("photo", "animation", "video", "document", "sticker", "audio", "voice", "video_note"):
            media_obj = getattr(message, attr, None)
            media_file_id = getattr(media_obj, "file_id", None) if media_obj else None
            if media_file_id:
                return media_file_id
        return None

    destination = Path(file_path)
    # If a directory is passed (e.g. media cache dir), derive a stable file path per file_id.
    if destination.exists() and destination.is_dir():
        destination = destination / f"{hashlib.sha1(file_id.encode('utf-8')).hexdigest()}.bin"
    elif not destination.exists() and str(file_path).endswith(("/", "\\")):
        destination.mkdir(parents=True, exist_ok=True)
        destination = destination / f"{hashlib.sha1(file_id.encode('utf-8')).hexdigest()}.bin"

    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists() and destination.is_file():
        try:
            if destination.stat().st_size > 0:
                return str(destination)
            destination.unlink(missing_ok=True)
        except Exception:
            pass

    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        try:
            downloaded = await client.download_media(file_id, file_name=str(destination))
            return str(downloaded or destination)
        except Exception as exc:
            # Telegram media references may expire; refresh media from source message when context is available.
            if type(exc).__name__ != "FileReferenceExpired" or chat_id is None or message_id is None:
                raise
            source = _pick_source_message(await client.get_messages(chat_id, message_id))
            if not source:
                raise

            # First, try downloading directly from refreshed message object.
            try:
                downloaded = await client.download_media(source, file_name=str(destination))
                if downloaded:
                    return str(downloaded)
            except Exception:
                pass

            # Fallback: extract fresh file_id from the message and retry.
            fresh_file_id = _extract_file_id(source)
            if fresh_file_id:
                downloaded = await client.download_media(fresh_file_id, file_name=str(destination))
                return str(downloaded or destination)

            # One extra refresh to handle rare stale references right after fetch.
            refreshed = _pick_source_message(await client.get_messages(chat_id, message_id))
            if refreshed:
                try:
                    downloaded = await client.download_media(refreshed, file_name=str(destination))
                    if downloaded:
                        return str(downloaded)
                except Exception:
                    pass
                refreshed_file_id = _extract_file_id(refreshed)
                if refreshed_file_id:
                    downloaded = await client.download_media(refreshed_file_id, file_name=str(destination))
                    return str(downloaded or destination)
            raise


async def send_text(
    account_id: str,
    api_id: int,
    api_hash: str,
    session_string: str,
    chat_id: int,
    text: str,
    reply_to_id: int | None = None,
) -> int:
    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        msg = await client.send_message(chat_id, text, reply_to_message_id=reply_to_id)
        return msg.id


async def send_typing(
    account_id: str,
    api_id: int,
    api_hash: str,
    session_string: str,
    chat_id: int,
    typing: bool,
) -> None:
    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        action = ChatAction.TYPING if typing else ChatAction.CANCEL
        await client.send_chat_action(chat_id, action)


async def send_reaction(
    account_id: str,
    api_id: int,
    api_hash: str,
    session_string: str,
    chat_id: int,
    message_id: int,
    emoji: str | None,
    remove: bool = False,
) -> None:
    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        try:
            if remove or not emoji:
                try:
                    await client.send_reaction(chat_id, message_id, reaction=None)
                except Exception:
                    await client.send_reaction(chat_id, message_id, reaction=[])
                return
            try:
                await client.send_reaction(chat_id, message_id, reaction=emoji)
            except Exception:
                await client.send_reaction(chat_id, message_id, reaction=[emoji])
            return
        except Exception:
            peer = await client.resolve_peer(chat_id)
            if remove or not emoji:
                reactions = []
            else:
                reactions = [raw.types.ReactionEmoji(emoticon=emoji)]
            await client.invoke(
                raw.functions.messages.SendReaction(
                    peer=peer,
                    msg_id=message_id,
                    reaction=reactions,
                )
            )


async def set_online_status(
    account_id: str,
    api_id: int,
    api_hash: str,
    session_string: str,
    online: bool,
) -> None:
    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        await client.invoke(raw.functions.account.UpdateStatus(offline=not online))


async def read_chat(
    account_id: str,
    api_id: int,
    api_hash: str,
    session_string: str,
    chat_id: int,
) -> None:
    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        await client.read_chat_history(chat_id)


async def send_document(
    account_id: str,
    api_id: int,
    api_hash: str,
    session_string: str,
    chat_id: int,
    document,
    caption: str | None = None,
    reply_to_id: int | None = None,
    file_name: str | None = None,
) -> int:
    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        if document is None:
            raise ValueError("document is missing")
        effective_name = file_name or getattr(document, "name", None) or "upload.bin"
        if getattr(document, "name", None) in (None, ""):
            try:
                setattr(document, "name", effective_name)
            except Exception:
                pass
        msg = await client.send_document(
            chat_id,
            document=document,
            caption=caption or "",
            reply_to_message_id=reply_to_id,
            file_name=effective_name,
        )
        return msg.id


async def send_photo(
    account_id: str,
    api_id: int,
    api_hash: str,
    session_string: str,
    chat_id: int,
    photo,
    caption: str | None = None,
    reply_to_id: int | None = None,
) -> int:
    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        if photo is None:
            raise ValueError("photo is missing")
        msg = await client.send_photo(
            chat_id,
            photo=photo,
            caption=caption or "",
            reply_to_message_id=reply_to_id,
        )
        return msg.id


async def edit_message(
    account_id: str,
    api_id: int,
    api_hash: str,
    session_string: str,
    chat_id: int,
    message_id: int,
    text: str,
) -> int:
    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        msg = await client.edit_message_text(chat_id, message_id, text)
        return msg.id


async def delete_messages(
    account_id: str,
    api_id: int,
    api_hash: str,
    session_string: str,
    chat_id: int,
    message_ids: list[int],
    revoke: bool = True,
) -> None:
    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        await client.delete_messages(chat_id, message_ids, revoke=revoke)


async def forward_messages(
    account_id: str,
    api_id: int,
    api_hash: str,
    session_string: str,
    from_chat_id: int,
    to_chat_id: int,
    message_ids: list[int],
) -> list[int]:
    async with client_from_session(account_id, api_id, api_hash, session_string) as client:
        msgs = await client.forward_messages(to_chat_id, from_chat_id, message_ids)
        if isinstance(msgs, list):
            return [m.id for m in msgs if m]
        return [msgs.id] if msgs else []
