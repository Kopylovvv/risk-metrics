import { useEffect, useRef, useState } from 'react';
import type { InstrumentSearchItem } from '@/types/api';
import { searchInstruments } from '@/api/client';

const CURRENCIES = [
  { code: 'RUB', symbol: '₽', name: 'Российский рубль' },
  { code: 'USD', symbol: '$', name: 'Доллар США' },
  { code: 'EUR', symbol: '€', name: 'Евро' },
  { code: 'CNY', symbol: '¥', name: 'Китайский юань' },
];
const OPTIONS_ID = 'instrument-options';

interface InstrumentSearchProps {
  value: string;
  selected: InstrumentSearchItem | null;
  error: string | null;
  disabled: boolean;
  loadingInstrument: boolean;
  onChange: (value: string) => void;
  onBlur: (value: string) => void;
  onSelect: (item: InstrumentSearchItem) => void;
}

interface SearchResult {
  query: string;
  currencies: readonly string[];
  items: InstrumentSearchItem[];
  failed: boolean;
}

export default function InstrumentSearch({
  value,
  selected,
  error,
  disabled,
  loadingInstrument,
  onChange,
  onBlur,
  onSelect,
}: InstrumentSearchProps) {
  const [currencies, setCurrencies] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [result, setResult] = useState<SearchResult | null>(null);
  const options = useRef<HTMLUListElement>(null);

  const query = value.trim().replace(/\s+/g, ' ');
  const canSearch = query.length >= 2;
  const showResults = open && !disabled && canSearch;
  const current = result?.query === query && result.currencies === currencies ? result : null;
  const items = showResults ? current?.items ?? [] : [];
  const activeOption = items[activeIndex];

  useEffect(() => {
    if (!showResults) return;

    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const found = await searchInstruments(query, currencies, request.signal);
        if (!request.signal.aborted) {
          setResult({ query, currencies, items: found, failed: false });
        }
      } catch {
        if (!request.signal.aborted) {
          setResult({ query, currencies, items: [], failed: true });
        }
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      request.abort();
    };
  }, [currencies, query, showResults]);

  function show() {
    setOpen(true);
    setActiveIndex(-1);
  }

  function close() {
    setOpen(false);
    setActiveIndex(-1);
  }

  function toggleCurrency(code: string) {
    close();
    setCurrencies((selected) => selected.includes(code)
      ? selected.filter((item) => item !== code)
      : [...selected, code]);
  }

  function choose(item: InstrumentSearchItem) {
    close();
    onSelect(item);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && showResults) {
      event.preventDefault();
      close();
      return;
    }

    if (event.key === 'Enter' && activeOption) {
      event.preventDefault();
      choose(activeOption);
      return;
    }

    const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (direction === 0 || !canSearch) return;
    event.preventDefault();
    if (!showResults) {
      show();
      return;
    }
    if (items.length === 0) return;

    const nextIndex =
      activeIndex < 0 && direction < 0
        ? items.length - 1
        : (activeIndex + direction + items.length) % items.length;
    setActiveIndex(nextIndex);
    options.current?.children[nextIndex]?.scrollIntoView({ block: 'nearest' });
  }

  return (
    <div
      className="relative"
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        close();
        onBlur(value);
      }}
    >
      <label htmlFor="isin-input" className="mb-1 block text-[11px] text-slate-400">
        Название или ISIN
      </label>
      <div className="relative">
        <input
          id="isin-input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={items.length > 0}
          aria-busy={showResults && !current}
          aria-controls={items.length > 0 ? OPTIONS_ID : undefined}
          aria-activedescendant={activeOption ? `${OPTIONS_ID}-${activeIndex}` : undefined}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'isin-error' : undefined}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          type="text"
          maxLength={64}
          value={value}
          onFocus={show}
          onClick={show}
          onChange={(event) => {
            show();
            onChange(event.target.value);
          }}
          onKeyDown={handleKeyDown}
          placeholder="ОФЗ 26238"
          className={`w-full rounded-md border bg-[#080d16] px-3 py-2 text-[13px] text-white
            placeholder:text-slate-600 transition-colors focus:outline-none focus:border-blue-500
            ${error ? 'border-red-500/80' : 'border-[#1a253a]'}`}
        />
        {loadingInstrument && (
          <div
            aria-hidden="true"
            className="absolute right-2.5 top-1/2 -translate-y-1/2"
          >
            <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-blue-400 border-t-transparent" />
          </div>
        )}
      </div>
      {selected && (
        <p title={selected.name} className="mt-1 truncate text-[11px] text-slate-400">
          {selected.shortName || selected.name}
        </p>
      )}
      <div role="group" aria-label="Валюта облигации" className="mt-2" onFocus={close}>
        <div className="flex items-center justify-between gap-1">
          <span className="text-[11px] text-slate-400">Валюты</span>
          {currencies.length === 0 && <span className="text-[11px] text-slate-400">Все</span>}
        </div>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {CURRENCIES.map(({ code, symbol, name }) => {
            const pressed = currencies.includes(code);
            return (
              <button
                key={code}
                type="button"
                aria-label={`${name} (${code})`}
                title={`${name} (${code})`}
                aria-pressed={pressed}
                disabled={disabled}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => toggleCurrency(code)}
                className={`inline-grid h-10 w-10 cursor-pointer place-items-center rounded-md border text-sm leading-none
                  transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400
                  disabled:cursor-not-allowed disabled:opacity-50 sm:h-8 sm:w-8
                  ${pressed
                    ? 'border-emerald-500/60 bg-emerald-950 text-emerald-200 font-semibold hover:bg-emerald-900'
                    : 'border-[#253451] bg-[#111b30] text-slate-200 hover:bg-[#1b2a46]'}`}
              >
                {symbol}
              </button>
            );
          })}
        </div>
      </div>
      {showResults && (
        <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-md border border-[#1e2a3f] bg-[#0f1728] shadow-lg">
          {items.length > 0 ? (
            <ul
              id={OPTIONS_ID}
              ref={options}
              role="listbox"
              aria-label="Найденные облигации"
              className="max-h-56 overflow-y-auto"
            >
              {items.map((item, index) => (
                <li
                  key={item.isin}
                  id={`${OPTIONS_ID}-${index}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={index === activeIndex}
                  title={item.name}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(item)}
                  className={`cursor-pointer border-b border-[#1a253a] px-3 py-2 last:border-b-0 hover:bg-[#142036]
                    ${index === activeIndex ? 'bg-[#142036]' : ''}`}
                >
                  <div className="truncate text-[12px] text-slate-200">{item.name}</div>
                  <div className="mt-0.5 flex flex-wrap justify-between font-mono text-[11px] text-slate-400">
                    <span>{item.isin}</span>
                    {item.currency && <span>{item.currency}</span>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div role="status" className="px-3 py-2 text-[11px] text-slate-300">
              {!current && 'Ищем облигации…'}
              {current?.failed && 'Справочник недоступен. Полный ISIN можно ввести вручную.'}
              {current && !current.failed && 'Облигации не найдены.'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
