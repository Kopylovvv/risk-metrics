import type { CalculationResult, CalculationRow } from '@/types/api';
import { fallbackNote, formatCalculationTime, formatCalendarDate, rowErrorText } from '@/utils/helpers';

// Откуда данные строки: источник и дата котировки, для валютной бумаги ещё курс
interface RowSourceInfo {
  quote: string;
  rate: string | null;
  isTest: boolean;
}

function rowSource(row: CalculationRow): RowSourceInfo | null {
  if (!row.provider && !row.dataAsOf) return null;
  const isTest = row.provider === 'test' || row.fxSource === 'demo';
  const providerLabel =
    row.provider === 'test'
      ? 'TEST (демо-данные)'
      : row.provider === 'moex'
        ? 'Мосбиржа'
        : row.provider;
  const price = row.pricePctUsed && Number(row.pricePctUsed).toLocaleString('ru-RU', {
    maximumFractionDigits: 6,
  });
  const quote = [
    providerLabel,
    row.dataAsOf && `торги ${formatCalendarDate(row.dataAsOf)}`,
    price && `котировка ${price}%`,
  ].filter(Boolean).join(' · ');
  if (!row.fxSource || !row.fxRateUsed) return { quote, rate: null, isTest };
  const rate = Number(row.fxRateUsed).toLocaleString('ru-RU', { maximumFractionDigits: 6 });
  const fxDate = row.fxRateDate ? ` на ${formatCalendarDate(row.fxRateDate)}` : '';
  const fxLabel =
    row.fxSource === 'demo'
      ? 'DEMO'
      : row.fxSource === 'cbr'
        ? 'ЦБ РФ'
        : row.fxSource;
  return {
    quote,
    rate: `Курс ${fxLabel}${fxDate} · ${rate} ₽ за 1 ${row.currency}`,
    isTest,
  };
}

function FailedRowStatus({ row }: { row: CalculationRow }) {
  const { label, hint } = rowErrorText(row.errorCode, row.missingMarketFields);
  return (
    <div className="mx-auto min-w-36 max-w-48 text-left">
      <span
        className="inline-flex items-center rounded border border-red-500/20 bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-red-400"
        title={row.errorCode ?? undefined}
      >
        {label}
      </span>
      <p className="mt-1 text-[11px] leading-snug text-slate-300">
        {hint === row.errorCode ? 'Расчёт этой позиции завершился ошибкой.' : hint}
      </p>
    </div>
  );
}

interface ResultsPanelProps {
  result: CalculationResult | null;
  loading: boolean;
  isStale: boolean;
  isHistorical: boolean;
}

