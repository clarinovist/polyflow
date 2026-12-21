/**
 * Pengambil data laporan Daftar Aset Tetap: kartu aset (dengan nomor PO/GR
 * dalam satu lookup per jenis) dan total debit/kredit jurnal POSTED per akun
 * sampai akhir hari WIB tanggal posisi (satu groupBy, tanpa query per aset).
 */
import { prisma } from '@/lib/core/prisma';
import { getWibDayBounds } from '@/lib/utils/timezone';
import {
    buildFixedAssetReport,
    type FixedAssetCard,
    type FixedAssetReport,
    type FixedAssetReportFilters,
    type GlAccountTotals,
} from './fixed-asset-report-builder';

function uniqueIds(values: (string | null)[]): string[] {
    return [
        ...new Set(values.filter((value): value is string => Boolean(value))),
    ];
}

async function loadSourceNumbers(
    purchaseOrderIds: string[],
    goodsReceiptIds: string[],
) {
    const [orders, receipts] = await Promise.all([
        purchaseOrderIds.length
            ? prisma.purchaseOrder.findMany({
                  where: { id: { in: purchaseOrderIds } },
                  select: { id: true, orderNumber: true },
              })
            : Promise.resolve([]),
        goodsReceiptIds.length
            ? prisma.goodsReceipt.findMany({
                  where: { id: { in: goodsReceiptIds } },
                  select: { id: true, receiptNumber: true },
              })
            : Promise.resolve([]),
    ]);
    return {
        orderNumbers: new Map(orders.map((o) => [o.id, o.orderNumber])),
        receiptNumbers: new Map(receipts.map((r) => [r.id, r.receiptNumber])),
    };
}

async function loadCards(): Promise<FixedAssetCard[]> {
    const assets = await prisma.fixedAsset.findMany({
        include: {
            assetAccount: { select: { code: true, name: true } },
            accumDepreciationAccount: { select: { code: true, name: true } },
            location: { select: { name: true } },
        },
        orderBy: { assetCode: 'asc' },
    });
    const { orderNumbers, receiptNumbers } = await loadSourceNumbers(
        uniqueIds(assets.map((a) => a.purchaseOrderId)),
        uniqueIds(assets.map((a) => a.goodsReceiptId)),
    );
    return assets.map((a) => ({
        id: a.id,
        assetCode: a.assetCode,
        name: a.name,
        category: a.category,
        purchaseDate: a.purchaseDate,
        purchaseValue: Number(a.purchaseValue),
        scrapValue: Number(a.scrapValue),
        usefulLifeMonths: a.usefulLifeMonths,
        status: a.status,
        locationId: a.locationId,
        locationName: a.location?.name ?? null,
        assetAccountId: a.assetAccountId,
        assetAccountCode: a.assetAccount.code,
        assetAccountName: a.assetAccount.name,
        accumAccountId: a.accumulatedDepreciationAccountId,
        accumAccountCode: a.accumDepreciationAccount.code,
        accumAccountName: a.accumDepreciationAccount.name,
        purchaseOrderNumber: a.purchaseOrderId
            ? (orderNumbers.get(a.purchaseOrderId) ?? null)
            : null,
        goodsReceiptNumber: a.goodsReceiptId
            ? (receiptNumbers.get(a.goodsReceiptId) ?? null)
            : null,
    }));
}

async function loadGlTotals(
    accountIds: string[],
    asOf: string,
): Promise<GlAccountTotals[]> {
    if (accountIds.length === 0) return [];
    const { endOfDay } = getWibDayBounds(asOf);
    const grouped = await prisma.journalLine.groupBy({
        by: ['accountId'],
        where: {
            accountId: { in: accountIds },
            journalEntry: { status: 'POSTED', entryDate: { lte: endOfDay } },
        },
        _sum: { debit: true, credit: true },
    });
    return grouped.map((row) => ({
        accountId: row.accountId,
        debit: Number(row._sum.debit ?? 0),
        credit: Number(row._sum.credit ?? 0),
    }));
}

export async function getFixedAssetReport(
    filters: FixedAssetReportFilters,
): Promise<FixedAssetReport> {
    const cards = await loadCards();
    const accountIds = uniqueIds(
        cards.flatMap((card) => [card.assetAccountId, card.accumAccountId]),
    );
    const glTotals = await loadGlTotals(accountIds, filters.asOf);
    return buildFixedAssetReport({ cards, glTotals, filters });
}

export const FixedAssetReportService = { getFixedAssetReport };
