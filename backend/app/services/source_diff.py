"""Сравнение сохранённого расчёта с новым ответом источника

По каждой бумаге: сохранённые и новые данные, DV01 по тем и другим, плюс итог по составу
Ничего не записывает: сохранённые снимки, курсы и строки результата остаются как были
Как и расчёт, не держит транзакцию во время запросов к источникам
"""

from datetime import date
from decimal import Decimal

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import contracts
from app.db import CalculationResult, CalculationRun, Instrument
from app.enums import RowErrorCode, RowStatus
from app.schemas.source_diff import FxData, SnapshotData, SourceDiffOut, SourceDiffRow
from app.services.calculation import (
    BASE_CURRENCY,
    MAX_FX_AGE_DAYS,
    MAX_SNAPSHOT_AGE_DAYS,
    _ask,
    _fx_error,
    _is_fresh,
    fx_source_name,
    get_calculation,
    market_source,
)
from app.services.market import latest_rates_for_dates, latest_snapshots

# время получения отличается всегда, сравнивать его бессмысленно
_NOT_COMPARED = {"retrieved_at"}


async def compare_with_source(
    db: AsyncSession,
    run: CalculationRun,
    as_of: date,
    market: contracts.MarketDataProvider,
    fx: contracts.FxRateProvider,
    calc: contracts.RiskCalculator,
) -> SourceDiffOut:
    # 1. сохранённое: по одной строке результата на ISIN (у одного ISIN один снимок и курс)
    _, results = await get_calculation(db, run.id)
    saved: dict[str, CalculationResult] = {}
    by_isin: dict[str, list[CalculationResult]] = {}
    for r in results:
        saved.setdefault(r.input_isin, r)
        by_isin.setdefault(r.input_isin, []).append(r)
    instruments = {
        i.isin: i.id for i in await db.scalars(select(Instrument).where(Instrument.isin.in_(saved)))
    }
    await db.commit()

    # 2a. снимки от источника, без транзакции
    snapshots: dict[str, SnapshotData] = {}
    snapshot_errors: dict[str, contracts.RowErrorCode] = {}
    for isin in saved:
        try:
            snap = await _ask(
                market.get_snapshot(isin, as_of),
                source=market_source(market),
                operation="snapshot",
                valid=lambda snap, isin=isin: snap.isin == isin and snap.data_as_of <= as_of,
                isin=isin,
            )
        except contracts.MarketDataError as exc:
            snapshot_errors[isin] = exc.code
            continue
        if not _is_fresh(snap.data_as_of, as_of, MAX_SNAPSHOT_AGE_DAYS):
            snapshot_errors[isin] = RowErrorCode.MISSING_MARKET_DATA
            continue
        snapshots[isin] = SnapshotData.model_validate(snap, from_attributes=True)

    # 2b. запасные снимки из БД только при отказе источника (в пределах 14 дней)
    unavailable_ids = {
        instruments[i]: i
        for i, code in snapshot_errors.items()
        if code == RowErrorCode.PROVIDER_UNAVAILABLE and i in instruments
    }
    from_db = {
        unavailable_ids[instrument_id]: SnapshotData.model_validate(snap, from_attributes=True)
        for instrument_id, snap in (
            await latest_snapshots(
                db,
                unavailable_ids,
                as_of,
                provider=getattr(market, "provider", None),
                max_age_days=MAX_SNAPSHOT_AGE_DAYS,
            )
        ).items()
    }
    await db.commit()

    def fx_key_of(isin: str) -> tuple[str, date] | None:
        snap, _ = _pick(isin, snapshots, from_db)
        if snap is None or snap.currency == BASE_CURRENCY:
            return None
        return snap.currency, snap.data_as_of

    # 2c. курсы ЦБ по паре (валюта номинала, дата котировки), без транзакции
    fx_targets = {key for isin in saved if (key := fx_key_of(isin)) is not None}
    rates: dict[tuple[str, date], FxData] = {}
    rate_errors: dict[tuple[str, date], contracts.RowErrorCode] = {}
    for currency, target_date in fx_targets:
        try:
            rate = await _ask(
                fx.get_rate_to_rub(currency, target_date),
                source=fx_source_name(fx),
                operation="fx_rate",
                valid=lambda rate, currency=currency, target_date=target_date: (
                    rate.currency == currency
                    and rate.rate_date <= target_date
                    and rate.rate_to_rub > 0
                ),
                currency=currency,
            )
        except contracts.MarketDataError as exc:
            rate_errors[(currency, target_date)] = _fx_error(exc.code)
            continue
        if not _is_fresh(rate.rate_date, target_date, MAX_FX_AGE_DAYS):
            rate_errors[(currency, target_date)] = RowErrorCode.MISSING_FX_RATE
            continue
        rates[(currency, target_date)] = FxData.model_validate(rate, from_attributes=True)

    # 3. запасные курсы из БД только при отказе источника курсов (в пределах 14 дней)
    unavailable_fx = {
        key for key, code in rate_errors.items() if code == RowErrorCode.FX_PROVIDER_UNAVAILABLE
    }
    rates_from_db = {
        key: FxData.model_validate(rate, from_attributes=True)
        for key, rate in (
            await latest_rates_for_dates(
                db,
                unavailable_fx,
                source=getattr(fx, "source", None),
                max_age_days=MAX_FX_AGE_DAYS,
            )
        ).items()
    }
    await db.commit()

    rows = []
    for isin, result in saved.items():
        old = _snapshot(result)
        new, origin = _pick(isin, snapshots, from_db)
        old_fx = (
            FxData.model_validate(result.fx_rate, from_attributes=True) if result.fx_rate else None
        )
        fx_key = fx_key_of(isin)
        new_fx, fx_origin = _pick(fx_key, rates, rates_from_db)
        rows_of_isin = by_isin[isin]
        saved_dv01 = _saved_dv01(rows_of_isin)
        current_dv01, dv01_error = _current_dv01(
            rows_of_isin,
            new,
            new_fx,
            snapshot_error=snapshot_errors.get(isin),
            fx_error=rate_errors.get(fx_key) if fx_key is not None else None,
            calc=calc,
        )
        rows.append(
            SourceDiffRow(
                isin=isin,
                saved=old,
                current=new,
                current_origin=origin,
                current_error=snapshot_errors.get(isin),
                saved_fx=old_fx,
                current_fx=new_fx,
                current_fx_origin=fx_origin,
                current_fx_error=rate_errors.get(fx_key) if fx_key is not None else None,
                changed=_changed(old, new) + _changed(old_fx, new_fx, prefix="fx_"),
                quantity=sum(r.input_quantity for r in rows_of_isin),
                saved_dv01=saved_dv01,
                current_dv01=current_dv01,
                current_dv01_error=dv01_error,
                dv01_change=_minus(current_dv01, saved_dv01),
            )
        )
    current_total = (
        sum((r.current_dv01 for r in rows), Decimal(0))
        if rows and all(r.current_dv01 is not None for r in rows)
        else None
    )
    return SourceDiffOut(
        calculation_id=run.id,
        valuation_date=run.valuation_date,
        compared_as_of=as_of,
        saved_total=run.total_value,
        current_total=current_total,
        total_change=_minus(current_total, run.total_value),
        rows=rows,
    )


