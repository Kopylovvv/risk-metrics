import { useState, useRef } from 'react';
import type { Trade, Instrument, InstrumentSearchItem, CalculationResult, CalculationRow } from '@/types/api';
import { fetchInstrument, getErrorMessage, extractApiError } from '@/api/client';
import {
  validateIsin,
  validateQuantity,
  formatNumber,
  formatCalendarDate,
  rowErrorText,
  fallbackNote,
} from '@/utils/helpers';
import { currencySymbol, formatSignedNumber } from '@/utils/scenarios';
import InstrumentSearch from '@/components/InstrumentSearch';

interface TradeSectionProps {
  trades: Trade[];
  result: CalculationResult | null;
  isStale: boolean;
  onSelectInstrument: (inst: Instrument | null) => void;
  onAddTrade: (isin: string, quantity: number) => Promise<void>;
  onRemoveTrade: (id: string) => Promise<void>;
  onUpdateTrade: (id: string, quantity: number) => Promise<void>;
  onClearPortfolio: () => Promise<void>;
  canClearPortfolio: boolean;
  mutating: boolean;
  mutError: string | null;
}

export default function TradeSection({
  trades,
  result,
  isStale,
  onSelectInstrument,
  onAddTrade,
  onRemoveTrade,
  onUpdateTrade,
  onClearPortfolio,
  canClearPortfolio,
  mutating,
  mutError,
}: TradeSectionProps) {
  const [isin, setIsin] = useState('');
  const [quantity, setQuantity] = useState('');

  const [instrumentChoice, setInstrumentChoice] = useState<InstrumentSearchItem | null>(null);
  const [loadingInstrument, setLoadingInstrument] = useState(false);

  const [isinError, setIsinError] = useState<string | null>(null);
  const [quantityError, setQuantityError] = useState<string | null>(null);

  const [editingTradeId, setEditingTradeId] = useState<string | null>(null);
  const [editQuantityValue, setEditQuantityValue] = useState<string>('');
  const [editError, setEditError] = useState<string | null>(null);

  const [mobileAddOpen, setMobileAddOpen] = useState(false);

  const lookupVersion = useRef(0);

  function changeInstrumentQuery(value: string) {
    lookupVersion.current += 1;
    setLoadingInstrument(false);
    setIsin(value);
    setIsinError(null);
    setInstrumentChoice(null);
    onSelectInstrument(null);
  }

  async function resolveInstrument(code: string) {
    const value = validateIsin(code);
    if (!value.valid) return;
    const version = ++lookupVersion.current;
    setIsin(value.normalized);
    setLoadingInstrument(true);
    try {
      const found = await fetchInstrument(value.normalized);
      if (version === lookupVersion.current && found) {
        onSelectInstrument(found);
      }
    } catch {
      // Reference card is optional
    } finally {
      if (version === lookupVersion.current) {
        setLoadingInstrument(false);
      }
    }
  }

  function selectInstrument(item: InstrumentSearchItem) {
    changeInstrumentQuery(item.isin);
    setInstrumentChoice(item);
    void resolveInstrument(item.isin);
  }

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (mutating) return;

    const isinRes = validateIsin(isin);
    if (!isinRes.valid) {
      const looksLikeIsin = /^[A-Z]{2}[A-Z0-9]{10}$/.test(isinRes.normalized);
      setIsinError(
        looksLikeIsin
          ? isinRes.error ?? 'Неверный ISIN'
          : 'Выберите облигацию из поиска или введите полный ISIN',
      );
      return;
    }

    const qtyRes = validateQuantity(quantity);
    if (!qtyRes.valid || qtyRes.value === undefined) {
      setQuantityError(qtyRes.error || 'Неверное количество бумаг');
      return;
    }

    setQuantityError(null);
    setIsinError(null);

    try {
      await onAddTrade(isinRes.normalized, qtyRes.value);
      setIsin('');
      setQuantity('');
      setInstrumentChoice(null);
      setQuantityError(null);
      setIsinError(null);
      setMobileAddOpen(false);
    } catch (err) {
      const apiErr = extractApiError(err);
      if (apiErr?.details && apiErr.details.length > 0) {
        for (const d of apiErr.details) {
          if (d.field?.includes('isin')) setIsinError(d.message);
          if (d.field?.includes('quantity')) setQuantityError(d.message);
        }
      }
    }
  }

  function startEditing(trade: Trade) {
    setEditingTradeId(trade.id);
    setEditQuantityValue(trade.quantity.toString());
    setEditError(null);
  }

  async function saveEditing(id: string) {
    if (mutating) return;
    const qRes = validateQuantity(editQuantityValue);
    if (!qRes.valid || qRes.value === undefined) {
      setEditError(qRes.error || 'Неверное количество бумаг');
      return;
    }

    try {
      await onUpdateTrade(id, qRes.value);
      setEditingTradeId(null);
      setEditQuantityValue('');
      setEditError(null);
    } catch (err) {
      const apiErr = extractApiError(err);
      const msg = apiErr?.details?.[0]?.message || getErrorMessage(err);
      setEditError(msg);
    }
  }

  function cancelEditing() {
    setEditingTradeId(null);
    setEditQuantityValue('');
    setEditError(null);
  }

  function fillSampleAndAdd() {
    changeInstrumentQuery('RU000A1038V6');
    setQuantity('100');
    void resolveInstrument('RU000A1038V6');
    if (window.innerWidth < 768) {
      setMobileAddOpen(true);
    }
  }

  async function handleClearPortfolio() {
    lookupVersion.current += 1;
    setLoadingInstrument(false);
    try {
      await onClearPortfolio();
      cancelEditing();
    } catch {
      // Ошибка очистки выводится через mutError
    }
  }

  // Max |DV01| for contribution bars
  const maxAbsDv01 = Math.max(
    ...(result?.results.map((r) => (r.metricValue ? Math.abs(Number(r.metricValue)) : 0)) ?? [0]),
    0.0001,
  );

  const successRows = result
    ? result.results.filter((r) => r.status === 'success' && r.currentFairValue)
    : [];
  const cfvTotal = successRows.reduce((sum, r) => sum + Number(r.currentFairValue), 0);
  const totalDv01 = result?.totalValue ? Number(result.totalValue) : null;

  function findRowForTrade(trade: Trade): CalculationRow | undefined {
    // У удалённых сделок tradeId в истории сбрасывается, а новый ID получает отдельный результат.
    return result?.results.find((r) => r.tradeId === trade.id && r.isin === trade.isin);
  }

  return (
    <>
      <section aria-label="Позиции портфеля" className="rm-card">
        {/* Card header with inline add form on desktop */}
        <div className="flex flex-col gap-3 border-b border-[#141d31] px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 className="text-[15px] font-semibold text-slate-100">Позиции</h2>
            <span className="text-[12px] text-slate-400">
              {trades.length}{' '}
              {trades.length === 1 ? 'бумага' : trades.length >= 2 && trades.length <= 4 ? 'бумаги' : 'бумаг'}
              {' · '}минус означает короткую позицию
            </span>
            {canClearPortfolio && (
              <button
                type="button"
                disabled={mutating}
                onClick={() => void handleClearPortfolio()}
                className="rounded-lg border border-[#1f2c44] px-2.5 py-1 text-[11.5px] text-slate-400 transition-colors hover:border-red-500/40 hover:text-red-300 cursor-pointer disabled:opacity-40"
              >
                Очистить портфель
              </button>
            )}
          </div>

          {/* Desktop inline add form */}
          <form
            id="trade-form"
            onSubmit={handleAddSubmit}
            className="hidden md:flex items-center gap-2"
          >
            <div className="w-64">
              <InstrumentSearch
                compact
                value={isin}
                selected={instrumentChoice}
                error={isinError}
                disabled={mutating}
                loadingInstrument={loadingInstrument}
                onChange={changeInstrumentQuery}
                onBlur={(value) => {
                  if (!instrumentChoice) void resolveInstrument(value);
                }}
                onSelect={selectInstrument}
              />
            </div>

            <div className="w-28">
              <input
                id="quantity-input"
                aria-label="Количество бумаг"
                disabled={mutating}
                type="number"
                step={1}
                value={quantity}
                onChange={(e) => {
                  setQuantity(e.target.value);
                  if (quantityError) setQuantityError(null);
                }}
                placeholder="Количество"
                className={`rm-input h-9 w-full px-3 text-[12.5px] tabular-nums ${
                  quantityError ? 'border-red-500/80 focus:border-red-500' : ''
                }`}
              />
            </div>

            <button
              id="add-trade-btn"
              type="submit"
              disabled={mutating}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] border border-[#24324d] bg-[#11192c] px-3.5 text-[12.5px] font-medium text-slate-100 hover:bg-[#18233d] hover:border-[#33476d] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span>+</span>
              <span>{mutating ? 'Сохранение…' : 'Добавить'}</span>
            </button>
          </form>
        </div>

        {/* Inline validation / mutation errors */}
        {(isinError || quantityError || mutError || editError) && (
          <div className="border-b border-[#141d31] bg-red-950/20 px-5 py-2.5 text-[12px] text-red-400 space-y-1">
            {isinError && <p id="isin-error">{isinError}</p>}
            {quantityError && <p id="quantity-error">{quantityError}</p>}
            {mutError && <p>{mutError}</p>}
            {editError && <p>{editError}</p>}
          </div>
        )}

        {/* Empty state */}
        {trades.length === 0 ? (
          <div id="empty-trades" className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#1d2b47] bg-[#0e1628] text-blue-400">
              <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M3 3v18h18" />
                <path d="M7 16c2.5-4.5 6-7 12-9" />
                <path d="M7 13c2.5-4.5 6-7 12-9" strokeDasharray="2.5 2.5" opacity="0.45" />
              </svg>
            </div>
            <h3 className="text-[16px] font-semibold text-slate-100">Добавьте первую облигацию</h3>
            <p className="mt-1.5 max-w-md text-[12.5px] leading-relaxed text-slate-400">
              Введите ISIN и количество. Модуль покажет, как стоимость портфеля меняется при сдвиге ставок на 1 базисный пункт.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (window.innerWidth < 768) {
                    setMobileAddOpen(true);
                  } else {
                    document.getElementById('isin-input')?.focus();
                  }
                }}
                className="rounded-xl bg-[#2f6bff] px-5 py-2.5 text-[13px] font-semibold text-white hover:bg-[#477eff] transition-colors cursor-pointer"
              >
                + Добавить позицию
              </button>
              <button
                id="fill-sample-btn"
                type="button"
                onClick={fillSampleAndAdd}
                className="text-[12.5px] text-blue-400 hover:text-blue-300 transition-colors cursor-pointer"
              >
                или взять пример: ОФЗ 26238
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div id="trade-list" className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[820px] text-[13px]">
                <thead>
                  <tr className="border-b border-[#141d31] text-[11.5px] font-medium text-slate-400">
                    <th className="px-5 py-3 text-left font-medium">Бумага</th>
                    <th className="px-3 py-3 text-right font-medium">Кол-во</th>
                    <th className="px-3 py-3 text-right font-medium">Цена, %</th>
                    <th className="px-3 py-3 text-right font-medium">НКД</th>
                    <th className="px-3 py-3 text-right font-medium">Курс ЦБ</th>
                    <th className="px-3 py-3 text-right font-medium">CFV, ₽</th>
                    <th className="px-4 py-3 text-center font-medium w-36">Вклад в DV01</th>
                    <th className="px-3 py-3 text-right font-medium">DV01, ₽</th>
                    <th className="px-3 py-3 text-left font-medium">Данные</th>
                    <th className="px-4 py-3 text-right font-medium w-20">
                      <span className="sr-only">Действия</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#121a2a]">
                  {trades.map((trade) => {
                    const row = findRowForTrade(trade);
                    const isEditing = editingTradeId === trade.id;
                    const qtyChanged = Boolean(row && row.quantity !== trade.quantity);
                    const isNewPosition = Boolean(result && !row);
                    const isFailed = row?.status === 'failed';
                    const fbNote = row ? fallbackNote(row) : null;

                    const currency = row?.currency ?? trade.instrument?.currency ?? 'RUB';
                    const pricePct = row?.pricePctUsed ?? trade.instrument?.pricePct;
                    const aci = row?.accruedInterestUsed ?? trade.instrument?.accruedInterest;
                    const fxRate = row?.fxRateUsed;
                    const cfv = row?.currentFairValue ? Number(row.currentFairValue) : null;
                    const dv01 = row?.metricValue ? Number(row.metricValue) : null;
                    const dv01SharePct =
                      dv01 !== null ? Math.min(100, Math.round((Math.abs(dv01) / maxAbsDv01) * 100)) : 0;

                    const displayName = trade.instrument?.name || trade.isin;
                    const errInfo = isFailed && row ? rowErrorText(row.errorCode, row.missingMarketFields) : null;

                    return (
                      <tr
                        key={trade.id}
                        onClick={() => {
                          if (trade.instrument) onSelectInstrument(trade.instrument);
                        }}
                        className="group transition-colors hover:bg-[#0f1627]/80"
                      >
                        {/* Бумага */}
                        <td className="px-5 py-3.5 align-top">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-100">{displayName}</span>
                            {currency && (
                              <span className="rounded bg-[#162033] px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                                {currency}
                              </span>
                            )}
                          </div>
                          {trade.instrument?.name && (
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                              {trade.isin}
                            </div>
                          )}

                          {/* Notes / warnings / errors */}
                          {qtyChanged && (
                            <p className="mt-1 text-[11px] text-amber-400">
                              • количество изменено, нужен пересчёт
                            </p>
                          )}
                          {isNewPosition && (
                            <p className="mt-1 text-[11px] text-amber-400">
                              • добавлена после расчёта, нужен пересчёт
                            </p>
                          )}
                          {fbNote && (
                            <p data-testid="fallback-note" className="mt-1 text-[11px] text-amber-400">
                              • {fbNote.toLowerCase()}
                            </p>
                          )}
                          {errInfo && (
                            <p className="mt-1 max-w-xs text-[11px] leading-snug text-red-400">
                              {errInfo.label.toLowerCase()}: {errInfo.hint}
                            </p>
                          )}
                        </td>

                        {/* Кол-во */}
                        <td className="px-3 py-3.5 text-right align-top tabular-nums">
                          {isEditing ? (
                            <div className="inline-block" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="number"
                                step={1}
                                value={editQuantityValue}
                                disabled={mutating}
                                onChange={(e) => setEditQuantityValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') saveEditing(trade.id);
                                  if (e.key === 'Escape') cancelEditing();
                                }}
                                autoFocus
                                className="rm-input w-20 px-2 py-1 text-right text-[13px] font-medium"
                              />
                            </div>
                          ) : (
                            <div>
                              <span
                                className={`font-medium ${
                                  qtyChanged
                                    ? 'text-amber-400'
                                    : trade.quantity < 0
                                      ? 'text-red-400'
                                      : 'text-slate-100'
                                }`}
                              >
                                {trade.quantity < 0
                                  ? `−${Math.abs(trade.quantity).toLocaleString('ru-RU')}`
                                  : trade.quantity.toLocaleString('ru-RU')}
                              </span>
                              {qtyChanged && row && (
                                <span className="block text-[11px] text-slate-500">
                                  было {row.quantity.toLocaleString('ru-RU')}
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Цена, % */}
                        <td className="px-3 py-3.5 text-right align-top tabular-nums text-slate-200">
                          {pricePct
                            ? Number(pricePct).toLocaleString('ru-RU', { maximumFractionDigits: 4 })
                            : <span className="text-slate-600">—</span>}
                        </td>

                        {/* НКД */}
                        <td className="px-3 py-3.5 text-right align-top tabular-nums text-slate-200">
                          {aci ? (
                            `${Number(aci).toLocaleString('ru-RU', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })} ${currencySymbol(currency)}`
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>

                        {/* Курс ЦБ */}
                        <td className="px-3 py-3.5 text-right align-top tabular-nums text-slate-200">
                          {fxRate ? (
                            Number(fxRate).toLocaleString('ru-RU', { maximumFractionDigits: 4 })
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>

                        {/* CFV, ₽ */}
                        <td className="px-3 py-3.5 text-right align-top tabular-nums text-slate-100">
                          {cfv !== null ? (
                            <span className={isStale && qtyChanged ? 'text-slate-400' : ''}>
                              {cfv < 0
                                ? `−${Math.abs(cfv).toLocaleString('ru-RU', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}`
                                : cfv.toLocaleString('ru-RU', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}
                            </span>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>

                        {/* Вклад в DV01 */}
                        <td className="px-4 py-3.5 align-top">
                          {dv01 !== null ? (
                            <div className="mt-1.5 flex items-center justify-center">
                              <div className="relative h-2 w-28 overflow-hidden rounded-full bg-[#131b2c]">
                                <div className="absolute left-1/2 top-0 bottom-0 w-px bg-[#263450]" />
                                {dv01 >= 0 ? (
                                  <div
                                    style={{ width: `${dv01SharePct / 2}%` }}
                                    className={`absolute left-1/2 top-0 bottom-0 rounded-r-full ${
                                      isStale ? 'bg-emerald-500/45' : 'bg-emerald-400'
                                    }`}
                                  />
                                ) : (
                                  <div
                                    style={{ width: `${dv01SharePct / 2}%` }}
                                    className={`absolute right-1/2 top-0 bottom-0 rounded-l-full ${
                                      isStale ? 'bg-red-500/45' : 'bg-red-400'
                                    }`}
                                  />
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="text-center text-slate-600">—</div>
                          )}
                        </td>

                        {/* DV01, ₽ */}
                        <td className="px-3 py-3.5 text-right align-top tabular-nums">
                          {isFailed ? (
                            <span className="inline-flex items-center rounded-md border border-red-500/25 bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-300">
                              ошибка
                            </span>
                          ) : dv01 !== null ? (
                            <span
                              className={`font-semibold ${
                                isStale
                                  ? dv01 < 0
                                    ? 'text-red-400/65'
                                    : 'text-emerald-400/65'
                                  : dv01 < 0
                                    ? 'text-red-400'
                                    : 'text-emerald-400'
                              }`}
                            >
                              {formatSignedNumber(dv01, 4)}
                            </span>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>

                        {/* Данные */}
                        <td className="px-3 py-3.5 text-left align-top text-[11.5px] leading-snug">
                          {row?.provider ? (
                            <div className="space-y-0.5">
                              <span
                                className={
                                  row.marketDataFallback
                                    ? 'text-amber-400'
                                    : row.provider === 'test'
                                      ? 'text-amber-400/90'
                                      : 'text-slate-400'
                                }
                              >
                                {row.provider === 'moex'
                                  ? 'Мосбиржа'
                                  : row.provider === 'test'
                                    ? 'Демо'
                                    : row.provider}{' '}
                                {row.dataAsOf ? formatCalendarDate(row.dataAsOf).slice(0, 5) : ''}
                              </span>
                              {row.fxSource && (
                                <span
                                  className={`block ${
                                    row.fxRateFallback ? 'text-amber-400' : 'text-slate-400'
                                  }`}
                                >
                                  {row.fxSource === 'cbr' ? 'ЦБ' : row.fxSource}{' '}
                                  {row.fxRateDate ? formatCalendarDate(row.fxRateDate).slice(0, 5) : ''}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>

                        {/* Actions */}
                        <td
                          className="px-4 py-3.5 text-right align-top"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1 opacity-70 group-hover:opacity-100 transition-opacity">
                            {isEditing ? (
                              <>
                                <button
                                  id={`save-trade-${trade.id}`}
                                  type="button"
                                  onClick={() => saveEditing(trade.id)}
                                  disabled={mutating}
                                  className="rounded p-1 text-emerald-400 hover:bg-emerald-500/15 cursor-pointer"
                                  title="Сохранить"
                                >
                                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                    <polyline points="20 6 9 17 4 12" />
                                  </svg>
                                </button>
                                <button
                                  id={`cancel-trade-${trade.id}`}
                                  type="button"
                                  onClick={cancelEditing}
                                  className="rounded p-1 text-slate-400 hover:bg-slate-700/40 cursor-pointer"
                                  title="Отмена"
                                >
                                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                    <line x1="18" y1="6" x2="6" y2="18" />
                                    <line x1="6" y1="6" x2="18" y2="18" />
                                  </svg>
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  id={`edit-trade-${trade.id}`}
                                  type="button"
                                  onClick={() => startEditing(trade)}
                                  disabled={mutating}
                                  className="rounded p-1 text-slate-400 hover:bg-[#19243b] hover:text-blue-400 cursor-pointer disabled:opacity-40"
                                  title="Редактировать"
                                >
                                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                                  </svg>
                                </button>
                                <button
                                  id={`remove-trade-${trade.id}`}
                                  type="button"
                                  onClick={() => onRemoveTrade(trade.id)}
                                  disabled={mutating}
                                  className="rounded p-1 text-slate-400 hover:bg-red-500/15 hover:text-red-400 cursor-pointer disabled:opacity-40"
                                  title="Удалить сделку"
                                >
                                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <polyline points="3 6 5 6 21 6" />
                                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                                  </svg>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>

                {/* Totals Row */}
                <tfoot>
                  <tr className="border-t border-[#182338] bg-[#090e1a]">
                    <td colSpan={5} className="px-5 py-3.5 font-semibold text-slate-200">
                      Итого
                    </td>
                    <td className="px-3 py-3.5 text-right font-semibold tabular-nums text-slate-100">
                      {result?.status === 'success' && successRows.length > 0
                        ? formatSignedNumber(cfvTotal, 2).replace(/^\+/, '')
                        : '—'}
                    </td>
                    <td />
                    <td className="px-3 py-3.5 text-right font-semibold tabular-nums">
                      {result?.status === 'success' && totalDv01 !== null ? (
                        <span className={totalDv01 < 0 ? 'text-red-400' : 'text-emerald-400'}>
                          {formatSignedNumber(totalDv01, 4)}
                        </span>
                      ) : result ? (
                        <span className="text-[12px] font-normal text-slate-400">итог не рассчитан</span>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-[#131c2e]">
              {trades.map((trade) => {
                const row = findRowForTrade(trade);
                const isEditing = editingTradeId === trade.id;
                const qtyChanged = Boolean(row && row.quantity !== trade.quantity);
                const isFailed = row?.status === 'failed';
                const fbNote = row ? fallbackNote(row) : null;
                const currency = row?.currency ?? trade.instrument?.currency ?? 'RUB';
                const pricePct = row?.pricePctUsed ?? trade.instrument?.pricePct;
                const dv01 = row?.metricValue ? Number(row.metricValue) : null;
                const dv01SharePct =
                  dv01 !== null ? Math.min(100, Math.round((Math.abs(dv01) / maxAbsDv01) * 100)) : 0;
                const displayName = trade.instrument?.name || trade.isin;
                const errInfo = isFailed && row ? rowErrorText(row.errorCode, row.missingMarketFields) : null;

                return (
                  <div key={trade.id} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-[14px] text-slate-100 truncate">
                            {displayName}
                          </span>
                          {currency && (
                            <span className="rounded bg-[#162033] px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                              {currency}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11.5px] text-slate-400 tabular-nums">
                          {trade.quantity > 0 ? `+${formatNumber(trade.quantity, 0)}` : formatNumber(trade.quantity, 0)} шт.
                          {pricePct ? ` · ${Number(pricePct).toLocaleString('ru-RU', { maximumFractionDigits: 3 })}%` : ''}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        {isFailed && errInfo ? (
                          <span className="inline-flex rounded-md border border-red-500/25 bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-300">
                            {errInfo.label.toLowerCase()}
                          </span>
                        ) : dv01 !== null ? (
                          <span
                            className={`text-[14px] font-semibold tabular-nums ${
                              dv01 < 0 ? 'text-red-400' : 'text-emerald-400'
                            }`}
                          >
                            {formatSignedNumber(dv01, 2)} {currencySymbol(result?.currency)}
                          </span>
                        ) : (
                          <span className="text-[12px] text-slate-400 tabular-nums">
                            {formatNumber(trade.quantity, 0)} шт.
                          </span>
                        )}
                        {row?.provider && (
                          <span className="block text-[10.5px] text-slate-500 mt-0.5">
                            {row.provider === 'moex' ? 'Мосбиржа' : row.provider}{' '}
                            {row.dataAsOf ? formatCalendarDate(row.dataAsOf).slice(0, 5) : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    {dv01 !== null && (
                      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[#131b2c]">
                        <div className="absolute left-1/2 top-0 bottom-0 w-px bg-[#263450]" />
                        {dv01 >= 0 ? (
                          <div
                            style={{ width: `${dv01SharePct / 2}%` }}
                            className="absolute left-1/2 top-0 bottom-0 rounded-r-full bg-emerald-400"
                          />
                        ) : (
                          <div
                            style={{ width: `${dv01SharePct / 2}%` }}
                            className="absolute right-1/2 top-0 bottom-0 rounded-l-full bg-red-400"
                          />
                        )}
                      </div>
                    )}

                    {qtyChanged && (
                      <p className="text-[11px] text-amber-400">• количество изменено, нужен пересчёт</p>
                    )}
                    {fbNote && <p className="text-[11px] text-amber-400">• {fbNote.toLowerCase()}</p>}
                    {errInfo && <p className="text-[11px] text-red-400">{errInfo.hint}</p>}

                    {/* Mobile edit/delete controls */}
                    <div className="flex items-center justify-end gap-3 pt-1 text-[11.5px]">
                      {isEditing ? (
                        <div className="flex items-center gap-2 w-full">
                          <input
                            type="number"
                            step={1}
                            value={editQuantityValue}
                            onChange={(e) => setEditQuantityValue(e.target.value)}
                            className="rm-input h-8 flex-1 px-2.5 text-[12.5px] tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={() => saveEditing(trade.id)}
                            className="rounded-lg bg-blue-600 px-3 py-1.5 text-white font-medium"
                          >
                            Сохранить
                          </button>
                          <button
                            type="button"
                            onClick={cancelEditing}
                            className="rounded-lg border border-[#24324d] px-2.5 py-1.5 text-slate-300"
                          >
                            Отмена
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => startEditing(trade)}
                            className="text-slate-400 hover:text-blue-400"
                          >
                            Изменить кол-во
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveTrade(trade.id)}
                            className="text-slate-400 hover:text-red-400"
                          >
                            Удалить
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Mobile Floating Action Button (+) */}
      <button
        type="button"
        aria-label="Добавить позицию"
        onClick={() => setMobileAddOpen(true)}
        className="md:hidden fixed bottom-5 right-5 z-30 flex h-13 w-13 items-center justify-center rounded-2xl bg-[#2f6bff] text-white shadow-xl shadow-blue-950/60 hover:bg-[#477eff] active:scale-95 transition-all cursor-pointer"
      >
        <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      </button>

      {/* Mobile Add Position Sheet */}
      {mobileAddOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 flex items-end bg-black/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Добавить позицию"
        >
          <div className="w-full rounded-t-2xl border-t border-[#1e2a42] bg-[#0b101d] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-white">Добавить облигацию</h3>
              <button
                type="button"
                onClick={() => setMobileAddOpen(false)}
                className="text-slate-400 hover:text-white text-sm"
              >
                Закрыть
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="space-y-3">
              <InstrumentSearch
                value={isin}
                selected={instrumentChoice}
                error={isinError}
                disabled={mutating}
                loadingInstrument={loadingInstrument}
                onChange={changeInstrumentQuery}
                onBlur={(value) => {
                  if (!instrumentChoice) void resolveInstrument(value);
                }}
                onSelect={selectInstrument}
              />

              <div>
                <label htmlFor="mobile-qty" className="mb-1.5 block text-[12px] text-slate-400">
                  Количество бумаг (отрицательное = шорт)
                </label>
                <input
                  id="mobile-qty"
                  type="number"
                  step={1}
                  value={quantity}
                  onChange={(e) => {
                    setQuantity(e.target.value);
                    if (quantityError) setQuantityError(null);
                  }}
                  placeholder="100"
                  className="rm-input w-full px-3 py-2.5 text-[13px] tabular-nums"
                />
              </div>

              {(isinError || quantityError) && (
                <p className="text-[12px] text-red-400">{isinError || quantityError}</p>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="submit"
                  disabled={mutating}
                  className="flex-1 rounded-xl bg-[#2f6bff] py-2.5 text-[13px] font-semibold text-white hover:bg-[#477eff]"
                >
                  {mutating ? 'Сохранение…' : '+ Добавить'}
                </button>
                <button
                  type="button"
                  onClick={fillSampleAndAdd}
                  className="rounded-xl border border-[#24324d] px-3.5 py-2.5 text-[12px] text-slate-300"
                >
                  Пример ОФЗ
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
