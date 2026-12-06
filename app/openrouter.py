import json
from typing import Any, Dict, List

import httpx

from .config import OPENROUTER_API_KEY, OPENROUTER_APP_NAME, OPENROUTER_APP_URL, OPENROUTER_BASE_URL


class OpenRouterError(RuntimeError):
    pass


def _headers(api_key: str, app_url: str, app_name: str) -> Dict[str, str]:
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    if app_url:
        headers["HTTP-Referer"] = app_url
    if app_name:
        headers["X-Title"] = app_name
    return headers


async def chat_completions(
    messages: List[Dict[str, Any]],
    model: str,
    temperature: float = 0.7,
    max_tokens: int | None = None,
    response_format: Dict[str, Any] | None = None,
    timeout_seconds: float = 60,
    api_key: str | None = None,
    base_url: str | None = None,
    app_url: str | None = None,
    app_name: str | None = None,
) -> str:
    api_key = api_key or OPENROUTER_API_KEY
    base_url = base_url or OPENROUTER_BASE_URL
    app_url = app_url or OPENROUTER_APP_URL
    app_name = app_name or OPENROUTER_APP_NAME

    if not api_key:
        raise OpenRouterError("OPENROUTER_API_KEY is not set")
    if not model:
        raise OpenRouterError("Model is not configured")

    payload: Dict[str, Any] = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
    }
    if max_tokens is not None:
        payload["max_tokens"] = max_tokens
    if response_format is not None:
        payload["response_format"] = response_format

    async with httpx.AsyncClient(timeout=timeout_seconds) as client:
        response = await client.post(
            f"{base_url}/chat/completions",
            headers=_headers(api_key, app_url, app_name),
            content=json.dumps(payload),
        )
    try:
        data = response.json()
    except json.JSONDecodeError:
        snippet = response.text[:500]
        raise OpenRouterError(f"Invalid response ({response.status_code}): {snippet}")

    if response.status_code >= 400:
        message = data.get("error", {}).get("message") if isinstance(data, dict) else None
        raise OpenRouterError(message or f"OpenRouter error {response.status_code}")

    try:
        return data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError) as exc:
        raise OpenRouterError(f"Unexpected response: {data}") from exc


async def chat_completions_full(
    messages: List[Dict[str, Any]],
    model: str,
    temperature: float = 0.7,
    max_tokens: int | None = None,
    response_format: Dict[str, Any] | None = None,
    modalities: List[str] | None = None,
    image_config: Dict[str, Any] | None = None,
    timeout_seconds: float = 60,
    api_key: str | None = None,
    base_url: str | None = None,
    app_url: str | None = None,
    app_name: str | None = None,
) -> Dict[str, Any]:
    api_key = api_key or OPENROUTER_API_KEY
    base_url = base_url or OPENROUTER_BASE_URL
    app_url = app_url or OPENROUTER_APP_URL
    app_name = app_name or OPENROUTER_APP_NAME

    if not api_key:
        raise OpenRouterError("OPENROUTER_API_KEY is not set")
    if not model:
        raise OpenRouterError("Model is not configured")

    payload: Dict[str, Any] = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
    }
    if max_tokens is not None:
        payload["max_tokens"] = max_tokens
    if response_format is not None:
        payload["response_format"] = response_format
    if modalities:
        payload["modalities"] = modalities
    if image_config:
        payload["image_config"] = image_config

    async with httpx.AsyncClient(timeout=timeout_seconds) as client:
        response = await client.post(
            f"{base_url}/chat/completions",
            headers=_headers(api_key, app_url, app_name),
            content=json.dumps(payload),
        )
    try:
        data = response.json()
    except json.JSONDecodeError:
        snippet = response.text[:500]
        raise OpenRouterError(f"Invalid response ({response.status_code}): {snippet}")

    if response.status_code >= 400:
        message = data.get("error", {}).get("message") if isinstance(data, dict) else None
        raise OpenRouterError(message or f"OpenRouter error {response.status_code}")

    return data
