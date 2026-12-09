import { useState, useCallback, useEffect, useRef } from 'react';
import type { Trade, Instrument, Workspace, CalculationResult } from '@/types/api';
import {
  openWorkspace,
  getWorkspace,
  addTrade,
  updateTrade,
  deleteTrade,
  clearTrades,
  runCalculation,
  getCalculation,
  getErrorMessage,
  extractApiError,
} from '@/api/client';
import Header from '@/components/Header';
import TradeSection from '@/components/TradeSection';
import InstrumentInfo from '@/components/InstrumentInfo';
import ResultsPanel from '@/components/ResultsPanel';
import CalculationHistory from '@/components/CalculationHistory';
import { isResultStale } from '@/utils/helpers';

export default function App() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [initLoading, setInitLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);

  const [selectedInstrument, setSelectedInstrument] = useState<Instrument | null>(null);

  const [calcResult, setCalcResult] = useState<CalculationResult | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [calcError, setCalcError] = useState<string | null>(null);
  const [openingHistory, setOpeningHistory] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);
  const focusSavedResult = useRef(false);

  const [mutating, setMutating] = useState(false);
  const [mutError, setMutError] = useState<string | null>(null);

  const trades: Trade[] = workspace?.trades ?? [];
  const revision = workspace?.revision ?? 0;
  const isHistorical = Boolean(calcResult && workspace?.lastCalculationId !== calcResult.id);
  // устаревание считается по revision: верно и после своих правок, и после 409 из-за другой вкладки
  const isStale = !isHistorical && isResultStale(workspace, calcResult);
  const busy = mutating || calculating || openingHistory;

  useEffect(() => {
    if (!focusSavedResult.current) return;
    focusSavedResult.current = false;
    resultRef.current?.focus({ preventScroll: true });
    resultRef.current?.scrollIntoView({ block: 'start' });
  }, [calcResult]);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const ws = await openWorkspace();
        if (cancelled) return;
        setWorkspace(ws);

        if (ws.lastCalculationId) {
          try {
            const calc = await getCalculation(ws.lastCalculationId);
            if (!cancelled) setCalcResult(calc);
          } catch {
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
    return () => { cancelled = true; };
  }, []);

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
      // ошибка уже показана пользователю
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
        const newTrade = ws.trades[ws.trades.length - 1];
        if (newTrade?.instrument) {
          setSelectedInstrument(newTrade.instrument);
        }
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

  async function handleCalculate() {
    if (trades.length === 0 || busy) return;

    setCalculating(true);
    setCalcError(null);
    try {
      const result = await runCalculation(revision);
      setCalcResult(result);
      setWorkspace((current) => current && { ...current, lastCalculationId: result.id });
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
    setOpeningHistory(true);
    try {
      const saved = await getCalculation(id);
      focusSavedResult.current = true;
      setCalcResult(saved);
      setCalcError(null);
    } finally {
      setOpeningHistory(false);
    }
  }

  if (initLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#070b14] text-slate-100">
        <div className="text-center">
          <div className="w-10 h-10 mx-auto mb-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-sm text-slate-400">Подключение к серверу…</p>
        </div>
      </div>
    );
  }

  if (initError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#070b14] text-slate-100">
        <div className="text-center max-w-md">
          <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-red-500/10 border border-red-500/30 flex items-center justify-center">
            <svg className="w-7 h-7 text-red-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <p className="text-base font-medium text-red-400 mb-2">Не удалось подключиться</p>
          <p className="text-sm text-slate-400 mb-4">{initError}</p>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-sm text-white transition-colors cursor-pointer"
          >
            Попробовать снова
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#070b14] text-slate-100 antialiased">
      <Header history={workspace && (
        <CalculationHistory
          workspaceId={workspace.id}
          activeCalculationId={calcResult?.id}
          latestCalculationId={workspace.lastCalculationId}
          busy={busy}
          onOpen={handleOpenCalculation}
        />
      )} />

      <main className="flex-1 mx-auto w-full max-w-[1440px] px-6 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5">
            <TradeSection
              trades={trades}
              selectedInstrument={selectedInstrument}
              onSelectInstrument={setSelectedInstrument}
              onAddTrade={handleAddTrade}
              onRemoveTrade={handleRemoveTrade}
              onUpdateTrade={handleUpdateTrade}
              onClearPortfolio={handleClearPortfolio}
              canClearPortfolio={trades.length > 0 || calcResult !== null}
              onCalculate={handleCalculate}
              calculating={calculating}
              calcError={calcError}
              mutating={busy}
              mutError={mutError}
            />
          </div>

          <div className="lg:col-span-7 min-w-0 space-y-6">
            <InstrumentInfo instrument={selectedInstrument} />

            <div ref={resultRef} tabIndex={-1} role="region" aria-label="Результаты расчёта" className="scroll-mt-4">
              <ResultsPanel
                result={calcResult}
                loading={calculating}
                isStale={isStale}
                isHistorical={isHistorical}
              />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
