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
 * Builds the chart series on the gross-profit months (completed months only)
 * and looks up revenue for the same month. Returns null when the series is
 * too short or a month has no revenue point, so the chart never pairs a
 * month with another month's numbers.
 */
export function buildProfitTrendData(
    revenue: readonly RevenuePoint[],
    grossProfit: readonly GrossProfitPoint[],
): ProfitTrendPoint[] | null {
    if (grossProfit.length < MIN_TREND_POINTS) return null;
    const revenueByMonth = new Map(revenue.map((point) => [point.month, point.revenue]));
    if (!grossProfit.every((point) => revenueByMonth.has(point.month))) return null;
    return grossProfit.map((point) => {
        const monthRevenue = revenueByMonth.get(point.month)!;
        return {
            month: point.month,
            revenue: monthRevenue,
            grossProfit: point.grossProfit,
            grossMargin: grossMarginPercent(monthRevenue, point.grossProfit),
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
