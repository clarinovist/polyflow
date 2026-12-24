/**
 * Susulan penyusutan: membukukan bulan-bulan lampau yang terlewat oleh
 * "Jalankan Depresiasi" (yang hanya membuat jurnal bulan berjalan).
 *
 * `lastDepreciationDate` sengaja tidak diubah supaya tombol bulan berjalan
 * tetap bisa dipakai.
 */
import {
    AssetStatus,
    JournalStatus,
    Prisma,
    ReferenceType,
    type FixedAsset,
} from '@prisma/client';
import { prisma } from '@/lib/core/prisma';
import { logger } from '@/lib/config/logger';
import { logActivity } from '@/lib/tools/audit';
import { ApplicationError, BusinessRuleError } from '@/lib/errors/errors';
import { mapPrismaError } from '@/lib/errors/prisma-error-map';
import {
    createJournalEntry,
    postJournal,
} from '@/services/accounting/journals-service';
import { isPeriodOpen } from '@/services/accounting/periods-service';
import type { CreateJournalEntryInput } from '@/services/accounting/types';
import {
    businessDateToEntryDate,
    normalizeToBusinessDay,
} from '@/lib/utils/timezone';
import { monthIndexOf } from '@/lib/finance/depreciation-schedule';
import {
    depreciationMarker,
    missedMonthsForAsset,
    periodKey,
    sumAmounts,
    summarizeMissedMonths,
    type CalendarMonth,
    type DepreciationJournal,
    type MissedAssetMonth,
    type MissedMonthTotal,
} from '@/lib/finance/missed-depreciation';

const MONTH_TRANSACTION_OPTIONS = {
    // ReadCommitted: setelah menunggu kunci baris, baca ulang harus melihat
    // jurnal yang baru di-commit proses lain (snapshot per statement).
    isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    timeout: 60_000,
    maxWait: 10_000,
};
const UNKNOWN_ERROR_MESSAGE = 'Terjadi kesalahan yang tidak terduga.';

export interface MissedMonthSummary extends MissedMonthTotal {
    isPeriodOpen: boolean;
}

export interface CatchUpMonthResult extends CalendarMonth {
    journalCount: number;
    total: number;
}

export interface CatchUpResult {
    months: CatchUpMonthResult[];
    journalCount: number;
    total: number;
}

interface AssetBacklog {
    asset: FixedAsset;
    months: MissedAssetMonth[];
}

interface DueItem {
    asset: FixedAsset;
    amount: number;
}

const isSameMonth = (a: CalendarMonth, b: CalendarMonth) =>
    a.year === b.year && a.month === b.month;

/** Jurnal penyusutan per aset, ditandai bila sudah dibalik. Dua query saja. */
async function loadJournalsByAsset(
    db: Prisma.TransactionClient,
    assetIds: string[],
): Promise<Map<string, DepreciationJournal[]>> {
    const journals = await db.journalEntry.findMany({
        where: {
            referenceType: ReferenceType.MANUAL_ENTRY,
            referenceId: { in: assetIds },
        },
        select: {
            id: true,
            referenceId: true,
            status: true,
            reference: true,
            entryDate: true,
        },
    });
    const reversals = journals.length
        ? await db.journalEntry.findMany({
              where: {
                  referenceType: ReferenceType.MANUAL_ENTRY,
                  referenceId: { in: journals.map((j) => j.id) },
                  status: JournalStatus.POSTED,
              },
              select: { referenceId: true },
          })
        : [];
    const reversedIds = new Set(reversals.map((r) => r.referenceId));

    return journals.reduce((byAsset, journal) => {
        const assetId = journal.referenceId as string;
        const entry = { ...journal, isReversed: reversedIds.has(journal.id) };
        return byAsset.set(assetId, [...(byAsset.get(assetId) ?? []), entry]);
    }, new Map<string, DepreciationJournal[]>());
}

