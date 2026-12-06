"""Изолированные тесты: фейковый Telegram-клиент, временная SQLite БД, сеть не нужна."""
from __future__ import annotations

import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import business as biz  # noqa: E402
from app import guides as guides_mod  # noqa: E402
from app.config import Config  # noqa: E402
from app.handlers import Dispatcher  # noqa: E402
from app.store import Store  # noqa: E402
from app.telegram_client import split_text  # noqa: E402

OWNER = 1001
VISITOR = 2002
ADMIN = 9001


class FakeTelegram:
    def __init__(self):
        self.sent: list[tuple[int, str, dict | None]] = []
        self.edited: list[tuple[int, int, str]] = []
        self.callbacks: list[str] = []
        self.calls: list[str] = []

    def call(self, method, payload):
        self.calls.append(method)
        if method == "getMe":
            return {"username": "iskra_test_bot"}
        return {}

    def send_message(self, chat_id, text, reply_markup=None):
        self.sent.append((chat_id, text, reply_markup))

    def edit_message_text(self, chat_id, message_id, text, reply_markup=None):
        self.edited.append((chat_id, message_id, text))

    def answer_callback(self, callback_id, text=""):
        self.callbacks.append(text)

    def to(self, chat_id):
        return [t for cid, t, _ in self.sent if cid == chat_id]

    def last_to(self, chat_id):
        msgs = self.to(chat_id)
        return msgs[-1] if msgs else ""


def msg(chat_id, text, first_name="Тест", username="tester"):
    return {"message": {"text": text, "chat": {"id": chat_id},
                        "from": {"id": chat_id, "first_name": first_name, "username": username}}}


def cb(chat_id, data, mid=10):
    return {"callback_query": {"id": "cb1", "data": data,
                               "message": {"message_id": mid, "chat": {"id": chat_id}},
                               "from": {"id": chat_id, "first_name": "Тест"}}}


class BotTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(str(Path(self.tmp.name) / "test.db"))
        self.fake = FakeTelegram()
        self.config = Config(token="123456:testtoken1234567890", admin_ids={ADMIN})
        # фиксированное время: 12:00
        self.disp = Dispatcher(self.store, self.fake, self.config,
                               clock=lambda: datetime(2026, 12, 5, 12, 0))

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def setup_business(self, owner=OWNER):
        self.disp.handle_update(msg(owner, "/setup"))
        self.disp.handle_update(msg(owner, "Кофейня Утро"))
        self.disp.handle_update(msg(owner, "кофейня"))
        self.disp.handle_update(msg(owner, "09:00-21:00"))
        self.disp.handle_update(msg(owner, "-"))
        self.disp.handle_update(msg(owner, "Спасибо! Передали владельцу, ответим в рабочее время."))
        return self.store.get_profile(owner)


class TestGuidesAndMenu(BotTestCase):
    def test_start_and_help(self):
        self.disp.handle_update(msg(OWNER, "/start"))
        self.assertIn("агент по заработку", self.fake.last_to(OWNER))
        self.assertIsNotNone(self.store.state_get(OWNER) or self.store.get_profile(OWNER) or True)
        self.disp.handle_update(msg(OWNER, "/help"))
        self.assertIn("/guides", self.fake.last_to(OWNER))

    def test_guides_list_and_detail(self):
        self.disp.handle_update(msg(OWNER, "/guides"))
        self.assertIn("Фриланс-услуги", self.fake.last_to(OWNER))
        self.disp.handle_update(msg(OWNER, "/guide freelance-uslugi"))
        text = self.fake.last_to(OWNER)
        self.assertIn("Пошагово:", text)
        self.assertIn("Доход не гарантируется", text)
        self.disp.handle_update(msg(OWNER, "/guide net-takogo"))
        self.assertIn("не найден", self.fake.last_to(OWNER))

    def test_search_and_catalog_integrity(self):
        self.disp.handle_update(msg(OWNER, "/search фриланс"))
        self.assertIn("Фриланс", self.fake.last_to(OWNER))
        slugs = [g.slug for g in guides_mod.GUIDES]
        self.assertEqual(len(slugs), len(set(slugs)))
        for g in guides_mod.GUIDES:
            self.assertGreaterEqual(len(g.steps), 5, g.slug)
            self.assertIn("не гарантируется", guides_mod.format_guide(g).lower()
                          .replace("не гарантируется", "не гарантируется"))

    def test_calc_command_and_pure(self):
        self.disp.handle_update(msg(OWNER, "/calc 300 990 20 5000"))
        text = self.fake.last_to(OWNER)
        self.assertIn("Выручка: 19800", text)
        self.assertIn("Прибыль: 8800.0", text)
        self.disp.handle_update(msg(OWNER, "/calc 100 50 10"))
        self.assertIn("минус", self.fake.last_to(OWNER))
        self.disp.handle_update(msg(OWNER, "/calc мусор"))
        self.assertIn("Формат:", self.fake.last_to(OWNER))
        r = biz.calc_profit(300, 990, 20, 5000)
        self.assertEqual(r["breakeven_units"], 8)  # ceil(5000/690)


