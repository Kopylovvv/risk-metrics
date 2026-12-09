import { useEffect } from 'react';
import type { CalculationResult, Trade } from '@/types/api';
import {
  SCENARIO_BPS,
  SCENARIO_UNAVAILABLE_TEXT,
  computePortfolioScenario,
  formatSignedCurrency,
} from '@/utils/scenarios';
import ScenarioChart from '@/components/ScenarioChart';

interface ScenarioModalProps {
  open: boolean;
  onClose: () => void;
  result: CalculationResult;
  trades: Trade[];
  selectedBp: number;
  onSelectBp: (bp: number) => void;
}

export default function ScenarioModal({
  open,
  onClose,
  result,
  trades,
  selectedBp,
  onSelectBp,
}: ScenarioModalProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const scenario = computePortfolioScenario(result, selectedBp);
  const allConvexity = scenario ? SCENARIO_BPS.flatMap((bp) => {
    const point = computePortfolioScenario(result, bp);
    return point ? [{ bp, conv: point.convexity }] : [];
  }) : [];
  const maxConv = Math.max(...allConvexity.map((c) => Math.abs(c.conv)), 1);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#060913] sm:items-center sm:justify-center sm:bg-black/75 sm:p-4 sm:backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Сценарии ставок"
    >
      <div className="flex h-full w-full flex-col overflow-y-auto bg-[#060913] sm:h-auto sm:max-h-[90vh] sm:max-w-lg sm:rounded-2xl sm:border sm:border-[#1a2336] sm:bg-[#0b101d]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#141d31] px-4 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-slate-100 hover:text-white cursor-pointer"
          >
            <svg className="h-4 w-4 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="m15 18-6-6 6-6" />
            </svg>
            <span>Сценарии ставок</span>
          </button>
          {scenario && <span className="text-[11px] text-slate-400">оценка по D и C</span>}
        </div>

        <div className="flex-1 space-y-4 p-4">
          {scenario ? (
            <>
              <div>
                <p className="mb-2 text-[12px] text-slate-400">Если ставки сдвинутся на</p>
                <div className="grid grid-cols-6 gap-1 rounded-xl border border-[#1a2336] bg-[#080d18] p-1">
                  {SCENARIO_BPS.map((bp) => {
                    const active = bp === selectedBp;
                    return (
                      <button
                        key={bp}
                        type="button"
                        onClick={() => onSelectBp(bp)}
                        className={`rounded-lg py-1.5 text-[12px] font-medium tabular-nums transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#2f6bff] text-white shadow-sm'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {bp > 0 ? `+${bp}` : bp}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div
                  className={`text-3xl font-bold tracking-tight tabular-nums ${
                    scenario.total >= 0 ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {formatSignedCurrency(scenario.total, result.currency, 2)}
                </div>
                <p className="mt-1 text-[12px] text-slate-400">изменение стоимости портфеля</p>
              </div>

              <div className="rounded-xl border border-[#162033] bg-[#080d18] p-3">
                <ScenarioChart result={result} selectedBp={selectedBp} />
                <div className="mt-2 flex items-center justify-center gap-4 text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-3 bg-[#4f83ff]" /> с выпуклостью
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-3 border-t border-dashed border-slate-500" /> только DV01
                  </span>
                </div>
              </div>

              {/* Convexity bars */}
              <div className="rounded-xl border border-[#162033] bg-[#080d18] p-3">
                <p className="mb-3 text-[12px] font-medium text-slate-300">
                  Поправка на выпуклость, ₽
                </p>
                <div className="grid grid-cols-6 gap-2 items-end h-20">
                  {allConvexity.map(({ bp, conv }) => {
                    const heightPct = Math.max(8, Math.round((Math.abs(conv) / maxConv) * 100));
                    const isSel = bp === selectedBp;
                    const isPos = conv >= 0;
                    return (
                      <button
                        key={bp}
                        type="button"
                        onClick={() => onSelectBp(bp)}
                        className="flex flex-col items-center justify-end h-full cursor-pointer group"
                      >
                        <div className="w-full flex-1 flex items-end justify-center pb-1">
                          <div
                            style={{ height: `${heightPct}%` }}
                            className={`w-full rounded-t transition-all ${
                              isPos
                                ? isSel
                                  ? 'bg-emerald-400'
                                  : 'bg-emerald-500/45 group-hover:bg-emerald-500/70'
                                : isSel
                                  ? 'bg-red-400 ring-1 ring-white/40'
                                  : 'bg-red-500/45 group-hover:bg-red-500/70'
                            }`}
                          />
                        </div>
                        <span className={`text-[10px] tabular-nums ${isSel ? 'text-white font-semibold' : 'text-slate-500'}`}>
                          {bp > 0 ? `+${bp}` : bp}
                        </span>
                        <span className="text-[10px] text-slate-400 tabular-nums">
                          {Math.round(conv).toLocaleString('ru-RU')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Per-position impact */}
              <div className="rounded-xl border border-[#162033] bg-[#080d18] divide-y divide-[#131b2b]">
                {scenario.rows.map((r, index) => {
                  const trade = trades.find((t) => t.id === r.tradeId && t.isin === r.isin)
                    ?? trades.find((t) => t.isin === r.isin);
                  const name = trade?.instrument?.name || r.isin;
                  return (
                    <div key={r.tradeId ?? `${r.isin}-${index}`} className="flex items-center justify-between px-3.5 py-2.5 text-[13px]">
                      <span className="font-medium text-slate-200 truncate pr-3">{name}</span>
                      <span
                        className={`font-semibold tabular-nums shrink-0 ${
                          r.total >= 0 ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {formatSignedCurrency(r.total, result.currency, 0)}
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500">
                Оценка по дюрации и выпуклости, для больших сдвигов приближённая
              </p>
            </>
          ) : (
            <p className="text-[12px] text-slate-400">{SCENARIO_UNAVAILABLE_TEXT}</p>
          )}
        </div>
      </div>
    </div>
  );
}