/** Aset ACTIVE yang punya bulan terlewat; bisa dibatasi ke id tertentu. */
async function loadBacklog(
    db: Prisma.TransactionClient,
    now: Date,
    assetIds?: string[],
): Promise<AssetBacklog[]> {
    const assets = await db.fixedAsset.findMany({
        where: {
            status: AssetStatus.ACTIVE,
            ...(assetIds ? { id: { in: assetIds } } : {}),
        },
        orderBy: { assetCode: 'asc' },
    });
    if (assets.length === 0) return [];

    const journals = await loadJournalsByAsset(
        db,
        assets.map((a) => a.id),
    );

    return assets
        .map((asset) => ({
            asset,
            months: missedMonthsForAsset(
                {
                    ...asset,
                    purchaseValue: Number(asset.purchaseValue),
                    scrapValue: Number(asset.scrapValue),
                },
                journals.get(asset.id) ?? [],
                now,
            ),
        }))
        .filter((item) => item.months.length > 0);
}

/** Bulan tanpa periode fiskal dianggap tertutup, sama seperti isPeriodOpen. */
async function findOpenPeriodKeys(
    months: CalendarMonth[],
): Promise<Set<string>> {
    const periods = await prisma.fiscalPeriod.findMany({
        where: { OR: months.map(({ year, month }) => ({ year, month })) },
        select: { year: true, month: true, status: true },
    });
    return new Set(periods.filter((p) => p.status === 'OPEN').map(periodKey));
}

/** Ringkasan bulan terlewat, urut dari yang terlama. */
export async function getMissedDepreciation(
    now: Date = new Date(),
): Promise<MissedMonthSummary[]> {
    const backlog = await loadBacklog(prisma, now);
    const months = summarizeMissedMonths(backlog.map((b) => b.months));
    if (months.length === 0) return [];

    const openKeys = await findOpenPeriodKeys(months);
    return months.map((m) => ({
        ...m,
        isPeriodOpen: openKeys.has(periodKey(m)),
    }));
}

/**
 * Hari terakhir bulan itu bila periodenya masih OPEN; selain itu hari ini.
 * Bila hari ini juga tertutup, pembuatan jurnal yang menolak.
 */
async function resolveEntryDate(
    tx: Prisma.TransactionClient,
    period: CalendarMonth,
    now: Date,
): Promise<Date> {
    const lastDay = new Date(
        Date.UTC(period.year, period.month, 0),
    ).getUTCDate();
    const monthEnd = businessDateToEntryDate(
        `${periodKey(period)}-${String(lastDay).padStart(2, '0')}`,
    );
    return (await isPeriodOpen(monthEnd, tx))
        ? monthEnd
        : normalizeToBusinessDay(now);
}

async function postCatchUpJournal(
    tx: Prisma.TransactionClient,
    { asset, amount }: DueItem,
    period: CalendarMonth,
    entryDate: Date,
    userId: string,
): Promise<void> {
    const description = `Penyusutan susulan ${periodKey(period)} untuk aset ${asset.assetCode} - ${asset.name}`;
    const journal = await createJournalEntry(
        {
            entryDate,
            description,
            reference: `${asset.assetCode} ${depreciationMarker(period)}`,
            referenceType: ReferenceType.MANUAL_ENTRY,
            referenceId: asset.id,
            createdById: userId,
            lines: [
                {
                    accountId: asset.depreciationAccountId,
                    debit: amount,
                    credit: 0,
                },
                {
                    accountId: asset.accumulatedDepreciationAccountId,
                    debit: 0,
                    credit: amount,
                },
            ],
        } as CreateJournalEntryInput,
        tx,
    );
    await postJournal(journal.id, userId, tx);
    await logActivity({
        userId,
        action: 'CATCH_UP_DEPRECIATION',
        entityType: 'FixedAsset',
        entityId: asset.id,
        details: description,
        changes: { period: periodKey(period), amount, journalId: journal.id },
        tx,
    });
}

