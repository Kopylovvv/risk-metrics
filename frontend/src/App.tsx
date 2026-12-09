import { useState, useCallback, useEffect, useRef } from 'react';
import type {
  Trade,
  Instrument,
  Workspace,
  CalculationResult,
  CalculationSummary,
} from '@/types/api';
import {
  openWorkspace,
  getWorkspace,
  addTrade,
  updateTrade,
  deleteTrade,
  clearTrades,
  runCalculation,
  getCalculation,
  listCalculations,
  getErrorMessage,
  extractApiError,
} from '@/api/client';
import Header, { type AppTab } from '@/components/Header';
import TradeSection from '@/components/TradeSection';
import InstrumentInfo from '@/components/InstrumentInfo';
import ResultsPanel from '@/components/ResultsPanel';
import CalculationHistory from '@/components/CalculationHistory';
import { isResultStale } from '@/utils/helpers';

export default function App() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [initLoading, setInitLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('portfolio');
  const [selectedInstrument, setSelectedInstrument] = useState<Instrument | null>(null);
  const [methodologyOpen, setMethodologyOpen] = useState(false);

  const [calcResult, setCalcResult] = useState<CalculationResult | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [calcError, setCalcError] = useState<string | null>(null);
  const [historySummary, setHistorySummary] = useState<{
    items: CalculationSummary[];
    total: number | null;
  }>({ items: [], total: null });

  const [mutating, setMutating] = useState(false);
  const [mutError, setMutError] = useState<string | null>(null);

  const resultRef = useRef<HTMLDivElement>(null);

  const trades: Trade[] = workspace?.trades ?? [];
  const revision = workspace?.revision ?? 0;
  const isHistorical = Boolean(calcResult && workspace?.lastCalculationId !== calcResult.id);
  const isStale = !isHistorical && isResultStale(workspace, calcResult);
  const busy = mutating || calculating;

  const refreshHistorySummary = useCallback(async (wsId: string) => {
    try {
      const page = await listCalculations(wsId, 0);
      setHistorySummary({ items: page.items, total: page.total });
    } catch {
      // Non-critical summary refresh
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const ws = await openWorkspace();
        if (cancelled) return;
        setWorkspace(ws);

        void refreshHistorySummary(ws.id);

        if (ws.lastCalculationId) {
          try {
            const calc = await getCalculation(ws.lastCalculationId);
            if (!cancelled) setCalcResult(calc);
          } catch {
            // Ignore missing last calculation
          }
        }
      } catch (err) {
        if (!cancelled) {
          setInitError(getErrorMessage(err));
        }
      } finally {
        if (!cancelled) setInitLoading(false);
      }
    }

    init();
    return () => {
      cancelled = true;
    };
  }, [refreshHistorySummary]);

  const applyWorkspace = useCallback((ws: Workspace) => {
    setWorkspace(ws);
    setMutError(null);
  }, []);

  const handleConflict = useCallback(async (errMsg: string) => {
    setMutError(errMsg + ' Данные обновлены.');
    try {
      const ws = await getWorkspace();
      setWorkspace(ws);
      if (!ws.lastCalculationId) {
        setCalcResult(null);
      }
    } catch {
      // Already shown
    }
  }, []);

  const handleAddTrade = useCallback(
    async (isin: string, quantity: number) => {
      if (busy) return;
      setMutating(true);
      setMutError(null);
      try {
        const ws = await addTrade(isin, quantity, revision);
        applyWorkspace(ws);
        setSelectedInstrument(null);
      } catch (err) {
        const apiErr = extractApiError(err);
        if (apiErr?.code === 'REVISION_CONFLICT') {
          await handleConflict(apiErr.message);
        } else {
          setMutError(getErrorMessage(err));
        }
        throw err;
      } finally {
        setMutating(false);
      }
    },
    [revision, busy, applyWorkspace, handleConflict],
  );

  const handleRemoveTrade = useCallback(
    async (tradeId: string) => {
      if (busy) return;
      setMutating(true);
      setMutError(null);
      try {
        const ws = await deleteTrade(tradeId, revision);
        applyWorkspace(ws);
      } catch (err) {
        const apiErr = extractApiError(err);
        if (apiErr?.code === 'REVISION_CONFLICT') {
          await handleConflict(apiErr.message);
        } else {
          setMutError(getErrorMessage(err));
        }
        throw err;
      } finally {
        setMutating(false);
      }
    },
    [revision, busy, applyWorkspace, handleConflict],
  );

  const handleUpdateTrade = useCallback(
    async (tradeId: string, quantity: number) => {
      if (busy) return;
      setMutating(true);
      setMutError(null);
      try {
        const ws = await updateTrade(tradeId, revision, { quantity });
        applyWorkspace(ws);
      } catch (err) {
        const apiErr = extractApiError(err);
        if (apiErr?.code === 'REVISION_CONFLICT') {
          await handleConflict(apiErr.message);
        } else {
          setMutError(getErrorMessage(err));
        }
        throw err;
      } finally {
        setMutating(false);
      }
    },
    [revision, busy, applyWorkspace, handleConflict],
  );

  async function handleClearPortfolio() {
    if (busy) return;
    setMutating(true);
    setMutError(null);
    try {
      applyWorkspace(await clearTrades(revision));
      setCalcResult(null);
      setCalcError(null);
      setSelectedInstrument(null);
    } catch (err) {
      const apiErr = extractApiError(err);
      if (apiErr?.code === 'REVISION_CONFLICT') {
        await handleConflict(apiErr.message);
      } else {
        setMutError(getErrorMessage(err));
      }
      throw err;
    } finally {
      setMutating(false);
    }
  }

  async function handleCalculate(overrideRevision?: number) {
    const rev = overrideRevision ?? revision;
    if ((overrideRevision === undefined && trades.length === 0) || busy) return;

    setCalculating(true);
    setCalcError(null);
    try {
      const result = await runCalculation(rev);
      setCalcResult(result);
      setWorkspace((current) => current && { ...current, lastCalculationId: result.id });
      if (workspace) {
        void refreshHistorySummary(workspace.id);
      }
    } catch (err) {
      const apiErr = extractApiError(err);
      if (apiErr?.code === 'REVISION_CONFLICT') {
        await handleConflict(apiErr.message);
        setCalcError('Набор изменился. Попробуйте ещё раз.');
      } else {
        setCalcError(getErrorMessage(err));
      }
    } finally {
      setCalculating(false);
    }
  }

  async function handleOpenCalculation(id: string) {
    if (busy) return;
    try {
      const saved = await getCalculation(id);
      setCalcResult(saved);
      setCalcError(null);
      setActiveTab('portfolio');
    } catch (err) {
      setCalcError(getErrorMessage(err));
    }
  }

  async function handleRestorePortfolio(calc: CalculationResult, recalculateAfter: boolean) {
    if (!workspace) return;
    setMutating(true);
    setMutError(null);
    try {
      let currentWs = await getWorkspace();

      // Remove existing trades
      for (const t of currentWs.trades) {
        currentWs = await deleteTrade(t.id, currentWs.revision);
      }

      // Add trades from saved calculation
      for (const row of calc.results) {
        currentWs = await addTrade(row.isin, row.quantity, currentWs.revision);
      }

      applyWorkspace(currentWs);
      setActiveTab('portfolio');

      if (recalculateAfter && currentWs.trades.length > 0) {
        setMutating(false);
        await handleCalculate(currentWs.revision);
      } else {
        setCalcResult(calc);
      }
    } catch (err) {
      setMutError(getErrorMessage(err));
    } finally {
      setMutating(false);
    }
  }

  const isTestStand = Boolean(
    calcResult?.results.some((r) => r.provider === 'test' || r.fxSource === 'demo') ||
      trades.some((t) => t.instrument?.provider === 'test'),
  );

  if (initLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#060913] text-slate-100">
        <div className="text-center space-y-3">
          <div className="w-9 h-9 mx-auto border-2 border-[#2f6bff] border-t-transparent rounded-full animate-spin" />
          <p className="text-[13px] text-slate-400">Подключение к серверу…</p>
        </div>
      </div>
    );
  }

  if (initError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#060913] text-slate-100 px-4">
        <div className="rm-card max-w-md w-full p-6 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-full bg-red-500/10 border border-red-500/30 flex items-center justify-center">
            <svg className="w-6 h-6 text-red-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <div>
            <p className="text-[15px] font-semibold text-red-400">Нет связи с сервером</p>
            <p className="text-[12.5px] text-slate-400 mt-1">{initError}</p>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-xl bg-[#2f6bff] hover:bg-[#477eff] px-5 py-2 text-[13px] font-semibold text-white transition-colors cursor-pointer"
          >
            Повторить
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#060913] text-slate-100 antialiased">
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        historyCount={historySummary.total}
        valuationDate={calcResult?.valuationDate ?? null}
        isTestStand={isTestStand}
        onShowMethodology={() => setMethodologyOpen(true)}
      />

      <main className="flex-1 mx-auto w-full max-w-[1400px] px-4 py-5 sm:px-6 sm:py-6 pb-24 md:pb-8">
        {activeTab === 'portfolio' ? (
          <div className="space-y-4">
            {/* Top grid: Hero DV01 + Scenarios (2/3) & Recent / Data (1/3) */}
            <div ref={resultRef} tabIndex={-1} role="region" aria-label="Результаты расчёта">
              <ResultsPanel
                result={calcResult}
                trades={trades}
                loading={calculating}
                isStale={isStale}
                isHistorical={isHistorical}
                canCalculate={trades.length > 0 && !mutating}
                calcError={calcError}
                onCalculate={() => void handleCalculate()}
                historyItems={historySummary.items}
                onOpenHistoryItem={(id) => void handleOpenCalculation(id)}
                onGoToHistory={() => setActiveTab('history')}
                onShowMethodology={() => setMethodologyOpen(true)}
              />
            </div>

            {/* Optional selected instrument reference drawer */}
            {selectedInstrument && (
              <InstrumentInfo
                instrument={selectedInstrument}
                onClose={() => setSelectedInstrument(null)}
              />
            )}

            {/* Positions table / mobile cards */}
            <TradeSection
              trades={trades}
              result={calcResult}
              isStale={isStale}
              onSelectInstrument={setSelectedInstrument}
              onAddTrade={handleAddTrade}
              onRemoveTrade={handleRemoveTrade}
              onUpdateTrade={handleUpdateTrade}
              onClearPortfolio={handleClearPortfolio}
              canClearPortfolio={trades.length > 0 || calcResult !== null}
              mutating={busy}
              mutError={mutError}
            />
          </div>
        ) : (
          workspace && (
            <CalculationHistory
              workspaceId={workspace.id}
              currentTrades={trades}
              latestCalculationId={workspace.lastCalculationId}
              isStale={isStale}
              onRestorePortfolio={handleRestorePortfolio}
              onTotalChange={(total) =>
                setHistorySummary((prev) => ({ ...prev, total }))
              }
              busy={busy}
            />
          )
        )}
      </main>

      {/* Network / Calculation Error Toast (mobile & desktop) */}
      {calcError && (
        <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:w-96 z-40 rounded-xl border border-red-500/35 bg-[#1b0f16]/95 px-4 py-3 shadow-2xl backdrop-blur-md">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[12.5px] font-semibold text-red-300">Ошибка расчёта</p>
              <p className="text-[11.5px] text-red-200/80 truncate">{calcError}</p>
            </div>
            <button
              type="button"
              onClick={() => void handleCalculate()}
              className="shrink-0 rounded-lg border border-red-400/30 bg-red-500/15 px-3 py-1.5 text-[12px] font-medium text-red-200 hover:bg-red-500/25 cursor-pointer"
            >
              Повторить
            </button>
          </div>
        </div>
      )}

      {/* Methodology Modal */}
      {methodologyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Методика расчёта dv01-v2"
        >
          <div className="rm-card max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#141d31] pb-3">
              <h3 className="text-[15px] font-semibold text-white">Методика расчёта dv01-v2</h3>
              <button
                type="button"
                onClick={() => setMethodologyOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                Закрыть
              </button>
            </div>
            <div className="space-y-3 text-[13px] text-slate-300 leading-relaxed">
              <p>
                Расчёт рыночного риска портфеля облигаций выполняется при параллельном сдвиге кривой доходности на 1 базисный пункт (+0,01%).
              </p>
              <div className="rounded-xl border border-[#162033] bg-[#080d18] p-3.5 font-mono text-[12px] text-slate-200 space-y-1.5">
                <p>CFV = кол-во × (номинал × цена/100 + НКД) × курс</p>
                <p>DV01 = CFV × (−D · 1 б.п. + ½ · C · 1 б.п.²)</p>
              </div>
              <p className="text-[12px] text-slate-400">
                Для сценарных сдвигов ставок (±10, ±50, ±100 б.п.) используется аппроксимация второго порядка с учётом модифицированной дюрации (D) и выпуклости (C). Для бумаг в иностранной валюте пересчёт в рубли выполняется по курсу ЦБ РФ на дату котировки.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
