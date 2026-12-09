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
  compact?: boolean;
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

type SearchPanel = 'closed' | 'filters' | 'search';

export default function InstrumentSearch({
  value,
  selected,
  error,
  disabled,
  loadingInstrument,
  compact = false,
  onChange,
  onBlur,
  onSelect,
}: InstrumentSearchProps) {
  const [currencies, setCurrencies] = useState<string[]>([]);
  const [panel, setPanel] = useState<SearchPanel>('closed');
  const [activeIndex, setActiveIndex] = useState(-1);
  const [result, setResult] = useState<SearchResult | null>(null);
  const options = useRef<HTMLUListElement>(null);

  const query = value.trim().replace(/\s+/g, ' ');
  const canSearch = query.length >= 2;
  const showDropdown = panel !== 'closed' && !disabled;
  const showResults = panel === 'search' && !disabled && canSearch;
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

  function openSearch() {
    setPanel('search');
    setActiveIndex(-1);
  }

  function close() {
    setPanel('closed');
    setActiveIndex(-1);
  }

  function toggleCurrency(code: string) {
    setCurrencies((selectedCodes) =>
      selectedCodes.includes(code)
        ? selectedCodes.filter((item) => item !== code)
        : [...selectedCodes, code],
    );
    setPanel('filters');
    setActiveIndex(-1);
  }

  function choose(item: InstrumentSearchItem) {
    close();
    onSelect(item);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && panel !== 'closed') {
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
      openSearch();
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
      {!compact && (
        <label htmlFor="isin-input" className="mb-1.5 block text-[12px] text-slate-400">
          Название или ISIN
        </label>
      )}
      <div className="relative">
        <input
          id="isin-input"
          role="combobox"
          aria-label="Название или ISIN"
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
          onFocus={openSearch}
          onClick={openSearch}
          onChange={(event) => {
            openSearch();
            onChange(event.target.value);
          }}
          onKeyDown={handleKeyDown}
          placeholder="ISIN, например RU000A1038V6"
          className={`rm-input w-full px-3 ${compact ? 'h-9 text-[12.5px]' : 'py-2.5 text-[13px]'} ${
            error ? 'border-red-500/80 focus:border-red-500' : ''
          } ${loadingInstrument ? 'pr-8' : ''}`}
        />
        {loadingInstrument && (
          <div aria-hidden="true" className="absolute right-2.5 top-1/2 -translate-y-1/2">
            <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-blue-400 border-t-transparent" />
          </div>
        )}
      </div>

      {!compact && selected && (
        <p title={selected.name} className="mt-1 truncate text-[11px] text-slate-400">
          {selected.shortName || selected.name}
        </p>
      )}

      {(showDropdown || !compact) && (
        <div
          className={
            compact
              ? 'absolute left-0 top-full z-30 mt-1.5 w-80 overflow-hidden rounded-xl border border-[#22304a] bg-[#0c1220] shadow-2xl shadow-black/70'
              : 'mt-2'
          }
        >
          {/* Currency filter */}
          <div
            role="group"
            aria-label="Валюта облигации"
            className={compact ? 'border-b border-[#162033] px-3 py-2' : ''}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">
                Валюты{currencies.length === 0 ? ': Все' : ''}
              </span>
              <div className="flex items-center gap-1">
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
                      className={`inline-grid h-7 w-7 cursor-pointer place-items-center rounded-md border text-[12px] leading-none transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        pressed
                          ? 'border-blue-500/60 bg-blue-500/20 text-blue-200 font-semibold'
                          : 'border-[#1d283f] bg-[#101727] text-slate-300 hover:bg-[#172238]'
                      }`}
                    >
                      {symbol}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Search dropdown results */}
          {showResults && (
            <div
              className={
                compact
                  ? ''
                  : 'absolute left-0 top-full z-30 mt-1.5 w-full overflow-hidden rounded-xl border border-[#22304a] bg-[#0c1220] shadow-2xl shadow-black/70'
              }
            >
              {items.length > 0 ? (
                <ul
                  id={OPTIONS_ID}
                  ref={options}
                  role="listbox"
                  aria-label="Найденные облигации"
                  className="max-h-56 overflow-y-auto divide-y divide-[#141d31]"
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
                      className={`cursor-pointer px-3 py-2 transition-colors hover:bg-[#141f35] ${
                        index === activeIndex ? 'bg-[#141f35]' : ''
                      }`}
                    >
                      <div className="truncate text-[12.5px] font-medium text-slate-200">
                        {item.shortName || item.name}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                        <span className="font-mono">{item.isin}</span>
                        {item.currency && (
                          <span className="rounded bg-[#162033] px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                            {item.currency}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div role="status" className="px-3 py-2.5 text-[11.5px] text-slate-400">
                  {!current && 'Ищем облигации…'}
                  {current?.failed && 'Справочник недоступен. Полный ISIN можно ввести вручную.'}
                  {current && !current.failed && 'Облигации не найдены.'}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
