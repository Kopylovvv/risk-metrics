import type { CalculationResult } from '@/types/api';
import { computePortfolioScenario, formatSignedCurrency } from '@/utils/scenarios';

interface ScenarioChartProps {
  result: CalculationResult;
  selectedBp: number;
  compact?: boolean;
}

const SAMPLE_BPS = [-100, -75, -50, -25, 0, 25, 50, 75, 100];

export default function ScenarioChart({ result, selectedBp, compact = false }: ScenarioChartProps) {
  const points = SAMPLE_BPS.map((bp) => {
    const s = computePortfolioScenario(result, bp);
    return {
      bp,
      total: s?.total ?? 0,
      linear: s?.linear ?? 0,
    };
  });

  const selectedPoint = computePortfolioScenario(result, selectedBp);
  const allValues = points.flatMap((p) => [p.total, p.linear, 0]);
  const maxAbs = Math.max(...allValues.map((v) => Math.abs(v)), 1);

  const width = 320;
  const height = compact ? 82 : 120;
  const padX = 12;
  const padY = 14;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const toX = (bp: number) => padX + ((bp + 100) / 200) * innerW;
  const toY = (val: number) => padY + innerH / 2 - (val / maxAbs) * (innerH / 2);

  const curvePath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(p.bp).toFixed(1)} ${toY(p.total).toFixed(1)}`)
    .join(' ');

  const linearStart = points[0];
  const linearEnd = points[points.length - 1];

  const selX = toX(selectedBp);
  const selY = toY(selectedPoint?.total ?? 0);
  const dotPositive = (selectedPoint?.total ?? 0) >= 0;

  return (
    <div className="relative select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        role="img"
        aria-label="График зависимости изменения стоимости от сдвига ставок"
      >
        {/* Axes */}
        <line
          x1={padX}
          y1={height / 2}
          x2={width - padX}
          y2={height / 2}
          stroke="#1e293b"
          strokeWidth="1"
        />
        <line
          x1={width / 2}
          y1={padY - 4}
          x2={width / 2}
          y2={height - padY + 4}
          stroke="#1e293b"
          strokeWidth="1"
        />

        {/* Linear (DV01 only) tangent */}
        <line
          x1={toX(linearStart.bp)}
          y1={toY(linearStart.linear)}
          x2={toX(linearEnd.bp)}
          y2={toY(linearEnd.linear)}
          stroke="#475569"
          strokeWidth="1.2"
          strokeDasharray="3 3"
          opacity="0.7"
        />

        {/* Convexity curve */}
        <path
          d={curvePath}
          fill="none"
          stroke="#4f83ff"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Vertical guide to active point */}
        {selectedPoint && (
          <>
            <line
              x1={selX}
              y1={height / 2}
              x2={selX}
              y2={selY}
              stroke={dotPositive ? '#10b981' : '#ef4444'}
              strokeWidth="1"
              strokeDasharray="2 2"
              opacity="0.5"
            />
            <circle
              cx={selX}
              cy={selY}
              r="5.5"
              fill={dotPositive ? 'rgba(16, 185, 129, 0.22)' : 'rgba(239, 68, 68, 0.22)'}
            />
            <circle
              cx={selX}
              cy={selY}
              r="3"
              fill={dotPositive ? '#34d399' : '#f87171'}
              stroke="#060913"
              strokeWidth="1"
            />
          </>
        )}

        {/* Axis labels */}
        <text x={padX + 2} y={padY - 2} fill="#475569" fontSize="9.5" fontFamily="Inter, sans-serif">
          стоимость
        </text>
        <text
          x={width - padX - 2}
          y={height / 2 + 13}
          textAnchor="end"
          fill="#475569"
          fontSize="9.5"
          fontFamily="Inter, sans-serif"
        >
          ставки
        </text>

        {!compact && selectedPoint && (
          <text
            x={Math.min(Math.max(selX, 55), width - 55)}
            y={Math.max(selY - 10, 12)}
            textAnchor="middle"
            fill={dotPositive ? '#34d399' : '#f87171'}
            fontSize="10"
            fontWeight="600"
            fontFamily="Inter, sans-serif"
          >
            {formatSignedCurrency(selectedPoint.total, result.currency, 0)}
          </text>
        )}
      </svg>
    </div>
  );
}
