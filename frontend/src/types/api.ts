export interface Instrument {
  isin: string;
  name: string | null;
  instrumentType: string;
  currency: string;
  settlementCurrency: string | null;
  nominal: string | null;
  pricePct: string | null;
  accruedInterest: string | null;
  couponType: 'fixed' | 'floating' | 'zero' | null;
  couponFrequency: number | null;
  dataAsOf: string | null;
  provider: string | null;
}

export interface InstrumentSearchItem {
  isin: string;
  name: string;
  shortName: string | null;
  currency: string | null;
}

export interface Trade {
  id: string;
  isin: string;
  quantity: number;
  instrument: Instrument | null;
  createdAt: string;
  updatedAt: string;
}

export interface Workspace {
  id: string;
  revision: number;
  trades: Trade[];
  lastCalculationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceCreated extends Workspace {
  csrfToken: string;
}

export type MissingMarketField =
  | 'quote'
  | 'nominal'
  | 'price_pct'
  | 'accrued_interest'
  | 'duration_mod'
  | 'convexity'
  | 'coupon_frequency';

export interface CalculationRow {
  tradeId: string | null;
  isin: string;
  quantity: number;
  status: 'success' | 'failed';
  errorCode: string | null;
  missingMarketFields?: MissingMarketField[];
  provider: string | null;
  dataAsOf: string | null;
  currency: string | null;
  settlementCurrency: string | null;
  fxSource: string | null;
  fxRateDate: string | null;
  // источник не ответил, взяты ранее сохранённые данные; null в старых расчётах
  marketDataFallback: boolean | null;
  fxRateFallback: boolean | null;
  nominalUsed: string | null;
  pricePctUsed: string | null;
  accruedInterestUsed: string | null;
  fxRateUsed: string | null;
  currentFairValue: string | null;
  durationUsed: string | null;
  convexityUsed: string | null;
  metricValue: string | null;
}

export interface CalculationResult {
  id: string;
  workspaceId: string;
  workspaceRevision: number;
  measureCode: string;
  methodologyVersion: string;
  valuationDate: string;
  status: 'success' | 'partial' | 'failed';
  totalValue: string | null;
  currency: string;
  results: CalculationRow[];
  createdAt: string;
  completedAt: string | null;
}

export type CalculationSummary = Pick<CalculationResult,
  'id' | 'workspaceRevision' | 'valuationDate' | 'status' | 'totalValue' | 'currency'
  | 'methodologyVersion' | 'createdAt' | 'completedAt'
> & {
  positions: number;
  failedPositions: number;
  isCurrent: boolean;
};

export interface CalculationHistoryPage {
  items: CalculationSummary[];
  total: number;
}

type ComparedQuote = { dataAsOf: string; pricePct: string | null };
type ComparedRate = { rateDate: string; rateToRub: string };

export interface CalculationSourceComparison {
  comparedAsOf: string;
  savedTotal: string | null;
  currentTotal: string | null;
  rows: {
    isin: string;
    saved: ComparedQuote | null;
    current: ComparedQuote | null;
    currentOrigin: 'source' | 'db' | null;
    currentError: string | null;
    savedFx: ComparedRate | null;
    currentFx: ComparedRate | null;
    currentFxOrigin: 'source' | 'db' | null;
    currentFxError: string | null;
    currentDv01Error: string | null;
  }[];
}

export interface ApiErrorDetail {
  field: string | null;
  message: string;
}

export interface ApiError {
  status: number;
  code: string;
  message: string;
  details: ApiErrorDetail[];
  requestId: string | null;
}
