"""Конфигурация из окружения / .env. Токен никогда не хранится в коде.
'Не задан' (None) отличим от настоящего значения."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


DEFAULT_DB_PATH = "telegram_bot.db"


def load_dotenv(path: str | Path = ".env") -> None:
    p = Path(path)
    if not p.is_file():
        return
    for raw in p.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key, value = key.strip(), value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


@dataclass
class Config:
    token: str | None = None                 # None = не задан
    admin_ids: set[int] = field(default_factory=set)
    db_path: str = DEFAULT_DB_PATH
    poll_timeout: int = 30

    @classmethod
    def from_env(cls) -> "Config":
        token = os.getenv("TELEGRAM_BOT_TOKEN") or None
        admins: set[int] = set()
        for part in (os.getenv("ADMIN_IDS") or "").split(","):
            part = part.strip()
            if part.isdigit():
                admins.add(int(part))
        return cls(
            token=token,
            admin_ids=admins,
            db_path=os.getenv("BOT_DB_PATH") or DEFAULT_DB_PATH,
            poll_timeout=int(os.getenv("POLL_TIMEOUT") or 30),
        )

    def is_admin(self, user_id: int | None) -> bool:
        return user_id is not None and user_id in self.admin_ids

    def validate_for_run(self) -> None:
        if not self.token:
            raise ValueError(
                "TELEGRAM_BOT_TOKEN не задан. Создайте бота у @BotFather, "
                "заполните .env (см. .env.example) и запустите снова."
            )
        if ":" not in self.token or len(self.token) < 20 or "замените" in self.token.lower():
            raise ValueError("TELEGRAM_BOT_TOKEN выглядит как заглушка, а не настоящий токен BotFather.")
