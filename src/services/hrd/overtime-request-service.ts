/**
 * Pengajuan lembur: dibuat dari kiosk (kode + PIN), HP karyawan, atau HRD.
 * - Kiosk/HP: status PENDING, menunggu persetujuan HRD.
 * - HRD: langsung APPROVED (pencatatan lembur manual), diaudit.
 * - Setujui/tolak/batalkan: klaim status atomic + logActivity di dalam transaksi.
 * Gaji mingguan hanya memakai baris APPROVED bila aturan lembur = MANUAL.
 * Plan: docs/plan/2026-12-16-pengajuan-lembur.md (lokal).
 */

import {
    Prisma,
    type OvertimeRequestSource,
    type OvertimeRequestStatus,
    type PrismaClient,
} from '@prisma/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import { toBusinessDateString } from '@/lib/utils/timezone';
import {
    assertWorkDateInWindow,
    formatHours,
    normalizeOvertimeNote,
    validateOvertimeInput,
    type OvertimeRequestInput,
} from './overtime-request-rules';
import {
    estimatedPaidHoursOf,
    loadOvertimeHours,
    overtimeKey,
} from './overtime-payable-estimate';
import type { WeeklyPayrollPolicy } from './weekly-payroll-policy';
import { readWeeklyPayrollPolicy } from './weekly-payroll-policy-reader';

type Tx = Prisma.TransactionClient;

export const OVERTIME_ENTITY = 'OvertimeRequest';
const DUPLICATE_MESSAGE = 'Sudah ada pengajuan lembur pada tanggal tersebut';
const ALREADY_PROCESSED_MESSAGE =
    'Pengajuan lembur sudah diproses oleh orang lain. Muat ulang halaman.';
const DEFAULT_LIST_LIMIT = 10;
const HRD_LIST_LIMIT = 300;

export type OvertimeDecision = 'APPROVE' | 'REJECT';

const DECISION_STATUS: Record<OvertimeDecision, OvertimeRequestStatus> = {
    APPROVE: 'APPROVED',
    REJECT: 'REJECTED',
};

const ACTIVE_STATUSES: OvertimeRequestStatus[] = ['PENDING', 'APPROVED'];

function dateKey(date: Date): string {
    return date.toISOString().slice(0, 10);
}

function isUniqueViolation(error: unknown): boolean {
    return (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
    );
}

async function assertActiveEmployee(tx: Tx, employeeId: string) {
    const employee = await tx.employee.findUnique({
        where: { id: employeeId },
        select: { id: true, code: true, name: true, status: true },
    });
    if (!employee) throw new NotFoundError('Karyawan');
    if (employee.status !== 'ACTIVE') {
        throw new BusinessRuleError('Karyawan tidak aktif');
    }
    return employee;
}

/** Pemeriksaan ramah sebelum unique index parsial menolak duplikat. */
async function assertNoActiveRequest(
    tx: Tx,
    employeeId: string,
    workDate: Date,
) {
    const existing = await tx.overtimeRequest.findFirst({
        where: { employeeId, workDate, status: { in: ACTIVE_STATUSES } },
        select: { id: true },
    });
    if (existing) throw new BusinessRuleError(DUPLICATE_MESSAGE);
}

export interface CreateOvertimeParams {
    employeeId: string;
    input: OvertimeRequestInput;
    source: OvertimeRequestSource;
    /** Wajib untuk sumber HRD: user yang mencatat sekaligus menyetujui. */
    actorUserId?: string;
    now?: Date;
}

async function createInTx(tx: Tx, params: CreateOvertimeParams) {
    const { employeeId, input, source, actorUserId } = params;
    const today = toBusinessDateString(params.now ?? new Date());
    const valid = validateOvertimeInput(input, source, today);
    const employee = await assertActiveEmployee(tx, employeeId);
    await assertNoActiveRequest(tx, employeeId, valid.workDate);

    const isHrd = source === 'HRD';
    const created = await tx.overtimeRequest.create({
        data: {
            employeeId,
            workDate: valid.workDate,
            hours: valid.hours,
            reason: valid.reason,
            source,
            status: isHrd ? 'APPROVED' : 'PENDING',
            createdById: isHrd ? actorUserId : null,
            reviewedById: isHrd ? actorUserId : null,
            reviewedAt: isHrd ? (params.now ?? new Date()) : null,
        },
    });
    if (isHrd && actorUserId) {
        await logActivity({
            tx,
            userId: actorUserId,
            action: 'OVERTIME_RECORDED',
            entityType: OVERTIME_ENTITY,
            entityId: created.id,
            toStatus: 'APPROVED',
            details: `Catat lembur ${employee.code} — ${employee.name} ${input.workDate}: ${formatHours(valid.hours)}`,
        });
    }
    return created;
}

