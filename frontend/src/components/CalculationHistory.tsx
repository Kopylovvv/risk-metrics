import { useEffect, useId, useRef, useState } from 'react';
import { getErrorMessage, listCalculations } from '@/api/client';
import type { CalculationSummary } from '@/types/api';
import { formatCalendarDate, formatNumber } from '@/utils/helpers';

const savedAtFormat = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeStyle: 'medium',
  timeZone: 'Europe/Moscow',
});

const statusText: Record<CalculationSummary['status'], string> = {
  success: 'Полный расчёт',
  partial: 'Частичный расчёт',
  failed: 'Ошибка расчёта',
};

interface CalculationHistoryProps {
  workspaceId: string;
  activeCalculationId?: string | null;
  latestCalculationId?: string | null;
  onOpen: (id: string) => void | Promise<void>;
  busy?: boolean;
}

interface HistoryPage {
  items: CalculationSummary[];
  total: number;
  nextOffset: number;
}

function HistoryList({
  workspaceId,
  activeCalculationId,
  onOpen,
  busy,
}: Omit<CalculationHistoryProps, 'latestCalculationId'>) {
  const [page, setPage] = useState<HistoryPage>({ items: [], total: 0, nextOffset: 0 });
  const [request, setRequest] = useState({ offset: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openingError, setOpeningError] = useState<{ id: string; message: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    listCalculations(workspaceId, request.offset, signal)
      .then(({ items, total }) => {
        if (signal.aborted) return;
        setPage((previous) => {
          const knownIds = new Set(previous.items.map((item) => item.id));
          return {
            items: [...previous.items, ...items.filter((item) => !knownIds.has(item.id))],
            total,
            nextOffset: items.length ? request.offset + items.length : total,
          };
        });
      })
      .catch((cause) => {
        if (!signal.aborted) setError(getErrorMessage(cause));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [workspaceId, request]);

  function loadPage(offset: number) {
    setLoading(true);
    setError(null);
    setRequest({ offset });
  }

  async function openCalculation(id: string) {
    setOpeningError(null);
    try {
      await onOpen(id);
    } catch (cause) {
      setOpeningError({ id, message: getErrorMessage(cause) });
    }
  }

  return (
    <div className="space-y-3 px-4 py-3 sm:px-5">
      {page.items.length > 0 && (
        <ul className="divide-y divide-[#162033]" aria-label="Сохранённые расчёты">
          {page.items.map((item) => {
            const valuationDate = formatCalendarDate(item.valuationDate);
            const savedTimestamp = item.completedAt ?? item.createdAt;
            const savedAt = savedAtFormat.format(new Date(savedTimestamp));
            const isActive = item.id === activeCalculationId;
            const total = item.status === 'success' && item.totalValue !== null
              ? `${formatNumber(Number(item.totalValue))} ${item.currency}`
              : 'Без итога';

            return (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-200">
                    Оценка <time dateTime={item.valuationDate}>{valuationDate}</time>
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Сохранён <time dateTime={savedTimestamp}>{savedAt} МСК</time>
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <div className="min-w-0 text-right">
                    <p className="text-sm font-medium tabular-nums text-slate-200">{total}</p>
                    <p className="mt-0.5 text-xs text-slate-400">{statusText[item.status]}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={`${isActive ? 'Открыт' : 'Открыть'} расчёт на ${valuationDate}, сохранённый ${savedAt} МСК`}
                    aria-current={isActive ? 'true' : undefined}
                    disabled={busy || isActive}
                    onClick={() => void openCalculation(item.id)}
                    className="rounded-md border border-[#263653] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#17243a] disabled:cursor-default disabled:border-transparent disabled:text-slate-400"
                  >
                    {isActive ? 'Открыт' : 'Открыть'}
                  </button>
                </div>
                {openingError?.id === item.id && (
                  <p role="alert" className="w-full text-xs text-red-300">
                    Не удалось открыть расчёт. {openingError.message}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!loading && !error && page.total === 0 && (
        <p className="text-sm text-slate-400">Сохранённых расчётов пока нет.</p>
      )}
      {loading && <p role="status" className="text-sm text-slate-400">Загружаем историю…</p>}
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-red-300">Не удалось загрузить историю. {error}</p>
          <button
            type="button"
            className="rounded-md border border-[#263653] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-[#17243a]"
            onClick={() => loadPage(request.offset)}
          >
            Повторить
          </button>
        </div>
      )}
      {!loading && !error && page.nextOffset < page.total && (
        <button
          type="button"
          className="rounded-md border border-[#263653] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-[#17243a]"
          onClick={() => loadPage(page.nextOffset)}
        >
          Показать ещё
        </button>
      )}
    </div>
  );
}

export default function CalculationHistory({
  workspaceId,
  latestCalculationId,
  activeCalculationId,
  onOpen,
  busy = false,
}: CalculationHistoryProps) {
  const [expanded, setExpanded] = useState(false);
  const historyId = useId();
  const controlRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!expanded) return;

    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !controlRef.current?.contains(event.target)) {
        setExpanded(false);
      }
    }

    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setExpanded(false);
      triggerRef.current?.focus();
    }

    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', dismissOnEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('keydown', dismissOnEscape);
    };
  }, [expanded]);

  async function openSavedCalculation(id: string) {
    await onOpen(id);
    setExpanded(false);
  }

  return (
    <div
      ref={controlRef}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          setExpanded(false);
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={expanded}
        aria-controls={historyId}
        className="flex min-h-9 items-center gap-2 rounded-lg border border-[#263653] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#17243a]"
        onClick={() => setExpanded((open) => !open)}
      >
        История расчётов
        <svg
          aria-hidden="true"
          className={expanded ? 'h-4 w-4 rotate-180 text-slate-400' : 'h-4 w-4 text-slate-400'}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      <div
        id={historyId}
        role="region"
        aria-label="История расчётов"
        hidden={!expanded}
        className="absolute inset-x-0 top-full z-30 mt-2 max-h-[min(60dvh,26rem)] overflow-y-auto overscroll-contain rounded-xl border border-[#263653] bg-[#0c121e] shadow-lg sm:left-auto sm:w-96"
      >
        {expanded && (
          <HistoryList
            key={`${workspaceId}:${latestCalculationId ?? ''}`}
            workspaceId={workspaceId}
            activeCalculationId={activeCalculationId}
            onOpen={openSavedCalculation}
            busy={busy}
          />
        )}
      </div>
    </div>
  );
}
