import { useEffect, useRef, useState } from 'react';
import { compareCalculationSources, getCalculation, getErrorMessage, listCalculations } from '@/api/client';
import type { CalculationResult, CalculationSourceComparison, CalculationSummary, Trade } from '@/types/api';
import {
  formatCalendarDate,
  formatCalculationTime,
  formatNumber,
  rowErrorText,
} from '@/utils/helpers';
import { formatSignedNumber } from '@/utils/scenarios';

interface CalculationHistoryProps {
  workspaceId: string;
  currentTrades: Trade[];
  latestCalculationId?: string | null;
  isStale: boolean;
  onRestorePortfolio: (calc: CalculationResult) => Promise<void>;
  onTotalChange?: (total: number) => void;
  busy?: boolean;
}

interface HistoryPage {
  items: CalculationSummary[];
  total: number;
  nextOffset: number;
}

type ComparisonState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'loaded'; data: CalculationSourceComparison };

function formatMarketValue(value: string | null | undefined, digits: number, unit: string) {
  return value == null ? '—' : `${formatNumber(Number(value), digits)} ${unit}`;
}

function SourceComparison({ data }: { data: CalculationSourceComparison }) {
  return (
    <section
      aria-label="Сравнение с текущими данными"
      className="space-y-2.5 rounded-xl border border-[#1a253a] bg-[#080d18] px-3.5 py-3 text-[12px]"
    >
      <div>
        <h4 className="font-semibold text-slate-100">
          Сравнение на {formatCalendarDate(data.comparedAsOf)}
        </h4>
        <p className="mt-1 text-slate-300">
          DV01 портфеля: {formatMarketValue(data.savedTotal, 4, '₽')}
          {' → '}{formatMarketValue(data.currentTotal, 4, '₽')}
        </p>
        {data.currentTotal === null && (
          <p className="mt-1 text-slate-400">Для нового итога недостаточно данных.</p>
        )}
      </div>
      <ul className="divide-y divide-[#162033]">
        {data.rows.map((row) => {
          const issue = row.currentDv01Error
            ?? (row.currentOrigin !== 'db' ? row.currentError : null)
            ?? (row.currentFxOrigin !== 'db' ? row.currentFxError : null);
          return (
            <li key={row.isin} className="flex flex-wrap gap-x-3 gap-y-1 py-2 text-slate-300">
              <span className="font-semibold text-slate-100">{row.isin}</span>
              <span>
                Цена {formatMarketValue(row.saved?.pricePct, 4, '%')}
                {' → '}{formatMarketValue(row.current?.pricePct, 4, '%')}
                {row.current?.dataAsOf && <> · {formatCalendarDate(row.current.dataAsOf)}</>}
              </span>
              {(row.savedFx || row.currentFx || row.currentFxError) && (
                <span>
                  Курс {formatMarketValue(row.savedFx?.rateToRub, 6, '₽')}
                  {' → '}{formatMarketValue(row.currentFx?.rateToRub, 6, '₽')}
                  {row.currentFx?.rateDate && <> · {formatCalendarDate(row.currentFx.rateDate)}</>}
                </span>
              )}
              {issue && <span className="w-full text-amber-300">{rowErrorText(issue).hint}</span>}
              {row.currentOrigin === 'db' && (
                <span className="w-full text-slate-400">Использована сохранённая котировка.</span>
              )}
              {row.currentFxOrigin === 'db' && (
                <span className="w-full text-slate-400">Использован сохранённый курс.</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const STATUS_BADGE: Record<
  CalculationSummary['status'],
  { label: string; className: string }
> = {
  success: {
    label: 'полный',
    className: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
  },
  partial: {
    label: 'частичный',
    className: 'border-amber-500/30 bg-amber-500/15 text-amber-300',
  },
  failed: {
    label: 'ошибка',
    className: 'border-red-500/30 bg-red-500/15 text-red-300',
  },
};

const QUOTE_SOURCE_LABELS: Record<string, string> = {
  moex: 'Мосбиржа',
  test: 'Демо-данные',
};

export default function CalculationHistory({
  workspaceId,
  currentTrades,
  latestCalculationId,
  isStale,
  onRestorePortfolio,
  onTotalChange,
  busy = false,
}: CalculationHistoryProps) {
  const [page, setPage] = useState<HistoryPage>({ items: [], total: 0, nextOffset: 0 });
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(latestCalculationId ?? null);
  const [selectedDetail, setSelectedDetail] = useState<CalculationResult | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Mobile: show list or detail
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  // Confirm restore modal
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [comparison, setComparison] = useState<ComparisonState | null>(null);
  const comparisonRequest = useRef<AbortController | null>(null);

  useEffect(() => () => comparisonRequest.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    listCalculations(workspaceId, offset, signal)
      .then(({ items, total }) => {
        if (signal.aborted) return;
        onTotalChange?.(total);
        setPage((previous) => {
          const knownIds = new Set(previous.items.map((item) => item.id));
          const merged =
            offset === 0
              ? items
              : [...previous.items, ...items.filter((item) => !knownIds.has(item.id))];
          return {
            items: merged,
            total,
            nextOffset: items.length ? offset + items.length : total,
          };
        });
        if (items.length > 0) {
          setSelectedId((prev) => prev ?? items[0].id);
        }
      })
      .catch((cause) => {
        if (!signal.aborted) setError(getErrorMessage(cause));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, offset, latestCalculationId]);

  useEffect(() => {
    if (!selectedId) {
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);

    getCalculation(selectedId)
      .then((res) => {
        if (!cancelled) setSelectedDetail(res);
      })
      .catch((cause) => {
        if (!cancelled) setDetailError(getErrorMessage(cause));
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  async function handleConfirmRestore() {
    if (!selectedDetail || selectedDetail.id !== selectedId || busy || restoring) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      await onRestorePortfolio(selectedDetail);
      setConfirmOpen(false);
    } catch (cause) {
      setRestoreError(getErrorMessage(cause));
    } finally {
      setRestoring(false);
    }
  }

  async function handleCompare() {
    if (!selectedDetail || selectedDetail.id !== selectedId) return;
    comparisonRequest.current?.abort();
    const controller = new AbortController();
    comparisonRequest.current = controller;
    setComparison({ status: 'loading' });
    try {
      const data = await compareCalculationSources(selectedDetail.id, controller.signal);
      if (!controller.signal.aborted) setComparison({ status: 'loaded', data });
    } catch (cause) {
      if (!controller.signal.aborted) {
        setComparison({ status: 'error', message: getErrorMessage(cause) });
      }
    }
  }

  function selectCalculation(id: string) {
    if (id !== selectedId) {
      comparisonRequest.current?.abort();
      setComparison(null);
    }
    setSelectedId(id);
    setMobileShowDetail(true);
  }

  // Build diff rows for confirmation modal ("Сейчас" -> "Станет")
  const diffRows = (() => {
    if (!selectedDetail) return [];
    const targetMap = new Map<string, number>();
    for (const r of selectedDetail.results) {
      targetMap.set(r.isin, (targetMap.get(r.isin) ?? 0) + r.quantity);
    }
    const currentMap = new Map<string, number>();
    for (const t of currentTrades) {
      currentMap.set(t.isin, (currentMap.get(t.isin) ?? 0) + t.quantity);
    }
    const allIsins = Array.from(new Set([...currentMap.keys(), ...targetMap.keys()]));
    return allIsins.map((isin) => ({
      isin,
      currentQty: currentMap.get(isin) ?? null,
      targetQty: targetMap.get(isin) ?? null,
    }));
  })();

  const selectedTime = selectedDetail
    ? formatCalculationTime(selectedDetail.completedAt ?? selectedDetail.createdAt).slice(0, 5)
    : '';

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
      {/* Left Card: History Table */}
      <section
        aria-label="История расчётов"
        className={`rm-card lg:col-span-6 overflow-hidden ${
          mobileShowDetail ? 'hidden lg:block' : 'block'
        }`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#141d31] px-5 py-4">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 className="text-[15px] font-semibold text-slate-100">История расчётов</h2>
            <span className="text-[12px] text-slate-400">
              {page.total}{' '}
              {page.total === 1 ? 'расчёт' : page.total >= 2 && page.total <= 4 ? 'расчёта' : 'расчётов'}
              {' · '}сохранённые расчёты не меняются
            </span>
          </div>
        </div>

        {loading && page.items.length === 0 ? (
          <div className="p-8 text-center text-[13px] text-slate-400">Загружаем историю…</div>
        ) : error ? (
          <div className="p-6 text-center space-y-3">
            <p className="text-[13px] text-red-400">Не удалось загрузить историю. {error}</p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setError(null);
                setOffset(0);
              }}
              className="rounded-lg border border-[#24324d] px-3 py-1.5 text-[12px] text-slate-200 hover:bg-[#141e33]"
            >
              Повторить
            </button>
          </div>
        ) : page.items.length === 0 ? (
          <div className="p-10 text-center text-[13px] text-slate-400">
            Сохранённых расчётов пока нет.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-[#141d31] text-[11.5px] font-medium text-slate-400">
                    <th className="px-5 py-3 text-left font-medium">Время</th>
                    <th className="px-3 py-3 text-right font-medium">Версия</th>
                    <th className="px-3 py-3 text-center font-medium">Статус</th>
                    <th className="px-3 py-3 text-right font-medium">Бумаг</th>
                    <th className="px-3 py-3 text-right font-medium">Ошибок</th>
                    <th className="px-5 py-3 text-right font-medium">DV01, ₽</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#121a2a]">
                  {page.items.map((item) => {
                    const isSelected = item.id === selectedId;
                    const isActual = !isStale && item.id === latestCalculationId;
                    const time = formatCalculationTime(item.completedAt ?? item.createdAt).slice(0, 5);
                    const badge = STATUS_BADGE[item.status];
                    const totalVal =
                      item.status === 'success' && item.totalValue !== null
                        ? Number(item.totalValue)
                        : null;

                    return (
                      <tr
                        key={item.id}
                        onClick={() => selectCalculation(item.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#131d33]' : 'hover:bg-[#0f1627]'
                        }`}
                      >
                        <td className="px-5 py-3.5 tabular-nums">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-100">{time}</span>
                            {isActual && (
                              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/15 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-300">
                                актуален
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3.5 text-right tabular-nums text-slate-300">
                          {item.workspaceRevision}
                        </td>
                        <td className="px-3 py-3.5 text-center">
                          <span
                            className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="px-3 py-3.5 text-right tabular-nums text-slate-200">
                          {item.positions}
                        </td>
                        <td
                          className={`px-3 py-3.5 text-right tabular-nums ${
                            item.failedPositions > 0 ? 'text-red-400 font-semibold' : 'text-slate-400'
                          }`}
                        >
                          {item.failedPositions}
                        </td>
                        <td className="px-5 py-3.5 text-right tabular-nums font-semibold">
                          {totalVal !== null ? (
                            <span className={totalVal < 0 ? 'text-red-400' : 'text-emerald-400'}>
                              {formatSignedNumber(totalVal, 2)}
                            </span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#141d31] px-5 py-3 text-[11.5px] text-slate-500">
              <span>«Актуален»: набор не меняли после этого расчёта</span>
              {page.nextOffset < page.total && (
                <button
                  type="button"
                  onClick={() => setOffset(page.nextOffset)}
                  className="text-blue-400 hover:text-blue-300 font-medium cursor-pointer"
                >
                  Показать ещё
                </button>
              )}
            </div>
          </>
        )}
      </section>

      {/* Right Card: Selected Calculation Detail */}
      <section
        aria-label="Детали сохранённого расчёта"
        className={`rm-card lg:col-span-6 p-5 sm:p-6 ${
          mobileShowDetail ? 'block' : 'hidden lg:block'
        }`}
      >
        {mobileShowDetail && (
          <button
            type="button"
            onClick={() => setMobileShowDetail(false)}
            className="lg:hidden mb-3 inline-flex items-center gap-1 text-[13px] font-medium text-blue-400 cursor-pointer"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="m15 18-6-6 6-6" />
            </svg>
            <span>История</span>
          </button>
        )}

        {detailLoading ? (
          <div className="py-12 text-center text-[13px] text-slate-400">Загрузка расчёта…</div>
        ) : detailError ? (
          <div className="py-10 text-center text-[13px] text-red-400">{detailError}</div>
        ) : selectedDetail ? (
          <div className="space-y-4">
            {/* Title + status */}
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h3 className="text-[16px] font-semibold text-slate-100 tabular-nums">
                  Расчёт {selectedTime} · версия {selectedDetail.workspaceRevision}
                </h3>
                <span
                  className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                    STATUS_BADGE[selectedDetail.status].className
                  }`}
                >
                  {STATUS_BADGE[selectedDetail.status].label}
                </span>
              </div>
              <p className="mt-1 text-[12px] text-slate-400">
                Дата оценки {formatCalendarDate(selectedDetail.valuationDate)} · методика{' '}
                {selectedDetail.methodologyVersion}
              </p>
            </div>

            {/* Read-only notice */}
            <div className="flex items-start gap-2.5 rounded-xl border border-[#1a253a] bg-[#080d18] px-3.5 py-2.5 text-[12px] text-slate-400">
              <svg
                className="h-4 w-4 shrink-0 text-slate-500 mt-0.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="16" x2="12" y2="12" />
                <line x1="12" y1="8" x2="12.01" y2="8" />
              </svg>
              <span>
                Сохранённый расчёт только для чтения. Чтобы изменить состав, возьмите его за основу
              </span>
            </div>

            {/* Rows table */}
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-[#141d31] text-[11.5px] font-medium text-slate-400">
                    <th className="py-2.5 text-left font-medium">Бумага</th>
                    <th className="px-3 py-2.5 text-right font-medium">Кол-во</th>
                    <th className="px-3 py-2.5 text-right font-medium">CFV, ₽</th>
                    <th className="py-2.5 text-right font-medium">DV01, ₽</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#121a2a]">
                  {selectedDetail.results.map((row, idx) => {
                    const isFailed = row.status === 'failed';
                    const err = isFailed ? rowErrorText(row.errorCode, row.missingMarketFields) : null;
                    const dv01 = row.metricValue ? Number(row.metricValue) : null;
                    const cfv = row.currentFairValue ? Number(row.currentFairValue) : null;
                    const quoteSource = row.provider && (QUOTE_SOURCE_LABELS[row.provider] ?? row.provider);

                    return (
                      <tr key={row.tradeId ?? idx}>
                        <td className="py-3 pr-3 align-top">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-slate-100">{row.isin}</span>
                            {row.currency && (
                              <span className="rounded bg-[#162033] px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                                {row.currency}
                              </span>
                            )}
                          </div>
                          {(row.pricePctUsed !== null || row.dataAsOf || quoteSource) && (
                            <span className="block text-[11px] text-slate-500 mt-0.5">
                              {row.pricePctUsed !== null && <>Цена {formatMarketValue(row.pricePctUsed, 4, '%')}</>}
                              {row.pricePctUsed !== null && (row.dataAsOf || quoteSource) ? ' · ' : ''}
                              {row.dataAsOf && (
                                <>
                                  {quoteSource ?? 'Торги'}{' '}
                                  <time dateTime={row.dataAsOf}>{formatCalendarDate(row.dataAsOf)}</time>
                                </>
                              )}
                              {quoteSource && !row.dataAsOf && quoteSource}
                              {row.marketDataFallback && ' · из сохранённых данных'}
                            </span>
                          )}
                          {row.fxRateUsed !== null && row.fxRateDate && (
                            <span className="block text-[11px] text-slate-500 mt-0.5">
                              {row.fxSource === 'cbr' ? 'Курс ЦБ' : 'Курс'}{' '}
                              {formatMarketValue(row.fxRateUsed, 6, '₽')}
                              {row.currency ? ` за 1 ${row.currency}` : ''}
                              {' · '}<time dateTime={row.fxRateDate}>{formatCalendarDate(row.fxRateDate)}</time>
                              {row.fxRateFallback && ' · из сохранённых данных'}
                            </span>
                          )}
                          {err && (
                            <span className="block text-[11px] text-red-400 mt-0.5">
                              {err.label.toLowerCase()}
                            </span>
                          )}
                        </td>
                        <td
                          className={`px-3 py-3 text-right align-top tabular-nums ${
                            row.quantity < 0 ? 'text-red-400' : 'text-slate-200'
                          }`}
                        >
                          {row.quantity < 0
                            ? `−${Math.abs(row.quantity).toLocaleString('ru-RU')}`
                            : row.quantity.toLocaleString('ru-RU')}
                        </td>
                        <td className="px-3 py-3 text-right align-top tabular-nums text-slate-200">
                          {cfv !== null
                            ? cfv < 0
                              ? `−${Math.abs(cfv).toLocaleString('ru-RU', {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}`
                              : cfv.toLocaleString('ru-RU', {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })
                            : '—'}
                        </td>
                        <td className="py-3 text-right align-top tabular-nums">
                          {isFailed && err ? (
                            <span className="inline-flex rounded-md border border-red-500/25 bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-300">
                              {err.label.toLowerCase()}
                            </span>
                          ) : dv01 !== null ? (
                            <span className={dv01 < 0 ? 'text-red-400' : 'text-emerald-400'}>
                              {formatSignedNumber(dv01, 4)}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-[#182338]">
                    <td colSpan={2} className="py-3 font-semibold text-slate-200">
                      Итого
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-200">
                      {selectedDetail.status === 'success'
                        ? (() => {
                            const sum = selectedDetail.results.reduce(
                              (s, r) => s + Number(r.currentFairValue ?? 0),
                              0,
                            );
                            const formatted = Math.abs(sum).toLocaleString('ru-RU', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            });
                            return sum < 0 ? `−${formatted}` : formatted;
                          })()
                        : '—'}
                    </td>
                    <td className="py-3 text-right tabular-nums">
                      {selectedDetail.totalValue !== null ? (
                        <span
                          className={`font-semibold ${
                            Number(selectedDetail.totalValue) < 0
                              ? 'text-red-400'
                              : 'text-emerald-400'
                          }`}
                        >
                          {formatSignedNumber(Number(selectedDetail.totalValue), 4)}
                        </span>
                      ) : (
                        <span className="text-[12px] text-slate-400">не рассчитан</span>
                      )}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Action buttons */}
            <div className="space-y-2.5 pt-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={busy || restoring}
                  onClick={() => {
                    setRestoreError(null);
                    setConfirmOpen(true);
                  }}
                  className="rounded-xl bg-[#2f6bff] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#477eff] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {currentTrades.length === 0 ? 'Взять этот расчёт' : 'Взять за основу'}
                </button>
                <button
                  type="button"
                  disabled={busy || restoring || comparison?.status === 'loading'}
                  onClick={() => void handleCompare()}
                  className="rounded-xl border border-[#24324d] bg-[#101727] px-4 py-2 text-[13px] font-medium text-slate-200 hover:bg-[#172238] transition-colors cursor-pointer disabled:opacity-50"
                >
                  Сравнить с данными сегодня
                </button>
              </div>
              <p className="text-[11.5px] text-slate-500">
                {currentTrades.length === 0
                  ? 'Портфель сейчас пуст, заменять нечего'
                  : 'Текущий портфель заменится составом этого расчёта, сам расчёт останется в истории'}
              </p>
              {comparison?.status === 'loading' && (
                <p role="status" className="text-[12px] text-slate-400">Сверяем данные источников…</p>
              )}
              {comparison?.status === 'error' && (
                <p role="alert" className="text-[12px] text-red-300">
                  Не удалось сравнить данные. {comparison.message}
                </p>
              )}
              {comparison?.status === 'loaded' && <SourceComparison data={comparison.data} />}
            </div>
          </div>
        ) : (
          <div className="py-12 text-center text-[13px] text-slate-500">
            Выберите расчёт из списка слева для просмотра деталей
          </div>
        )}
      </section>

      {/* Restore Confirmation Modal */}
      {confirmOpen && selectedDetail && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Подтверждение замены портфеля"
        >
          <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-[#1d2a44] bg-[#0b101d] p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="mx-auto h-1 w-10 rounded-full bg-[#24324d] sm:hidden" />

            <div>
              <h3 className="text-[16px] font-semibold text-white">
                Взять расчёт {selectedTime} за основу?
              </h3>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-400">
                {currentTrades.length === 0
                  ? 'Позиции этого расчёта будут добавлены в пустой портфель.'
                  : 'Текущий портфель заменится составом этого расчёта.'}
                {' '}Сам расчёт и вся история сохранятся.
              </p>
            </div>

            <div className="rounded-xl border border-[#162033] bg-[#080d18] overflow-hidden">
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="border-b border-[#141d31] text-[11px] text-slate-500">
                    <th className="px-3.5 py-2 text-left font-medium">Бумага</th>
                    <th className="px-3 py-2 text-right font-medium">Сейчас</th>
                    <th className="px-3.5 py-2 text-right font-medium">Станет</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#121a2a]">
                  {diffRows.map((d) => (
                    <tr key={d.isin}>
                      <td className="px-3.5 py-2 font-mono text-slate-200">{d.isin}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-400">
                        {d.currentQty !== null ? formatNumber(d.currentQty, 0) : '—'}
                      </td>
                      <td className="px-3.5 py-2 text-right tabular-nums font-medium">
                        {d.targetQty === null ? (
                          <span className="text-red-400">убрать</span>
                        ) : d.currentQty === null ? (
                          <span className="text-emerald-400">+{formatNumber(d.targetQty, 0)}</span>
                        ) : (
                          <span className="text-slate-100">{formatNumber(d.targetQty, 0)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-2">
              {restoreError && <p role="alert" className="text-[12px] text-red-300">{restoreError}</p>}
              <button
                type="button"
                disabled={busy || restoring}
                onClick={() => void handleConfirmRestore()}
                className="w-full rounded-xl bg-[#2f6bff] py-2.5 text-[13px] font-semibold text-white hover:bg-[#477eff] transition-colors cursor-pointer disabled:opacity-50"
              >
                {restoring ? 'Обновляем портфель…' : 'Заменить портфель'}
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={() => setConfirmOpen(false)}
                className="w-full rounded-xl border border-[#24324d] bg-[#0e1526] py-2.5 text-[13px] font-medium text-slate-300 hover:bg-[#141e35] transition-colors cursor-pointer"
              >
                Отмена
              </button>
              <p className="text-center text-[11px] text-slate-500 pt-1">
                После замены нажмите «Пересчитать», чтобы получить новый результат
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
