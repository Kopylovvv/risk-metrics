import type { CalculationResult, CalculationRow } from '@/types/api';

export const SCENARIO_BPS = [-100, -50, -10, 10, 50, 100] as const;
export const SCENARIO_UNAVAILABLE_TEXT = 'Для сценариев нужен полный расчёт по всем позициям.';
export type ScenarioBp = (typeof SCENARIO_BPS)[number];

export interface RowScenarioImpact {
  isin: string;
  tradeId: string | null;
  linear: number;
  convexity: number;
  total: number;
}

export interface PortfolioScenario {
  bp: number;
  total: number;
  linear: number;
  convexity: number;
  hasConvexityData: boolean;
  rows: RowScenarioImpact[];
}

export function computeRowImpact(row: CalculationRow, bp: number): RowScenarioImpact | null {
  if (row.status !== 'success') return null;

  const cfv = row.currentFairValue ? Number(row.currentFairValue) : NaN;
  const duration = row.durationUsed ? Number(row.durationUsed) : NaN;
  const convexity = row.convexityUsed ? Number(row.convexityUsed) : 0;

  if (!Number.isNaN(cfv) && !Number.isNaN(duration)) {
    const dy = bp * 0.0001;
    const linear = cfv * (-duration * dy);
    const conv = Number.isNaN(convexity) ? 0 : cfv * (0.5 * convexity * dy * dy);
    return {
      isin: row.isin,
      tradeId: row.tradeId,
      linear,
      convexity: conv,
      total: linear + conv,
    };
  }

  if (row.metricValue !== null) {
    const dv01 = Number(row.metricValue);
    if (!Number.isNaN(dv01)) {
      const linear = dv01 * bp;
      return {
        isin: row.isin,
        tradeId: row.tradeId,
        linear,
        convexity: 0,
        total: linear,
      };
    }
  }

  return null;
}

export function computePortfolioScenario(
  result: CalculationResult | null,
  bp: number,
): PortfolioScenario | null {
  if (!result || result.status !== 'success') return null;

  const rows: RowScenarioImpact[] = [];
  let total = 0;
  let linear = 0;
  let convexity = 0;
  let hasConvexityData = false;

  for (const row of result.results) {
    const impact = computeRowImpact(row, bp);
    if (!impact) return null;
    rows.push(impact);
    total += impact.total;
    linear += impact.linear;
    convexity += impact.convexity;
    if (row.convexityUsed !== null && Number(row.convexityUsed) !== 0) {
      hasConvexityData = true;
    }
  }

  if (rows.length === 0) return null;

  return {
    bp,
    total,
    linear,
    convexity,
    hasConvexityData,
    rows,
  };
}

export function currencySymbol(code: string | null | undefined): string {
  switch (code) {
    case 'RUB':
      return '₽';
    case 'USD':
      return '$';
    case 'EUR':
      return '€';
    case 'CNY':
      return '¥';
    default:
      return code || '₽';
  }
}

export function formatSignedCurrency(value: number, currency = 'RUB', digits = 2): string {
  const sym = currencySymbol(currency);
  const abs = Math.abs(value).toLocaleString('ru-RU', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  if (value > 0) return `+${abs} ${sym}`;
  if (value < 0) return `−${abs} ${sym}`;
  return `${abs} ${sym}`;
}

export function formatSignedNumber(value: number, digits = 2): string {
  const abs = Math.abs(value).toLocaleString('ru-RU', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  if (value > 0) return `+${abs}`;
  if (value < 0) return `−${abs}`;
  return abs;
}
