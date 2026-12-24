/**
 * Logika murni susulan penyusutan: bulan mana yang terlewat untuk sebuah aset.
 *
 * Rentang yang diperiksa: dari yang paling akhir di antara bulan perolehan,
 * bulan kartu dibuat, dan (batas saldo awal + 1), sampai bulan WIB sebelum
 * bulan berjalan. Bulan berjalan tetap urusan "Jalankan Depresiasi".
 */
import {
    businessMonthIndex,
    depreciationForMonth,
    monthIndexOf,
    type DepreciableAsset,
} from '@/lib/finance/depreciation-schedule';

const MONTHS_PER_YEAR = 12;
const CENTS = 100;
const MARKER_PATTERN = /(?:^|\s)DEP-(\d{4})-(0[1-9]|1[0-2])$/;

export interface CalendarMonth {
    year: number;
    month: number;
}

export interface MissedAssetMonth extends CalendarMonth {
    amount: number;
}

export interface MissedMonthTotal extends CalendarMonth {
    assetCount: number;
    total: number;
}

export interface CatchUpAsset extends DepreciableAsset {
    status: string;
    createdAt: Date | string;
    lastDepreciationDate: Date | string | null;
}

export interface DepreciationJournal {
    status: string;
    reference: string | null;
    entryDate: Date | string;
    /** true bila ada jurnal pembalik berstatus POSTED. */
    isReversed: boolean;
}

/** `YYYY-MM` */
export function periodKey({ year, month }: CalendarMonth): string {
    return `${year}-${String(month).padStart(2, '0')}`;
}

/** Penanda bulan yang disusutkan, ditaruh di akhir `reference` jurnal. */
export function depreciationMarker(period: CalendarMonth): string {
    return `DEP-${periodKey(period)}`;
}

function monthFromIndex(index: number): CalendarMonth {
    return {
        year: Math.floor(index / MONTHS_PER_YEAR),
        month: (index % MONTHS_PER_YEAR) + 1,
    };
}

function coveredMonthIndex(journal: DepreciationJournal): number {
    const marker = journal.reference?.match(MARKER_PATTERN);
    if (marker) return monthIndexOf(Number(marker[1]), Number(marker[2]));
    return businessMonthIndex(journal.entryDate);
}

/** DRAFT ikut menutup bulan supaya tidak dibukukan dobel saat diposting. */
function coversMonth(journal: DepreciationJournal): boolean {
    if (journal.status === 'DRAFT') return true;
    return journal.status === 'POSTED' && !journal.isReversed;
}

/**
 * `lastDepreciationDate` tanpa jurnal bulanan berasal dari impor saldo awal,
 * jadi bulan sampai tanggal itu sudah tercakup. Jurnal susulan (berpenanda) tidak
 * dihitung karena tidak pernah menimpa tanggal itu.
 */
function firstMonthIndex(
    asset: CatchUpAsset,
    journals: readonly DepreciationJournal[],
): number {
    const hasMonthlyRun = journals.some(
        (j) => !MARKER_PATTERN.test(j.reference ?? ''),
    );
    const candidates = [
        businessMonthIndex(asset.purchaseDate),
        businessMonthIndex(asset.createdAt),
    ];
    if (!hasMonthlyRun && asset.lastDepreciationDate) {
        candidates.push(businessMonthIndex(asset.lastDepreciationDate) + 1);
    }
    return Math.max(...candidates);
}

/** Bulan terlewat sebuah aset beserta nominalnya, urut dari yang terlama. */
export function missedMonthsForAsset(
    asset: CatchUpAsset,
    journals: readonly DepreciationJournal[],
    now: Date,
): MissedAssetMonth[] {
    if (asset.status !== 'ACTIVE') return [];

    const first = firstMonthIndex(asset, journals);
    const length = Math.max(0, businessMonthIndex(now) - first);
    const covered = new Set(
        journals.filter(coversMonth).map(coveredMonthIndex),
    );

    return Array.from({ length }, (_, offset) => first + offset)
        .filter((index) => !covered.has(index))
        .map((index) => {
            const period = monthFromIndex(index);
            const amount = depreciationForMonth(
                asset,
                period.year,
                period.month,
            );
            return { ...period, amount };
        })
        .filter((item) => item.amount > 0);
}

export function sumAmounts(amounts: readonly number[]): number {
    const cents = amounts.reduce((sum, a) => sum + Math.round(a * CENTS), 0);
    return cents / CENTS;
}

/** Gabungkan bulan terlewat semua aset menjadi satu baris per bulan. */
export function summarizeMissedMonths(
    perAsset: readonly (readonly MissedAssetMonth[])[],
): MissedMonthTotal[] {
    const all = perAsset.flat();
    const indexes = [
        ...new Set(all.map((m) => monthIndexOf(m.year, m.month))),
    ].sort((a, b) => a - b);

    return indexes.map((index) => {
        const items = all.filter(
            (m) => monthIndexOf(m.year, m.month) === index,
        );
        return {
            ...monthFromIndex(index),
            assetCount: items.length,
            total: sumAmounts(items.map((m) => m.amount)),
        };
    });
}