def _saved_dv01(rows: list[CalculationResult]) -> Decimal | None:
    """Сумма DV01 строк этого ISIN; если хоть одна с ошибкой, итога по бумаге нет"""
    if any(r.status != RowStatus.SUCCESS for r in rows):
        return None
    return sum((r.metric_value for r in rows), Decimal(0))


def _current_dv01(
    rows: list[CalculationResult],
    snap: SnapshotData | None,
    rate: FxData | None,
    *,
    snapshot_error: RowErrorCode | None,
    fx_error: RowErrorCode | None,
    calc: contracts.RiskCalculator,
) -> tuple[Decimal | None, RowErrorCode | None]:
    """DV01 того же количества по новым данным, той же формулой, что и расчёт"""
    if snap is None:
        return None, snapshot_error or RowErrorCode.MISSING_MARKET_DATA
    if snap.nominal is None or snap.price_pct is None or snap.accrued_interest is None:
        return None, RowErrorCode.MISSING_MARKET_DATA
    if snap.currency == BASE_CURRENCY:
        fx_rate = Decimal(1)
    elif rate is None:
        return None, fx_error or RowErrorCode.MISSING_FX_RATE
    else:
        fx_rate = rate.rate_to_rub
    total = Decimal(0)
    # по каждой сделке отдельно, как в расчёте: сумма количеств может оказаться нулём
    for r in rows:
        try:
            result = calc(
                contracts.Dv01Input(
                    quantity=r.input_quantity,
                    nominal=snap.nominal,
                    price_pct=snap.price_pct,
                    accrued_interest=snap.accrued_interest,
                    fx_rate=fx_rate,
                    duration_mod=snap.duration_mod,
                    convexity=snap.convexity,
                    coupon_type=snap.coupon_type,
                    coupon_frequency=snap.coupon_frequency,
                )
            )
        except contracts.CalculationInputError as exc:
            return None, exc.code
        total += result.dv01
    return total, None


def _minus(new: Decimal | None, old: Decimal | None) -> Decimal | None:
    return new - old if new is not None and old is not None else None


def _snapshot(result: CalculationResult) -> SnapshotData | None:
    if result.snapshot is None:
        return None
    return SnapshotData.model_validate(result.snapshot, from_attributes=True)


def _pick(key: str | tuple[str, date] | None, fresh: dict, saved: dict) -> tuple:
    """Новый ответ источника, иначе последнее сохранённое в БД"""
    if key in fresh:
        return fresh[key], "source"
    if key in saved:
        return saved[key], "db"
    return None, None


def _changed(old: BaseModel | None, new: BaseModel | None, prefix: str = "") -> list[str]:
    """Имена отличающихся полей; если одной из сторон нет, сравнивать нечего"""
    if old is None or new is None:
        return []
    names = old.model_dump().keys() - _NOT_COMPARED
    return [
        prefix + name
        for name in type(old).model_fields
        if name in names and getattr(old, name) != getattr(new, name)
    ]
