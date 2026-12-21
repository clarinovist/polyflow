/**
 * Pembentuk laporan Daftar Aset Tetap (murni, tanpa akses DB): mengelompokkan
 * kartu aset per akun aset, menghitung subtotal/total, dan mencocokkan dengan
 * saldo Buku Besar. Dipakai oleh fixed-asset-report-service dan diuji langsung.
 */
import { depreciationAsOf } from '@/lib/finance/depreciation-schedule';
import { getWibDayBounds, toBusinessDateString } from '@/lib/utils/timezone';

export type FixedAssetStatusValue =
    | 'ACTIVE'
    | 'FULLY_DEPRECIATED'
    | 'DISPOSED'
    | 'MAINTENANCE';

export const FIXED_ASSET_STATUS_LABELS: Record<FixedAssetStatusValue, string> =
    {
        ACTIVE: 'Aktif',
        FULLY_DEPRECIATED: 'Habis Disusutkan',
        DISPOSED: 'Dilepas',
        MAINTENANCE: 'Perbaikan',
    };

export const FILTER_ALL = 'ALL';
export const FILTER_NO_LOCATION = 'NONE';
const CENTS = 100;

export type FixedAssetStatusFilter = 'ACTIVE' | 'ALL';

export interface FixedAssetReportFilters {
    /** Tanggal posisi, format YYYY-MM-DD (WIB). */
    asOf: string;
    status: FixedAssetStatusFilter;
    /** FILTER_ALL, FILTER_NO_LOCATION, atau id lokasi. */
    locationId: string;
    /** FILTER_ALL atau id akun aset. */
    accountId: string;
}

/** Kartu aset apa adanya dari DB (angka sudah berupa number). */
export interface FixedAssetCard {
    id: string;
    assetCode: string;
    name: string;
    category: string;
    purchaseDate: Date | string;
    purchaseValue: number;
    scrapValue: number;
    usefulLifeMonths: number;
    status: FixedAssetStatusValue;
    locationId: string | null;
    locationName: string | null;
    assetAccountId: string;
    assetAccountCode: string;
    assetAccountName: string;
    accumAccountId: string;
    accumAccountCode: string;
    accumAccountName: string;
    purchaseOrderNumber: string | null;
    goodsReceiptNumber: string | null;
}

/** Jumlah debit/kredit jurnal POSTED per akun sampai tanggal posisi. */
export interface GlAccountTotals {
    accountId: string;
    debit: number;
    credit: number;
}

export interface FixedAssetReportRow {
    id: string;
    assetCode: string;
    name: string;
    category: string;
    locationName: string | null;
    /** YYYY-MM-DD (WIB). */
    purchaseDate: string;
    purchaseValue: number;
    scrapValue: number;
    usefulLifeMonths: number;
    monthlyDepreciation: number;
    monthsUsed: number;
    /** Sisa umur manfaat dalam bulan (tidak pernah negatif). */
    remainingMonths: number;
    accumulatedDepreciation: number;
    bookValue: number;
    status: FixedAssetStatusValue;
    statusLabel: string;
    source: string;
}

export interface FixedAssetTotals {
    purchaseValue: number;
    accumulatedDepreciation: number;
    bookValue: number;
    monthlyDepreciation: number;
}

export interface FixedAssetReportGroup {
    accountId: string;
    accountCode: string;
    accountName: string;
    rows: FixedAssetReportRow[];
    subtotal: FixedAssetTotals;
}

export interface ReconciliationRow {
    accountId: string;
    accountCode: string;
    accountName: string;
    cardCount: number;
    cardTotal: number;
    glBalance: number;
    difference: number;
}

export interface FixedAssetFilterOptions {
    locations: { id: string; name: string }[];
    accounts: { id: string; code: string; name: string }[];
}

export interface FixedAssetReport {
    asOf: string;
    groups: FixedAssetReportGroup[];
    grandTotal: FixedAssetTotals;
    rowCount: number;
    reconciliation: {
        /** Harga perolehan kartu vs saldo debit-kredit akun aset. */
        assetAccounts: ReconciliationRow[];
        /** Akumulasi menurut jadwal vs saldo kredit-debit akun akumulasi. */
        accumulatedAccounts: ReconciliationRow[];
    };
    filterOptions: FixedAssetFilterOptions;
}

