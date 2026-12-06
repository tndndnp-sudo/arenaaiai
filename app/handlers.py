"""Обработчики обновлений Telegram: команды, callbacks, диалоговые мастера
(анкета заработка, настройка бизнеса, заявка клиента), автоответы посетителям
бизнеса и админ-команды. Транспорт Telegram абстрагирован клиентом, поэтому
диспетчер тестируется с фейковым клиентом без сети.
"""
from __future__ import annotations

import re
from datetime import datetime

from . import business as biz
from . import guides as guides_mod
from .config import Config
from .store import Store
from .telegram_client import TelegramError

_HOURS_RE = re.compile(r"(\d{1,2})[:.](\d{2})\s*[-–—]\s*(\d{1,2})[:.](\d{2})")


def kb(rows: list[list[tuple[str, str]]]) -> dict:
    return {"inline_keyboard": [[{"text": t, "callback_data": d} for t, d in row] for row in rows]}


MAIN_KB = kb([
    [("💰 Заработок: гайды", "menu:guides"), ("🗓 План на 14 дней", "plan_start")],
    [("🏪 Автоматизация бизнеса", "biz:menu"), ("🧮 Калькулятор", "menu:calc")],
    [("❓ Помощь", "menu:help")],
])

WELCOME = (
    "Привет! Я — агент по заработку и автоматизации бизнеса.\n\n"
    "Что умею:\n"
    "• Гайды по честному заработку (/guides) и персональный план (/plan)\n"
    "• Калькулятор прибыли (/calc)\n"
    "• Автоматизация чата бизнеса: автоответы на частые вопросы, приём заявок "
    "и уведомления владельцу (/business)\n\n"
    "Доход не гарантируется ни одним гайдом — это пошаговые планы действий "
    "с проверкой спроса и учётом экономики.\n\n"
    "Команды: /guides /plan /calc /search /business /help"
)

HELP = (
    "Команды бота:\n"
    "/guides — гайды по заработку\n"
    "/guide <slug> — подробный гайд\n"
    "/search <запрос> — поиск по гайдам\n"
    "/plan — анкета и персональный план на 7/14/30 дней\n"
    "/calc <себестоимость> <цена> <кол-во> [постоянные] — экономика товара\n"
    "/business — автоматизация чата вашего бизнеса\n"
    "/addfaq вопрос | ответ — добавить частый вопрос клиентов\n"
    "/reply <текст клиента> — черновик ответа от вашего бизнеса\n"
    "/leads — заявки клиентов · /export — выгрузка заявок CSV\n"
    "/subscribe /unsubscribe — рассылка (только для подписантов)\n"
    "/id — ваш chat_id\n"
    "/cancel — отменить текущий мастер/диалог"
)


