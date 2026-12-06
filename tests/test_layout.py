"""Проверки расположения бота и конфигураций развёртывания после переноса."""
from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.config import DEFAULT_DB_PATH, Config  # noqa: E402


class TestRepositoryLayout(unittest.TestCase):
    def test_default_database_path(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(Config.from_env().db_path, DEFAULT_DB_PATH)
        self.assertEqual(DEFAULT_DB_PATH, "telegram_bot.db")

    def test_root_blueprints_use_root_entrypoint(self):
        common = (
            "buildCommand: python -m py_compile bot.py app/*.py",
            "startCommand: python bot.py",
            "key: TELEGRAM_BOT_TOKEN",
            "sync: false",
        )
        free = (ROOT / "render.yaml").read_text(encoding="utf-8")
        paid = (ROOT / "render.paid.yaml").read_text(encoding="utf-8")
        for text in (free, paid):
            for item in common:
                self.assertIn(item, text)
            self.assertNotIn("rootDir:", text)
        self.assertIn("type: web", free)
        self.assertIn("plan: free", free)
        self.assertIn("healthCheckPath: /health", free)
        self.assertNotIn("    disk:", free)
        self.assertIn("type: worker", paid)
        self.assertIn("mountPath: /var/data", paid)
        self.assertIn(f"/var/data/{DEFAULT_DB_PATH}", paid)

    def test_root_contains_the_bot(self):
        for path in ("bot.py", ".env.example", "app/config.py", "tests/test_bot.py"):
            with self.subTest(path=path):
                self.assertTrue((ROOT / path).is_file())
        self.assertFalse((ROOT / "telegram-bot").exists())


if __name__ == "__main__":
    unittest.main()
