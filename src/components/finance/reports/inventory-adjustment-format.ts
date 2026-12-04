import { formatQuantity, formatRupiah } from '@/lib/utils/utils';

/** "+Rp 1.000" / "−Rp 1.000" / "Rp 0" — the sign carries the direction. */
export function formatSignedRupiah(value: number): string {
    if (value > 0) return `+${formatRupiah(value)}`;
    if (value < 0) return `−${formatRupiah(Math.abs(value))}`;
    return formatRupiah(0);
}

export function formatSignedQuantity(value: number, unit: string): string {
    const sign = value > 0 ? '+' : value < 0 ? '−' : '';
    return `${sign}${formatQuantity(Math.abs(value))} ${unit}`;
}

export function signedToneClass(value: number): string {
    if (value > 0) return 'text-emerald-600';
    if (value < 0) return 'text-red-600';
    return 'text-muted-foreground';
}

export function sourceHref(
    sourceType: 'STOCK_OPNAME' | 'STOCK_ADJUSTMENT',
    sourceId: string | null,
): string {
    return sourceType === 'STOCK_OPNAME' && sourceId
        ? `/warehouse/opname/${sourceId}`
        : '/warehouse/inventory/history';
}

export function stockCardHref(
    productVariantId: string,
    effectiveDate: string,
): string {
    return `/warehouse/inventory/${productVariantId}?tab=ledger&startDate=${effectiveDate}&endDate=${effectiveDate}`;
}
