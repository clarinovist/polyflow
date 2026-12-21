/**
 * Jadwal penyusutan garis lurus per aset, dipakai bersama oleh laporan Daftar
 * Aset Tetap, ringkasan daftar aset, dan proses "Jalankan Penyusutan".
 *
 * Konvensi: penyusutan dimulai pada bulan perolehan (bulan WIB tanggal
 * perolehan dihitung sebagai bulan ke-1) dan berhenti setelah umur manfaat
 * habis. Akumulasi dibulatkan ke 2 desimal dan bulan terakhir menyerap sisa
 * pembulatan, sehingga total penyusutan = harga perolehan - nilai sisa.
 */
import { toBusinessDateString } from '@/lib/utils/timezone';

const MONTHS_PER_YEAR = 12;
const CENTS = 100;

export interface DepreciableAsset {
    purchaseDate: Date | string;
    purchaseValue: number;
    scrapValue: number;
    usefulLifeMonths: number;
}

export interface DepreciationSnapshot {
    depreciableAmount: number;
    monthlyDepreciation: number;
    monthsUsed: number;
    accumulatedDepreciation: number;
    bookValue: number;
    isFullyDepreciated: boolean;
}

function roundToCents(value: number): number {
    return Math.round(value * CENTS) / CENTS;
}

/** Indeks bulan WIB (tahun*12 + bulan-1) dari sebuah instan. */
export function businessMonthIndex(date: Date | string): number {
    const [year, month] = toBusinessDateString(date).split('-').map(Number);
    return year * MONTHS_PER_YEAR + (month - 1);
}

/** Indeks bulan dari tahun & bulan kalender (bulan 1..12). */
export function monthIndexOf(year: number, month: number): number {
    return year * MONTHS_PER_YEAR + (month - 1);
}

function depreciableAmountOf(asset: DepreciableAsset): number {
    return Math.max(0, asset.purchaseValue - asset.scrapValue);
}

function monthsUsedAt(asset: DepreciableAsset, monthIndex: number): number {
    if (asset.usefulLifeMonths <= 0) return 0;
    const elapsed = monthIndex - businessMonthIndex(asset.purchaseDate) + 1;
    return Math.min(Math.max(elapsed, 0), asset.usefulLifeMonths);
}

function accumulatedAt(asset: DepreciableAsset, monthIndex: number): number {
    const depreciable = depreciableAmountOf(asset);
    const months = monthsUsedAt(asset, monthIndex);
    if (months <= 0 || depreciable <= 0) return 0;
    if (months >= asset.usefulLifeMonths) return roundToCents(depreciable);
    return roundToCents((depreciable / asset.usefulLifeMonths) * months);
}

/** Posisi penyusutan sampai akhir bulan WIB yang memuat `asOf`. */
export function depreciationAsOf(
    asset: DepreciableAsset,
    asOf: Date | string,
): DepreciationSnapshot {
    const monthIndex = businessMonthIndex(asOf);
    const depreciable = depreciableAmountOf(asset);
    const monthsUsed = monthsUsedAt(asset, monthIndex);
    const accumulated = accumulatedAt(asset, monthIndex);
    const monthly =
        asset.usefulLifeMonths > 0
            ? roundToCents(depreciable / asset.usefulLifeMonths)
            : 0;
    return {
        depreciableAmount: roundToCents(depreciable),
        monthlyDepreciation: monthly,
        monthsUsed,
        accumulatedDepreciation: accumulated,
        bookValue: roundToCents(asset.purchaseValue - accumulated),
        isFullyDepreciated:
            asset.usefulLifeMonths > 0 && monthsUsed >= asset.usefulLifeMonths,
    };
}

/**
 * Beban penyusutan untuk satu bulan kalender (bulan 1..12). Nol bila aset
 * belum diperoleh, umur manfaat sudah habis, atau tidak ada nilai tersusutkan.
 */
export function depreciationForMonth(
    asset: DepreciableAsset,
    year: number,
    month: number,
): number {
    const index = monthIndexOf(year, month);
    return roundToCents(
        accumulatedAt(asset, index) - accumulatedAt(asset, index - 1),
    );
}