/** Satu bulan = satu transaksi: kunci aset, baca ulang, baru bukukan. */
async function bookMonth(
    period: CalendarMonth,
    assetIds: string[],
    userId: string,
    now: Date,
): Promise<CatchUpMonthResult> {
    return prisma.$transaction(async (tx) => {
        await tx.$queryRaw(
            Prisma.sql`SELECT id FROM "FixedAsset" WHERE id IN (${Prisma.join(assetIds)}) ORDER BY id FOR UPDATE`,
        );
        const due = (await loadBacklog(tx, now, assetIds)).flatMap(
            ({ asset, months }) =>
                months
                    .filter((m) => isSameMonth(m, period))
                    .map(({ amount }) => ({ asset, amount })),
        );
        if (due.length > 0) {
            const entryDate = await resolveEntryDate(tx, period, now);
            for (const item of due) {
                await postCatchUpJournal(tx, item, period, entryDate, userId);
            }
        }
        return {
            year: period.year,
            month: period.month,
            journalCount: due.length,
            total: sumAmounts(due.map((d) => d.amount)),
        };
    }, MONTH_TRANSACTION_OPTIONS);
}

/** Pesan jujur: bulan mana gagal, sebabnya, dan apa yang sudah tersimpan. */
function toPartialFailure(
    error: unknown,
    failed: CalendarMonth,
    saved: CatchUpMonthResult[],
): BusinessRuleError {
    const known =
        error instanceof ApplicationError ? error : mapPrismaError(error);
    const reason = known?.message ?? UNKNOWN_ERROR_MESSAGE;
    const progress = saved.length
        ? `${saved.length} bulan sebelumnya sudah tersimpan (${saved.map(periodKey).join(', ')}).`
        : 'Belum ada bulan yang tersimpan.';
    return new BusinessRuleError(
        `Susulan berhenti di bulan ${periodKey(failed)}: ${reason} ${progress} Aman diulang.`,
    );
}

/** Urut dari yang terlama; berhenti di kegagalan pertama. */
async function bookMonths(
    pending: CalendarMonth[],
    backlog: AssetBacklog[],
    userId: string,
    now: Date,
): Promise<CatchUpMonthResult[]> {
    let saved: CatchUpMonthResult[] = [];
    for (const period of pending) {
        const assetIds = backlog
            .filter((b) => b.months.some((m) => isSameMonth(m, period)))
            .map((b) => b.asset.id)
            .sort();
        try {
            const result = await bookMonth(period, assetIds, userId, now);
            saved = [...saved, result];
        } catch (error) {
            logger.error('Failed to catch up depreciation', {
                error,
                period: periodKey(period),
                savedMonths: saved.map(periodKey),
                userId,
                module: 'DepreciationCatchUp',
            });
            throw toPartialFailure(error, period, saved);
        }
    }
    return saved;
}

/** Susulkan mulai bulan terpilih sampai bulan terlewat terakhir. */
export async function catchUpDepreciation(
    from: CalendarMonth,
    userId: string,
    now: Date = new Date(),
): Promise<CatchUpResult> {
    const backlog = await loadBacklog(prisma, now);
    const months = summarizeMissedMonths(backlog.map((b) => b.months));
    if (!months.some((m) => isSameMonth(m, from))) {
        throw new BusinessRuleError(
            `Bulan ${periodKey(from)} tidak ada dalam daftar penyusutan terlewat. Muat ulang halaman.`,
        );
    }

    const startIndex = monthIndexOf(from.year, from.month);
    const pending = months.filter(
        (m) => monthIndexOf(m.year, m.month) >= startIndex,
    );

    const saved = await bookMonths(pending, backlog, userId, now);
    return {
        months: saved,
        journalCount: saved.reduce((sum, m) => sum + m.journalCount, 0),
        total: sumAmounts(saved.map((m) => m.total)),
    };
}
