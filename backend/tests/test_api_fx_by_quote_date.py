"""Подбор и сохранение курса ЦБ к дате котировки каждой облигации (S4-02, #85)"""

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import Engine, text

from app import contracts
from app.api.deps import get_fx_rates, get_market_data, get_risk_calculator
from app.enums import CouponType, Provider, RowErrorCode
from app.risk_core import calc_dv01
from tests.test_api_calculations import (
    FIXED,
    USD_BOND,
    by_isin,
    calculate,
    insert_instrument,
    insert_snapshot,
    workspace_with,
)
from tests.test_api_market_sources import insert_rate

USD_BOND_2 = "RU000A105A95"  # вторая облигация с номиналом USD, другая дата торгов
DAY = date(2026, 11, 13)  # пятница
WEEKEND = date(2026, 11, 15)  # воскресенье
SATURDAY = date(2026, 11, 14)  # суббота
EARLIER = date(2026, 11, 10)  # вторник (на 3 дня раньше)
HISTORICAL = date(2026, 11, 6)  # прошлая пятница


class PerBondMoex:
    """Мосбиржа с разными датами котировок для разных облигаций"""

    provider = Provider.MOEX

    def __init__(
        self,
        quote_dates: dict[str, date],
        *,
        currencies: dict[str, str] | None = None,
        prices: dict[str, Decimal] | None = None,
    ):
        self.quote_dates = quote_dates
        self.currencies = currencies or {FIXED: "RUB", USD_BOND: "USD", USD_BOND_2: "USD"}
        self.prices = prices or {}
        self.calls: list[tuple[str, date]] = []
        self.error: RowErrorCode | None = None

    async def get_instrument(self, isin: str) -> contracts.InstrumentInfo:
        if self.error is not None:
            raise contracts.MarketDataError(self.error)
        if isin not in self.currencies:
            raise contracts.MarketDataError(RowErrorCode.INSTRUMENT_NOT_FOUND)
        return contracts.InstrumentInfo(isin, f"Облигация {isin}", "bond", self.currencies[isin])

    async def get_snapshot(self, isin: str, as_of: date) -> contracts.MarketSnapshot:
        self.calls.append((isin, as_of))
        if self.error is not None:
            raise contracts.MarketDataError(self.error)
        quote_date = self.quote_dates.get(isin, as_of)
        currency = self.currencies[isin]
        return contracts.MarketSnapshot(
            isin=isin,
            provider=Provider.MOEX,
            data_as_of=quote_date,
            retrieved_at=datetime.now(UTC),
            currency=currency,
            settlement_currency="RUB",
            nominal=Decimal(1000),
            price_pct=self.prices.get(isin, Decimal("98.5")),
            accrued_interest=Decimal("10"),
            duration_mod=Decimal("4"),
            convexity=Decimal("20"),
            coupon_type=CouponType.FIXED,
            coupon_frequency=2,
        )


class PerDateCbr:
    """Курсы ЦБ, зависящие от запрошенной даты"""

    source = "cbr"

    def __init__(self, rates: dict[tuple[str, date], tuple[date, Decimal]]):
        # (валюта, запрошенная дата) -> (фактическая дата курса ValCurs/@Date, курс)
        self.rates = rates
        self.calls: list[tuple[str, date]] = []
        self.error: RowErrorCode | None = None

    async def get_rate_to_rub(self, currency: str, on: date) -> contracts.FxRate:
        self.calls.append((currency, on))
        if self.error is not None:
            raise contracts.MarketDataError(self.error)
        if (currency, on) not in self.rates:
            raise contracts.MarketDataError(RowErrorCode.MISSING_FX_RATE)
        actual_date, value = self.rates[(currency, on)]
        return contracts.FxRate.per_unit(currency, actual_date, value, 1)


def bind_sources(market, fx):
    from app.main import app

    app.dependency_overrides[get_market_data] = lambda: market
    app.dependency_overrides[get_fx_rates] = lambda: fx
    app.dependency_overrides[get_risk_calculator] = lambda: calc_dv01


# --- 1. две бумаги с одинаковой валютой номинала и разными датами торгов -----------------