class Dispatcher:
    def __init__(self, store: Store, client, config: Config, clock=None):
        self.store = store
        self.client = client
        self.config = config
        self._clock = clock or datetime.now
        self._bot_username: str | None = None

    # --- утилиты ---
    def _now(self) -> datetime:
        return self._clock()

    def _send(self, chat_id: int, text: str, keyboard: dict | None = None) -> None:
        try:
            self.client.send_message(chat_id, text, reply_markup=keyboard)
        except TelegramError:
            pass

    def _edit(self, cb: dict, text: str, keyboard: dict | None = None) -> None:
        msg = cb.get("message") or {}
        try:
            self.client.edit_message_text(msg.get("chat", {}).get("id"), msg.get("message_id"),
                                          text, reply_markup=keyboard)
        except TelegramError:
            pass

    def _answer(self, cb: dict, text: str = "") -> None:
        try:
            self.client.answer_callback(cb.get("id", ""), text)
        except TelegramError:
            pass

    def _bot_name(self) -> str:
        if self._bot_username is None:
            try:
                me = self.client.call("getMe", {})
                self._bot_username = me.get("username") or "ВАШ_БОТ"
            except Exception:
                self._bot_username = "ВАШ_БОТ"
        return self._bot_username

    def _biz_link(self, profile: dict) -> str:
        return f"https://t.me/{self._bot_name()}?start={profile.get('code', '')}"

    # --- точка входа ---
    def handle_update(self, update: dict) -> None:
        if "callback_query" in update:
            self._handle_callback(update["callback_query"])
        elif "message" in update:
            self._handle_message(update["message"])

    # --- сообщения и команды ---
    def _handle_message(self, msg: dict) -> None:
        text = msg.get("text") or ""
        chat = msg.get("chat") or {}
        chat_id = chat.get("id")
        if chat_id is None:
            return
        user = msg.get("from") or {}
        self.store.upsert_user(chat_id, user.get("username", ""), user.get("first_name", ""))
        if text.startswith("/"):
            self._handle_command(chat_id, text, user)
            return
        state = self.store.state_get(chat_id)
        if state:
            self._handle_state(chat_id, state, text, user)
            return
        if text.strip():
            self._handle_plain(chat_id, text, user)

    def _handle_command(self, chat_id: int, text: str, user: dict) -> None:
        parts = text.split(maxsplit=1)
        cmd = parts[0].split("@")[0].lower()
        arg = parts[1].strip() if len(parts) > 1 else ""

        if cmd == "/cancel":
            self.store.state_clear(chat_id)
            self._send(chat_id, "Текущий диалог отменён. /menu — главное меню.")
        elif cmd == "/start":
            self._cmd_start(chat_id, arg, user)
        elif cmd in ("/menu",):
            self._send(chat_id, WELCOME, MAIN_KB)
        elif cmd == "/help":
            self._send(chat_id, HELP)
        elif cmd == "/id":
            self._send(chat_id, f"Ваш chat_id: {chat_id}")
        elif cmd == "/guides":
            self._send(chat_id, guides_mod.format_list(guides_mod.GUIDES), self._guides_kb())
        elif cmd == "/guide":
            g = guides_mod.get_guide(arg.strip().lower())
            if g:
                self._send(chat_id, guides_mod.format_guide(g))
            else:
                slugs = ", ".join(g.slug for g in guides_mod.GUIDES)
                self._send(chat_id, f"Гайд не найден. Доступные slug: {slugs}")
        elif cmd == "/search":
            found = guides_mod.search_guides(arg)
            self._send(chat_id, guides_mod.format_list(found),
                       self._guides_kb(found) if found else None)
        elif cmd == "/earn":
            self._send(chat_id, self._earn_hub(), self._guides_kb())
        elif cmd == "/plan":
            self._start_earn_wizard(chat_id)
        elif cmd == "/calc":
            self._cmd_calc(chat_id, arg)
        elif cmd in ("/business", "/biz"):
            self._send(chat_id, self._biz_text(chat_id), self._biz_kb(chat_id))
        elif cmd == "/setup":
            self._start_setup(chat_id)
        elif cmd == "/mylink":
            p = self.store.get_profile(chat_id)
            self._send(chat_id, f"Ссылка для ваших клиентов:\n{self._biz_link(p)}" if p
                       else "Сначала настройте бизнес: /setup")
        elif cmd == "/addfaq":
            self._cmd_addfaq(chat_id, arg)
        elif cmd == "/faqs":
            items = self.store.faq_for(chat_id)
            if items:
                txt = "Частые вопросы (ваши и общие):\n" + "\n".join(
                    f"• {f['question']}" for f in items[:30])
            else:
                txt = "FAQ пуст. Добавьте: /addfaq вопрос | ответ"
            self._send(chat_id, txt)
        elif cmd == "/reply":
            self._cmd_reply(chat_id, arg)
        elif cmd == "/leads":
            self._send_leads(chat_id)
        elif cmd == "/export":
            p = self.store.get_profile(chat_id)
            if not p:
                self._send(chat_id, "Выгрузка доступна после настройки бизнеса: /setup")
            else:
                csv_text = self.store.leads_csv(chat_id)
                self._send(chat_id, "Заявки (CSV):\n" + csv_text[:3900])
        elif cmd == "/lead":
            st = self.store.state_get(chat_id)
            if st and st["kind"] == "visitor":
                self._start_lead(chat_id, st["data"])
            else:
                self._send(chat_id, "Заявку через бота оставляют клиенты бизнеса по специальной ссылке владельца.")
        elif cmd == "/subscribe":
            self.store.set_subscribed(chat_id, True)
            self._send(chat_id, "Подписка включена — будете получать рассылки этого бота.")
        elif cmd == "/unsubscribe":
            self.store.set_subscribed(chat_id, False)
            self._send(chat_id, "Подписка выключена. Команды бота продолжат работать.")
        elif cmd == "/autopilot":
            self._cmd_autopilot(chat_id, arg)
        elif cmd == "/broadcast":
            self._cmd_broadcast(chat_id, arg)
        elif cmd == "/stats":
            if not self.config.is_admin(chat_id):
                self._send(chat_id, "Команда только для администратора.")
            else:
                s = self.store.stats()
                self._send(chat_id, "Статистика:\n" + "\n".join(f"{k}: {v}" for k, v in s.items()))
        else:
            self._send(chat_id, "Не знаю такой команды. /help — список команд.")

    def _cmd_start(self, chat_id: int, arg: str, user: dict) -> None:
        self.store.event_add(chat_id, "start")
        code = arg.strip()
        profile = self.store.get_profile_by_code(code) if code else None
        if profile and profile["chat_id"] != chat_id:
            self.store.state_set(chat_id, "visitor", "chat",
                                 {"owner_id": profile["chat_id"], "name": user.get("first_name", "")})
            greeting = profile.get("greeting") or (
                f"Здравствуйте! Это {profile.get('business_name') or 'наш бизнес'}. "
                "Напишите вопрос — отвечу сразу по частым темам, или оставьте заявку."
            )
            greeting = biz.render_template(greeting, {
                "name": user.get("first_name", ""), "business": profile.get("business_name", ""),
                "hours": "рабочее время"})
            self._send(chat_id, greeting, kb([[
                ("📝 Оставить заявку", "lead:start"), ("💰 Меню заработка", "menu:main")]]))
            return
        if code:
            self._send(chat_id, "Ссылка бизнеса не найдена (код устарел). Покажу обычное меню:")
        self._send(chat_id, WELCOME, MAIN_KB)

    def _cmd_calc(self, chat_id: int, arg: str) -> None:
        usage = "Формат: /calc <себестоимость> <цена> <кол-во> [постоянные расходы]\nПример: /calc 300 990 20 5000"
        nums = []
        for tok in arg.replace(",", ".").split():
            try:
                nums.append(float(tok))
            except ValueError:
                self._send(chat_id, usage)
                return
        if len(nums) not in (3, 4) or nums[0] < 0 or nums[1] <= 0 or nums[2] <= 0 or (len(nums) == 4 and nums[3] < 0):
            self._send(chat_id, usage)
            return
        r = biz.calc_profit(nums[0], nums[1], int(nums[2]), nums[3] if len(nums) == 4 else 0.0)
        warn = "" if r["has_margin"] else "\n⚠️ Цена ниже себестоимости — товара уходит в минус на каждой продаже."
        self._send(chat_id,
                   f"Экономика:\nВыручка: {r['revenue']} ₽\nПеременные расходы: {r['variable_costs']} ₽\n"
                   f"Прибыль: {r['profit']} ₽\nМаржа с единицы: {r['margin_per_unit']} ₽ ({r['margin_pct']}%)\n"
                   f"Точка безубыточности по постоянным расходам: {r['breakeven_units']} ед.{warn}")

    def _cmd_addfaq(self, chat_id: int, arg: str) -> None:
        parts = [p.strip() for p in arg.split("|")]
        if len(parts) < 2 or not parts[0] or not parts[1]:
            self._send(chat_id, "Формат: /addfaq <вопрос> | <ответ> [| ключевые, слова]")
            return
        profile = self.store.get_profile(chat_id)
        if profile:
            owner_id = chat_id
        elif self.config.is_admin(chat_id):
            owner_id = 0
        else:
            self._send(chat_id, "Сначала настройте бизнес (/setup) — FAQ привяжется к нему. "
                                "Администратор без профиля добавляет в общий FAQ.")
            return
        kw = parts[2] if len(parts) > 2 else ""
        self.store.faq_add(owner_id, parts[0], parts[1], kw)
        self.store.event_add(chat_id, "faq_add")
        self._send(chat_id, "Сохранено. Теперь автоответчик будет отвечать на этот вопрос клиентам.")

    def _cmd_reply(self, chat_id: int, arg: str) -> None:
        profile = self.store.get_profile(chat_id)
        if not profile:
            self._send(chat_id, "Черновики ответов доступны после настройки бизнеса: /setup")
            return
        if not arg:
            self._send(chat_id, "Формат: /reply <текст сообщения клиента>")
            return
        draft = biz.draft_reply(arg, profile, self.store.faq_for(chat_id), self._now().hour)
        self._send(chat_id, f"Интент клиента: {draft.intent}\n\nЧерновик ответа:\n{draft.text}\n\n"
                            "Отредактируйте под ситуацию перед отправкой клиенту.")

    def _cmd_autopilot(self, chat_id: int, arg: str) -> None:
        profile = self.store.get_profile(chat_id)
        if not profile:
            self._send(chat_id, "Автопилот настраивается после /setup")
            return
        if arg.lower() in ("on", "вкл", "1"):
            val = 1
        elif arg.lower() in ("off", "выкл", "0"):
            val = 0
        else:
            val = 0 if profile.get("autopilot") else 1
        self.store.upsert_profile(chat_id, autopilot=val)
        self._send(chat_id, f"Автопилот для клиентов: {'ВКЛ' if val else 'ВЫКЛ'}. "
                            "Когда включён, бот сам отвечает посетителям по вашей ссылке.")

    def _cmd_broadcast(self, chat_id: int, arg: str) -> None:
        if not self.config.is_admin(chat_id):
            self._send(chat_id, "Рассылка только для администратора.")
            return
        if not arg:
            self._send(chat_id, "Формат: /broadcast <текст> — уйдёт только подписантам, с подтверждением.")
            return
        self.store.state_set(chat_id, "broadcast_pending", "confirm", {"text": arg})
        n = len(self.store.subscribed_chat_ids())
        self._send(chat_id, f"Рассылка {n} подписантам:\n\n{arg[:1500]}",
                   kb([[("✅ Отправить", "broadcast:confirm"), ("❌ Отмена", "broadcast:cancel")]]))

    def _send_leads(self, chat_id: int) -> None:
        if not self.store.get_profile(chat_id):
            self._send(chat_id, "Заявки появятся после настройки бизнеса: /setup")
            return
        leads = self.store.leads_list(chat_id, 20)
        if not leads:
            self._send(chat_id, "Заявок пока нет. Дайте клиентам ссылку /mylink.")
            return
        lines = ["Последние заявки:"]
        for l in leads:
            lines.append(f"• [{l['score']}] {l['name'] or '—'} · {l['contact'] or '—'} · {l['need'] or '—'}")
        self._send(chat_id, "\n".join(lines))

    # --- меню и клавиатуры ---
    def _guides_kb(self, guides=None) -> dict:
        guides = guides if guides is not None else guides_mod.GUIDES
        rows, row = [], []
        for g in guides:
            row.append((g.title[:40], f"guide:{g.slug}"))
            if len(row) == 2:
                rows.append(row)
                row = []
        if row:
            rows.append(row)
        return kb(rows)

    def _earn_hub(self) -> str:
        return ("Заработок: выберите гайд ниже или пройдите анкету /plan — "
                "подберу гайды под бюджет, время и навык и составлю план по дням.\n\n"
                + guides_mod.DISCLAIMER)

    def _biz_text(self, chat_id: int) -> str:
        p = self.store.get_profile(chat_id)
        if not p:
            return ("Автоматизация бизнеса: бот будет отвечать вашим клиентам на частые вопросы "
                    "(цены, запись, часы), принимать заявки и присылать их вам.\n\n"
                    "Настройка: /setup — 4 вопроса. Потом добавьте вопросы через /addfaq "
                    "и дайте клиентам ссылку из /mylink.")
        hours = (f"{p['hours_start']:02d}:00–{p['hours_end']:02d}:00"
                 if isinstance(p.get("hours_start"), int) else "круглосуточно")
        return (f"Бизнес: {p.get('business_name') or '—'}\nНиша: {p.get('niche') or '—'}\n"
                f"Часы: {hours}\nАвтопилот для клиентов: {'ВКЛ' if p.get('autopilot') else 'ВЫКЛ'}\n"
                f"Ваша ссылка: {self._biz_link(p)}\n\n"
                "/addfaq — частые вопросы · /reply — черновик ответа · /leads — заявки · /export — CSV")

    def _biz_kb(self, chat_id: int) -> dict:
        p = self.store.get_profile(chat_id)
        rows = [
            [("⚙️ Настроить бизнес", "biz:setup")],
        ]
        if p:
            rows.append([("Автопилот: " + ("ВКЛ" if p.get("autopilot") else "ВЫКЛ"), "biz:toggle"),
                         ("🔗 Ссылка клиентам", "biz:link")])
            rows.append([("📥 Заявки", "biz:leads"), ("💰 Заработок", "menu:guides")])
        return kb(rows)

    # --- обычный текст без активного мастера ---
    def _handle_plain(self, chat_id: int, text: str, user: dict) -> None:
        profile = self.store.get_profile(chat_id)
        if profile and profile.get("autopilot"):
            draft = biz.draft_reply(text, profile, self.store.faq_for(chat_id), self._now().hour)
            self._send(chat_id, f"Черновик ответа клиенту (интент: {draft.intent}):\n\n{draft.text}\n\n"
                                "Команды: /reply — черновик по тексту клиента, /help — всё меню.")
        elif profile:
            self._send(chat_id, "Автопилот выключен. Черновик ответа: /reply <текст клиента>. "
                                "Включить автопилот: /autopilot on")
        else:
            self._send(chat_id, "Понял сообщение. Главное меню: /menu\n"
                                "Заработок и гайды: /guides · План: /plan · "
                                "Автоматизация вашего бизнеса: /business")

    # --- мастера (состояния) ---
    def _handle_state(self, chat_id: int, state: dict, text: str, user: dict) -> None:
        kind, step, data = state["kind"], state.get("step", ""), dict(state.get("data") or {})
        if kind == "earn":
            mapping = {
                "budget": ("budget", lambda t: "10k" if "10" in t else "50k" if "50" in t else "more" if "больше" in t or "100" in t else "0"),
                "time": ("time", lambda t: "4h" if "4" in t else "2h" if "2" in t else "1h"),
                "skill": ("skill", lambda t: "good" if "уверенно" in t.lower() or "опыт" in t.lower() else "some" if "пробовал" in t.lower() or "умею" in t.lower() else "none"),
                "format": ("format", lambda t: "offline" if "офлайн" in t.lower() else "goods" if "товар" in t.lower() else "online"),
            }
            if step in mapping:
                key, fn = mapping[step]
                data[key] = fn(text)
                self._earn_advance(chat_id, data, step)
            else:
                self._start_earn_wizard(chat_id)
        elif kind == "biz_setup":
            self._setup_step(chat_id, step, data, text)
        elif kind == "lead":
            self._lead_step(chat_id, data, text, user)
        elif kind == "visitor":
            self._visitor_message(chat_id, data, text, user)
        elif kind == "broadcast_pending":
            self._send(chat_id, "Подтвердите рассылку кнопкой выше или отмените: /cancel")
        else:
            self.store.state_clear(chat_id)

    # --- анкета заработка ---
    def _start_earn_wizard(self, chat_id: int) -> None:
        self.store.state_set(chat_id, "earn", "budget", {})
        self._send(chat_id, "Анкета заработка. Шаг 1/4: какой стартовый бюджет готов вложить?",
                   kb([[("0 ₽", "plan_budget:0"), ("до 10 000 ₽", "plan_budget:10k")],
                       [("до 50 000 ₽", "plan_budget:50k"), ("больше 50 000 ₽", "plan_budget:more")]]))

    def _earn_advance(self, chat_id: int, data: dict, from_step: str, via_cb: dict | None = None) -> None:
        order = ["budget", "time", "skill", "format"]
        nxt = order[order.index(from_step) + 1] if from_step in order[:-1] else None
        prompts = {
            "time": ("Шаг 2/4: сколько времени в день готовы уделять?",
                     kb([[("~1 час", "plan_time:1h"), ("2–3 часа", "plan_time:2h"), ("4+ часа", "plan_time:4h")]])),
            "skill": ("Шаг 3/4: ваш уровень в выбранном деле?",
                      kb([[("С нуля", "plan_skill:none"), ("Пробовал(а)", "plan_skill:some"),
                           ("Уверенно умею", "plan_skill:good")]])),
            "format": ("Шаг 4/4: какой формат ближе?",
                       kb([[("Онлайн", "plan_fmt:online"), ("Офлайн", "plan_fmt:offline"),
                            ("Товары", "plan_fmt:goods")]])),
        }
        if nxt:
            self.store.state_set(chat_id, "earn", nxt, data)
            text, keyboard = prompts[nxt]
            if via_cb:
                self._edit(via_cb, text, keyboard)
                self._answer(via_cb)
            else:
                self._send(chat_id, text, keyboard)
            return
        # финиш: рекомендации + план
        recs = guides_mod.recommend(data.get("budget", "0"), data.get("time", "1h"),
                                     data.get("skill", "none"), data.get("format", "online"))
        top = recs[0] if recs else guides_mod.GUIDES[0]
        data["guide_slug"] = top.slug
        self.store.state_set(chat_id, "earn_answers", "done", data)
        self.store.event_add(chat_id, "earn_plan")
        plan_text = (f"Подходящие вам гайды:\n"
                     + "\n".join(f"• {g.title} — /guide {g.slug}" for g in recs)
                     + f"\n\nПлан на 14 дней по гайду «{top.title}»:\n"
                     + "\n".join(guides_mod.build_plan(top, 14))
                     + f"\n\n{guides_mod.DISCLAIMER}\nВыберите срок кнопками ниже.")
        plan_kb = kb([[("7 дней", "plan_days:7"), ("14 дней", "plan_days:14"), ("30 дней", "plan_days:30")],
                      [(top.title[:40], f"guide:{top.slug}")]])
        if via_cb:
            self._edit(via_cb, plan_text, plan_kb)
            self._answer(via_cb)
        else:
            self._send(chat_id, plan_text, plan_kb)

    # --- настройка бизнеса ---
    def _start_setup(self, chat_id: int) -> None:
        self.store.state_set(chat_id, "biz_setup", "name", {})
        self._send(chat_id, "Настройка бизнеса. Шаг 1/4: название вашего бизнеса?")

    def _setup_step(self, chat_id: int, step: str, data: dict, text: str) -> None:
        text = text.strip()
        if step == "name":
            if not text:
                self._send(chat_id, "Название не должно быть пустым. Шаг 1/4: название бизнеса?")
                return
            data["business_name"] = text
            self.store.state_set(chat_id, "biz_setup", "niche", data)
            self._send(chat_id, "Шаг 2/4: ваша ниша одним словом/фразой (например: салон красоты, кофейня, ремонт телефонов)?")
        elif step == "niche":
            data["niche"] = text
            self.store.state_set(chat_id, "biz_setup", "hours", data)
            self._send(chat_id, "Шаг 3/4: рабочие часы в формате 09:00-21:00 "
                                "(или «круглосуточно», или «-» чтобы указать позже)?")
        elif step == "hours":
            start = end = None
            if text not in ("-", "круглосуточно", "24"):
                m = _HOURS_RE.search(text)
                if not m:
                    self._send(chat_id, "Не понял формат. Нужно так: 09:00-21:00, или «круглосуточно».")
                    return
                start, end = int(m.group(1)), int(m.group(3))
                if not (0 <= start <= 23 and 0 <= end <= 23):
                    self._send(chat_id, "Часы должны быть от 00 до 23. Попробуйте ещё раз: 09:00-21:00")
                    return
            data["hours_start"], data["hours_end"] = start, end
            self.store.state_set(chat_id, "biz_setup", "greeting", data)
            self._send(chat_id, "Шаг 4/4: приветствие для клиентов, которое покажет бот по вашей ссылке "
                                "(или «-» для стандартного текста). Можно с {business} и {name}.")
        elif step == "greeting":
            data["greeting"] = "" if text == "-" else text
            self.store.state_set(chat_id, "biz_setup", "fallback", data)
            self._send(chat_id, "Последний шаг: что отвечать, если вопрос не найден в FAQ? "
                                "Например: «Спасибо! Передали владельцу, ответим в рабочее время.» (или «-» — стандартный текст)")
        elif step == "fallback":
            data["fallback"] = "" if text == "-" else text
            profile = self.store.upsert_profile(
                chat_id, business_name=data.get("business_name", ""), niche=data.get("niche", ""),
                hours_start=data.get("hours_start"), hours_end=data.get("hours_end"),
                greeting=data.get("greeting", ""), fallback=data.get("fallback", ""), autopilot=1)
            self.store.state_clear(chat_id)
            self.store.event_add(chat_id, "biz_setup_done")
            self._send(chat_id,
                       "Готово! Бизнес настроен, автопилот включён.\n\n"
                       f"Ссылка для клиентов: {self._biz_link(profile)}\n\n"
                       "Дальше:\n/addfaq вопрос | ответ — научите бот отвечать клиентам\n"
                       "/reply <текст клиента> — черновик ответа вам\n"
                       "/leads — заявки будут приходить сюда")
        else:
            self._start_setup(chat_id)

    # --- посетитель бизнеса и заявка ---
    def _start_lead(self, chat_id: int, vdata: dict) -> None:
        self.store.state_set(chat_id, "lead", "name", {"owner_id": vdata.get("owner_id")})
        self._send(chat_id, "Оставим заявку. Как к вам обращаться? (имя)")

    def _lead_step(self, chat_id: int, data: dict, text: str, user: dict) -> None:
        step = data.pop("_step", None)  # шаг хранится отдельно ниже
        # шаг берём из состояния, а не из data (data — накопленные ответы)
        st = self.store.state_get(chat_id)
        step = (st or {}).get("step", "name")
        text = text.strip()
        if step == "name":
            if len(text) < 2:
                self._send(chat_id, "Напишите имя чуть подробнее (минимум 2 символа).")
                return
            data["name"] = text
            self.store.state_set(chat_id, "lead", "contact", data)
            self._send(chat_id, "Ваш контакт: телефон, Telegram @username или email?")
        elif step == "contact":
            if not biz.valid_contact(text) and len(text) < 5:
                self._send(chat_id, "Похоже, это не контакт. Пришлите телефон, @username или email.")
                return
            data["contact"] = text
            self.store.state_set(chat_id, "lead", "need", data)
            self._send(chat_id, "Что нужно сделать? В паре слов опишите задачу.")
        elif step == "need":
            data["need"] = text
            owner_id = int(data.get("owner_id") or 0)
            score = biz.lead_score(data.get("name", ""), data.get("contact", ""), text)
            if owner_id:
                self.store.lead_add(owner_id, chat_id, data.get("name", ""),
                                    data.get("contact", ""), text, score)
                self._send(owner_id, f"📥 Новая заявка (оценка {score}/100):\n"
                                     f"Имя: {data.get('name')}\nКонтакт: {data.get('contact')}\n"
                                     f"Задача: {text}\nВсе заявки: /leads")
            self.store.state_set(chat_id, "visitor", "chat",
                                 {"owner_id": owner_id, "name": data.get("name", "")})
            self.store.event_add(chat_id, "lead_created")
            self._send(chat_id, "Заявка принята! Владелец получит её и свяжется с вами в рабочее время.")

    def _visitor_message(self, chat_id: int, data: dict, text: str, user: dict) -> None:
        owner_id = int(data.get("owner_id") or 0)
        profile = self.store.get_profile(owner_id) if owner_id else None
        if not profile:
            self.store.state_clear(chat_id)
            self._send(chat_id, "Бизнес больше недоступен. /menu — обычное меню бота.")
            return
        captured = False
        if biz.valid_contact(text) and len(text.strip()) >= 5 and any(c.isdigit() or c == "@" for c in text):
            name = data.get("name") or user.get("first_name", "")
            score = biz.lead_score(name, text.strip(), text.strip())
            self.store.lead_add(owner_id, chat_id, name, text.strip(), text.strip(), score)
            self._send(owner_id, f"📥 Новый контакт клиента (оценка {score}/100):\n{text.strip()}\n"
                                 f"Имя: {name or '—'}\nВсе заявки: /leads")
            captured = True
        if not profile.get("autopilot"):
            self._send(chat_id, "Спасибо! Сообщение получено, владелец ответит в рабочее время."
                                + (" Контакт сохранён." if captured else ""))
            return
        draft = biz.draft_reply(text, profile, self.store.faq_for(owner_id),
                                self._now().hour, visitor_name=data.get("name", ""))
        suffix = "\n\nКонтакт принят, владелец скоро свяжется с вами." if captured else ""
        self._send(chat_id, draft.text + suffix,
                   kb([[("📝 Оставить заявку", "lead:start")]]))

    # --- callbacks ---
    def _handle_callback(self, cb: dict) -> None:
        data = cb.get("data") or ""
        msg = cb.get("message") or {}
        chat_id = (msg.get("chat") or {}).get("id")
        if chat_id is None:
            return
        user = cb.get("from") or {}
        self.store.upsert_user(chat_id, user.get("username", ""), user.get("first_name", ""))

        if data == "menu:main":
            self._edit(cb, WELCOME, MAIN_KB); self._answer(cb)
        elif data == "menu:help":
            self._edit(cb, HELP); self._answer(cb)
        elif data == "menu:calc":
            self._edit(cb, "Калькулятор прибыли:\n/calc <себестоимость> <цена> <кол-во> [постоянные]\n"
                           "Пример: /calc 300 990 20 5000"); self._answer(cb)
        elif data == "menu:guides":
            self._edit(cb, guides_mod.format_list(guides_mod.GUIDES), self._guides_kb()); self._answer(cb)
        elif data.startswith("guide:"):
            g = guides_mod.get_guide(data.split(":", 1)[1])
            if g:
                self._edit(cb, guides_mod.format_guide(g), self._guides_kb()); self._answer(cb)
            else:
                self._answer(cb, "Гайд не найден")
        elif data == "plan_start":
            self._answer(cb)
            self._start_earn_wizard(chat_id)
        elif data.startswith("plan_budget:") or data.startswith("plan_time:") \
                or data.startswith("plan_skill:") or data.startswith("plan_fmt:"):
            kind, value = data.split(":", 1)
            step_map = {"plan_budget": "budget", "plan_time": "time",
                        "plan_skill": "skill", "plan_fmt": "format"}
            step = step_map[kind]
            st = self.store.state_get(chat_id)
            sdata = dict((st or {}).get("data") or {})
            sdata[step] = value
            self._earn_advance(chat_id, sdata, step, via_cb=cb)
        elif data.startswith("plan_days:"):
            try:
                days = int(data.split(":", 1)[1])
            except ValueError:
                days = 14
            st = self.store.state_get(chat_id)
            sdata = (st or {}).get("data") or {}
            g = guides_mod.get_guide(sdata.get("guide_slug", "")) or guides_mod.GUIDES[0]
            self._send(chat_id, f"План на {days} дней — «{g.title}»:\n" + "\n".join(guides_mod.build_plan(g, days)))
            self._answer(cb)
        elif data == "biz:menu":
            self._edit(cb, self._biz_text(chat_id), self._biz_kb(chat_id)); self._answer(cb)
        elif data == "biz:setup":
            self._answer(cb); self._start_setup(chat_id)
        elif data == "biz:toggle":
            p = self.store.get_profile(chat_id)
            if p:
                self.store.upsert_profile(chat_id, autopilot=0 if p.get("autopilot") else 1)
            self._edit(cb, self._biz_text(chat_id), self._biz_kb(chat_id)); self._answer(cb)
        elif data == "biz:link":
            p = self.store.get_profile(chat_id)
            self._edit(cb, f"Ссылка для клиентов:\n{self._biz_link(p)}" if p else "Сначала настройте бизнес: /setup",
                       self._biz_kb(chat_id)); self._answer(cb)
        elif data == "biz:leads":
            self._answer(cb); self._send_leads(chat_id)
        elif data == "lead:start":
            st = self.store.state_get(chat_id)
            if st and st["kind"] == "visitor":
                self._answer(cb); self._start_lead(chat_id, st["data"])
            else:
                self._answer(cb, "Откройте бота по ссылке бизнеса: /start КОД")
        elif data == "broadcast:confirm":
            st = self.store.state_get(chat_id)
            self._answer(cb)
            if not self.config.is_admin(chat_id) or not st or st["kind"] != "broadcast_pending":
                self._send(chat_id, "Рассылка недоступна или устарела. Запустите заново: /broadcast текст")
                return
            text = (st.get("data") or {}).get("text", "")
            self.store.state_clear(chat_id)
            sent = 0
            for cid in self.store.subscribed_chat_ids():
                try:
                    self.client.send_message(cid, text)
                    sent += 1
                except TelegramError:
                    continue
            self.store.event_add(chat_id, "broadcast")
            self._send(chat_id, f"Рассылка отправлена: {sent} получателям.")
        elif data == "broadcast:cancel":
            self.store.state_clear(chat_id)
            self._edit(cb, "Рассылка отменена."); self._answer(cb)
        else:
            self._answer(cb, "Кнопка устарела. /menu — актуальное меню.")
