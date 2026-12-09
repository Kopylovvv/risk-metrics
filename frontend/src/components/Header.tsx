import { useState, useRef, useEffect } from 'react';
import { formatCalendarDate } from '@/utils/helpers';

export type AppTab = 'portfolio' | 'history';

interface HeaderProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  historyCount: number | null;
  valuationDate: string | null;
  isTestStand?: boolean;
  onShowMethodology?: () => void;
}

export default function Header({
  activeTab,
  onTabChange,
  historyCount,
  valuationDate,
  isTestStand = false,
  onShowMethodology,
}: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function onPointerDown(e: PointerEvent) {
      if (e.target instanceof Node && !menuRef.current?.contains(e.target)) {
        setMenuOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setMenuOpen(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const [todayFormatted] = useState(() =>
    new Intl.DateTimeFormat('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(new Date()),
  );

  const formattedDate = valuationDate
    ? formatCalendarDate(valuationDate)
    : todayFormatted;

  const shortDate = formattedDate.slice(0, 5);

  return (
    <header className="sticky top-0 z-30 border-b border-[#131b2c] bg-[#060913]/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-3 px-4 sm:px-6">
        {/* Left: Logo + Tabs */}
        <div className="flex items-center gap-5 min-w-0">
          <button
            type="button"
            onClick={() => onTabChange('portfolio')}
            className="flex items-center gap-2.5 text-left cursor-pointer group shrink-0"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1d2b47] bg-[#0e1628] text-blue-400 transition-colors group-hover:border-blue-500/40">
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 3v18h18" />
                <path d="M6 17c3-5 7-8 14-10" strokeDasharray="2.5 2.5" opacity="0.45" />
                <path d="M6 13c3-4.5 7-7.5 14-9.5" />
              </svg>
            </div>
            <span className="text-[15px] font-semibold tracking-tight text-slate-100">
              Риск-модуль
            </span>
          </button>

          {/* Desktop navigation tabs */}
          <nav aria-label="Разделы" className="hidden sm:flex items-center gap-1">
            <button
              type="button"
              onClick={() => onTabChange('portfolio')}
              aria-current={activeTab === 'portfolio' ? 'page' : undefined}
              className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors cursor-pointer ${
                activeTab === 'portfolio'
                  ? 'bg-[#141e33] text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-[#0e1524]'
              }`}
            >
              Портфель
            </button>
            <button
              type="button"
              onClick={() => onTabChange('history')}
              aria-current={activeTab === 'history' ? 'page' : undefined}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-[#141e33] text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-[#0e1524]'
              }`}
            >
              <span>История</span>
              {historyCount !== null && historyCount > 0 && (
                <span
                  className={`inline-flex h-5 min-w-5 items-center justify-center rounded-md px-1.5 text-[11px] font-semibold tabular-nums ${
                    activeTab === 'history'
                      ? 'bg-[#213152] text-blue-200'
                      : 'bg-[#151e30] text-slate-300'
                  }`}
                >
                  {historyCount}
                </span>
              )}
            </button>
          </nav>
        </div>

        {/* Right: Date, Stand badge, mobile history icon, menu */}
        <div className="flex items-center gap-2.5 shrink-0">
          {/* Desktop valuation date */}
          {activeTab === 'portfolio' && (
            <div className="hidden md:flex items-center gap-2 text-[12px]">
              <span className="text-slate-400">Дата оценки</span>
              <span className="font-semibold text-slate-100 tabular-nums">{formattedDate}</span>
            </div>
          )}

          {/* Mobile valuation date pill */}
          <span className="sm:hidden inline-flex items-center gap-1 rounded-full border border-[#1d2b47] bg-[#0e1628] px-2.5 py-1 text-[11px] font-medium text-blue-300 tabular-nums">
            {shortDate}
          </span>

          {/* Mobile history icon button */}
          <button
            type="button"
            onClick={() => onTabChange(activeTab === 'history' ? 'portfolio' : 'history')}
            aria-label={activeTab === 'history' ? 'Вернуться в портфель' : 'История расчётов'}
            className={`sm:hidden relative flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
              activeTab === 'history'
                ? 'border-blue-500/40 bg-[#142038] text-blue-300'
                : 'border-[#1a2336] bg-[#0b101d] text-slate-400 hover:text-slate-200'
            }`}
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <polyline points="12 7 12 12 15 14" />
            </svg>
            {historyCount !== null && historyCount > 0 && (
              <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[9px] font-bold text-white tabular-nums">
                {historyCount}
              </span>
            )}
          </button>

          {/* Stand badge (desktop) */}
          {(isTestStand || import.meta.env.VITE_USE_MOCKS === 'true') && (
            <span className="hidden sm:inline-flex items-center rounded-full border border-[#1e293d] bg-[#0b101d] px-3 py-1 text-[12px] font-medium text-slate-300">
              {import.meta.env.VITE_USE_MOCKS === 'true' ? 'Тестовый стенд (mock)' : 'Тестовый стенд'}
            </span>
          )}

          {/* Overflow menu button */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              aria-label="Дополнительно"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-[#101727] hover:text-slate-200 transition-colors cursor-pointer"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="5" cy="12" r="1.75" />
                <circle cx="12" cy="12" r="1.75" />
                <circle cx="19" cy="12" r="1.75" />
              </svg>
            </button>

            {menuOpen && (
              <div className="absolute right-0 top-full mt-2 w-60 rounded-xl border border-[#1d2942] bg-[#0b101d] p-2 shadow-xl shadow-black/50 z-40">
                <div className="px-3 py-2 border-b border-[#141d31] mb-1">
                  <p className="text-[12px] font-medium text-slate-200">Риск-аналитик</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">Дата оценки: {formattedDate}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onTabChange(activeTab === 'portfolio' ? 'history' : 'portfolio');
                  }}
                  className="w-full text-left rounded-lg px-3 py-2 text-[12px] text-slate-300 hover:bg-[#141d31] hover:text-white transition-colors cursor-pointer sm:hidden"
                >
                  {activeTab === 'portfolio' ? 'Открыть историю расчётов' : 'Перейти в портфель'}
                </button>
                {onShowMethodology && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onShowMethodology();
                    }}
                    className="w-full text-left rounded-lg px-3 py-2 text-[12px] text-slate-300 hover:bg-[#141d31] hover:text-white transition-colors cursor-pointer"
                  >
                    Методика расчёта dv01-v2
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