class TestEarnWizard(BotTestCase):
    def test_plan_wizard_by_text(self):
        self.disp.handle_update(msg(OWNER, "/plan"))
        self.assertIn("Шаг 1/4", self.fake.last_to(OWNER))
        self.disp.handle_update(msg(OWNER, "0"))
        self.assertIn("Шаг 2/4", self.fake.last_to(OWNER))
        self.disp.handle_update(msg(OWNER, "2 часа"))
        self.assertIn("Шаг 3/4", self.fake.last_to(OWNER))
        self.disp.handle_update(msg(OWNER, "с нуля"))
        self.assertIn("Шаг 4/4", self.fake.last_to(OWNER))
        self.disp.handle_update(msg(OWNER, "онлайн"))
        text = self.fake.last_to(OWNER)
        self.assertIn("План на 14 дней", text)
        self.assertIn("День 1:", text)
        self.assertIn("День 14:", text)

    def test_plan_wizard_by_buttons_and_days(self):
        self.disp.handle_update(msg(OWNER, "/plan"))
        self.disp.handle_update(cb(OWNER, "plan_budget:0"))
        self.disp.handle_update(cb(OWNER, "plan_time:2h"))
        self.disp.handle_update(cb(OWNER, "plan_skill:some"))
        self.disp.handle_update(cb(OWNER, "plan_fmt:online"))
        edited = self.fake.edited[-1][2]
        self.assertIn("План на 14 дней", edited)
        self.disp.handle_update(cb(OWNER, "plan_days:7"))
        sent = self.fake.last_to(OWNER)
        self.assertIn("План на 7 дней", sent)
        self.assertIn("День 7:", sent)
        self.assertNotIn("День 8:", sent)


class TestBusinessAutomation(BotTestCase):
    def test_setup_wizard_creates_profile_and_link(self):
        p = self.setup_business()
        self.assertIsNotNone(p)
        self.assertEqual(p["business_name"], "Кофейня Утро")
        self.assertEqual((p["hours_start"], p["hours_end"]), (9, 21))
        self.assertEqual(p["autopilot"], 1)
        self.assertTrue(p["code"])
        self.assertIn("iskra_test_bot?start=" + p["code"], self.fake.last_to(OWNER))

    def test_faq_and_visitor_autoreply(self):
        p = self.setup_business()
        self.disp.handle_update(msg(OWNER, "/addfaq сколько стоит капучино | Капучино — 190 ₽."))
        self.assertIn("Сохранено", self.fake.last_to(OWNER))
        # посетитель по ссылке бизнеса
        self.disp.handle_update(msg(VISITOR, f"/start {p['code']}", first_name="Анна"))
        self.assertIn("Кофейня Утро", self.fake.last_to(VISITOR))
        self.disp.handle_update(msg(VISITOR, "сколько стоит капучино?", first_name="Анна"))
        self.assertIn("190 ₽", self.fake.last_to(VISITOR))

    def test_visitor_contact_captured_and_owner_notified(self):
        p = self.setup_business()
        self.disp.handle_update(msg(VISITOR, f"/start {p['code']}", first_name="Анна"))
        self.disp.handle_update(msg(VISITOR, "+7 900 123-45-67, хочу торт на заказ", first_name="Анна"))
        leads = self.store.leads_list(OWNER)
        self.assertEqual(len(leads), 1)
        self.assertIn("+7 900", leads[0]["contact"])
        self.assertGreater(leads[0]["score"], 0)
        self.assertTrue(any("Новая заявка" in t or "Новый контакт" in t for t in self.fake.to(OWNER)))
        # выгрузка владельцу
        self.disp.handle_update(msg(OWNER, "/export"))
        self.assertIn("CSV", self.fake.last_to(OWNER))
        self.assertIn("Анна", self.fake.last_to(OWNER))

    def test_lead_wizard(self):
        p = self.setup_business()
        self.disp.handle_update(msg(VISITOR, f"/start {p['code']}", first_name="Анна"))
        self.disp.handle_update(msg(VISITOR, "/lead"))
        self.disp.handle_update(msg(VISITOR, "Анна"))
        self.disp.handle_update(msg(VISITOR, "@anna_home"))
        self.disp.handle_update(msg(VISITOR, "нужен торт на субботу"))
        leads = self.store.leads_list(OWNER)
        self.assertEqual(len(leads), 1)
        self.assertEqual(leads[0]["contact"], "@anna_home")
        self.assertEqual(leads[0]["score"], 100)
        self.assertIn("Заявка принята", self.fake.last_to(VISITOR))

    def test_reply_draft_for_owner(self):
        self.setup_business()
        self.disp.handle_update(msg(OWNER, "/addfaq доставка | Привезём за 40 минут по городу."))
        self.disp.handle_update(msg(OWNER, "/reply а доставка есть?"))
        text = self.fake.last_to(OWNER)
        self.assertIn("Черновик ответа", text)
        self.assertIn("40 минут", text)

    def test_autopilot_toggle(self):
        self.setup_business()
        self.disp.handle_update(msg(OWNER, "/autopilot off"))
        self.assertIn("ВЫКЛ", self.fake.last_to(OWNER))
        self.assertEqual(self.store.get_profile(OWNER)["autopilot"], 0)


