export type RevenuePoint = { month: string; revenue: number };
export type GrossProfitPoint = { month: string; grossProfit: number };
export type ProfitTrendPoint = RevenuePoint & {
    grossProfit: number;
    /** Gross margin in percent; null when the month has no revenue. */
    grossMargin: number | null;
};

const MIN_TREND_POINTS = 4;

export function grossMarginPercent(
    revenue: number,
    grossProfit: number,
): number | null {
    if (!Number.isFinite(revenue) || revenue <= 0) return null;
    return (grossProfit / revenue) * 100;
}

/**
 * Joins monthly revenue and gross profit into one chart series. Returns null
 * when the two series do not cover the same months or are too short to show
 * a trend, so the chart never pairs a month with another month's numbers.
 */
export function buildProfitTrendData(
    revenue: readonly RevenuePoint[],
    grossProfit: readonly GrossProfitPoint[],
): ProfitTrendPoint[] | null {
    const isAligned =
        revenue.length >= MIN_TREND_POINTS &&
        revenue.length === grossProfit.length &&
        revenue.every((point, index) => point.month === grossProfit[index]?.month);
    if (!isAligned) return null;
    return revenue.map((point, index) => {
        const profit = grossProfit[index]!.grossProfit;
        return {
            ...point,
            grossProfit: profit,
            grossMargin: grossMarginPercent(point.revenue, profit),
        };
    });
}

const percentFormatter = new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
});

export function formatMarginPercent(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return '-';
    return `${percentFormatter.format(value)}%`;
}
