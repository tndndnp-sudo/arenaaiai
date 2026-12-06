"""Минимальный клиент Telegram Bot API на urllib (без внешних зависимостей).

Транспорт инъектируется для тестов: callable(method, payload) -> dict.
Реальный транспорт: POST JSON на https://api.telegram.org/bot<TOKEN>/<method>.
"""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.request


class TelegramError(Exception):
    pass


def split_text(text: str, limit: int = 4096) -> list[str]:
    """Нарезать длинный текст по строкам под лимит Telegram (4096 символов)."""
    if len(text) <= limit:
        return [text]
    chunks: list[str] = []
    cur = ""
    for line in text.split("\n"):
        while len(line) > limit:  # одна сверхдлинная строка
            if cur:
                chunks.append(cur)
                cur = ""
            chunks.append(line[:limit])
            line = line[limit:]
        candidate = f"{cur}\n{line}" if cur else line
        if len(candidate) > limit:
            chunks.append(cur)
            cur = line
        else:
            cur = candidate
    if cur:
        chunks.append(cur)
    return chunks


class TelegramClient:
    def __init__(self, token: str, timeout: int = 35, transport=None, retries: int = 2):
        self.token = token
        self.timeout = timeout
        self.retries = retries
        self._transport = transport or self._http_transport

    def _http_transport(self, method: str, payload: dict) -> dict:
        url = f"https://api.telegram.org/bot{self.token}/{method}"
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=self.timeout + 10) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            try:
                return json.loads(e.read().decode("utf-8"))
            except Exception:
                raise TelegramError(f"HTTP {e.code} от Telegram") from e
        except (urllib.error.URLError, TimeoutError) as e:
            raise TelegramError(f"Сеть недоступна: {e}") from e

    def call(self, method: str, payload: dict) -> dict:
        last_exc: Exception | None = None
        for attempt in range(self.retries + 1):
            try:
                resp = self._transport(method, payload)
            except TelegramError as e:
                last_exc = e
                if attempt < self.retries:
                    time.sleep(1 + attempt)
                    continue
                raise
            if resp.get("ok"):
                return resp.get("result") or {}
            desc = resp.get("description", "неизвестная ошибка")
            params = resp.get("parameters") or {}
            if resp.get("error_code") == 429 and attempt < self.retries:
                time.sleep(min(int(params.get("retry_after", 1)), 30))
                continue
            raise TelegramError(f"Telegram {method}: {desc}")
        raise TelegramError(f"Telegram {method}: {last_exc}")

    # --- удобные обёртки ---
    def send_message(self, chat_id: int, text: str, reply_markup: dict | None = None) -> None:
        for i, chunk in enumerate(split_text(text)):
            payload: dict = {"chat_id": chat_id, "text": chunk}
            if reply_markup and i == 0:
                payload["reply_markup"] = reply_markup
            self.call("sendMessage", payload)

    def edit_message_text(self, chat_id: int, message_id: int, text: str,
                          reply_markup: dict | None = None) -> None:
        payload: dict = {"chat_id": chat_id, "message_id": message_id,
                         "text": split_text(text)[0]}
        if reply_markup:
            payload["reply_markup"] = reply_markup
        self.call("editMessageText", payload)

    def answer_callback(self, callback_id: str, text: str = "") -> None:
        self.call("answerCallbackQuery", {"callback_query_id": callback_id, "text": text})

    def get_updates(self, offset: int, timeout: int = 30) -> list[dict]:
        result = self.call("getUpdates", {"offset": offset, "timeout": timeout,
                                          "allowed_updates": ["message", "callback_query"]})
        return result if isinstance(result, list) else []
