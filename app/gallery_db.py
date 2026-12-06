from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional
from uuid import uuid4

from sqlalchemy import select

from .config import DATA_DIR
from .db import SessionLocal
from .db_models import AssetTag, GalleryAsset, PromptBuild, PromptPreset

ASSETS_DIR = DATA_DIR / "assets"
ASSETS_DIR.mkdir(parents=True, exist_ok=True)

DEFAULT_PRESET_ID = "preset_basic_v1"
FULLBODY_PRESET_ID = "preset_fullbody_refs_v1"
SELFIE_PRESET_ID = "preset_selfie_phone_v1"
LOOKBOOK_PRESET_ID = "preset_lookbook_fullbody_v1"
MIRROR_SELFIE_PRESET_ID = "preset_mirror_selfie_v1"
PORTRAIT_DETAILS_PRESET_ID = "preset_portrait_details_v1"
SHARED_PRESET_IDS = {
    DEFAULT_PRESET_ID,
    FULLBODY_PRESET_ID,
    SELFIE_PRESET_ID,
    LOOKBOOK_PRESET_ID,
    MIRROR_SELFIE_PRESET_ID,
    PORTRAIT_DETAILS_PRESET_ID,
}
DEFAULT_PRESET_SCHEMA = {
    "version": 1,
    "default_prompt": "",
    "format_note": "3:4 vertical",
    "sections": [
        {"key": "portrait", "label": "Портретное фото", "type": "portrait", "required": False, "max": 1},
        {"key": "location", "label": "Локация", "type": "tag", "tag_type": "location", "required": False, "max": 3},
        {"key": "outfit", "label": "Одежда", "type": "tag", "tag_type": "outfit", "required": False, "max": 3},
    ],
}
FULLBODY_PRESET_DEFAULT_PROMPT = (
    "Напиши промпт для генерации фотографии нашей модели с референсного фото 1 "
    "(является портретным), для генерации фотографии в полный рост, руки расправлены по сторонам, "
    "используй описание помещения со второй фотографии, сохрани задний фон, одень модель в следующее:"
)
FULLBODY_PRESET_SCHEMA = {
    "version": 1,
    "default_prompt": FULLBODY_PRESET_DEFAULT_PROMPT,
    "format_note": "2:3 vertical",
    "sections": [
        {"key": "portrait", "label": "Референс 1 (портрет)", "type": "portrait", "required": True, "max": 1},
        {"key": "location", "label": "Референс 2 (локация)", "type": "tag", "tag_type": "location", "required": True, "max": 1},
        {"key": "outfit", "label": "Одежда", "type": "tag", "tag_type": "outfit", "required": False, "max": 3},
    ],
}
SELFIE_PRESET_DEFAULT_PROMPT = (
    "Create a realistic selfie photo of the same person from the portrait reference. "
    "Use the selected location as background context, keep the selected outfit details, "
    "and include the selected phone as the device visible in-frame."
)
SELFIE_PRESET_SCHEMA = {
    "version": 1,
    "default_prompt": SELFIE_PRESET_DEFAULT_PROMPT,
    "format_note": "3:4 vertical",
    "sections": [
        {"key": "portrait", "label": "Портрет", "type": "portrait", "required": True, "max": 1},
        {"key": "location", "label": "Локация", "type": "tag", "tag_type": "location", "required": True, "max": 1},
        {"key": "outfit", "label": "Одежда", "type": "tag", "tag_type": "outfit", "required": True, "max": 1},
        {"key": "phone", "label": "Телефон", "type": "tag", "tag_type": "phone", "required": True, "max": 1},
    ],
}
LOOKBOOK_PRESET_DEFAULT_PROMPT = (
    "Создай фотореалистичное фото модели в полный рост. "
    "Лицо и внешность строго как на [REF 1]. "
    "Сцена и фон как на [REF 2], сохрани стиль пространства. "
    "Одежда строго по [REF 3]. "
    "Поза: естественная стойка, руки свободно вдоль тела. "
    "Кадр вертикальный, мягкий свет, акцент на силуэт и образ."
)
LOOKBOOK_PRESET_SCHEMA = {
    "version": 1,
    "default_prompt": LOOKBOOK_PRESET_DEFAULT_PROMPT,
    "format_note": "2:3 vertical",
    "sections": [
        {"key": "portrait", "label": "Портрет", "type": "portrait", "required": True, "max": 1},
        {"key": "location", "label": "Локация", "type": "tag", "tag_type": "location", "required": True, "max": 1},
        {"key": "outfit", "label": "Одежда", "type": "tag", "tag_type": "outfit", "required": True, "max": 1},
    ],
}
MIRROR_SELFIE_PRESET_DEFAULT_PROMPT = (
    "Сгенерируй реалистичное mirror-selfie фото. "
    "Внешность и лицо возьми из [REF 1]. "
    "Локацию и атмосферу повтори из [REF 2]. "
    "Одежду полностью возьми из [REF 3]. "
    "Телефон и его вид возьми из [REF 4]. "
    "Поза естественная для селфи, кадр вертикальный, повседневный стиль."
)
MIRROR_SELFIE_PRESET_SCHEMA = {
    "version": 1,
    "default_prompt": MIRROR_SELFIE_PRESET_DEFAULT_PROMPT,
    "format_note": "3:4 vertical",
    "sections": [
        {"key": "portrait", "label": "Портрет", "type": "portrait", "required": True, "max": 1},
        {"key": "location", "label": "Локация", "type": "tag", "tag_type": "location", "required": True, "max": 1},
        {"key": "outfit", "label": "Одежда", "type": "tag", "tag_type": "outfit", "required": True, "max": 1},
        {"key": "phone", "label": "Телефон", "type": "tag", "tag_type": "phone", "required": True, "max": 1},
    ],
}
PORTRAIT_DETAILS_PRESET_DEFAULT_PROMPT = (
    "Сгенерируй портретное фото модели по грудь/пояс. "
    "Лицо и черты строго как на [REF 1]. "
    "Ключевые элементы одежды и фактуры возьми из [REF 2]. "
    "Фон и окружение возьми из [REF 3], без изменения стиля. "
    "Сделай акцент на деталях образа, чистый свет, фотореализм."
)
PORTRAIT_DETAILS_PRESET_SCHEMA = {
    "version": 1,
    "default_prompt": PORTRAIT_DETAILS_PRESET_DEFAULT_PROMPT,
    "format_note": "4:5 vertical",
    "sections": [
        {"key": "portrait", "label": "Портрет", "type": "portrait", "required": True, "max": 1},
        {"key": "outfit", "label": "Одежда", "type": "tag", "tag_type": "outfit", "required": True, "max": 1},
        {"key": "location", "label": "Локация", "type": "tag", "tag_type": "location", "required": True, "max": 1},
    ],
}


