"""Карточка инструмента (показывается после ввода ISIN)"""

from datetime import date

from pydantic import BaseModel, Field

from app.enums import CouponType, Provider
from app.schemas.common import DecimalStr


class InstrumentOut(BaseModel):
    isin: str
    name: str | None
    instrument_type: str
    currency: str = Field(description="Валюта номинала, ISO 4217")
    settlement_currency: str | None = Field(
        None, description="Валюта расчётов по сделкам; может отличаться от валюты номинала"
    )
    nominal: DecimalStr | None = Field(None, description="Номинал одной бумаги")
    price_pct: DecimalStr | None = Field(None, description="Чистая котировка, % от номинала")
    accrued_interest: DecimalStr | None = Field(
        None, description="НКД на одну бумагу в валюте номинала"
    )
    coupon_type: CouponType | None = None
    coupon_frequency: int | None = Field(None, description="Купонных выплат в год")
    data_as_of: date | None = Field(None, description="Дата рыночных данных")
    provider: Provider | None = None

    model_config = {
        "json_schema_extra": {
            "examples": [
                {
                    "isin": "RU000A1038V6",
                    "name": "ДЕМО ОФЗ, фиксированный купон",
                    "instrument_type": "bond",
                    "currency": "RUB",
                    "settlement_currency": "RUB",
                    "nominal": "1000",
                    "price_pct": "95",
                    "accrued_interest": "12.5",
                    "coupon_type": "fixed",
                    "coupon_frequency": 2,
                    "data_as_of": "2026-10-12",
                    "provider": "moex",
                }
            ]
        }
    }


class InstrumentSearchItemOut(BaseModel):
    """Одна облигация в выдаче поиска по названию и ISIN"""

    isin: str
    name: str
    short_name: str | None = Field(None, description="Короткое биржевое название выпуска")
    currency: str = Field(description="Валюта номинала, ISO 4217")


class InstrumentSearchOut(BaseModel):
    items: list[InstrumentSearchItemOut]
    total: int = Field(description="Сколько выпусков совпало до ограничения по limit")

    model_config = {
        "json_schema_extra": {
            "examples": [
                {
                    "items": [
                        {
                            "isin": "RU000A105A95",
                            "name": "Газпром капитал ООО ЗО34-1-Д",
                            "short_name": "ГазКЗ-34Д",
                            "currency": "USD",
                        }
                    ],
                    "total": 1,
                }
            ]
        }
    }
