"""Чистая логика автоматизации чата бизнеса: интенты, FAQ-матчинг,
шаблоны ответов, рабочие часы, оценка лида, калькулятор. Без Telegram и БД —
проверяется изолированно.
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass

_TOKEN_RE = re.compile(r"[a-zа-яё0-9]+", re.IGNORECASE)
_EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")
_PHONE_RE = re.compile(r"\+?\d[\d\s()\-]{8,}\d")


def normalize(text: str) -> list[str]:
    return _TOKEN_RE.findall((text or "").lower().replace("ё", "е"))


INTENTS: dict[str, tuple[str, ...]] = {
    "price": ("цена", "цены", "стоимость", "сколько стоит", "почем", "прайс", "расценки"),
    "hours": ("во сколько", "когда открыто", "часы работы", "режим работы", "до скольки", "открыты"),
    "booking": ("записаться", "запись", "забронировать", "бронь", "оставить заявку", "хочу заказать"),
    "delivery": ("доставка", "привезете", "привезёте", "самовывоз", "отправка", "доставите"),
    "contact": ("телефон", "связаться", "контакт", "whatsapp", "телеграм", "позвонить"),
    "greeting": ("здравствуйте", "добрый", "привет", "добрый день", "доброе утро"),
    "complaint": ("плохо", "жалоба", "недоволен", "верните", "обман", "ужасно"),
    "thanks": ("спасибо", "благодарю"),
}

INTENT_REPLIES: dict[str, str] = {
    "price": "Цены зависят от задачи. Напишите, что именно нужно сделать, — пришлём точную стоимость и срок.",
    "hours": "Мы на связи в рабочее время. Напишите ваш вопрос — ответим в рабочее время или оставим заявку.",
    "booking": "Хорошо, давайте оформим заявку: пришлите ваше имя и контакт (телефон или Telegram), а также что нужно сделать.",
    "delivery": "По доставке уточните адрес и товар — подскажем срок и стоимость. Самовывоз возможен, если написана такая услуга.",
    "contact": "Напишите сюда ваш вопрос или контакт для связи — владелец бизнеса получит сообщение и ответит.",
    "greeting": "Здравствуйте! Чем можем помочь? Опишите задачу в паре слов — подскажем цену и срок.",
    "complaint": "Извините за неудобство. Напишите, что произошло и номер заказа/записи, — владелец разберётся лично.",
    "thanks": "Рады помочь! Если понадобится ещё что-то — пишите, мы на связи.",
}


def detect_intent(text: str) -> str:
    low = (text or "").lower().replace("ё", "е")
    best, best_len = "unknown", 0
    for intent, keys in INTENTS.items():
        for k in keys:
            kk = k.replace("ё", "е")
            if kk in low and len(kk) > best_len:
                best, best_len = intent, len(kk)
    return best


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def match_faq(text: str, faqs: list[dict]) -> dict | None:
    """faqs: [{'id','question','answer','keywords'}]. Порог 0.30 по Жаккару
    или прямое вхождение ключевой фразы."""
    tokens = set(normalize(text))
    if not tokens:
        return None
    low = (text or "").lower()
    best: dict | None = None
    best_score = 0.0
    for faq in faqs:
        q_tokens = set(normalize(faq.get("question", "")))
        score = _jaccard(tokens, q_tokens)
        for kw in (faq.get("keywords") or "").split(","):
            kw = kw.strip().lower()
            if kw and kw in low:
                score = max(score, 0.9)
        if score > best_score:
            best, best_score = faq, score
    return best if best_score >= 0.30 else None


def render_template(template: str, ctx: dict[str, str]) -> str:
    """Подстановка только известных плейсхолдеров {name} {business} {hours}."""
    out = template
    for key in ("name", "business", "hours"):
        out = out.replace("{" + key + "}", ctx.get(key, ""))
    return out


def is_open(hour: int, start: int | None, end: int | None) -> bool:
    """start/end — часы 0..23. None — круглосуточно. Поддерживается ночной интервал."""
    if start is None or end is None:
        return True
    if start <= end:
        return start <= hour < end
    return hour >= start or hour < end  # напр. 22:00–06:00


def valid_contact(text: str) -> bool:
    t = (text or "").strip()
    if _EMAIL_RE.search(t):
        return True
    if "@" in t and len(t) >= 3 and " " not in t:  # Telegram username
        return True
    digits = re.sub(r"\D", "", t)
    return len(digits) >= 10 and bool(_PHONE_RE.search(t))


def lead_score(name: str, contact: str, need: str) -> int:
    score = 0
    if name and len(name.strip()) >= 2:
        score += 25
    if valid_contact(contact):
        score += 45
    elif contact and len(contact.strip()) >= 3:
        score += 15
    if need and len(need.strip()) >= 10:
        score += 30
    elif need and need.strip():
        score += 10
    return min(score, 100)


@dataclass
class Draft:
    text: str
    intent: str
    faq_id: int | None
    outside_hours: bool


def draft_reply(text: str, profile: dict, faqs: list[dict], hour: int,
                visitor_name: str = "") -> Draft:
    """Собрать черновик ответа клиенту: FAQ важнее шаблонного интента."""
    hours_start = profile.get("hours_start")
    hours_end = profile.get("hours_end")
    outside = not is_open(hour, hours_start, hours_end)
    hours_str = (
        f"{hours_start:02d}:00–{hours_end:02d}:00"
        if isinstance(hours_start, int) and isinstance(hours_end, int)
        else "круглосуточно"
    )
    ctx = {
        "name": visitor_name or "друг",
        "business": profile.get("business_name") or "мы",
        "hours": hours_str,
    }
    faq = match_faq(text, faqs)
    if faq:
        body = render_template(faq["answer"], ctx)
        intent = detect_intent(text)
        faq_id = faq.get("id")
    else:
        intent = detect_intent(text)
        faq_id = None
        body = INTENT_REPLIES.get(intent, "")
        if not body:
            body = profile.get("fallback") or (
                "Спасибо за сообщение! Передали его владельцу — ответим в рабочее время. "
                "Если хотите оставить заявку, пришлите имя, контакт и что нужно сделать."
            )
        body = render_template(body, ctx)
    if outside and intent != "complaint":
        body += f"\n(Сейчас вне рабочих часов {hours_str} — ответим подробнее в рабочее время.)"
    return Draft(text=body, intent=intent, faq_id=faq_id, outside_hours=outside)


def calc_profit(unit_cost: float, price: float, units: int, fixed: float = 0.0) -> dict:
    """Экономика товара/услуги. Все входные значения уже провалидированы вызывающим."""
    revenue = price * units
    variable = unit_cost * units
    profit = revenue - variable - fixed
    margin = unit_cost and price > unit_cost
    margin_pct = ((price - unit_cost) / price * 100) if price > 0 else 0.0
    per_unit = price - unit_cost
    breakeven = math.ceil(fixed / per_unit) if per_unit > 0 and fixed > 0 else 0
    return {
        "revenue": round(revenue, 2),
        "variable_costs": round(variable, 2),
        "profit": round(profit, 2),
        "margin_pct": round(margin_pct, 1),
        "margin_per_unit": round(per_unit, 2),
        "breakeven_units": breakeven,
        "has_margin": bool(margin),
    }
