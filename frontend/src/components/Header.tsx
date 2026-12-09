import type { ReactNode } from 'react';

export default function Header({ history }: { history: ReactNode }) {
  return (
    <header className="bg-[#0b0f1a] border-b border-[#182235]">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3.5 sm:flex-nowrap sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#1e2d4a] bg-[#111a2e] shadow-inner">
            <svg
              className="w-5 h-5 text-blue-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {/* сдвиг кривой доходности на 1 bp: то, что измеряет DV01 */}
              <path d="M3 3v18h18" />
              <path d="M6 18c2.5-4.5 6-7.5 14-9" strokeDasharray="2.2 2.4" opacity="0.55" />
              <path d="M6 14c2.5-4.5 6-7.5 14-9" />
            </svg>
          </div>
          <div>
            <h1 className="text-[15px] font-semibold tracking-tight text-white leading-tight">
              Система расчёта рыночного риска
            </h1>
            <p className="text-[12px] text-slate-400 leading-tight">
              Модуль оценки гипотетических сделок (MVP)
            </p>
          </div>
        </div>

        <div className="relative flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:shrink-0 sm:flex-nowrap">
          {import.meta.env.VITE_USE_MOCKS === 'true' && (
            <span className="text-[11px] text-amber-400/80 bg-amber-400/10 border border-amber-400/20 rounded px-2 py-0.5">
              mock
            </span>
          )}
          <div className="flex items-center gap-2 bg-[#101726] border border-[#1e2a3f] rounded-lg px-3.5 py-1.5 text-xs text-slate-300 font-medium">
            <svg
              className="w-3.5 h-3.5 text-slate-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
            <span>Риск-аналитик</span>
          </div>
          {history}
        </div>
      </div>
    </header>
  );
}