async def test_two_usd_bonds_with_different_quote_dates_get_different_fx_rates(api, engine: Engine):
    market = PerBondMoex({FIXED: DAY, USD_BOND: DAY, USD_BOND_2: EARLIER})
    fx = PerDateCbr(
        {
            ("USD", DAY): (DAY, Decimal("92.5")),
            ("USD", EARLIER): (EARLIER, Decimal("90.0")),
        }
    )
    bind_sources(market, fx)

    ws_id, h, rev = await workspace_with(api, (FIXED, 10), (USD_BOND, 10), (USD_BOND_2, 10))
    calc = (await calculate(api, ws_id, h, rev, DAY)).json()
    assert calc["status"] == "success"
    rows = by_isin(calc)

    # рублёвая бумага: курс 1, запроса к ЦБ для RUB нет
    rub = rows[FIXED]
    assert (rub["fx_source"], rub["fx_rate_date"], rub["fx_rate_used"]) == (None, None, "1")
    assert all(cur != "RUB" for cur, _ in fx.calls)

    # две USD-бумаги получили разные курсы — каждая к своей дате котировки
    b1, b2 = rows[USD_BOND], rows[USD_BOND_2]
    assert (b1["data_as_of"], b1["fx_rate_date"], b1["fx_rate_used"]) == (
        DAY.isoformat(),
        DAY.isoformat(),
        "92.5",
    )
    assert (b2["data_as_of"], b2["fx_rate_date"], b2["fx_rate_used"]) == (
        EARLIER.isoformat(),
        EARLIER.isoformat(),
        "90.0",
    )
    assert Decimal(b1["current_fair_value"]) != Decimal(b2["current_fair_value"])
    assert set(fx.calls) == {("USD", DAY), ("USD", EARLIER)}

    # в БД сохранены точные ссылки на разные снимки и разные курсы
    with engine.connect() as conn:
        db_rows = {
            r.input_isin: (r.market_data_snapshot_id, r.fx_rate_id)
            for r in conn.execute(
                text(
                    "SELECT input_isin, market_data_snapshot_id, fx_rate_id"
                    " FROM calculation_results WHERE run_id = :run_id"
                ),
                {"run_id": calc["id"]},
            )
        }
    assert db_rows[FIXED][1] is None
    assert db_rows[USD_BOND][1] is not None and db_rows[USD_BOND_2][1] is not None
    assert db_rows[USD_BOND][1] != db_rows[USD_BOND_2][1]
    assert db_rows[USD_BOND][0] != db_rows[USD_BOND_2][0]

    # чтение сохранённого результата воспроизводит расчёт целиком
    again = (await api.get(f"/api/v1/calculations/{calc['id']}")).json()
    assert again == calc


async def test_two_usd_bonds_with_same_quote_date_share_one_cbr_call(api, engine: Engine):
    market = PerBondMoex({USD_BOND: EARLIER, USD_BOND_2: EARLIER})
    fx = PerDateCbr({("USD", EARLIER): (EARLIER, Decimal("90.0"))})
    bind_sources(market, fx)

    ws_id, h, rev = await workspace_with(api, (USD_BOND, 5), (USD_BOND_2, 7))
    calc = (await calculate(api, ws_id, h, rev, DAY)).json()
    assert calc["status"] == "success"
    assert fx.calls == [("USD", EARLIER)]

    with engine.connect() as conn:
        fx_ids = [
            row[0]
            for row in conn.execute(
                text("SELECT fx_rate_id FROM calculation_results WHERE run_id = :run_id"),
                {"run_id": calc["id"]},
            )
        ]
    assert len(fx_ids) == 2 and fx_ids[0] == fx_ids[1]


# --- 2. выходные и историческая оценка ----------------------------------------------------


async def test_weekend_quote_date_uses_last_cbr_rate_before_it(api):
    """Если дата котировки попала на выходной, ЦБ отдаёт последний установленный курс"""
    market = PerBondMoex({USD_BOND: WEEKEND})
    fx = PerDateCbr({("USD", WEEKEND): (SATURDAY, Decimal("82.1516"))})
    bind_sources(market, fx)

    ws_id, h, rev = await workspace_with(api, (USD_BOND, 1))
    calc = (await calculate(api, ws_id, h, rev, WEEKEND)).json()
    row = calc["results"][0]
    assert row["status"] == "success"
    assert (row["data_as_of"], row["fx_rate_date"], row["fx_rate_used"]) == (
        WEEKEND.isoformat(),
        SATURDAY.isoformat(),
        "82.1516",
    )
    assert (row["market_data_fallback"], row["fx_rate_fallback"]) == (False, False)