async function findOrThrow(tx: Tx, id: string) {
    const request = await tx.overtimeRequest.findUnique({
        where: { id },
        include: { employee: { select: { code: true, name: true } } },
    });
    if (!request) throw new NotFoundError('Pengajuan lembur');
    return request;
}

/** Hanya satu peninjau yang menang: update bersyarat pada status asal. */
async function claimStatus(
    tx: Tx,
    id: string,
    from: OvertimeRequestStatus[],
    data: Prisma.OvertimeRequestUncheckedUpdateManyInput,
) {
    const claimed = await tx.overtimeRequest.updateMany({
        where: { id, status: { in: from } },
        data,
    });
    if (claimed.count !== 1) {
        throw new BusinessRuleError(ALREADY_PROCESSED_MESSAGE);
    }
}

function describeRequest(request: {
    workDate: Date;
    hours: Prisma.Decimal;
    employee: { code: string; name: string };
}): string {
    return `${request.employee.code} — ${request.employee.name} ${dateKey(request.workDate)}: ${formatHours(request.hours.toNumber())}`;
}

export interface OvertimeListFilters {
    status?: OvertimeRequestStatus;
    /** 'YYYY-MM-DD', inklusif. */
    from?: string;
    to?: string;
    /** Aturan gaji tenant bila pemanggil sudah membacanya; kosong = dibaca di sini. */
    policy?: WeeklyPayrollPolicy;
}

export type OvertimeStatusCounts = Record<OvertimeRequestStatus, number>;

const EMPTY_STATUS_COUNTS: OvertimeStatusCounts = {
    PENDING: 0,
    APPROVED: 0,
    REJECTED: 0,
    CANCELLED: 0,
};

function startOfDay(isoDate: string): Date {
    return new Date(`${isoDate}T00:00:00.000Z`);
}

