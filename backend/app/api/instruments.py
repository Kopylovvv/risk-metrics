"""Поиск облигаций по названию и ISIN и карточка инструмента по точному ISIN"""

from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import Field, TypeAdapter, ValidationError

from app import contracts, errors
from app.api.convert import instrument_out
from app.api.deps import Db, InstrumentCatalogDep, MarketData
from app.errors import error_responses
from app.schemas import InstrumentOut, InstrumentSearchItemOut, InstrumentSearchOut, Isin
from app.services.market import find_instrument, latest_snapshots
from app.services.search import (
    SEARCH_LIMIT_DEFAULT,
    SEARCH_LIMIT_MAX,
    SEARCH_QUERY_MAX_LENGTH,
    SEARCH_QUERY_MIN_LENGTH,
    normalize_query,
    search_instruments,
)

router = APIRouter(prefix="/api/v1/instruments", tags=["Инструменты"])

# та же проверка ISIN, что и в теле запроса сделки
_isin = TypeAdapter(Isin)
CurrencyCode = Annotated[str, Field(pattern=r"^[A-Z]{3}$")]


@router.get(
    "",
    response_model=InstrumentSearchOut,
    summary="Поиск облигаций по названию и ISIN",
    description=(
        "Ищет совпадения без учёта регистра в любом месте названия и ISIN по справочнику "
        "выпусков Мосбиржи (с кэшем в памяти). Точное совпадение ISIN всегда первое, дубли "
        "из разных режимов торгов убираются. Повторный параметр `currency` добавляет ещё "
        "одну валюту номинала в выдачу. При наличии `currency` можно искать без `q`. "
        "Пустая выдача — `200` с `items: []`, сбой "
        "источника — `503 PROVIDER_UNAVAILABLE`"
    ),
    responses=error_responses(422, 503),
)
async def search(
    db: Db,
    catalog: InstrumentCatalogDep,
    market: MarketData,
    q: Annotated[
        str | None, Query(description="Фрагмент названия или ISIN (от 2 символов)")
    ] = None,
    limit: Annotated[
        int,
        Query(ge=1, le=SEARCH_LIMIT_MAX, description="Максимум позиций в выдаче"),
    ] = SEARCH_LIMIT_DEFAULT,
    currency: Annotated[
        list[CurrencyCode] | None,
        Query(description="Код валюты номинала. Можно передать несколько параметров currency."),
    ] = None,
):
    normalized = normalize_query(q or "")
    if len(normalized) < SEARCH_QUERY_MIN_LENGTH and (q is not None or not currency):
        raise errors.validation_error(
            f"Запрос должен содержать не менее {SEARCH_QUERY_MIN_LENGTH} символов",
            field="query.q",
        )
    if len(normalized) > SEARCH_QUERY_MAX_LENGTH:
        raise errors.validation_error(
            f"Запрос не может быть длиннее {SEARCH_QUERY_MAX_LENGTH} символов",
            field="query.q",
        )
    try:
        items, total = await search_instruments(
            db, normalized, limit, catalog, market, currencies=frozenset(currency or ())
        )
    except contracts.MarketDataError as exc:
        raise errors.provider_unavailable() from exc
    return InstrumentSearchOut(
        items=[
            InstrumentSearchItemOut(
                isin=item.isin,
                name=item.name,
                short_name=item.short_name,
                currency=item.currency,
            )
            for item in items
        ],
        total=total,
    )


@router.get(
    "/{isin}",
    response_model=InstrumentOut,
    summary="Найти облигацию по ISIN",
    responses=error_responses(404, 422, 503),
)
async def get_instrument(isin: str, db: Db):
    try:
        isin = _isin.validate_python(isin)
    except ValidationError as exc:
        message = exc.errors()[0]["msg"].removeprefix("Value error, ")
        raise errors.validation_error(message, field="path.isin") from exc
    instrument = await find_instrument(db, isin)
    if instrument is None:
        raise errors.instrument_not_found()
    snapshots = await latest_snapshots(db, [instrument.id])
    return instrument_out(instrument, snapshots.get(instrument.id))
