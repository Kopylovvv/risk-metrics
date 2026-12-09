"""Поиск облигаций по названию и ISIN (S4-03, #86): каталог Мосбиржи, ранжирование, API"""

import asyncio
from pathlib import Path

import httpx
import pytest
from sqlalchemy import Engine

from app import contracts
from app.api.deps import get_instrument_catalog, get_market_data
from app.enums import RowErrorCode
from app.market_data import MoexBondCatalog
from tests.test_api_calculations import FIXED, insert_instrument, insert_snapshot

FIXTURE = Path(__file__).parent / "fixtures" / "moex" / "bonds_catalog.json"


class FakeCatalogHttp:
    """Подменный транспорт ISS для каталога облигаций Мосбиржи"""

    def __init__(self, body: bytes | None = None, status: int = 200):
        self.body = body if body is not None else FIXTURE.read_bytes()
        self.status = status
        self.calls = 0
        self.crash = False

    def transport(self) -> httpx.MockTransport:
        async def handle(request: httpx.Request) -> httpx.Response:
            self.calls += 1
            if self.crash:
                raise httpx.ConnectTimeout("timeout")
            return httpx.Response(self.status, content=self.body)

        return httpx.MockTransport(handle)

    def catalog(self, ttl_seconds: float = 3600.0) -> MoexBondCatalog:
        return MoexBondCatalog(transport=self.transport(), ttl_seconds=ttl_seconds)


class StubMarket:
    """Подставной адаптер для точечной проверки полного ISIN вне активной доски"""

    provider = contracts.Provider.MOEX

    def __init__(self, extra: dict[str, contracts.InstrumentInfo] | None = None):
        self.extra = extra or {}
        self.calls: list[str] = []

    async def get_instrument(self, isin: str) -> contracts.InstrumentInfo:
        self.calls.append(isin)
        if isin not in self.extra:
            raise contracts.MarketDataError(RowErrorCode.INSTRUMENT_NOT_FOUND)
        return self.extra[isin]

    async def get_snapshot(self, isin: str, as_of):
        raise contracts.MarketDataError(RowErrorCode.PROVIDER_UNAVAILABLE)


@pytest.fixture
def moex_catalog():
    from app.main import app

    fake = FakeCatalogHttp()
    catalog = fake.catalog()
    market = StubMarket()
    app.dependency_overrides[get_instrument_catalog] = lambda: catalog
    app.dependency_overrides[get_market_data] = lambda: market
    yield fake, catalog, market
    app.dependency_overrides.pop(get_instrument_catalog, None)
    app.dependency_overrides.pop(get_market_data, None)


# --- 1. MoexBondCatalog: разбор, дедупликация, кэш, ошибки -------------------------------


async def test_catalog_parses_deduplicates_and_normalizes_currency():
    fake = FakeCatalogHttp()
    catalog = fake.catalog()
    items = await catalog.list_bonds()
    by_isin = {i.isin: i for i in items}

    # 7 строк в фикстуре: 1 дубль RU000A105A95 (TQCB/TQOD) и 1 строка без ISIN -> 5 выпусков
    assert len(items) == 5
    assert by_isin["RU000A1038V6"].currency == "RUB"  # SUR -> RUB
    assert by_isin["RU000A105A95"].currency == "USD"
    assert by_isin["RU000A1069N8"].currency == "CNY"
    assert by_isin["RU000A105A95"].short_name == "ГазКЗ-34Д"
    assert fake.calls == 1

    # повторный вызов берётся из кэша без HTTP-запроса
    assert await catalog.list_bonds() == items
    assert fake.calls == 1

    # после сброса кэша каталог загружается заново
    catalog.clear_cache()
    await catalog.list_bonds()
    assert fake.calls == 2


async def test_catalog_concurrent_cold_calls_make_single_http_request():
    fake = FakeCatalogHttp()
    catalog = fake.catalog()
    results = await asyncio.gather(*(catalog.list_bonds() for _ in range(5)))
    assert fake.calls == 1
    assert all(r == results[0] for r in results)


@pytest.mark.parametrize(
    ("status", "body", "crash"),
    [
        (503, b"Service Unavailable", False),
        (200, b"not json", False),
        (200, b"{}", False),
        (200, b"", True),
    ],
)
async def test_catalog_errors_raise_provider_unavailable(status, body, crash):
    fake = FakeCatalogHttp(body=body, status=status)
    fake.crash = crash
    with pytest.raises(contracts.MarketDataError) as exc:
        await fake.catalog().list_bonds()
    assert exc.value.code == RowErrorCode.PROVIDER_UNAVAILABLE


# --- 2. REST API: поиск по полному/частичному ISIN и названию -----------------------------