export function roundCents(value: number): number {
    return Math.round(value * CENTS) / CENTS;
}

function compareText(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

function sourceOf(card: FixedAssetCard): string {
    return [card.purchaseOrderNumber, card.goodsReceiptNumber]
        .filter((value): value is string => Boolean(value))
        .join(' / ');
}

function isPurchasedBy(card: FixedAssetCard, asOf: string): boolean {
    return toBusinessDateString(card.purchaseDate) <= asOf;
}

function matchesLocation(card: FixedAssetCard, locationId: string): boolean {
    if (locationId === FILTER_ALL) return true;
    if (locationId === FILTER_NO_LOCATION) return card.locationId === null;
    return card.locationId === locationId;
}

function matchesFilters(
    card: FixedAssetCard,
    filters: FixedAssetReportFilters,
): boolean {
    if (!isPurchasedBy(card, filters.asOf)) return false;
    if (filters.status === 'ACTIVE' && card.status !== 'ACTIVE') return false;
    if (
        filters.accountId !== FILTER_ALL &&
        card.assetAccountId !== filters.accountId
    ) {
        return false;
    }
    return matchesLocation(card, filters.locationId);
}

function toRow(card: FixedAssetCard, asOfInstant: Date): FixedAssetReportRow {
    const snapshot = depreciationAsOf(card, asOfInstant);
    return {
        id: card.id,
        assetCode: card.assetCode,
        name: card.name,
        category: card.category,
        locationName: card.locationName,
        purchaseDate: toBusinessDateString(card.purchaseDate),
        purchaseValue: card.purchaseValue,
        scrapValue: card.scrapValue,
        usefulLifeMonths: card.usefulLifeMonths,
        monthlyDepreciation: snapshot.monthlyDepreciation,
        monthsUsed: snapshot.monthsUsed,
        remainingMonths: Math.max(
            0,
            card.usefulLifeMonths - snapshot.monthsUsed,
        ),
        accumulatedDepreciation: snapshot.accumulatedDepreciation,
        bookValue: snapshot.bookValue,
        status: card.status,
        statusLabel: FIXED_ASSET_STATUS_LABELS[card.status] ?? card.status,
        source: sourceOf(card),
    };
}

export function sumTotals(rows: FixedAssetReportRow[]): FixedAssetTotals {
    const total = rows.reduce(
        (acc, row) => ({
            purchaseValue: acc.purchaseValue + row.purchaseValue,
            accumulatedDepreciation:
                acc.accumulatedDepreciation + row.accumulatedDepreciation,
            bookValue: acc.bookValue + row.bookValue,
            monthlyDepreciation:
                acc.monthlyDepreciation + row.monthlyDepreciation,
        }),
        {
            purchaseValue: 0,
            accumulatedDepreciation: 0,
            bookValue: 0,
            monthlyDepreciation: 0,
        },
    );
    return {
        purchaseValue: roundCents(total.purchaseValue),
        accumulatedDepreciation: roundCents(total.accumulatedDepreciation),
        bookValue: roundCents(total.bookValue),
        monthlyDepreciation: roundCents(total.monthlyDepreciation),
    };
}

function buildGroups(
    cards: FixedAssetCard[],
    asOfInstant: Date,
): FixedAssetReportGroup[] {
    const byAccount = new Map<string, FixedAssetCard[]>();
    for (const card of cards) {
        byAccount.set(card.assetAccountId, [
            ...(byAccount.get(card.assetAccountId) ?? []),
            card,
        ]);
    }
    return [...byAccount.values()]
        .map((accountCards) => {
            const rows = accountCards
                .map((card) => toRow(card, asOfInstant))
                .sort((a, b) => compareText(a.assetCode, b.assetCode));
            return {
                accountId: accountCards[0].assetAccountId,
                accountCode: accountCards[0].assetAccountCode,
                accountName: accountCards[0].assetAccountName,
                rows,
                subtotal: sumTotals(rows),
            };
        })
        .sort((a, b) => compareText(a.accountCode, b.accountCode));
}

interface ReconcileSpec {
    id: (card: FixedAssetCard) => string;
    code: (card: FixedAssetCard) => string;
    name: (card: FixedAssetCard) => string;
    cardAmount: (card: FixedAssetCard, asOfInstant: Date) => number;
    glBalance: (totals: GlAccountTotals | undefined) => number;
}

const ASSET_ACCOUNT_SPEC: ReconcileSpec = {
    id: (card) => card.assetAccountId,
    code: (card) => card.assetAccountCode,
    name: (card) => card.assetAccountName,
    cardAmount: (card) => card.purchaseValue,
    glBalance: (totals) => (totals ? totals.debit - totals.credit : 0),
};

const ACCUMULATED_ACCOUNT_SPEC: ReconcileSpec = {
    id: (card) => card.accumAccountId,
    code: (card) => card.accumAccountCode,
    name: (card) => card.accumAccountName,
    cardAmount: (card, asOfInstant) =>
        depreciationAsOf(card, asOfInstant).accumulatedDepreciation,
    glBalance: (totals) => (totals ? totals.credit - totals.debit : 0),
};

function reconcile(
    cards: FixedAssetCard[],
    glByAccount: Map<string, GlAccountTotals>,
    asOfInstant: Date,
    spec: ReconcileSpec,
): ReconciliationRow[] {
    const acc = new Map<string, ReconciliationRow>();
    for (const card of cards) {
        const accountId = spec.id(card);
        const previous = acc.get(accountId);
        const cardTotal =
            (previous?.cardTotal ?? 0) + spec.cardAmount(card, asOfInstant);
        acc.set(accountId, {
            accountId,
            accountCode: spec.code(card),
            accountName: spec.name(card),
            cardCount: (previous?.cardCount ?? 0) + 1,
            cardTotal,
            glBalance: 0,
            difference: 0,
        });
    }
    return [...acc.values()]
        .map((row) => {
            const glBalance = roundCents(
                spec.glBalance(glByAccount.get(row.accountId)),
            );
            const cardTotal = roundCents(row.cardTotal);
            return {
                ...row,
                cardTotal,
                glBalance,
                difference: roundCents(cardTotal - glBalance),
            };
        })
        .sort((a, b) => compareText(a.accountCode, b.accountCode));
}

function buildFilterOptions(cards: FixedAssetCard[]): FixedAssetFilterOptions {
    const locations = new Map<string, string>();
    const accounts = new Map<
        string,
        { id: string; code: string; name: string }
    >();
    for (const card of cards) {
        if (card.locationId) {
            locations.set(
                card.locationId,
                card.locationName ?? card.locationId,
            );
        }
        accounts.set(card.assetAccountId, {
            id: card.assetAccountId,
            code: card.assetAccountCode,
            name: card.assetAccountName,
        });
    }
    return {
        locations: [...locations.entries()]
            .map(([id, name]) => ({ id, name }))
            .sort((a, b) => compareText(a.name, b.name)),
        accounts: [...accounts.values()].sort((a, b) =>
            compareText(a.code, b.code),
        ),
    };
}

export interface BuildFixedAssetReportInput {
    cards: FixedAssetCard[];
    glTotals: GlAccountTotals[];
    filters: FixedAssetReportFilters;
}

export function buildFixedAssetReport(
    input: BuildFixedAssetReportInput,
): FixedAssetReport {
    const { cards, glTotals, filters } = input;
    const asOfInstant = getWibDayBounds(filters.asOf).endOfDay;
    const glByAccount = new Map(glTotals.map((item) => [item.accountId, item]));
    const purchased = cards.filter((card) => isPurchasedBy(card, filters.asOf));

    const groups = buildGroups(
        cards.filter((card) => matchesFilters(card, filters)),
        asOfInstant,
    );
    const allRows = groups.flatMap((group) => group.rows);

    return {
        asOf: filters.asOf,
        groups,
        grandTotal: sumTotals(allRows),
        rowCount: allRows.length,
        reconciliation: {
            assetAccounts: reconcile(
                purchased,
                glByAccount,
                asOfInstant,
                ASSET_ACCOUNT_SPEC,
            ),
            accumulatedAccounts: reconcile(
                purchased,
                glByAccount,
                asOfInstant,
                ACCUMULATED_ACCOUNT_SPEC,
            ),
        },
        filterOptions: buildFilterOptions(cards),
    };
}