export default function ResultsPanel({
  result,
  loading,
  isStale,
  isHistorical,
}: ResultsPanelProps) {
  const runTime = result?.completedAt ?? result?.createdAt;
  const successRows = result
    ? result.results.filter((r) => r.status === 'success' && r.currentFairValue)
    : [];

  const cfvTotal = successRows.reduce((sum, r) => sum + Number(r.currentFairValue), 0);
  // сумма CFV показывается только у полного расчёта: при partial это была бы сумма части сделок
  const showCfvTotal = result?.status === 'success' && successRows.length > 0;

  const totalDv01 = result?.totalValue ? Number(result.totalValue) : null;

  const failedCount = result
    ? result.results.filter((r) => r.status === 'failed').length
    : 0;

  const hasTestData = Boolean(
    result?.results.some((r) => r.provider === 'test' || r.fxSource === 'demo'),
  );
  const hasFallback = Boolean(result?.results.some((r) => fallbackNote(r) !== null));

  const statusLabel =
    result?.status === 'success'
      ? 'Полный расчёт'
      : result?.status === 'partial'
        ? 'Частичный расчёт'
        : result?.status === 'failed'
          ? 'Ошибка расчёта'
          : '';

  const statusColor =
    result?.status === 'success'
      ? 'text-emerald-400'
      : result?.status === 'partial'
        ? 'text-amber-400'
        : 'text-red-400';

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#1a2438] bg-[#0c121e] p-5 shadow-sm min-h-[290px] flex flex-col justify-between">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-6 pb-3 border-b border-[#162033]">
            <div className="flex items-center gap-2">
              <svg
                className="w-4 h-4 text-slate-400"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 3v18h18" />
                <path d="m19 9-5 5-4-4-3 3" />
              </svg>
              <span className="text-[12px] font-semibold uppercase tracking-wider text-slate-400">
                Результаты расчёта: влияние на портфель
              </span>
            </div>
            {result && runTime && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                {isStale && (
                  <span
                    id="stale-badge"
                    className="font-mono text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40"
                  >
                    Результат устарел
                  </span>
                )}
                <span>Дата оценки <time dateTime={result.valuationDate}>
                  {formatCalendarDate(result.valuationDate)}
                </time></span>
                <span title="Время сохранённого запуска расчёта">
                  Расчёт в <time dateTime={runTime}>{formatCalculationTime(runTime)}</time> МСК
                </span>
              </div>
            )}
          </div>

          {loading ? (
            <div id="calc-loading" className="py-12 text-center">
              <div className="w-8 h-8 mx-auto mb-3 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
              <p className="text-sm text-slate-300 font-medium">Выполняется расчёт DV01 по набору сделок…</p>
              <p className="text-xs text-slate-500 mt-1">Оценка рыночного риска портфеля</p>
            </div>
          ) : result ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <span className={`text-[12px] font-semibold ${statusColor}`}>
                  {statusLabel}
                </span>
                {isHistorical && (
                  <span className="text-[11px] text-slate-400">Из истории</span>
                )}
                {failedCount > 0 && (
                  <span className="text-[11px] text-slate-400">
                    ({failedCount} {failedCount === 1 ? 'сделка' : failedCount < 5 ? 'сделки' : 'сделок'} с ошибкой, см. таблицу)
                  </span>
                )}
              </div>

              {totalDv01 !== null ? (
                <div>
                  <p className="text-[13px] text-slate-300 mb-1">
                    Риск-метрика DV01 (изменение стоимости при сдвиге кривой доходности на 1 bp)
                  </p>
                  <div className="flex items-baseline gap-2">
                    <span
                      id="total-dv01"
                      className={`font-mono text-4xl font-bold tracking-tight ${
                        totalDv01 < 0 ? 'text-red-500' : 'text-emerald-400'
                      }`}
                    >
                      {totalDv01 > 0 ? `+${totalDv01.toFixed(4)}` : totalDv01.toFixed(4)}
                    </span>
                    <span
                      className={`font-mono text-2xl font-bold ${
                        totalDv01 < 0 ? 'text-red-500' : 'text-emerald-400'
                      }`}
                    >
                      {result.currency}
                    </span>
                  </div>
                </div>
              ) : (
                <div>
                  <p className="text-[13px] text-slate-300 mb-1">
                    Риск-метрика DV01
                  </p>
                  <p className="text-sm text-amber-400 font-medium">
                    Итог не рассчитан: по части сделок нет результата. Причины в столбце «Статус»
                  </p>
                </div>
              )}

              {hasFallback && (
                <div
                  id="fallback-notice"
                  className="flex items-center gap-2 text-[11px] text-amber-300 bg-amber-950/40 border border-amber-500/40 rounded-lg p-2.5"
                >
                  <svg className="w-4 h-4 shrink-0 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="8" x2="12" y2="12" />
                    <line x1="12" y1="16" x2="12.01" y2="16" />
                  </svg>
                  <span>
                    Источник данных не ответил: часть расчёта выполнена по ранее сохранённым котировкам или курсам. Даты указаны в таблице.
                  </span>
                </div>
              )}

              {hasTestData && (
                <div
                  id="test-data-notice"
                  className="flex items-center gap-2 text-[11px] text-amber-300 bg-amber-950/40 border border-amber-500/40 rounded-lg p-2.5"
                >
                  <svg className="w-4 h-4 shrink-0 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="8" x2="12" y2="12" />
                    <line x1="12" y1="16" x2="12.01" y2="16" />
                  </svg>
                  <span>
                    Внимание: в расчёте присутствуют демонстрационные (TEST/DEMO) данные. Они не отражают актуальный рынок.
                  </span>
                </div>
              )}

              {isStale && (
                <div
                  id="portfolio-stale-warning"
                  className="flex items-start gap-2 text-[12px] text-amber-300 bg-amber-950/40 border border-amber-600/40 rounded-lg p-3"
                >
                  <svg
                    className="w-4 h-4 shrink-0 text-amber-400 mt-0.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                    <line x1="12" y1="9" x2="12" y2="13" />
                    <line x1="12" y1="17" x2="12.01" y2="17" />
                  </svg>
                  <div>
                    <span className="font-semibold">Состав или параметры портфеля изменены!</span>
                    <p className="text-[11px] text-amber-400/80 mt-0.5">
                      Отображаются результаты предыдущего расчёта. Нажмите «Запустить расчёт риск-метрики» для актуализации.
                    </p>
                  </div>
                </div>
              )}

              {result.results.length > 0 && (
                <div
                  className="mt-4 rounded-lg border border-[#162033] bg-[#070b13] overflow-x-auto"
                  role="region"
                  aria-label="Результаты по позициям"
                  tabIndex={0}
                >
                  <table className="w-full min-w-[32rem] text-[12px]">
                    <thead>
                      <tr className="border-b border-[#162033] text-slate-400">
                        <th className="text-left px-3 py-2 font-medium">ISIN</th>
                        <th className="text-right px-3 py-2 font-medium">Кол-во</th>
                        <th className="text-right px-3 py-2 font-medium">НКД</th>
                        <th className="text-right px-3 py-2 font-medium">CFV ({result.currency})</th>
                        <th className="text-right px-3 py-2 font-medium">DV01 ({result.currency})</th>
                        <th className="text-center px-3 py-2 font-medium">Статус</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#141b29]">
                      {result.results.map((row, idx) => (
                        <tr key={row.tradeId ?? idx} className="hover:bg-[#0c1220]">
                          <td className="px-3 py-2 font-mono text-slate-200">
                            <span>{row.isin}</span>
                            {(() => {
                              const src = rowSource(row);
                              if (!src) return null;
                              return (
                                <span
                                  className={`block text-[10px] font-mono mt-0.5 ${
                                    src.isTest ? 'text-amber-400 font-medium' : 'text-slate-400'
                                  }`}
                                >
                                  {src.quote}
                                  {src.rate && <span className="block">{src.rate}</span>}
                                </span>
                              );
                            })()}
                            {fallbackNote(row) && (
                              <span
                                data-testid="fallback-note"
                                className="block text-[10px] font-mono mt-0.5 text-amber-400 font-medium"
                              >
                                {fallbackNote(row)}
                              </span>
                            )}
                          </td>
                          <td className={`px-3 py-2 text-right font-mono ${row.quantity < 0 ? 'text-red-400' : 'text-slate-200'}`}>
                            {row.quantity.toLocaleString('ru-RU')}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-slate-200">
                            {row.accruedInterestUsed
                              ? `${Number(row.accruedInterestUsed).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${row.currency ? ` ${row.currency}` : ''}`
                              : <span className="text-slate-500">—</span>}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-slate-200">
                            {row.currentFairValue
                              ? Number(row.currentFairValue).toLocaleString('ru-RU', { maximumFractionDigits: 2 })
                              : <span className="text-slate-500">—</span>}
                          </td>
                          <td className={`px-3 py-2 text-right font-mono font-medium ${
                            row.metricValue ? (Number(row.metricValue) < 0 ? 'text-red-400' : 'text-emerald-400') : 'text-slate-500'
                          }`}>
                            {row.metricValue
                              ? Number(row.metricValue).toLocaleString('ru-RU', { maximumFractionDigits: 4 })
                              : <span className="text-slate-500">—</span>}
                          </td>
                          <td className="px-3 py-2 text-center">
                            {row.status === 'success' ? (
                              <span className="inline-flex items-center text-[11px] text-emerald-400 font-medium bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                                Ок
                              </span>
                            ) : <FailedRowStatus row={row} />}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {showCfvTotal && (
                <div className="mt-4 rounded-lg border border-[#162033] bg-[#070b13] p-4">
                  <span className="block text-[12px] text-slate-400 mb-1.5">
                    Справедливая стоимость позиции (CurrentFairValue)
                  </span>
                  <span className="font-mono text-[22px] font-bold text-white tracking-wide">
                    {cfvTotal.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {result.currency}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="py-12 text-center text-sm text-slate-500">
              Добавьте сделки в портфель и нажмите «Запустить расчёт риск-метрики»
            </div>
          )}
        </div>
      </div>

      <p className="text-[11px] font-mono text-slate-500 tracking-tight px-1">
        Методология: CFV = Кол-во × (Номинал × Цена/100 + НКД) × Курс; DV01 = CFV × (−D × 1bp + ½ × C × 1bp²)
      </p>
    </div>
  );
}
