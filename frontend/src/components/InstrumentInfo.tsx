import type { Instrument } from '@/types/api';

interface InstrumentInfoProps {
  instrument: Instrument | null;
  onClose?: () => void;
}

export default function InstrumentInfo({ instrument, onClose }: InstrumentInfoProps) {
  if (!instrument) return null;

  const isFloating = instrument.couponType === 'floating';
  const couponTypeText =
    instrument.couponType === 'floating'
      ? 'Floating (Плавающий)'
      : instrument.couponType === 'fixed'
        ? 'Fixed (Фиксированный)'
        : instrument.couponType === 'zero'
          ? 'Zero (Бескупонный)'
          : '—';

  return (
    <div className="rm-card p-5">
      <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-[#141d31]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-[13px] font-semibold text-slate-200 truncate">
            {instrument.name ?? instrument.isin}
          </span>
          <span className="rounded bg-[#162033] px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-300">
            {instrument.currency}
          </span>
          <span className="font-mono text-[12px] text-blue-400">{instrument.isin}</span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть карточку инструмента"
            className="rounded-lg p-1 text-slate-400 hover:bg-[#141e33] hover:text-slate-200 transition-colors cursor-pointer"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4 text-[13px]">
        <div>
          <span className="block text-[11px] text-slate-500 mb-0.5">Тип купона</span>
          <span className="font-medium text-slate-100">{couponTypeText}</span>
        </div>

        <div>
          <span className="block text-[11px] text-slate-500 mb-0.5">Номинал</span>
          <span className="font-medium text-slate-100 tabular-nums">
            {instrument.nominal
              ? `${Number(instrument.nominal).toLocaleString('ru-RU')} ${instrument.currency}`
              : '—'}
          </span>
        </div>

        <div>
          <span className="block text-[11px] text-slate-500 mb-0.5">Чистая цена</span>
          <span className="font-medium text-slate-100 tabular-nums">
            {instrument.pricePct ? `${instrument.pricePct}%` : '—'}
          </span>
        </div>

        <div>
          <span className="block text-[11px] text-slate-500 mb-0.5">НКД</span>
          <span className="font-medium text-slate-100 tabular-nums">
            {instrument.accruedInterest
              ? `${Number(instrument.accruedInterest).toLocaleString('ru-RU', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })} ${instrument.currency}`
              : '—'}
          </span>
        </div>

        <div>
          <span className="block text-[11px] text-slate-500 mb-0.5">Купонов в год</span>
          <span className="font-medium text-slate-100 tabular-nums">
            {instrument.couponFrequency ?? '—'}
          </span>
        </div>

        <div>
          <span className="block text-[11px] text-slate-500 mb-0.5">Источник</span>
          <span className="font-medium text-slate-100">
            {instrument.provider === 'moex'
              ? 'Мосбиржа'
              : instrument.provider === 'test'
                ? 'TEST (демо)'
                : instrument.provider ?? '—'}
            {instrument.dataAsOf ? ` · ${instrument.dataAsOf}` : ''}
          </span>
        </div>
      </div>

      {(isFloating || instrument.currency !== 'RUB') && (
        <div className="mt-4 flex flex-wrap gap-2 text-[11.5px] text-slate-400">
          {isFloating && (
            <span className="rounded-lg border border-blue-500/20 bg-blue-500/10 px-3 py-1.5 text-blue-300">
              Floating: Duration = 1 / частота выплат, Convexity = 0
            </span>
          )}
          {instrument.currency !== 'RUB' && (
            <span className="rounded-lg border border-[#1d2942] bg-[#080d18] px-3 py-1.5 text-slate-300">
              Пересчёт в RUB по курсу ЦБ РФ на дату котировки
            </span>
          )}
        </div>
      )}
    </div>
  );
}