async def test_search_by_full_and_partial_isin_beginning_middle_end(api, moex_catalog):
    # локальная таблица instruments пуста — все бумаги приходят из справочника Мосбиржи
    # полный ISIN в нижнем регистре
    r = await api.get("/api/v1/instruments", params={"q": "ru000a105a95"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["total"] == 1
    assert body["items"] == [
        {
            "isin": "RU000A105A95",
            "name": "Газпром капитал ООО ЗО34-1-Д",
            "short_name": "ГазКЗ-34Д",
            "currency": "USD",
        }
    ]

    # начало ISIN
    prefix = (await api.get("/api/v1/instruments", params={"q": "RU000A105"})).json()
    assert {i["isin"] for i in prefix["items"]} == {"RU000A105A95", "RU000A105B11"}

    # середина ISIN
    middle = (await api.get("/api/v1/instruments", params={"q": "a1038"})).json()
    assert [i["isin"] for i in middle["items"]] == ["RU000A1038V6"]

    # конец ISIN
    suffix = (await api.get("/api/v1/instruments", params={"q": "38v6"})).json()
    assert [i["isin"] for i in suffix["items"]] == ["RU000A1038V6"]


async def test_search_by_name_case_insensitive_anywhere_without_duplicates(api, moex_catalog):
    # начало названия (кириллица, нижний регистр)
    ofz = (await api.get("/api/v1/instruments", params={"q": "офз"})).json()
    assert ofz["total"] == 2
    assert {i["isin"] for i in ofz["items"]} == {"RU000A1038V6", "RU000A105B11"}

    # середина названия — RU000A105A95 был в двух режимах (TQCB и TQOD), в выдаче 1 раз
    gaz = (await api.get("/api/v1/instruments", params={"q": "КАПИТАЛ"})).json()
    assert gaz["total"] == 2
    assert [i["isin"] for i in gaz["items"]] == ["RU000A1069N8", "RU000A105A95"]

    # конец короткого названия
    short_end = (await api.get("/api/v1/instruments", params={"q": "34д"})).json()
    assert [i["isin"] for i in short_end["items"]] == ["RU000A105A95"]

    # конец полного названия
    full_end = (await api.get("/api/v1/instruments", params={"q": "(cny)"})).json()
    assert [i["isin"] for i in full_end["items"]] == ["RU000A1069N8"]


async def test_exact_isin_match_is_ranked_above_name_match(api):
    from app.main import app

    class CustomCatalog:
        async def list_bonds(self):
            return [
                # название начинается с ISIN другой бумаги — точный ISIN всё равно должен быть выше
                contracts.InstrumentSearchItem(
                    isin="RU000A105B11",
                    name="RU000A1038V6 упоминание в названии",
                    currency="RUB",
                ),
                contracts.InstrumentSearchItem(
                    isin="RU000A1038V6",
                    name="ОФЗ-ПД 26238",
                    currency="RUB",
                ),
            ]

    app.dependency_overrides[get_instrument_catalog] = lambda: CustomCatalog()
    try:
        body = (await api.get("/api/v1/instruments", params={"q": "RU000A1038V6"})).json()
        assert body["total"] == 2
        assert [i["isin"] for i in body["items"]] == ["RU000A1038V6", "RU000A105B11"]
    finally:
        app.dependency_overrides.pop(get_instrument_catalog, None)


async def test_limit_caps_items_but_preserves_total(api, moex_catalog):
    body = (await api.get("/api/v1/instruments", params={"q": "RU000A10", "limit": 2})).json()
    assert body["total"] == 4
    assert len(body["items"]) == 2


async def test_currency_filters_catalog_before_limiting_and_can_stand_alone(api, moex_catalog):
    endpoint = "/api/v1/instruments"

    filtered = await api.get(endpoint, params={"q": "КАПИТАЛ", "currency": "USD", "limit": 1})
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 1
    assert [item["isin"] for item in filtered.json()["items"]] == ["RU000A105A95"]

    currency_only = await api.get(endpoint, params={"currency": "RUB", "limit": 1})
    assert currency_only.status_code == 200
    body = currency_only.json()
    assert body["total"] == 2
    assert [item["currency"] for item in body["items"]] == ["RUB"]


async def test_repeated_currency_forms_union_before_ranking_and_limit(api, moex_catalog):
    endpoint = "/api/v1/instruments"
    currencies = [("currency", "USD"), ("currency", "CNY"), ("currency", "USD")]
    combined = await api.get(endpoint, params=[("q", "КАПИТАЛ"), ("limit", "1"), *currencies])
    assert combined.status_code == 200
    assert combined.json()["total"] == 2
    assert [item["isin"] for item in combined.json()["items"]] == ["RU000A1069N8"]

    currency_only = await api.get(endpoint, params=currencies)
    assert currency_only.status_code == 200
    assert currency_only.json()["total"] == 3
    assert {item["currency"] for item in currency_only.json()["items"]} == {"USD", "CNY"}


async def test_empty_result_differs_from_source_outage(api, moex_catalog):
    fake, catalog, _ = moex_catalog

    # пустая выдача при работающем источнике -> 200 и пустой список
    empty = await api.get("/api/v1/instruments", params={"q": "несуществующая"})
    assert empty.status_code == 200
    assert empty.json() == {"items": [], "total": 0}

    # сбой источника при промахе кэша -> 503 PROVIDER_UNAVAILABLE
    catalog.clear_cache()
    fake.status = 502
    failed = await api.get("/api/v1/instruments", params={"q": "офз"})
    assert failed.status_code == 503
    body = failed.json()
    assert body["code"] == "PROVIDER_UNAVAILABLE"
    assert body["request_id"]


async def test_exact_isin_missing_from_board_falls_back_to_get_instrument(api, moex_catalog):
    _, _, market = moex_catalog
    extra_isin = "RU000A0JX0J2"
    market.extra[extra_isin] = contracts.InstrumentInfo(
        isin=extra_isin, name="Редкая облигация", instrument_type="bond", currency="RUB"
    )
    r = await api.get("/api/v1/instruments", params={"q": extra_isin})
    assert r.status_code == 200
    assert r.json() == {
        "items": [
            {
                "isin": extra_isin,
                "name": "Редкая облигация",
                "short_name": None,
                "currency": "RUB",
            }
        ],
        "total": 1,
    }
    assert market.calls == [extra_isin]


async def test_exact_isin_fallback_respects_currency(api, moex_catalog):
    _, _, market = moex_catalog
    extra_isin = "RU000A0JX0J2"
    market.extra[extra_isin] = contracts.InstrumentInfo(
        isin=extra_isin, name="Редкая облигация", instrument_type="bond", currency="RUB"
    )
    matching = await api.get(
        "/api/v1/instruments", params=[("q", extra_isin), ("currency", "USD"), ("currency", "RUB")]
    )
    assert matching.json()["items"][0]["isin"] == extra_isin

    excluded = await api.get(
        "/api/v1/instruments", params=[("q", extra_isin), ("currency", "USD"), ("currency", "CNY")]
    )
    known = await api.get("/api/v1/instruments", params={"q": "RU000A105A95", "currency": "RUB"})
    for response in (excluded, known):
        assert response.status_code == 200
        assert response.json() == {"items": [], "total": 0}
    assert market.calls == [extra_isin, extra_isin]


@pytest.mark.parametrize(
    "params",
    [
        {},
        {"q": ""},
        {"q": "   "},
        {"q": "о"},
        {"q": "a" * 65},
        {"q": "офз", "limit": 0},
        {"q": "офз", "limit": 51},
        {"q": "о", "currency": "USD"},
        {"currency": ""},
        {"currency": "usd"},
        {"currency": "USD1"},
        {"currency": "USD,CNY"},
        [("currency", "USD"), ("currency", "cny")],
    ],
)
async def test_search_validation_errors(api, moex_catalog, params):
    r = await api.get("/api/v1/instruments", params=params)
    assert r.status_code == 422
    assert r.json()["code"] == "VALIDATION_ERROR"


async def test_offline_mode_searches_local_db_and_keeps_exact_card_endpoint(
    api, engine: Engine, monkeypatch
):
    monkeypatch.setenv("EXTERNAL_SOURCES", "off")
    inst_id = insert_instrument(engine, FIXED, "RUB")
    insert_instrument(engine, "RU000A105A95", "USD")
    insert_instrument(engine, "RU000A1069N8", "CNY")
    insert_snapshot(engine, inst_id, price_pct="95")

    r = await api.get("/api/v1/instruments", params={"q": "38V6"})
    assert r.status_code == 200
    body = r.json()
    assert body["total"] == 1
    assert body["items"][0]["isin"] == FIXED
    assert body["items"][0]["currency"] == "RUB"

    filtered = await api.get(
        "/api/v1/instruments", params=[("currency", "USD"), ("currency", "CNY")]
    )
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 2
    assert {item["isin"] for item in filtered.json()["items"]} == {"RU000A105A95", "RU000A1069N8"}

    # действующий точный поиск карточки по ISIN работает без изменений
    card = await api.get(f"/api/v1/instruments/{FIXED}")
    assert card.status_code == 200
    assert card.json()["isin"] == FIXED
    assert card.json()["price_pct"] == "95"