def _now() -> datetime:
    return datetime.utcnow()


def _dt_to_iso(value: datetime | None) -> str:
    return (value or _now()).isoformat() + "Z"


def _tag_to_dict(tag: AssetTag) -> Dict[str, Any]:
    return {
        "id": tag.id,
        "asset_id": tag.asset_id,
        "type": tag.tag_type,
        "label": tag.label or "",
        "source": tag.source or "manual",
        "created_at": _dt_to_iso(tag.created_at),
    }


def _asset_to_dict(asset: GalleryAsset, tags: List[AssetTag] | None = None) -> Dict[str, Any]:
    return {
        "id": asset.id,
        "file_name": asset.file_name,
        "original_name": asset.original_name or "",
        "mime": asset.mime or "",
        "size": int(asset.size or 0),
        "is_portrait": bool(asset.is_portrait),
        "created_at": _dt_to_iso(asset.created_at),
        "updated_at": _dt_to_iso(asset.updated_at),
        "tags": [_tag_to_dict(tag) for tag in (tags or [])],
    }


def _preset_to_dict(preset: PromptPreset) -> Dict[str, Any]:
    return {
        "id": preset.id,
        "name": preset.name or "",
        "description": preset.description or "",
        "schema": preset.schema or {},
        "created_at": _dt_to_iso(preset.created_at),
        "updated_at": _dt_to_iso(preset.updated_at),
    }


def _is_preset_deleted(schema: Any) -> bool:
    return bool((schema or {}).get("__deleted")) if isinstance(schema, dict) else False


def _build_to_dict(build: PromptBuild) -> Dict[str, Any]:
    return {
        "id": build.id,
        "preset_id": build.preset_id,
        "title": build.title or "",
        "prompt_text": build.prompt_text or "",
        "payload": build.payload or {},
        "created_at": _dt_to_iso(build.created_at),
        "updated_at": _dt_to_iso(build.updated_at),
    }


