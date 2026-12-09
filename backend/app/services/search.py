"""Поиск облигаций по названию и ISIN: фильтрация, дедупликация, ранжирование (S4-03)

* С подключённым каталогом Мосбиржи ищет по всему справочнику выпусков биржи (в памяти,
  обновляется по TTL); если введён полный валидный ISIN, которого нет на активной доске,
  дополнительно проверяет его через ``market.get_instrument``.
* При ``EXTERNAL_SOURCES=off`` (``catalog is None``) ищет по локальной таблице ``instruments``.
"""

from collections.abc import Iterable

from pydantic import TypeAdapter, ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import contracts
from app.db import Instrument
from app.enums import RowErrorCode
from app.schemas.common import Isin

SEARCH_QUERY_MIN_LENGTH = 2
SEARCH_QUERY_MAX_LENGTH = 64
SEARCH_LIMIT_DEFAULT = 10
SEARCH_LIMIT_MAX = 50

_isin_adapter = TypeAdapter(Isin)


def normalize_query(raw: str) -> str:
    """Убирает лишние пробелы по краям и схлопывает повторные пробелы внутри запроса"""
    return " ".join(raw.strip().split())


def filter_and_rank(
    items: Iterable[contracts.InstrumentSearchItem],
    query: str,
    limit: int,
    *,
    currencies: frozenset[str] = frozenset(),
) -> tuple[list[contracts.InstrumentSearchItem], int]:
    """Поиск по ISIN, названию и валюте номинала с дедупликацией и ранжированием

    Порядок выдачи:
    0 — точное совпадение ISIN
    1 — ISIN начинается с запроса
    2 — запрос внутри/в конце ISIN
    3 — короткое или полное название начинается с запроса
    4 — запрос в любом другом месте названия

    Без текста результаты сортируются по названию и ISIN.
    """
    q_norm = normalize_query(query)
    q_upper = q_norm.upper()
    q_fold = q_norm.casefold()

    seen: set[str] = set()
    scored: list[tuple[tuple[int, str, str], contracts.InstrumentSearchItem]] = []

    for item in items:
        if currencies and item.currency not in currencies:
            continue
        isin = item.isin.strip().upper()
        if not isin or isin in seen:
            continue
        seen.add(isin)

        name = item.name.strip() if item.name else isin
        name_fold = name.casefold()
        short_fold = item.short_name.strip().casefold() if item.short_name else ""

        rank = _match_rank(isin, name_fold, short_fold, q_upper, q_fold)
        if rank is None:
            continue
        scored.append(((rank, name_fold, isin), item))

    scored.sort(key=lambda pair: pair[0])
    total = len(scored)
    return [item for _, item in scored[:limit]], total


def _match_rank(
    isin: str, name_fold: str, short_fold: str, q_upper: str, q_fold: str
) -> int | None:
    if isin == q_upper:
        return 0
    if isin.startswith(q_upper):
        return 1
    if q_upper in isin:
        return 2
    if (short_fold and short_fold.startswith(q_fold)) or name_fold.startswith(q_fold):
        return 3
    if (short_fold and q_fold in short_fold) or q_fold in name_fold:
        return 4
    return None


def _exact_valid_isin(query: str) -> str | None:
    try:
        return _isin_adapter.validate_python(query)
    except ValidationError:
        return None


async def search_instruments(
    db: AsyncSession,
    query: str,
    limit: int,
    catalog: contracts.InstrumentCatalog | None,
    market: contracts.MarketDataProvider | None = None,
    *,
    currencies: frozenset[str] = frozenset(),
) -> tuple[list[contracts.InstrumentSearchItem], int]:
    """Ищет облигации по каталогу Мосбиржи или (в офлайн-режиме) по таблице instruments"""
    q_norm = normalize_query(query)
    if catalog is None:
        rows = await db.scalars(select(Instrument))
        local = [
            contracts.InstrumentSearchItem(
                isin=inst.isin,
                name=inst.name or inst.isin,
                currency=inst.currency,
            )
            for inst in rows
        ]
        return filter_and_rank(local, q_norm, limit, currencies=currencies)

    bonds = await catalog.list_bonds()
    matched, total = filter_and_rank(bonds, q_norm, limit, currencies=currencies)
    if total > 0 or market is None:
        return matched, total

    # редкий случай: выпуск не попал на активную доску торгов, но пользователь ввёл полный ISIN
    exact_isin = _exact_valid_isin(q_norm)
    if exact_isin is None or any(bond.isin == exact_isin for bond in bonds):
        return [], 0
    try:
        info = await market.get_instrument(exact_isin)
    except contracts.MarketDataError as exc:
        if exc.code == RowErrorCode.INSTRUMENT_NOT_FOUND:
            return [], 0
        raise
    item = contracts.InstrumentSearchItem(
        isin=info.isin,
        name=info.name or info.isin,
        currency=info.currency,
    )
    return filter_and_rank([item], q_norm, limit, currencies=currencies)
