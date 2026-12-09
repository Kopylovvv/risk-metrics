"""Календарная дата для котировок и оценки по времени Мосбиржи."""

from datetime import date, datetime
from zoneinfo import ZoneInfo

MOSCOW = ZoneInfo("Europe/Moscow")


def market_today() -> date:
    return datetime.now(MOSCOW).date()
