const PERCENT_DECIMALS = 1;

export function roundTo(value: number, digits: number): number {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
}

/** part as a percentage of whole, one decimal; null when whole is not positive. */
export function percentOf(part: number, whole: number): number | null {
    if (whole <= 0) return null;
    return roundTo((part * 100) / whole, PERCENT_DECIMALS);
}

export function sumBy<T>(
    items: readonly T[],
    valueOf: (item: T) => number,
): number {
    return items.reduce((total, item) => total + valueOf(item), 0);
}
