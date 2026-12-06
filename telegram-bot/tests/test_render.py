"""Проверки запуска Render без обращения к Telegram или Render API."""
from __future__ import annotations

import os
import signal
import socket
import sqlite3
import subprocess
import sys
import tempfile
import textwrap
import threading
import unittest
import urllib.request
from pathlib import Path
from unittest.mock import patch

BOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BOT_DIR))

import bot  # noqa: E402
from app.health import start_health_server  # noqa: E402


class TestRenderStartup(unittest.TestCase):
    def test_web_startup_health_poll_and_persist_offset(self):
        """Проверяется именно main(), включая открытый порт и один фейковый update."""
        with tempfile.TemporaryDirectory() as temp:
            db = Path(temp) / "nested" / "bot.db"
            env = {
                "TELEGRAM_BOT_TOKEN": "123456:testtoken1234567890",
                "BOT_DB_PATH": str(db),
                "PORT": "18099",
            }
            started = {}
            received = []
            requests = []

            def bind_ephemeral(port):
                started["requested_port"] = port
                server = start_health_server(0)  # ОС выбирает свободный порт
                started["server"] = server
                started["port"] = server.server_address[1]
                return server

            class FakeClient:
                def get_updates(self, offset, timeout):
                    requests.append((offset, timeout))
                    if len(requests) == 1:
                        with urllib.request.urlopen(
                            f"http://127.0.0.1:{started['port']}/health", timeout=3
                        ) as response:
                            received.append((response.status, response.read()))
                        return [{
                            "update_id": 7,
                            "message": {"text": "/start", "chat": {"id": 1001},
                                        "from": {"id": 1001, "first_name": "Тест"}},
                        }]
                    raise KeyboardInterrupt

                def send_message(self, chat_id, text, reply_markup=None):
                    received.append((chat_id, text))

            args = ["bot.py", "--env", str(Path(temp) / "missing.env")]
            with patch.dict(os.environ, env, clear=True), patch.object(sys, "argv", args), \
                    patch.object(bot, "TelegramClient", return_value=FakeClient()), \
                    patch.object(bot, "start_health_server", side_effect=bind_ephemeral):
                result = bot.main()

            self.assertEqual(result, 0)
            self.assertEqual(started["requested_port"], 18099)
            self.assertEqual(started["server"].server_address[0], "0.0.0.0")
            self.assertEqual(received[0], (200, b'{"status": "ok"}'))
            self.assertEqual(received[1][0], 1001)
            self.assertIn("агент по заработку", received[1][1])
            self.assertEqual(requests, [(0, 30), (8, 30)])
            self.assertTrue(db.is_file())
            with sqlite3.connect(db) as conn:
                self.assertEqual(conn.execute("SELECT value FROM settings WHERE key='offset'").fetchone(), ("8",))

    def test_worker_starts_without_http_port(self):
        with tempfile.TemporaryDirectory() as temp:
            env = {"TELEGRAM_BOT_TOKEN": "123456:testtoken1234567890",
                   "BOT_DB_PATH": str(Path(temp) / "bot.db")}

            class FakeClient:
                def get_updates(self, offset, timeout):
                    raise KeyboardInterrupt

            args = ["bot.py", "--env", str(Path(temp) / "missing.env")]
            with patch.dict(os.environ, env, clear=True), patch.object(sys, "argv", args), \
                    patch.object(bot, "TelegramClient", return_value=FakeClient()), \
                    patch.object(bot, "start_health_server") as start:
                self.assertEqual(bot.main(), 0)
                start.assert_not_called()

    def test_bad_or_occupied_port_fails_without_polling(self):
        with tempfile.TemporaryDirectory() as temp:
            for port in ("invalid", "0", "65536", "18099"):
                with self.subTest(port=port):
                    env = {"TELEGRAM_BOT_TOKEN": "123456:testtoken1234567890",
                           "BOT_DB_PATH": str(Path(temp) / "bot.db"), "PORT": port}
                    args = ["bot.py", "--env", str(Path(temp) / "missing.env")]
                    with patch.dict(os.environ, env, clear=True), patch.object(sys, "argv", args), \
                            patch.object(bot, "TelegramClient") as client, \
                            patch.object(bot, "start_health_server", side_effect=OSError("port in use")):
                        with self.assertLogs(level="ERROR"):
                            self.assertEqual(bot.main(), 2)
                        client.return_value.get_updates.assert_not_called()

    @unittest.skipIf(sys.platform == "win32", "POSIX SIGTERM behavior is tested on Linux")
    def test_sigterm_closes_bot_cleanly(self):
        script = textwrap.dedent("""
            import sys
            import time
            import bot
            class FakeClient:
                def __init__(self, *args, **kwargs):
                    pass
                def get_updates(self, offset, timeout):
                    print('POLLING', flush=True)
                    time.sleep(60)
                    return []
            bot.TelegramClient = FakeClient
            sys.argv = ['bot.py', '--env', sys.argv[1]]
            raise SystemExit(bot.main())
        """)
        with tempfile.TemporaryDirectory() as temp:
            # Настоящий subprocess сам привязывает PORT, Telegram заменён фейком.
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", 0))
                port = probe.getsockname()[1]
            env = os.environ.copy()
            env.update({"TELEGRAM_BOT_TOKEN": "123456:testtoken1234567890",
                        "BOT_DB_PATH": str(Path(temp) / "bot.db"),
                        "PORT": str(port), "PYTHONIOENCODING": "utf-8"})
            process = subprocess.Popen(
                [sys.executable, "-u", "-c", script, str(Path(temp) / "missing.env")],
                cwd=BOT_DIR, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                text=True, encoding="utf-8",
            )
            ready = threading.Event()
            lines = []

            def read_line():
                lines.append(process.stdout.readline())
                ready.set()

            thread = threading.Thread(target=read_line, daemon=True)
            thread.start()
            try:
                if not ready.wait(5):
                    self.fail("Бот не начал polling за 5 секунд")
                self.assertEqual(lines, ["POLLING\n"])
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=3) as response:
                    self.assertEqual(response.status, 200)
                    self.assertEqual(response.read(), b'{"status": "ok"}')
                process.send_signal(signal.SIGTERM)
                _, stderr = process.communicate(timeout=5)
                self.assertEqual(process.returncode, 0, stderr)
                self.assertIn("Health-сервер слушает порт", stderr)
                self.assertIn("Бот остановлен", stderr)
                self.assertNotIn("Traceback", stderr)
                with sqlite3.connect(env["BOT_DB_PATH"]) as conn:
                    self.assertEqual(conn.execute("PRAGMA integrity_check").fetchone(), ("ok",))
            finally:
                if process.poll() is None:
                    process.kill()
                    process.communicate(timeout=5)
                thread.join(timeout=1)


if __name__ == "__main__":
    unittest.main()