export const OvertimeRequestService = {
    async create(db: PrismaClient, params: CreateOvertimeParams) {
        if (params.source === 'HRD' && !params.actorUserId) {
            throw new BusinessRuleError('Pencatat lembur wajib diisi');
        }
        try {
            return await db.$transaction((tx) => createInTx(tx, params));
        } catch (error) {
            if (isUniqueViolation(error)) {
                throw new BusinessRuleError(DUPLICATE_MESSAGE);
            }
            throw error;
        }
    },

    async review(
        db: PrismaClient,
        params: {
            id: string;
            decision: OvertimeDecision;
            notes?: string;
            userId: string;
            now?: Date;
        },
    ) {
        const now = params.now ?? new Date();
        const status = DECISION_STATUS[params.decision];
        if (!status) throw new BusinessRuleError('Keputusan tidak valid');
        const notes = normalizeOvertimeNote(params.notes);
        return db.$transaction(async (tx) => {
            const request = await findOrThrow(tx, params.id);
            if (status === 'APPROVED') {
                assertWorkDateInWindow(
                    dateKey(request.workDate),
                    'HRD',
                    toBusinessDateString(now),
                );
            }
            await claimStatus(tx, request.id, ['PENDING'], {
                status,
                reviewedById: params.userId,
                reviewedAt: now,
                reviewNotes: notes,
            });
            await logActivity({
                tx,
                userId: params.userId,
                action:
                    status === 'APPROVED'
                        ? 'OVERTIME_APPROVED'
                        : 'OVERTIME_REJECTED',
                entityType: OVERTIME_ENTITY,
                entityId: request.id,
                fromStatus: 'PENDING',
                toStatus: status,
                details: notes
                    ? `${describeRequest(request)} — ${notes}`
                    : describeRequest(request),
            });
            return { id: request.id, status };
        });
    },

    /** Batalkan pengajuan menunggu/disetujui, mis. salah catat. */
    async cancel(
        db: PrismaClient,
        params: { id: string; notes?: string; userId: string; now?: Date },
    ) {
        const now = params.now ?? new Date();
        const notes = normalizeOvertimeNote(params.notes);
        return db.$transaction(async (tx) => {
            const request = await findOrThrow(tx, params.id);
            if (!ACTIVE_STATUSES.includes(request.status)) {
                throw new BusinessRuleError(ALREADY_PROCESSED_MESSAGE);
            }
            assertWorkDateInWindow(
                dateKey(request.workDate),
                'HRD',
                toBusinessDateString(now),
            );
            await claimStatus(tx, request.id, [request.status], {
                status: 'CANCELLED',
                reviewedById: params.userId,
                reviewedAt: now,
                reviewNotes: notes,
            });
            await logActivity({
                tx,
                userId: params.userId,
                action: 'OVERTIME_CANCELLED',
                entityType: OVERTIME_ENTITY,
                entityId: request.id,
                fromStatus: request.status,
                toStatus: 'CANCELLED',
                details: notes
                    ? `${describeRequest(request)} — ${notes}`
                    : describeRequest(request),
            });
            return { id: request.id, status: 'CANCELLED' as const };
        });
    },

    /** Jumlah pengajuan per status pada rentang tanggal yang sama dengan `list`. */
    async countByStatus(
        db: PrismaClient,
        filters: Pick<OvertimeListFilters, 'from' | 'to'> = {},
    ): Promise<OvertimeStatusCounts> {
        const groups = await db.overtimeRequest.groupBy({
            by: ['status'],
            where: {
                workDate: {
                    gte: filters.from ? startOfDay(filters.from) : undefined,
                    lte: filters.to ? startOfDay(filters.to) : undefined,
                },
            },
            _count: { _all: true },
        });
        return groups.reduce<OvertimeStatusCounts>(
            (counts, group) => ({
                ...counts,
                [group.status]: group._count._all,
            }),
            EMPTY_STATUS_COUNTS,
        );
    },

    /**
     * Daftar HRD, terbaru dulu, beserta jam lembur absensi tanggal yang sama dan
     * perkiraan jam yang dibayar (lihat overtime-payable-estimate.ts).
     */
    async list(db: PrismaClient, filters: OvertimeListFilters = {}) {
        const rows = await db.overtimeRequest.findMany({
            where: {
                status: filters.status,
                workDate: {
                    gte: filters.from ? startOfDay(filters.from) : undefined,
                    lte: filters.to ? startOfDay(filters.to) : undefined,
                },
            },
            orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
            take: HRD_LIST_LIMIT,
            include: {
                employee: { select: { code: true, name: true, payType: true } },
                reviewedBy: { select: { name: true } },
            },
        });
        if (rows.length === 0) return [];
        const policy =
            filters.policy ?? (await readWeeklyPayrollPolicy(db)).policy;
        const hours = await loadOvertimeHours(
            db,
            rows.map((row) => ({
                employeeId: row.employeeId,
                workDate: row.workDate,
                payType: row.employee.payType,
            })),
            policy,
        );
        return rows.map((row) => {
            const found = hours.get(
                overtimeKey(row.employeeId, dateKey(row.workDate)),
            );
            return {
                id: row.id,
                employeeId: row.employeeId,
                employeeCode: row.employee.code,
                employeeName: row.employee.name,
                workDate: dateKey(row.workDate),
                hours: row.hours.toNumber(),
                attendanceOvertimeHours: found?.attendanceHours ?? 0,
                estimatedPaidHours: estimatedPaidHoursOf({
                    status: row.status,
                    payType: row.employee.payType,
                    policy,
                    paidHours: found?.paidHours ?? 0,
                }),
                reason: row.reason,
                source: row.source,
                status: row.status,
                reviewedByName: row.reviewedBy?.name ?? null,
                reviewNotes: row.reviewNotes,
                createdAt: row.createdAt,
            };
        });
    },

    /** Riwayat milik karyawan sendiri (HP). */
    async listMine(
        db: PrismaClient,
        employeeId: string,
        limit: number = DEFAULT_LIST_LIMIT,
    ) {
        const rows = await db.overtimeRequest.findMany({
            where: { employeeId },
            orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
            take: limit,
            select: {
                id: true,
                workDate: true,
                hours: true,
                reason: true,
                status: true,
                reviewNotes: true,
            },
        });
        return rows.map((row) => ({
            ...row,
            workDate: dateKey(row.workDate),
            hours: row.hours.toNumber(),
        }));
    },
};