def ensure_default_presets() -> None:
    with SessionLocal() as session:
        shared_presets = [
            {
                "id": DEFAULT_PRESET_ID,
                "name": "Базовый",
                "description": "Портрет + локация + одежда",
                "schema": DEFAULT_PRESET_SCHEMA,
            },
            {
                "id": FULLBODY_PRESET_ID,
                "name": "Полный рост по 2 референсам",
                "description": "Фото 1: портрет/идентичность, фото 2: локация/фон, плюс одежда.",
                "schema": FULLBODY_PRESET_SCHEMA,
            },
            {
                "id": SELFIE_PRESET_ID,
                "name": "Селфи-фото",
                "description": "4 референса: портрет, локация, одежда, телефон.",
                "schema": SELFIE_PRESET_SCHEMA,
            },
            {
                "id": LOOKBOOK_PRESET_ID,
                "name": "Лукбук в полный рост",
                "description": "Портрет + локация + одежда, кадр в полный рост.",
                "schema": LOOKBOOK_PRESET_SCHEMA,
            },
            {
                "id": MIRROR_SELFIE_PRESET_ID,
                "name": "Селфи в зеркале",
                "description": "Портрет + локация + одежда + телефон для mirror-selfie.",
                "schema": MIRROR_SELFIE_PRESET_SCHEMA,
            },
            {
                "id": PORTRAIT_DETAILS_PRESET_ID,
                "name": "Портрет + детали образа",
                "description": "Портретный кадр с акцентом на одежду и фон.",
                "schema": PORTRAIT_DETAILS_PRESET_SCHEMA,
            },
        ]

        now = _now()
        for data in shared_presets:
            preset = session.get(PromptPreset, data["id"])
            if preset:
                if _is_preset_deleted(preset.schema):
                    continue
                preset.name = data["name"]
                preset.description = data["description"]
                preset.schema = data["schema"]
                preset.updated_at = now
                session.add(preset)
                continue
            session.add(
                PromptPreset(
                    id=data["id"],
                    name=data["name"],
                    description=data["description"],
                    schema=data["schema"],
                    created_at=now,
                    updated_at=now,
                )
            )
        session.commit()


def list_presets() -> List[Dict[str, Any]]:
    with SessionLocal() as session:
        presets = session.scalars(select(PromptPreset).order_by(PromptPreset.created_at.desc())).all()
        return [_preset_to_dict(preset) for preset in presets if not _is_preset_deleted(preset.schema)]


def get_preset(preset_id: str) -> Optional[PromptPreset]:
    with SessionLocal() as session:
        return session.get(PromptPreset, preset_id)


def create_preset(
    preset_id: str,
    name: str,
    description: str,
    schema: Dict[str, Any],
) -> Dict[str, Any]:
    now = _now()
    with SessionLocal() as session:
        preset = PromptPreset(
            id=preset_id,
            name=(name or "").strip(),
            description=(description or "").strip(),
            schema=schema or {},
            created_at=now,
            updated_at=now,
        )
        session.add(preset)
        session.commit()
        return _preset_to_dict(preset)


def delete_preset(preset_id: str) -> tuple[bool, str]:
    with SessionLocal() as session:
        preset = session.get(PromptPreset, preset_id)
        if not preset:
            return False, "not_found"
        linked_build_id = session.scalar(select(PromptBuild.id).where(PromptBuild.preset_id == preset_id).limit(1))
        # Keep history valid: when preset is referenced in builds (or shared/system preset),
        # hide it from UI instead of hard deleting row.
        if linked_build_id or preset_id in SHARED_PRESET_IDS:
            schema = dict(preset.schema or {}) if isinstance(preset.schema, dict) else {}
            schema["__deleted"] = True
            schema["__deleted_at"] = _dt_to_iso(_now())
            preset.schema = schema
            preset.updated_at = _now()
            session.add(preset)
            session.commit()
            return True, "soft"
        session.delete(preset)
        session.commit()
        return True, "hard"


def list_assets(user_id: str) -> List[Dict[str, Any]]:
    with SessionLocal() as session:
        assets = session.scalars(
            select(GalleryAsset).where(GalleryAsset.user_id == user_id).order_by(GalleryAsset.created_at.desc())
        ).all()
        asset_ids = [asset.id for asset in assets]
        tags_by_asset: Dict[str, List[AssetTag]] = {}
        if asset_ids:
            tags = session.scalars(select(AssetTag).where(AssetTag.asset_id.in_(asset_ids))).all()
            for tag in tags:
                tags_by_asset.setdefault(tag.asset_id, []).append(tag)
        return [_asset_to_dict(asset, tags_by_asset.get(asset.id, [])) for asset in assets]


def get_asset(user_id: str, asset_id: str) -> Optional[GalleryAsset]:
    with SessionLocal() as session:
        asset = session.get(GalleryAsset, asset_id)
        if not asset or asset.user_id != user_id:
            return None
        return asset


def create_asset(
    user_id: str,
    file_name: str,
    original_name: str,
    mime: str,
    size: int,
    storage_path: str,
) -> Dict[str, Any]:
    asset = GalleryAsset(
        id=uuid4().hex,
        user_id=user_id,
        file_name=file_name,
        original_name=original_name,
        mime=mime,
        size=size,
        storage_path=storage_path,
        is_portrait=False,
        created_at=_now(),
        updated_at=_now(),
    )
    with SessionLocal() as session:
        session.add(asset)
        session.commit()
        return _asset_to_dict(asset, [])


