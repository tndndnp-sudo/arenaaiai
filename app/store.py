"""SQLite-хранилище: пользователи, профили бизнеса, FAQ, лиды, состояния
диалогов (мастера настройки/анкеты), события и offset long polling."""
from __future__ import annotations

import json
import secrets
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    chat_id INTEGER PRIMARY KEY,
    username TEXT DEFAULT '',
    first_name TEXT DEFAULT '',
    subscribed INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profiles (
    chat_id INTEGER PRIMARY KEY,
    business_name TEXT DEFAULT '',
    niche TEXT DEFAULT '',
    tone TEXT DEFAULT 'дружелюбный',
    hours_start INTEGER,
    hours_end INTEGER,
    greeting TEXT DEFAULT '',
    fallback TEXT DEFAULT '',
    autopilot INTEGER NOT NULL DEFAULT 1,
    code TEXT UNIQUE NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS faq (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL DEFAULT 0,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    keywords TEXT DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL,
    chat_id INTEGER NOT NULL,
    name TEXT DEFAULT '',
    contact TEXT DEFAULT '',
    need TEXT DEFAULT '',
    score INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS states (
    chat_id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    step TEXT NOT NULL DEFAULT '',
    data_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER,
    kind TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_faq_owner ON faq(owner_id);
CREATE INDEX IF NOT EXISTS idx_leads_owner ON leads(owner_id);
"""


class Store:
    def __init__(self, path: str):
        self.path = path
        parent = Path(path).parent
        if str(parent) not in ("", "."):
            parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        with self._lock:
            self._conn.executescript(SCHEMA)
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    # --- users ---
    def upsert_user(self, chat_id: int, username: str = "", first_name: str = "") -> None:
        now = _now()
        with self._lock:
            self._conn.execute(
                """INSERT INTO users(chat_id, username, first_name, subscribed, created_at, updated_at)
                   VALUES(?,?,?,?,?,?)
                   ON CONFLICT(chat_id) DO UPDATE SET username=excluded.username,
                     first_name=excluded.first_name, updated_at=excluded.updated_at""",
                (chat_id, username or "", first_name or "", 1, now, now),
            )
            self._conn.commit()

    def set_subscribed(self, chat_id: int, value: bool) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE users SET subscribed=?, updated_at=? WHERE chat_id=?",
                (1 if value else 0, _now(), chat_id),
            )
            self._conn.commit()

    def subscribed_chat_ids(self) -> list[int]:
        with self._lock:
            rows = self._conn.execute("SELECT chat_id FROM users WHERE subscribed=1 ORDER BY chat_id").fetchall()
        return [r["chat_id"] for r in rows]

    # --- profiles ---
    def get_profile(self, chat_id: int) -> dict | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM profiles WHERE chat_id=?", (chat_id,)).fetchone()
        return dict(row) if row else None

    def get_profile_by_code(self, code: str) -> dict | None:
        if not code:
            return None
        with self._lock:
            row = self._conn.execute("SELECT * FROM profiles WHERE code=?", (code,)).fetchone()
        return dict(row) if row else None

    def upsert_profile(self, chat_id: int, **fields) -> dict:
        """Создать (с кодом для клиентской ссылки) или обновить профиль бизнеса."""
        now = _now()
        allowed = {"business_name", "niche", "tone", "hours_start", "hours_end",
                   "greeting", "fallback", "autopilot"}
        fields = {k: v for k, v in fields.items() if k in allowed}
        with self._lock:
            existing = self._conn.execute("SELECT code FROM profiles WHERE chat_id=?", (chat_id,)).fetchone()
            if existing:
                if fields:
                    cols = ", ".join(f"{k}=?" for k in fields)
                    self._conn.execute(
                        f"UPDATE profiles SET {cols}, updated_at=? WHERE chat_id=?",
                        (*fields.values(), now, chat_id),
                    )
            else:
                code = fields.pop("code", None) or secrets.token_urlsafe(6)
                cols = ["chat_id", "code", "created_at", "updated_at", *fields.keys()]
                vals = [chat_id, code, now, now, *fields.values()]
                self._conn.execute(
                    f"INSERT INTO profiles({', '.join(cols)}) VALUES({', '.join('?' * len(cols))})", vals
                )
            self._conn.commit()
        return self.get_profile(chat_id) or {}

    # --- faq ---
    def faq_add(self, owner_id: int, question: str, answer: str, keywords: str = "") -> int:
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO faq(owner_id, question, answer, keywords, created_at) VALUES(?,?,?,?,?)",
                (owner_id, question, answer, keywords, _now()),
            )
            self._conn.commit()
            return int(cur.lastrowid)

    def faq_for(self, owner_id: int) -> list[dict]:
        """FAQ владельца + глобальные (owner_id=0), владелец важнее по порядку."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM faq WHERE owner_id IN (?, 0) ORDER BY (owner_id=0), id DESC LIMIT 200",
                (owner_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    def faq_own(self, owner_id: int) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM faq WHERE owner_id=? ORDER BY id DESC LIMIT 100", (owner_id,)
            ).fetchall()
        return [dict(r) for r in rows]

    # --- leads ---
    def lead_add(self, owner_id: int, chat_id: int, name: str, contact: str, need: str, score: int) -> int:
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO leads(owner_id, chat_id, name, contact, need, score, created_at) VALUES(?,?,?,?,?,?,?)",
                (owner_id, chat_id, name, contact, need, score, _now()),
            )
            self._conn.commit()
            return int(cur.lastrowid)

    def leads_list(self, owner_id: int, limit: int = 20) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM leads WHERE owner_id=? ORDER BY id DESC LIMIT ?", (owner_id, limit)
            ).fetchall()
        return [dict(r) for r in rows]

    def leads_csv(self, owner_id: int) -> str:
        import csv
        import io

        out = io.StringIO()
        w = csv.writer(out)
        w.writerow(["id", "created_at", "name", "contact", "need", "score", "chat_id"])
        for r in self.leads_list(owner_id, limit=1000):
            w.writerow([r["id"], r["created_at"], r["name"], r["contact"], r["need"], r["score"], r["chat_id"]])
        return out.getvalue()

    # --- states (диалоговые мастера) ---
    def state_set(self, chat_id: int, kind: str, step: str = "", data: dict | None = None) -> None:
        with self._lock:
            self._conn.execute(
                """INSERT INTO states(chat_id, kind, step, data_json, updated_at) VALUES(?,?,?,?,?)
                   ON CONFLICT(chat_id) DO UPDATE SET kind=excluded.kind, step=excluded.step,
                     data_json=excluded.data_json, updated_at=excluded.updated_at""",
                (chat_id, kind, step, json.dumps(data or {}, ensure_ascii=False), _now()),
            )
            self._conn.commit()

    def state_get(self, chat_id: int) -> dict | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM states WHERE chat_id=?", (chat_id,)).fetchone()
        if not row:
            return None
        d = dict(row)
        try:
            d["data"] = json.loads(d.pop("data_json") or "{}")
        except json.JSONDecodeError:
            d["data"] = {}
        return d

    def state_clear(self, chat_id: int) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM states WHERE chat_id=?", (chat_id,))
            self._conn.commit()

    # --- misc ---
    def event_add(self, chat_id: int | None, kind: str) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT INTO events(chat_id, kind, created_at) VALUES(?,?,?)", (chat_id, kind, _now())
            )
            self._conn.commit()

    def setting_get(self, key: str, default: str = "") -> str:
        with self._lock:
            row = self._conn.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
        return row["value"] if row else default

    def setting_set(self, key: str, value: str) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT INTO settings(key, value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, value),
            )
            self._conn.commit()

    def stats(self) -> dict:
        with self._lock:
            def count(table: str, where: str = "") -> int:
                return int(self._conn.execute(f"SELECT COUNT(*) c FROM {table} {where}").fetchone()["c"])
            return {
                "users": count("users"),
                "subscribed": count("users", "WHERE subscribed=1"),
                "profiles": count("profiles"),
                "leads": count("leads"),
                "faq": count("faq"),
                "events": count("events"),
            }
