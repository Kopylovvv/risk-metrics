import { useState } from 'react';
import type { CalculationResult, CalculationSummary, Trade } from '@/types/api';
import {
  fallbackNote,
  formatCalendarDate,
  formatCalculationTime,
} from '@/utils/helpers';
import {
  SCENARIO_BPS,
  SCENARIO_UNAVAILABLE_TEXT,
  computePortfolioScenario,
  currencySymbol,
  formatSignedCurrency,
  formatSignedNumber,
} from '@/utils/scenarios';
import ScenarioChart from '@/components/ScenarioChart';
import ScenarioModal from '@/components/ScenarioModal';

interface ResultsPanelProps {
  result: CalculationResult | null;
  trades: Trade[];
  loading: boolean;
  isStale: boolean;
  isHistorical: boolean;
  canCalculate: boolean;
  calcError: string | null;
  onCalculate: () => void;
  historyItems: CalculationSummary[];
  onOpenHistoryItem: (id: string) => void;
  onGoToHistory: () => void;
  onShowMethodology: () => void;
}

export default function ResultsPanel({
  result,
  trades,
  loading,
  isStale,
  isHistorical,
  canCalculate,
  calcError,
  onCalculate,
  historyItems,
  onOpenHistoryItem,
  onGoToHistory,
  onShowMethodology,
}: ResultsPanelProps) {
  const [selectedBp, setSelectedBp] = useState<number>(50);
  const [mobileScenarioOpen, setMobileScenarioOpen] = useState(false);

  const runTime = result?.completedAt ?? result?.createdAt;
  const shortRunTime = runTime ? formatCalculationTime(runTime).slice(0, 5) : null;

  const successRows = result
    ? result.results.filter((r) => r.status === 'success' && r.currentFairValue)
    : [];
  const failedCount = result
    ? result.results.filter((r) => r.status === 'failed').length
    : 0;
  const totalRows = result?.results.length ?? 0;

  const cfvTotal = successRows.reduce((sum, r) => sum + Number(r.currentFairValue), 0);
  const showCfvTotal = result?.status === 'success' && successRows.length > 0;
  const totalDv01 = result?.totalValue ? Number(result.totalValue) : null;

  const hasFallback = Boolean(result?.results.some((r) => fallbackNote(r) !== null));
  const hasTestData = Boolean(
    result?.results.some((r) => r.provider === 'test' || r.fxSource === 'demo'),
  );

  // Count changed/added/removed positions when stale
  const issuesCount = (() => {
    if (!result) return 0;
    let count = failedCount;
    for (const t of trades) {
      const r = result.results.find((row) => row.tradeId === t.id && row.isin === t.isin);
      if (!r || r.quantity !== t.quantity || (r.status === 'success' && fallbackNote(r) !== null)) {
        if (!r || r.status !== 'failed') count += 1;
      }
    }
    return count;
  })();

  const scenario = computePortfolioScenario(result, selectedBp);
  const scenarioUnavailable = result !== null && scenario === null;
  const sym = currencySymbol(result?.currency);

  const heroClass = loading
    ? 'rm-card-hero-fresh'
    : result?.status === 'failed'
      ? 'rm-card-hero-error'
      : isStale || result?.status === 'partial' || hasFallback
        ? 'rm-card-hero-stale'
        : 'rm-card-hero-fresh';

  // Extract latest provider & FX info from result rows
  const moexRow = result?.results.find((r) => r.provider);
  const fxRow = result?.results.find((r) => r.fxSource && r.fxRateUsed);
  const showDataDetailsCard = Boolean(
    isStale || hasFallback || failedCount > 0 || historyItems.length === 0,
  );

  const statusBadge = (() => {
    if (loading) {
      return (
        <span className="inline-flex items-center rounded-md border border-blue-500/30 bg-blue-500/15 px-2 py-0.5 text-[11px] font-medium text-blue-300">
          считаем
        </span>
      );
    }
    if (!result) return null;
    if (isStale) {
      return (
        <span
          id="stale-badge"
          className="inline-flex items-center rounded-md border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300"
        >
          устарел
        </span>
      );
    }
    if (result.status === 'failed') {
      return (
        <span className="inline-flex items-center rounded-md border border-red-500/30 bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-300">
          ошибка
        </span>
      );
    }
    if (result.status === 'partial') {
      return (
        <span className="inline-flex items-center rounded-md border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
          частичный
        </span>
      );
    }
    return (
      <span className="inline-flex items-center rounded-md border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
        {isHistorical ? 'из истории' : 'актуален'}
      </span>
    );
  })();

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Left 2/3 card: Hero DV01 + Scenarios */}
      <div className={`${heroClass} lg:col-span-8 overflow-hidden`}>
        <div className="grid grid-cols-1 md:grid-cols-12 md:divide-x md:divide-[#162033]">
          {/* DV01 Summary Column */}
          <div className="p-5 sm:p-6 md:col-span-6 flex flex-col justify-between gap-5">
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <span className="text-[12px] text-slate-400">
                  DV01 портфеля · ставки +1 б.п.
                </span>
                {statusBadge}
              </div>

              {loading ? (
                <div id="calc-loading" className="py-4 space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="h-5 w-5 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
                    <span className="text-[15px] font-medium text-slate-200">
                      Запрашиваем данные…
                    </span>
                  </div>
                  <p className="text-[12px] text-slate-400">
                    Мосбиржа · ЦБ РФ · расчёт DV01 и сценариев
                  </p>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#131d31]">
                    <div className="h-full w-2/3 animate-pulse rounded-full bg-blue-500" />
                  </div>
                </div>
              ) : result ? (
                <>
                  {totalDv01 !== null ? (
                    <div
                      id="total-dv01"
                      className={`text-4xl sm:text-[42px] font-bold tracking-tight tabular-nums leading-none ${
                        isStale ? 'text-slate-300' : 'text-white'
                      }`}
                    >
                      {formatSignedCurrency(totalDv01, result.currency, 2)}
                    </div>
                  ) : (
                    <div className="text-2xl font-bold text-slate-300">
                      Итог не рассчитан
                    </div>
                  )}

                  {/* Subtitle */}
                  <div className="mt-2.5 text-[12px] leading-snug">
                    {isStale ? (
                      <p id="portfolio-stale-warning" className="text-amber-400">
                        Набор изменён после расчёта
                        {issuesCount > 0 ? ` · ${issuesCount} из ${Math.max(trades.length, totalRows)} позиций с замечаниями` : ''}
                      </p>
                    ) : totalDv01 !== null ? (
                      <p className="text-slate-400">
                        <span className={totalDv01 >= 0 ? 'text-emerald-400 font-medium' : 'text-red-400 font-medium'}>
                          {totalDv01 >= 0 ? 'портфель заработает' : 'портфель потеряет'}
                        </span>
                        {shortRunTime && (
                          <span>
                            {' · '}пересчитан в{' '}
                            <time dateTime={runTime} title="Время сохранённого запуска расчёта">
                              {shortRunTime}
                            </time>
                          </span>
                        )}
                      </p>
                    ) : (
                      <p className="text-amber-400">
                        По части бумаг не хватает данных для расчёта
                      </p>
                    )}
                  </div>

                  {/* Mini metrics */}
                  <div className="mt-5 flex flex-wrap items-center gap-x-8 gap-y-2">
                    <div>
                      <span className="block text-[11px] text-slate-500">Стоимость позиций</span>
                      <span className="text-[14px] font-semibold text-slate-200 tabular-nums">
                        {showCfvTotal ? formatSignedCurrency(cfvTotal, result.currency, 2).replace(/^\+/, '') : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-slate-500">Рассчитано</span>
                      <span className="text-[14px] font-semibold text-slate-200 tabular-nums">
                        {successRows.length} из {totalRows}
                        {' · '}
                        <span
                          className={
                            result.status === 'success'
                              ? 'text-emerald-400'
                              : result.status === 'partial'
                                ? 'text-amber-400'
                                : 'text-red-400'
                          }
                        >
                          {result.status === 'success'
                            ? 'полный'
                            : result.status === 'partial'
                              ? 'частичный'
                              : 'ошибка'}
                        </span>
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="py-2">
                  <div className="text-3xl font-bold text-slate-500 tabular-nums">— {sym}</div>
                  <p className="mt-2 text-[12px] text-slate-400">
                    {trades.length > 0
                      ? 'Нажмите «Рассчитать», чтобы получить DV01 портфеля'
                      : 'Добавьте бумаги в таблицу ниже, чтобы рассчитать риск'}
                  </p>
                </div>
              )}
            </div>

            {/* Action row */}
            <div className="space-y-2.5">
              {calcError && (
                <p className="text-[12px] text-red-400" role="alert">
                  {calcError}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  id="calculate-btn"
                  type="button"
                  onClick={onCalculate}
                  disabled={!canCalculate || loading}
                  className={`rounded-xl px-4 py-2 text-[13px] font-semibold transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
                    isStale || !result
                      ? 'w-full sm:w-auto bg-[#2f6bff] text-white hover:bg-[#477eff] shadow-md shadow-blue-950/50'
                      : 'border border-[#24324d] bg-[#101829] text-slate-200 hover:bg-[#172238] hover:border-[#32466b]'
                  }`}
                >
                  {loading ? 'Выполняется расчёт…' : result ? 'Пересчитать' : 'Рассчитать DV01'}
                </button>

                {hasTestData && (
                  <span
                    id="test-data-notice"
                    className="text-[11px] text-amber-400/90"
                    title="В расчёте использованы демонстрационные данные (TEST/DEMO)"
                  >
                    демо-данные
                  </span>
                )}
              </div>

              {/* Mobile scenario trigger */}
              {result && scenario && (
                <button
                  type="button"
                  onClick={() => setMobileScenarioOpen(true)}
                  className="md:hidden flex w-full items-center justify-between border-t border-[#162033] pt-3 text-[12px] cursor-pointer"
                >
                  <span className="text-slate-400">
                    При {selectedBp > 0 ? `+${selectedBp}` : selectedBp} б.п.{' '}
                    <strong className={scenario.total >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                      {formatSignedCurrency(scenario.total, result.currency, 0)}
                    </strong>
                  </span>
                  <span className="text-slate-300 font-medium">сценарии ›</span>
                </button>
              )}
              {scenarioUnavailable && (
                <p className="border-t border-[#162033] pt-3 text-[12px] text-slate-400 md:hidden">
                  {SCENARIO_UNAVAILABLE_TEXT}
                </p>
              )}
            </div>
          </div>

          {/* Scenarios Column (Desktop) */}
          <div className="hidden md:flex md:col-span-6 p-5 sm:p-6 flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="text-[13px] font-medium text-slate-200">
                  Что если ставки сдвинутся
                </span>
                <span className="text-[11px] text-slate-500">оценка по D и C</span>
              </div>

              {!scenarioUnavailable && (
                <>
                  <div className="inline-flex items-center rounded-xl border border-[#1a2336] bg-[#080d18] p-1 gap-0.5">
                    {SCENARIO_BPS.map((bp) => {
                      const active = bp === selectedBp;
                      return (
                        <button
                          key={bp}
                          type="button"
                          onClick={() => setSelectedBp(bp)}
                          className={`rounded-lg px-2.5 py-1 text-[12px] font-medium tabular-nums transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#2f6bff] text-white shadow-sm'
                              : 'text-slate-400 hover:text-slate-200 hover:bg-[#11192c]'
                          }`}
                        >
                          {bp > 0 ? `+${bp}` : bp}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-500">базисных пунктов</p>
                </>
              )}

              {result && scenario ? (
                <div className="mt-3">
                  <div
                    className={`text-[26px] font-bold tracking-tight tabular-nums ${
                      isStale
                        ? 'text-emerald-400/75'
                        : scenario.total >= 0
                          ? 'text-emerald-400'
                          : 'text-red-400'
                    }`}
                  >
                    {formatSignedCurrency(scenario.total, result.currency, 2)}
                  </div>

                  {isStale ? (
                    <p className="mt-1 text-[12px] text-amber-400">
                      пересчитайте, чтобы обновить сценарий
                    </p>
                  ) : (
                    <div className="mt-1 space-y-0.5 text-[11.5px] text-slate-400 tabular-nums">
                      <p>
                        по одной DV01 было бы{' '}
                        <span className="text-slate-300">
                          {formatSignedCurrency(scenario.linear, result.currency, 2)}
                        </span>
                      </p>
                      <p>
                        поправка на выпуклость{' '}
                        <span className={scenario.convexity >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                          {formatSignedCurrency(scenario.convexity, result.currency, 2)}
                        </span>
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-6 text-[12px] text-slate-500">
                  {scenarioUnavailable ? SCENARIO_UNAVAILABLE_TEXT : 'Сценарии появятся после расчёта портфеля'}
                </div>
              )}
            </div>

            {result && scenario && (
              <div className="mt-3">
                <ScenarioChart result={result} selectedBp={selectedBp} compact />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right 1/3 card: Recent Calculations OR Calculation Data & Formula */}
      <div className="rm-card lg:col-span-4 p-5 sm:p-6 flex flex-col justify-between gap-4">
        {showDataDetailsCard ? (
          <>
            <div className="space-y-4">
              <div>
                <h2 className="text-[13px] font-semibold text-slate-200 mb-3">
                  Данные расчёта
                </h2>
                <div className="space-y-2 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-slate-300">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          hasFallback ? 'bg-amber-400' : 'bg-emerald-400'
                        }`}
                      />
                      {moexRow?.provider === 'test' ? 'Демо-стенд' : 'Мосбиржа'}
                    </span>
                    <span className="text-slate-400 tabular-nums">
                      {hasFallback && moexRow?.marketDataFallback
                        ? `не ответила · данные ${moexRow.dataAsOf ? formatCalendarDate(moexRow.dataAsOf).slice(0, 5) : '—'}`
                        : moexRow?.dataAsOf
                          ? `данные ${formatCalendarDate(moexRow.dataAsOf).slice(0, 5)}`
                          : 'ожидание расчёта'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-slate-300">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          fxRow?.fxRateFallback ? 'bg-amber-400' : 'bg-emerald-400'
                        }`}
                      />
                      ЦБ РФ
                    </span>
                    <span className="text-slate-400 tabular-nums">
                      {fxRow
                        ? `${fxRow.currency} ${Number(fxRow.fxRateUsed).toLocaleString('ru-RU', { maximumFractionDigits: 4 })} · ${fxRow.fxRateDate ? formatCalendarDate(fxRow.fxRateDate).slice(0, 5) : ''}`
                        : 'по курсам на дату'}
                    </span>
                  </div>
                </div>
                <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500">
                  Если источник не отвечает, берутся последние сохранённые данные, их дата видна в таблице.
                </p>
              </div>

              <div className="border-t border-[#141d31] pt-3.5">
                <h3 className="text-[13px] font-semibold text-slate-200 mb-1.5">
                  Как считается
                </h3>
                <p className="font-mono text-[11px] leading-relaxed text-slate-400">
                  CFV = кол-во × (номинал × цена/100 + НКД) × курс
                </p>
                <p className="font-mono text-[11px] leading-relaxed text-slate-400 mt-0.5">
                  DV01 = CFV × (−D·1 б.п. + ½·C·1 б.п.²)
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onShowMethodology}
              className="self-start text-[12px] font-medium text-slate-400 hover:text-blue-400 transition-colors cursor-pointer"
            >
              Методика {result?.methodologyVersion ?? 'dv01-v2'} →
            </button>
          </>
        ) : (
          <>
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-[13px] font-semibold text-slate-200">
                  Последние расчёты
                </h2>
                <span className="text-[11px] text-slate-500">не меняются</span>
              </div>

              <div className="space-y-1">
                {historyItems.slice(0, 3).map((item) => {
                  const isActive = item.id === result?.id;
                  const time = formatCalculationTime(item.completedAt ?? item.createdAt).slice(0, 5);
                  const val =
                    item.status === 'success' && item.totalValue !== null
                      ? formatSignedNumber(Number(item.totalValue), 2)
                      : item.status === 'partial'
                        ? 'частичный'
                        : 'ошибка';

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onOpenHistoryItem(item.id)}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[12px] transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#131d33] text-white'
                          : 'text-slate-300 hover:bg-[#101829]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-semibold tabular-nums text-slate-200">{time}</span>
                        <span className="truncate text-slate-400">
                          версия {item.workspaceRevision} · {item.positions}{' '}
                          {item.positions === 1 ? 'бумага' : item.positions < 5 ? 'бумаги' : 'бумаг'}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 font-semibold tabular-nums ${
                          item.status !== 'success'
                            ? 'text-slate-400 font-normal'
                            : Number(item.totalValue) >= 0
                              ? 'text-emerald-400'
                              : 'text-red-400'
                        }`}
                      >
                        {val}
                      </span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={onGoToHistory}
                className="mt-2.5 text-[12px] font-medium text-blue-400 hover:text-blue-300 transition-colors cursor-pointer"
              >
                Вся история →
              </button>
            </div>

            <div className="border-t border-[#141d31] pt-3 space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  {moexRow?.provider === 'test' ? 'Демо-стенд' : 'Мосбиржа'}{' '}
                  {moexRow?.dataAsOf ? formatCalendarDate(moexRow.dataAsOf).slice(0, 5) : ''}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  ЦБ РФ {fxRow?.fxRateDate ? formatCalendarDate(fxRow.fxRateDate).slice(0, 5) : ''}
                </span>
              </div>
              <p className="font-mono text-[11px] text-slate-500">
                DV01 = CFV × (−D·1 б.п. + ½·C·1 б.п.²)
              </p>
              <button
                type="button"
                onClick={onShowMethodology}
                className="text-[12px] font-medium text-blue-400 hover:text-blue-300 transition-colors cursor-pointer"
              >
                Методика {result?.methodologyVersion ?? 'dv01-v2'} →
              </button>
            </div>
          </>
        )}
      </div>

      {/* Mobile Scenarios Modal */}
      {result && (
        <ScenarioModal
          open={mobileScenarioOpen}
          onClose={() => setMobileScenarioOpen(false)}
          result={result}
          trades={trades}
          selectedBp={selectedBp}
          onSelectBp={setSelectedBp}
        />
      )}
    </div>
  );
}
