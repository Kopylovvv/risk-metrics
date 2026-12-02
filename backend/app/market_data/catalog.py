"""Справочник выпусков облигаций Мосбиржи (ISS) с кэшированием в памяти для поиска (S4-03)

Один запрос к ``engines/stock/markets/bonds/securities.json`` возвращает все торгуемые
облигации биржи вместе с ISIN, полным/коротким названием и валютой номинала (FACEUNIT).
Каталог дедуплицируется по ISIN (убираются повторы из разных режимов торгов) и кэшируется
в памяти на ``CATALOG_TTL_SECONDS`` с блокировкой от одновременных повторных загрузок
"""

import asyncio
import logging
import re
import time

import httpx

from app.contracts import InstrumentSearchItem, MarketDataError
from app.enums import RowErrorCode
from app.market_data.moex import CURRENCY_ALIASES, ISO_CURRENCY, ISS_URL, USER_AGENT
from app.observability import error_type, observe_source

logger = logging.getLogger(__name__)

CATALOG_PATH = "engines/stock/markets/bonds/securities.json"
CATALOG_COLUMNS = "SECID,ISIN,SHORTNAME,SECNAME,FACEUNIT,BOARDID,STATUS"
# время жизни кэша каталога выпусков в памяти (секунды): 1 час
CATALOG_TTL_SECONDS = 3600.0
CATALOG_TIMEOUT_SECONDS = 15.0
ISIN_SHAPE = re.compile(r"^[A-Z]{2}[A-Z0-9]{9}\d$")


class MoexBondCatalog:
    """Кэшированный каталог облигаций Мосбиржи (реализует contracts.InstrumentCatalog)"""

    def __init__(
        self,
        base_url: str = ISS_URL,
        transport: httpx.AsyncBaseTransport | None = None,
        ttl_seconds: float = CATALOG_TTL_SECONDS,
    ):
        self._base_url = base_url.rstrip("/") + "/"
        self._transport = transport
        self._ttl_seconds = ttl_seconds
        self._cache: tuple[InstrumentSearchItem, ...] | None = None
        self._loaded_at: float | None = None
        self._lock = asyncio.Lock()

    def clear_cache(self) -> None:
        self._cache = None
        self._loaded_at = None

    def _is_cache_fresh(self) -> bool:
        return (
            self._cache is not None
            and self._loaded_at is not None
            and (time.monotonic() - self._loaded_at) < self._ttl_seconds
        )

    async def list_bonds(self) -> tuple[InstrumentSearchItem, ...]:
        if self._is_cache_fresh():
            return self._cache  # type: ignore[return-value]
        async with self._lock:
            if self._is_cache_fresh():
                return self._cache  # type: ignore[return-value]
            items = await self._fetch_catalog()
            self._cache = items
            self._loaded_at = time.monotonic()
            return items

    async def _fetch_catalog(self) -> tuple[InstrumentSearchItem, ...]:
        started = time.perf_counter()
        try:
            async with httpx.AsyncClient(
                base_url=self._base_url,
                timeout=CATALOG_TIMEOUT_SECONDS,
                transport=self._transport,
                follow_redirects=True,
                headers={"User-Agent": USER_AGENT},
            ) as client:
                response = await client.get(
                    CATALOG_PATH,
                    params={
                        "iss.meta": "off",
                        "iss.only": "securities",
                        "securities.columns": CATALOG_COLUMNS,
                    },
                )
        except httpx.HTTPError as exc:
            logger.warning("Мосбиржа каталог облигаций: %s", type(exc).__name__)
            observe_source(
                "moex",
                "catalog",
                RowErrorCode.PROVIDER_UNAVAILABLE.value,
                time.perf_counter() - started,
                error_type=error_type(exc),
            )
            raise MarketDataError(
                RowErrorCode.PROVIDER_UNAVAILABLE, f"Мосбиржа каталог: {type(exc).__name__}"
            ) from exc

        if response.status_code != 200:
            logger.warning("Мосбиржа каталог облигаций: HTTP %s", response.status_code)
            observe_source(
                "moex",
                "catalog",
                RowErrorCode.PROVIDER_UNAVAILABLE.value,
                time.perf_counter() - started,
            )
            raise MarketDataError(
                RowErrorCode.PROVIDER_UNAVAILABLE,
                f"Мосбиржа каталог: HTTP {response.status_code}",
            )

        try:
            payload = response.json()
            items = _parse_catalog(payload)
        except MarketDataError:
            observe_source(
                "moex",
                "catalog",
                RowErrorCode.PROVIDER_UNAVAILABLE.value,
                time.perf_counter() - started,
            )
            raise
        except Exception as exc:
            logger.warning("Мосбиржа каталог облигаций: ошибка разбора %s", type(exc).__name__)
            observe_source(
                "moex",
                "catalog",
                RowErrorCode.PROVIDER_UNAVAILABLE.value,
                time.perf_counter() - started,
                error_type=error_type(exc),
            )
            raise MarketDataError(
                RowErrorCode.PROVIDER_UNAVAILABLE, "Мосбиржа каталог: ответ не JSON"
            ) from exc

        observe_source("moex", "catalog", "ok", time.perf_counter() - started)
        return items


def _parse_catalog(payload: object) -> tuple[InstrumentSearchItem, ...]:
    if not isinstance(payload, dict) or not isinstance(payload.get("securities"), dict):
        raise MarketDataError(
            RowErrorCode.PROVIDER_UNAVAILABLE, "Мосбиржа каталог: нет блока securities"
        )
    block = payload["securities"]
    columns = block.get("columns")
    data = block.get("data")
    if not isinstance(columns, list) or not isinstance(data, list):
        raise MarketDataError(
            RowErrorCode.PROVIDER_UNAVAILABLE, "Мосбиржа каталог: некорректный формат securities"
        )

    by_isin: dict[str, tuple[tuple[int, int, int], InstrumentSearchItem]] = {}
    for raw in data:
        if not isinstance(raw, list) or len(raw) > len(columns):
            raise MarketDataError(
                RowErrorCode.PROVIDER_UNAVAILABLE, "Мосбиржа каталог: строка длиннее columns"
            )
        row = dict(zip(columns, raw, strict=False))
        isin = _clean_text(row.get("ISIN")).upper()
        if not ISIN_SHAPE.match(isin):
            continue
        currency = _normalize_currency(row.get("FACEUNIT"))
        if currency is None:
            continue
        secname = _clean_text(row.get("SECNAME"))
        shortname = _clean_text(row.get("SHORTNAME"))
        name = secname or shortname or isin
        short_name = shortname or None
        status = _clean_text(row.get("STATUS")).upper()

        # при повторе ISIN в разных режимах торгов оставляем активную строку с полным названием
        quality = (int(status == "A"), int(bool(secname)), int(bool(shortname)))
        prev = by_isin.get(isin)
        if prev is None or quality > prev[0]:
            by_isin[isin] = (
                quality,
                InstrumentSearchItem(
                    isin=isin, name=name, currency=currency, short_name=short_name
                ),
            )
    return tuple(item for _, item in by_isin.values())


def _clean_text(value: object) -> str:
    return " ".join(str(value).strip().split()) if value is not None else ""


def _normalize_currency(value: object) -> str | None:
    code = _clean_text(value).upper()
    code = CURRENCY_ALIASES.get(code, code)
    return code if ISO_CURRENCY.match(code) else None
