"""Чтение справочника и рыночных данных из БД: общее для карточек инструментов и расчёта"""

import uuid
from collections import defaultdict
from collections.abc import Iterable
from datetime import date, timedelta

from sqlalchemy import case, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import FxRate, Instrument, MarketDataSnapshot
from app.enums import ACTIVE_FX_SOURCES, ACTIVE_PROVIDERS, Provider

# при снимках нескольких источников за одну дату берётся первый по списку (Мосбиржа)
_PROVIDER_RANK = case(
    {p: i for i, p in enumerate(ACTIVE_PROVIDERS)},
    value=MarketDataSnapshot.provider,
    else_=len(ACTIVE_PROVIDERS),
)
_FX_SOURCE_RANK = case(
    {s.value: i for i, s in enumerate(ACTIVE_FX_SOURCES)},
    value=FxRate.source,
    else_=len(ACTIVE_FX_SOURCES),
)


async def find_instrument(db: AsyncSession, isin: str) -> Instrument | None:
    return await db.scalar(select(Instrument).where(Instrument.isin == isin))


async def latest_snapshots(
    db: AsyncSession,
    instrument_ids: Iterable[uuid.UUID],
    on: date | None = None,
    *,
    provider: Provider | None = None,
    max_age_days: int | None = None,
) -> dict[uuid.UUID, MarketDataSnapshot]:
    """Последний снимок каждого инструмента; с датой on берутся только данные не позже неё

    Учитываются только действующие источники (Мосбиржа, контрольный набор): сохранённые
    снимки Cbonds и RuData остаются в БД для старых расчётов, но в новые не попадают.
    Если задан ``provider``, выбираются только снимки этого источника (демо-записи не заслоняют
    снимки Мосбиржи). Если задан ``max_age_days``, снимки старше ``on - max_age_days`` отсекаются
    """
    ids = set(instrument_ids)
    if not ids:
        return {}
    provider_filter = (
        MarketDataSnapshot.provider == provider
        if provider is not None
        else MarketDataSnapshot.provider.in_(ACTIVE_PROVIDERS)
    )
    query = select(MarketDataSnapshot).where(
        MarketDataSnapshot.instrument_id.in_(ids),
        provider_filter,
    )
    if on is not None:
        query = query.where(MarketDataSnapshot.data_as_of <= on)
        if max_age_days is not None:
            query = query.where(MarketDataSnapshot.data_as_of >= on - timedelta(days=max_age_days))
    # DISTINCT ON оставляет по одной строке на инструмент: самую свежую по дате данных,
    # а за одну дату снимок более приоритетного источника
    query = query.order_by(
        MarketDataSnapshot.instrument_id,
        MarketDataSnapshot.data_as_of.desc(),
        _PROVIDER_RANK,
        MarketDataSnapshot.retrieved_at.desc(),
    ).ext(distinct_on(MarketDataSnapshot.instrument_id))
    return {snap.instrument_id: snap for snap in await db.scalars(query)}


async def latest_rates_for_dates(
    db: AsyncSession,
    targets: Iterable[tuple[str, date]],
    *,
    source: str | None = None,
    max_age_days: int | None = None,
) -> dict[tuple[str, date], FxRate]:
    """Последний курс для каждой пары (валюта, целевая дата) не позже целевой даты

    Если задан ``source``, выбираются только курсы этого источника (демо-курсы не заслоняют ЦБ).
    Если задан ``max_age_days``, курсы старше ``target_date - max_age_days`` не возвращаются
    """
    pairs = set(targets)
    if not pairs:
        return {}
    currencies = {cur for cur, _ in pairs}
    max_target = max(d for _, d in pairs)
    min_target = min(d for _, d in pairs)

    source_filter = (
        FxRate.source == source
        if source is not None
        else FxRate.source.in_([s.value for s in ACTIVE_FX_SOURCES])
    )
    query = select(FxRate).where(
        FxRate.currency.in_(currencies),
        source_filter,
        FxRate.rate_date <= max_target,
    )
    if max_age_days is not None:
        query = query.where(FxRate.rate_date >= min_target - timedelta(days=max_age_days))
    query = query.order_by(FxRate.rate_date.desc(), _FX_SOURCE_RANK, FxRate.retrieved_at.desc())

    by_currency: dict[str, list[FxRate]] = defaultdict(list)
    for rate in await db.scalars(query):
        by_currency[rate.currency].append(rate)

    found: dict[tuple[str, date], FxRate] = {}
    for cur, target_date in pairs:
        lower = target_date - timedelta(days=max_age_days) if max_age_days is not None else None
        for rate in by_currency.get(cur, ()):
            if rate.rate_date <= target_date and (lower is None or rate.rate_date >= lower):
                found[(cur, target_date)] = rate
                break
    return found


async def latest_rates(
    db: AsyncSession,
    currencies: set[str],
    on: date,
    *,
    source: str | None = None,
    max_age_days: int | None = None,
) -> dict[str, FxRate]:
    """Последний курс каждой валюты не позже даты on; за одну дату курс ЦБ важнее демо"""
    found = await latest_rates_for_dates(
        db, ((cur, on) for cur in currencies), source=source, max_age_days=max_age_days
    )
    return {cur: rate for (cur, _), rate in found.items()}