def set_portrait(user_id: str, asset_id: str, is_portrait: bool) -> Optional[Dict[str, Any]]:
    with SessionLocal() as session:
        asset = session.get(GalleryAsset, asset_id)
        if not asset or asset.user_id != user_id:
            return None
        asset.is_portrait = bool(is_portrait)
        asset.updated_at = _now()
        session.add(asset)
        session.commit()
        tags = session.scalars(select(AssetTag).where(AssetTag.asset_id == asset_id)).all()
        return _asset_to_dict(asset, tags)


def add_tag(
    user_id: str,
    asset_id: str,
    tag_type: str,
    label: str,
    source: str = "manual",
) -> Optional[Dict[str, Any]]:
    with SessionLocal() as session:
        asset = session.get(GalleryAsset, asset_id)
        if not asset or asset.user_id != user_id:
            return None
        tag = AssetTag(
            id=uuid4().hex,
            asset_id=asset_id,
            tag_type=tag_type,
            label=label,
            source=source,
            created_at=_now(),
        )
        session.add(tag)
        session.commit()
        tags = session.scalars(select(AssetTag).where(AssetTag.asset_id == asset_id)).all()
        return _asset_to_dict(asset, tags)


def mark_assets_as_used(user_id: str, asset_ids: List[str]) -> int:
    cleaned_ids = [str(asset_id or "").strip() for asset_id in (asset_ids or []) if str(asset_id or "").strip()]
    if not cleaned_ids:
        return 0
    unique_ids = list(dict.fromkeys(cleaned_ids))
    created = 0
    now = _now()
    with SessionLocal() as session:
        assets = session.scalars(
            select(GalleryAsset).where(
                GalleryAsset.user_id == user_id,
                GalleryAsset.id.in_(unique_ids),
            )
        ).all()
        if not assets:
            return 0
        valid_ids = {asset.id for asset in assets}
        existing = session.scalars(
            select(AssetTag).where(
                AssetTag.asset_id.in_(list(valid_ids)),
                AssetTag.tag_type == "used",
            )
        ).all()
        existing_pairs = {
            (tag.asset_id, str(tag.label or "").strip().lower())
            for tag in existing
        }
        for asset in assets:
            marker = (asset.id, "использовано")
            if marker in existing_pairs:
                continue
            session.add(
                AssetTag(
                    id=uuid4().hex,
                    asset_id=asset.id,
                    tag_type="used",
                    label="использовано",
                    source="system",
                    created_at=now,
                )
            )
            created += 1
        if created:
            session.commit()
    return created


def delete_tag(user_id: str, asset_id: str, tag_id: str) -> Optional[Dict[str, Any]]:
    with SessionLocal() as session:
        asset = session.get(GalleryAsset, asset_id)
        if not asset or asset.user_id != user_id:
            return None
        tag = session.get(AssetTag, tag_id)
        if tag and tag.asset_id == asset_id:
            session.delete(tag)
            session.commit()
        tags = session.scalars(select(AssetTag).where(AssetTag.asset_id == asset_id)).all()
        return _asset_to_dict(asset, tags)


def update_tag(
    user_id: str,
    asset_id: str,
    tag_id: str,
    tag_type: str,
    label: str,
) -> Optional[Dict[str, Any]]:
    with SessionLocal() as session:
        asset = session.get(GalleryAsset, asset_id)
        if not asset or asset.user_id != user_id:
            return None
        tag = session.get(AssetTag, tag_id)
        if not tag or tag.asset_id != asset_id:
            return None
        tag.tag_type = tag_type
        tag.label = label
        session.add(tag)
        session.commit()
        tags = session.scalars(select(AssetTag).where(AssetTag.asset_id == asset_id)).all()
        return _asset_to_dict(asset, tags)


def create_prompt_build(
    user_id: str,
    preset_id: str,
    title: str,
    prompt_text: str,
    payload: Dict[str, Any],
) -> Dict[str, Any]:
    build = PromptBuild(
        id=uuid4().hex,
        user_id=user_id,
        preset_id=preset_id,
        title=title or "",
        prompt_text=prompt_text or "",
        payload=payload or {},
        created_at=_now(),
        updated_at=_now(),
    )
    with SessionLocal() as session:
        session.add(build)
        session.commit()
        return _build_to_dict(build)


def list_prompt_builds(user_id: str) -> List[Dict[str, Any]]:
    with SessionLocal() as session:
        builds = session.scalars(
            select(PromptBuild)
            .where(PromptBuild.user_id == user_id)
            .order_by(PromptBuild.created_at.desc())
        ).all()
        return [_build_to_dict(build) for build in builds]