async def test_historical_valuation_does_not_leak_newer_rates_and_keeps_history(api, engine):
    """Историческая оценка берёт курс не позже даты котировки, даже если в БД есть более новый"""
    market = PerBondMoex({USD_BOND: DAY})
    fx = PerDateCbr(
        {
            ("USD", DAY): (DAY, Decimal("92.5")),
            ("USD", HISTORICAL): (HISTORICAL, Decimal("88.0")),
        }
    )
    bind_sources(market, fx)

    ws_id, h, rev = await workspace_with(api, (USD_BOND, 10))
    # сначала расчёт на более позднюю дату: в БД сохраняются снимок и курс за DAY
    newer = (await calculate(api, ws_id, h, rev, DAY)).json()
    assert newer["results"][0]["fx_rate_used"] == "92.5"

    # затем историческая оценка на HISTORICAL: не должна взять курс от DAY
    market.quote_dates[USD_BOND] = HISTORICAL
    older = (await calculate(api, ws_id, h, rev, HISTORICAL)).json()
    old_row = older["results"][0]
    assert (old_row["data_as_of"], old_row["fx_rate_date"], old_row["fx_rate_used"]) == (
        HISTORICAL.isoformat(),
        HISTORICAL.isoformat(),
        "88.0",
    )

    # оба сохранённых расчёта воспроизводятся без изменений
    assert (await api.get(f"/api/v1/calculations/{newer['id']}")).json() == newer
    assert (await api.get(f"/api/v1/calculations/{older['id']}")).json() == older


# --- 3. отказ источника, изоляция от демо и слишком старые данные (> 14 дней) -------------


async def test_cbr_outage_falls_back_to_rate_not_later_than_quote_date(api, engine: Engine):
    """При отказе ЦБ бумага с котировкой от EARLIER берёт курс <= EARLIER, а не курс от DAY"""
    market = PerBondMoex({USD_BOND: DAY, USD_BOND_2: EARLIER})
    fx = PerDateCbr({})
    fx.error = RowErrorCode.FX_PROVIDER_UNAVAILABLE
    bind_sources(market, fx)

    insert_rate(engine, "USD", "90.0", EARLIER, "cbr")
    insert_rate(engine, "USD", "92.5", DAY, "cbr")

    ws_id, h, rev = await workspace_with(api, (USD_BOND, 1), (USD_BOND_2, 1))
    calc = (await calculate(api, ws_id, h, rev, DAY)).json()
    assert calc["status"] == "success"
    rows = by_isin(calc)
    # для обеих бумаг точный курс на дату котировки уже был в БД (CBR даже не требовался)
    assert (rows[USD_BOND]["fx_rate_date"], rows[USD_BOND]["fx_rate_used"]) == (
        DAY.isoformat(),
        "92.5",
    )
    assert (rows[USD_BOND_2]["fx_rate_date"], rows[USD_BOND_2]["fx_rate_used"]) == (
        EARLIER.isoformat(),
        "90.0",
    )
    assert (rows[USD_BOND]["fx_rate_fallback"], rows[USD_BOND_2]["fx_rate_fallback"]) == (
        False,
        False,
    )

    # теперь котировка на день позже EARLIER, а в БД есть только EARLIER и DAY (позже):
    # при отказе ЦБ должен взяться EARLIER с fx_rate_fallback = True, а не будущий DAY
    mid = EARLIER + timedelta(days=1)
    market.quote_dates[USD_BOND_2] = mid
    calc2 = (await calculate(api, ws_id, h, rev, DAY)).json()
    row2 = by_isin(calc2)[USD_BOND_2]
    assert (row2["fx_rate_date"], row2["fx_rate_used"], row2["fx_rate_fallback"]) == (
        EARLIER.isoformat(),
        "90.0",
        True,
    )


