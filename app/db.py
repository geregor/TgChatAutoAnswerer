from __future__ import annotations

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from .config import DATABASE_URL
from .db_models import Base


def _is_sqlite(url: str) -> bool:
    return url.startswith("sqlite:")


connect_args = {"check_same_thread": False} if _is_sqlite(DATABASE_URL) else {}
engine = create_engine(DATABASE_URL, future=True, connect_args=connect_args)
SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False, future=True)


def init_db() -> None:
    Base.metadata.create_all(bind=engine)