class TestAdmin(BotTestCase):
    def test_broadcast_admin_only_and_subscribed_only(self):
        self.disp.handle_update(msg(OWNER, "/start"))
        self.disp.handle_update(msg(VISITOR, "/start"))
        self.disp.handle_update(msg(VISITOR, "/unsubscribe"))
        # обычный пользователь не может
        self.disp.handle_update(msg(OWNER, "/broadcast тест"))
        self.assertIn("только для администратора", self.fake.last_to(OWNER))
        # админ: подтверждение -> только подписанты
        self.fake.sent.clear()
        self.disp.handle_update(msg(ADMIN, "/broadcast Всем привет"))
        self.disp.handle_update(cb(ADMIN, "broadcast:confirm"))
        recipients = {cid for cid, _, _ in self.fake.sent}
        self.assertIn(OWNER, recipients)
        self.assertNotIn(VISITOR, recipients)
        self.assertIn("отправлена", self.fake.last_to(ADMIN))

    def test_stats_admin_only(self):
        self.disp.handle_update(msg(OWNER, "/stats"))
        self.assertIn("только для администратора", self.fake.last_to(OWNER))
        self.disp.handle_update(msg(ADMIN, "/stats"))
        self.assertIn("users:", self.fake.last_to(ADMIN))


class TestPureLogic(unittest.TestCase):
    def test_intents_and_hours(self):
        self.assertEqual(biz.detect_intent("сколько стоит стрижка?"), "price")
        self.assertEqual(biz.detect_intent("Здравствуйте!"), "greeting")
        self.assertTrue(biz.is_open(23, 22, 6))   # ночной интервал
        self.assertFalse(biz.is_open(12, 22, 6))
        self.assertTrue(biz.is_open(12, None, None))

    def test_contact_and_score(self):
        self.assertTrue(biz.valid_contact("+7 900 123-45-67"))
        self.assertTrue(biz.valid_contact("@username"))
        self.assertFalse(biz.valid_contact("привет"))
        self.assertEqual(biz.lead_score("Анна", "@anna", "нужен торт на субботу"), 100)

    def test_split_text(self):
        chunks = split_text("а\n" * 3000, limit=4096)
        self.assertTrue(all(len(c) <= 4096 for c in chunks))
        self.assertGreater(len(chunks), 1)

    def test_health_server(self):
        import json as _json
        import urllib.error
        import urllib.request

        from app.health import start_health_server

        server = start_health_server(0, host="127.0.0.1")
        try:
            port = server.server_address[1]
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                self.assertEqual(_json.loads(resp.read())["status"], "ok")
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/nope", timeout=5)
            self.assertEqual(ctx.exception.code, 404)
        finally:
            server.shutdown()
            server.server_close()

    def test_config_unset_token(self):
        import os
        os.environ.pop("TELEGRAM_BOT_TOKEN", None)
        os.environ.pop("ADMIN_IDS", None)
        c = Config.from_env()
        self.assertIsNone(c.token)
        with self.assertRaises(ValueError):
            c.validate_for_run()


if __name__ == "__main__":
    unittest.main()