async def test_cbr_outage_ignores_newer_demo_rate_and_uses_older_cbr_rate(api, engine: Engine):
    """Более свежий демо-курс в БД не заслоняет настоящий курс ЦБ при отказе источника"""
    market = PerBondMoex({USD_BOND: DAY})
    fx = PerDateCbr({})
    fx.error = RowErrorCode.FX_PROVIDER_UNAVAILABLE
    bind_sources(market, fx)

    insert_rate(engine, "USD", "91.0", EARLIER, "cbr")
    insert_rate(engine, "USD", "99.9", DAY - timedelta(days=1), "demo")

    ws_id, h, rev = await workspace_with(api, (USD_BOND, 1))
    row = (await calculate(api, ws_id, h, rev, DAY)).json()["results"][0]
    assert row["status"] == "success"
    assert (row["fx_source"], row["fx_rate_date"], row["fx_rate_used"]) == (
        "cbr",
        EARLIER.isoformat(),
        "91.0",
    )
    assert row["fx_rate_fallback"] is True


async def test_moex_outage_ignores_newer_test_snapshot_and_uses_older_moex(api, engine: Engine):
    """Более свежий снимок test в БД не заслоняет снимок MOEX при отказе Мосбиржи"""
    market = PerBondMoex({})
    market.error = RowErrorCode.PROVIDER_UNAVAILABLE
    fx = PerDateCbr({})
    bind_sources(market, fx)

    inst_id = insert_instrument(engine, FIXED)
    insert_snapshot(engine, inst_id, provider="moex", data_as_of=EARLIER, price_pct="94")
    insert_snapshot(
        engine, inst_id, provider="test", data_as_of=DAY - timedelta(days=1), price_pct="99"
    )

    ws_id, h, rev = await workspace_with(api, (FIXED, 1))
    row = (await calculate(api, ws_id, h, rev, DAY)).json()["results"][0]
    assert row["status"] == "success"
    assert (row["provider"], row["data_as_of"], row["price_pct_used"]) == (
        "moex",
        EARLIER.isoformat(),
        "94",
    )
    assert row["market_data_fallback"] is True


async def test_missing_error_from_source_does_not_fall_back_to_saved_data(api, engine: Engine):
    """Если источник ответил MISSING_*, старые данные из БД не подставляются"""
    inst_id = insert_instrument(engine, USD_BOND, "USD")
    insert_snapshot(engine, inst_id, provider="moex", currency="USD", data_as_of=EARLIER)
    insert_rate(engine, "USD", "90.0", EARLIER, "cbr")

    # 1. MOEX отвечает MISSING_MARKET_DATA -> ошибка, fallback не включается
    market = PerBondMoex({USD_BOND: DAY})
    market.error = RowErrorCode.MISSING_MARKET_DATA
    fx = PerDateCbr({})
    bind_sources(market, fx)
    ws_id, h, rev = await workspace_with(api, (USD_BOND, 1))
    row = (await calculate(api, ws_id, h, rev, DAY)).json()["results"][0]
    assert (row["status"], row["error_code"], row["market_data_fallback"]) == (
        "failed",
        "MISSING_MARKET_DATA",
        False,
    )

    # 2. MOEX вернул снимок, а ЦБ отвечает MISSING_FX_RATE -> ошибка, fallback не включается
    market.error = None
    fx.error = RowErrorCode.MISSING_FX_RATE
    row2 = (await calculate(api, ws_id, h, rev, DAY)).json()["results"][0]
    assert (row2["status"], row2["error_code"], row2["fx_rate_fallback"]) == (
        "failed",
        "MISSING_FX_RATE",
        False,
    )


