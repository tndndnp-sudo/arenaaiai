#!/usr/bin/env python3
"""Точка входа: long polling Telegram Bot API.

Запуск:
  cp .env.example .env   # вписать токен от @BotFather
  python3 bot.py

Проверка без токена и сети:
  python3 bot.py --check
"""
from __future__ import annotations

import argparse
import logging
import os
import signal
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from app import guides as guides_mod  # noqa: E402
from app.config import Config, load_dotenv  # noqa: E402
from app.handlers import Dispatcher  # noqa: E402
from app.health import start_health_server  # noqa: E402
from app.store import Store  # noqa: E402
from app.telegram_client import TelegramClient, TelegramError  # noqa: E402


def run_check(config: Config) -> int:
    slugs = [g.slug for g in guides_mod.GUIDES]
    assert len(slugs) == len(set(slugs)), "дубли slug гайдов"
    for g in guides_mod.GUIDES:
        assert len(g.steps) >= 5 and g.checklist and g.mistakes, f"неполный гайд {g.slug}"
    store = Store(config.db_path)
    try:
        stats = store.stats()
    finally:
        store.close()
    print(f"OK: гайдов={len(guides_mod.GUIDES)}, БД={config.db_path}, stats={stats}")
    print(f"Токен: {'задан' if config.token else 'НЕ задан (нужен .env или переменная окружения)'}; "
          f"админов: {len(config.admin_ids)}")
    return 0


def _stop_on_sigterm(signum, frame) -> None:
    """Render останавливает экземпляр через SIGTERM; закрываем SQLite в finally."""
    raise KeyboardInterrupt


def main() -> int:
    ap = argparse.ArgumentParser(description="Telegram-бот заработка и бизнес-автоматизации")
    ap.add_argument("--check", action="store_true", help="проверить гайды и БД без токена/сети")
    ap.add_argument("--env", default=".env", help="путь к .env (по умолчанию ./.env)")
    ap.add_argument("--db", default=None, help="путь к SQLite БД (перекрывает BOT_DB_PATH)")
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    load_dotenv(args.env)
    config = Config.from_env()
    if args.db:
        config.db_path = args.db

    if args.check:
        return run_check(config)

    try:
        config.validate_for_run()
    except ValueError as e:
        print(f"Ошибка конфигурации: {e}", file=sys.stderr)
        return 2

    store = None
    health_server = None
    previous_sigterm = signal.signal(signal.SIGTERM, _stop_on_sigterm)
    try:
        # Сначала проверяем БД: открытый HTTP-порт не должен маскировать ошибку её запуска.
        store = Store(config.db_path)
        client = TelegramClient(config.token or "", timeout=config.poll_timeout + 10)
        dispatcher = Dispatcher(store, client, config)
        offset = int(store.setting_get("offset", "0") or 0)

        # Web Service на Render передаёт PORT; worker обычно не требует HTTP-сервера.
        port_env = os.getenv("PORT")
        if port_env:
            try:
                port = int(port_env)
                if not 1 <= port <= 65535:
                    raise ValueError("PORT должен быть в диапазоне 1–65535")
                health_server = start_health_server(port)
            except (ValueError, OSError) as e:
                logging.error("Health-сервер не запущен: %s", e)
                return 2
            logging.info("Health-сервер слушает порт %s", port)

        logging.info("Бот запущен (long polling). Ctrl+C — остановить.")
        backoff = 1
        while True:
            try:
                updates = client.get_updates(offset, timeout=config.poll_timeout)
                backoff = 1
            except TelegramError as e:
                logging.warning("getUpdates: %s (пауза %ss)", e, backoff)
                time.sleep(backoff)
                backoff = min(backoff * 2, 30)
                continue
            for upd in updates:
                dispatcher.handle_update(upd)
                offset = int(upd.get("update_id", offset)) + 1
                store.setting_set("offset", str(offset))
    except KeyboardInterrupt:
        logging.info("Бот остановлен.")
    finally:
        if health_server is not None:
            health_server.shutdown()
            health_server.server_close()
        if store is not None:
            store.close()
        signal.signal(signal.SIGTERM, previous_sigterm)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
