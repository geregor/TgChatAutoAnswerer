# TgChatAutoAnswerer

Веб-приложение для автоматических ответов в Telegram-чатах от имени ИИ-персонажа. Подключает ваш аккаунт Telegram (по API ID / API Hash), генерирует ответы через LLM (OpenRouter) в заданном стиле личности, ведёт историю диалога, переводит входящие сообщения и генерирует изображения по промпту.

## Возможности

- Автоответы в Telegram-чатах через любую LLM-модель на OpenRouter
- Настройка личности персонажа: системный промпт, тон, стиль, лимит истории
- Генерация нескольких вариантов ответа на выбор
- Генерация изображений через OpenRouter (image-модели)
- Перевод входящих сообщений (argos-translate)
- Галерея с шаблонами промптов (JSON prompt template engine)
- Веб-интерфейс: управление аккаунтами, моделями и промптами в браузере
- Debug-режим для отладки промптов

## Стек

- **Backend:** Python 3.10+, FastAPI, Uvicorn, Pyrogram 2 (MTProto), httpx, SQLite
- **LLM:** OpenRouter API (совместим с OpenAI-протоколом), текст и изображения
- **Frontend:** vanilla JS + HTML/CSS (раздаётся бэкендом)
- **Перевод:** argos-translate
- **Auth:** Google OAuth (вход в веб-интерфейс)

## Быстрый старт

1. Создайте и активируйте виртуальное окружение:

```bash
python -m venv .venv
# Windows:
.venv\Scripts\activate
# Linux/Mac:
source .venv/bin/activate
```

2. Установите зависимости:

```bash
pip install -r requirements.txt
```

3. Скопируйте примеры конфигов и укажите свои ключи:

```bash
# Windows:
copy .env.example .env
copy data\openrouter.example.json data\openrouter.json
copy data\accounts.example.json data\accounts.json
# Linux/Mac:
cp .env.example .env
cp data/openrouter.example.json data/openrouter.json
cp data/accounts.example.json data/accounts.json
```

- В `.env` — Google OAuth client id/secret (получить на console.cloud.google.com), session secret (любая длинная случайная строка), URL фронтенда.
- В `data/openrouter.json` — ваш ключ OpenRouter (openrouter.ai → Keys) и модель по умолчанию.

4. Запустите сервер:

```bash
python -m uvicorn app.main:app --reload
```

5. Откройте в браузере адрес из `.env` (обычно http://localhost:8000).

## Настройка в интерфейсе

- **Telegram-вход:** нужны номер телефона, API ID и API Hash — их выдаёт [my.telegram.org](https://my.telegram.org) (App api_id / App api_hash).
- **AI-настройки:** модель, системный промпт (описание личности), тон и стиль, лимит истории, количество вариантов ответа, image-модель для генерации картинок.

## Структура проекта

```
app/            # backend: FastAPI, Telegram (Pyrogram), OpenRouter-клиент, БД
web-ui/         # frontend: статика, раздаётся бэкендом
data/           # рантайм-данные (аккаунты, модели, галерея, assets) — секреты не в git
requirements.txt
.env.example    # шаблон переменных окружения
```

## Примечание

Личный pet-проект для автоматизации переписки в Telegram. Ключи, сессии аккаунтов и рантайм-БД хранятся локально и не публикуются (см. .gitignore).