@pytest.mark.parametrize(("age_days", "ok"), [(14, True), (15, False)])
async def test_stale_snapshot_cutoff_at_14_days_on_fallback_and_source(
    api, engine: Engine, age_days: int, ok: bool
):
    """Снимки до 14 дней включительно допустимы, от 15 дней отсекаются"""
    old_date = DAY - timedelta(days=age_days)
    inst_id = insert_instrument(engine, FIXED)
    insert_snapshot(engine, inst_id, provider="moex", data_as_of=old_date)

    # 1. Отказ MOEX: fallback из БД
    market = PerBondMoex({FIXED: old_date})
    market.error = RowErrorCode.PROVIDER_UNAVAILABLE
    bind_sources(market, PerDateCbr({}))
    ws_id, h, rev = await workspace_with(api, (FIXED, 1))
    row = (await calculate(api, ws_id, h, rev, DAY)).json()["results"][0]
    if ok:
        assert (row["status"], row["market_data_fallback"]) == ("success", True)
    else:
        assert (row["status"], row["error_code"]) == ("failed", "PROVIDER_UNAVAILABLE")

    # 2. Источник сам вернул дату старше 14 дней -> MISSING_MARKET_DATA
    market.error = None
    row2 = (await calculate(api, ws_id, h, rev, DAY)).json()["results"][0]
    if ok:
        assert (row2["status"], row2["market_data_fallback"]) == ("success", False)
    else:
        assert (row2["status"], row2["error_code"]) == ("failed", "MISSING_MARKET_DATA")


@pytest.mark.parametrize(("age_days", "ok"), [(14, True), (15, False)])
async def test_stale_fx_rate_cutoff_at_14_days_on_fallback_and_source(
    api, engine: Engine, age_days: int, ok: bool
):
    """Курс ЦБ до 14 дней до даты котировки допустим, от 15 дней отсекается"""
    old_fx_date = DAY - timedelta(days=age_days)
    insert_rate(engine, "USD", "89.0", old_fx_date, "cbr")

    market = PerBondMoex({USD_BOND: DAY})
    fx = PerDateCbr({("USD", DAY): (old_fx_date, Decimal("89.0"))})
    bind_sources(market, fx)
    ws_id, h, rev = await workspace_with(api, (USD_BOND, 1))

    # 1. Отказ ЦБ: fallback из БД
    fx.error = RowErrorCode.FX_PROVIDER_UNAVAILABLE
    row = (await calculate(api, ws_id, h, rev, DAY)).json()["results"][0]
    if ok:
        assert (row["status"], row["fx_rate_fallback"], row["fx_rate_date"]) == (
            "success",
            True,
            old_fx_date.isoformat(),
        )
    else:
        assert (row["status"], row["error_code"]) == ("failed", "FX_PROVIDER_UNAVAILABLE")

    # 2. ЦБ сам вернул слишком старую дату -> MISSING_FX_RATE
    fx.error = None
    row2 = (await calculate(api, ws_id, h, rev, DAY)).json()["results"][0]
    if ok:
        assert (row2["status"], row2["fx_rate_fallback"]) == ("success", False)
    else:
        assert (row2["status"], row2["error_code"]) == ("failed", "MISSING_FX_RATE")


# --- 4. source-diff тоже подбирает курс к дате котировки каждой бумаги --------------------


async def test_source_diff_matches_fx_to_each_bonds_quote_date(api):
    market = PerBondMoex({USD_BOND: EARLIER, USD_BOND_2: EARLIER})
    fx = PerDateCbr(
        {
            ("USD", EARLIER): (EARLIER, Decimal("90.0")),
            ("USD", DAY): (DAY, Decimal("92.5")),
        }
    )
    bind_sources(market, fx)
    ws_id, h, rev = await workspace_with(api, (USD_BOND, 10), (USD_BOND_2, 10))
    old = (await calculate(api, ws_id, h, rev, EARLIER)).json()

    # к дате DAY первая бумага торговалась DAY, вторая осталась на EARLIER
    market.quote_dates[USD_BOND] = DAY
    diff = (
        await api.get(f"/api/v1/calculations/{old['id']}/source-diff?as_of={DAY.isoformat()}")
    ).json()
    rows = {r["isin"]: r for r in diff["rows"]}
    assert rows[USD_BOND]["current_fx"]["rate_date"] == DAY.isoformat()
    assert rows[USD_BOND]["current_fx"]["rate_to_rub"] == "92.5"
    assert rows[USD_BOND_2]["current_fx"]["rate_date"] == EARLIER.isoformat()
    assert rows[USD_BOND_2]["current_fx"]["rate_to_rub"] == "90.0"
    assert Decimal(rows[USD_BOND_2]["dv01_change"]) == 0
    assert Decimal(rows[USD_BOND]["dv01_change"]) != 0
