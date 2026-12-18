/**
 * Jadwal shift per periode: HRD memilih rentang tanggal lalu menaruh karyawan ke
 * tiap shift. Disimpan sebagai baris EmployeeShiftAssignment [dari, sampai] per
 * karyawan (lihat shift-roster-plan.ts untuk aturan geser/hapus baris lain).
 * Otorisasi dilakukan pemanggil (server action); audit ditulis di transaksi yang sama.
 */

import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { BusinessRuleError, ValidationError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import { parseRosterDate } from './attendance-roster-service';
import {
    isEmptyPlan,
    planShiftRoster,
    type ExistingAssignment,
    type ShiftRosterPlan,
} from './shift-roster-plan';

export const SHIFT_ROSTER_AUDIT_ACTION = 'SHIFT_ROSTER_SAVED';
export const MAX_SHIFT_ROSTER_DAYS = 366;
export const MAX_SHIFT_ROSTER_EMPLOYEES = 2000;
const MAX_SHIFT_GROUPS = 50;
const MAX_ID_LENGTH = 100;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const idSchema = z.string().trim().min(1).max(MAX_ID_LENGTH);

const rosterInputSchema = z.object({
    from: z.string(),
    to: z.string(),
    groups: z
        .array(
            z.object({
                workShiftId: idSchema,
                employeeIds: z.array(idSchema),
            }),
        )
        .max(MAX_SHIFT_GROUPS),
});

export interface ShiftRosterPeriod {
    from: Date;
    to: Date;
}

export interface ShiftRosterShift {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
}

export interface ShiftRosterEmployee {
    id: string;
    code: string;
    name: string;
    /** Shift dari baris periode persis (dari & sampai sama); null = belum diatur. */
    rosterShiftId: string | null;
    /** Shift yang berlaku pada tanggal "dari" (penugasan terbaru yang mencakupnya). */
    currentShiftName: string | null;
}

export interface ShiftRoster {
    shifts: ShiftRosterShift[];
    employees: ShiftRosterEmployee[];
}

export interface ShiftRosterSaveResult {
    total: number;
    created: number;
    updated: number;
    removed: number;
    moved: number;
}

const dateOnly = (date: Date): string => date.toISOString().slice(0, 10);

/** Validasi rentang tanggal 'YYYY-MM-DD'; pesan sudah siap ditampilkan ke pengguna. */
export function parseShiftRosterPeriod(
    from: string,
    to: string,
): ShiftRosterPeriod {
    const fromDate = parseRosterDate(from);
    const toDate = parseRosterDate(to);
    if (!fromDate || !toDate) {
        throw new ValidationError('Tanggal jadwal shift tidak valid');
    }
    if (toDate < fromDate) {
        throw new ValidationError(
            'Tanggal sampai tidak boleh sebelum tanggal dari',
        );
    }
    const days = (toDate.getTime() - fromDate.getTime()) / MS_PER_DAY + 1;
    if (days > MAX_SHIFT_ROSTER_DAYS) {
        throw new ValidationError(
            `Periode jadwal shift maksimal ${MAX_SHIFT_ROSTER_DAYS} hari`,
        );
    }
    return { from: fromDate, to: toDate };
}

// ── Muat ──

interface RosterAssignmentRow {
    employeeId: string;
    workShiftId: string;
    effectiveFrom: Date;
    effectiveTo: Date | null;
    workShift: { name: string };
}

function fetchRosterSources(db: PrismaClient, from: Date) {
    return Promise.all([
        db.workShift.findMany({
            where: { status: 'ACTIVE' },
            orderBy: { startTime: 'asc' },
            select: { id: true, name: true, startTime: true, endTime: true },
        }),
        db.employee.findMany({
            where: { status: 'ACTIVE' },
            orderBy: { name: 'asc' },
            select: { id: true, code: true, name: true },
        }),
        db.employeeShiftAssignment.findMany({
            where: {
                employee: { status: 'ACTIVE' },
                effectiveFrom: { lte: from },
                OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }],
            },
            orderBy: { effectiveFrom: 'desc' },
            select: {
                employeeId: true,
                workShiftId: true,
                effectiveFrom: true,
                effectiveTo: true,
                workShift: { select: { name: true } },
            },
        }),
    ]);
}

function isExactPeriodRow(row: RosterAssignmentRow, period: ShiftRosterPeriod) {
    return (
        row.effectiveFrom.getTime() === period.from.getTime() &&
        row.effectiveTo?.getTime() === period.to.getTime()
    );
}

/** Baris pertama per karyawan menang (urutan effectiveFrom terbaru dulu). */
function firstPerEmployee(
    rows: readonly RosterAssignmentRow[],
): Map<string, RosterAssignmentRow> {
    const byEmployee = new Map<string, RosterAssignmentRow>();
    for (const row of rows) {
        if (!byEmployee.has(row.employeeId))
            byEmployee.set(row.employeeId, row);
    }
    return byEmployee;
}

function toRosterEmployees(
    employees: readonly { id: string; code: string; name: string }[],
    assignments: readonly RosterAssignmentRow[],
    activeShiftIds: ReadonlySet<string>,
    period: ShiftRosterPeriod,
): ShiftRosterEmployee[] {
    const latest = firstPerEmployee(assignments);
    // Baris persis milik shift yang sudah nonaktif tidak punya kolom, jadi dianggap belum diatur.
    const exact = firstPerEmployee(
        assignments.filter(
            (a) =>
                isExactPeriodRow(a, period) &&
                activeShiftIds.has(a.workShiftId),
        ),
    );
    return employees.map((e) => ({
        ...e,
        rosterShiftId: exact.get(e.id)?.workShiftId ?? null,
        currentShiftName: latest.get(e.id)?.workShift.name ?? null,
    }));
}

/** Tiga query tetap: shift aktif, karyawan aktif, dan penugasan yang mencakup tanggal "dari". */
export async function loadShiftRoster(
    db: PrismaClient,
    from: Date,
    to: Date,
): Promise<ShiftRoster> {
    const [shifts, employees, assignments] = await fetchRosterSources(db, from);
    const activeShiftIds = new Set(shifts.map((s) => s.id));
    return {
        shifts,
        employees: toRosterEmployees(employees, assignments, activeShiftIds, {
            from,
            to,
        }),
    };
}

// ── Simpan ──

interface ParsedRoster extends ShiftRosterPeriod {
    targets: Map<string, string>;
}

function parseRosterInput(input: unknown): ParsedRoster {
    const parsed = rosterInputSchema.safeParse(input);
    if (!parsed.success) {
        throw new ValidationError('Jadwal shift tidak valid', {
            issues: parsed.error.issues.map((issue) => ({
                path: issue.path.map(String).join('.'),
                message: issue.message,
            })),
        });
    }
    const period = parseShiftRosterPeriod(parsed.data.from, parsed.data.to);

    const entries = parsed.data.groups.flatMap((g) =>
        g.employeeIds.map((employeeId) => [employeeId, g.workShiftId] as const),
    );
    if (entries.length > MAX_SHIFT_ROSTER_EMPLOYEES) {
        throw new ValidationError(
            `Jadwal shift maksimal ${MAX_SHIFT_ROSTER_EMPLOYEES} karyawan sekali simpan`,
        );
    }
    const targets = new Map(entries);
    if (targets.size !== entries.length) {
        throw new ValidationError(
            'Satu karyawan tidak boleh berada di lebih dari satu shift pada periode yang sama',
        );
    }
    return { ...period, targets };
}

async function loadActiveShiftNames(
    tx: Prisma.TransactionClient,
    shiftIds: readonly string[],
): Promise<Map<string, string>> {
    if (shiftIds.length === 0) return new Map();
    const shifts = await tx.workShift.findMany({
        where: { id: { in: [...shiftIds] } },
        select: { id: true, name: true, status: true },
    });
    if (shifts.length !== shiftIds.length) {
        throw new ValidationError('Sebagian shift tidak ditemukan');
    }
    const inactive = shifts.filter((s) => s.status !== 'ACTIVE');
    if (inactive.length > 0) {
        throw new BusinessRuleError(
            `Shift nonaktif tidak bisa dipakai di jadwal: ${inactive.map((s) => s.name).join(', ')}. Muat ulang halaman lalu simpan lagi.`,
        );
    }
    return new Map(shifts.map((s) => [s.id, s.name]));
}

async function assertActiveEmployees(
    tx: Prisma.TransactionClient,
    employeeIds: readonly string[],
): Promise<void> {
    if (employeeIds.length === 0) return;
    const employees = await tx.employee.findMany({
        where: { id: { in: [...employeeIds] } },
        select: { id: true, name: true, status: true },
    });
    if (employees.length !== employeeIds.length) {
        throw new ValidationError('Sebagian karyawan tidak ditemukan');
    }
    const inactive = employees.filter((e) => e.status !== 'ACTIVE');
    if (inactive.length > 0) {
        throw new BusinessRuleError(
            `Karyawan nonaktif tidak bisa dijadwalkan: ${inactive.map((e) => e.name).join(', ')}. Muat ulang halaman lalu simpan lagi.`,
        );
    }
}

/** Baris yang mulai di dalam periode milik karyawan terjadwal, ditambah semua baris periode persis. */
function loadExistingRows(
    tx: Prisma.TransactionClient,
    { from, to, targets }: ParsedRoster,
): Promise<ExistingAssignment[]> {
    return tx.employeeShiftAssignment.findMany({
        where: {
            effectiveFrom: { gte: from, lte: to },
            OR: [
                { employeeId: { in: [...targets.keys()] } },
                { effectiveFrom: from, effectiveTo: to },
            ],
        },
        select: {
            id: true,
            employeeId: true,
            workShiftId: true,
            effectiveFrom: true,
            effectiveTo: true,
        },
    });
}

/** Id baris dikelompokkan per nilai tujuan, supaya satu updateMany per nilai. */
function groupIds<T>(
    items: readonly T[],
    getId: (item: T) => string,
    getKey: (item: T) => string,
): Map<string, string[]> {
    const groups = new Map<string, string[]>();
    for (const item of items) {
        const key = getKey(item);
        groups.set(key, [...(groups.get(key) ?? []), getId(item)]);
    }
    return groups;
}

async function updateShifts(
    tx: Prisma.TransactionClient,
    updates: ShiftRosterPlan['updateShift'],
): Promise<void> {
    const byShift = groupIds(
        updates,
        (u) => u.id,
        (u) => u.workShiftId,
    );
    for (const [workShiftId, ids] of byShift) {
        await tx.employeeShiftAssignment.updateMany({
            where: { id: { in: ids } },
            data: { workShiftId },
        });
    }
}

async function moveStarts(
    tx: Prisma.TransactionClient,
    moves: ShiftRosterPlan['moveStart'],
): Promise<void> {
    const byDate = groupIds(
        moves,
        (m) => m.id,
        (m) => dateOnly(m.effectiveFrom),
    );
    for (const [date, ids] of byDate) {
        await tx.employeeShiftAssignment.updateMany({
            where: { id: { in: ids } },
            data: { effectiveFrom: new Date(`${date}T00:00:00.000Z`) },
        });
    }
}

/** Satu query per jenis perubahan (dan per nilai tujuan), bukan satu per karyawan. */
async function writePlan(
    tx: Prisma.TransactionClient,
    plan: ShiftRosterPlan,
    { from, to }: ShiftRosterPeriod,
): Promise<void> {
    if (plan.remove.length > 0) {
        await tx.employeeShiftAssignment.deleteMany({
            where: { id: { in: plan.remove.map((r) => r.id) } },
        });
    }
    await updateShifts(tx, plan.updateShift);
    await moveStarts(tx, plan.moveStart);
    if (plan.create.length > 0) {
        await tx.employeeShiftAssignment.createMany({
            data: plan.create.map((c) => ({
                ...c,
                effectiveFrom: from,
                effectiveTo: to,
            })),
        });
    }
}

function describeRoster(
    period: ShiftRosterPeriod,
    targets: ReadonlyMap<string, string>,
    shiftNames: ReadonlyMap<string, string>,
    result: ShiftRosterSaveResult,
): string {
    const perShift = [...shiftNames]
        .map(([id, name]) => {
            const count = [...targets.values()].filter((s) => s === id).length;
            return `${name} ${count}`;
        })
        .join(', ');
    return `Jadwal shift ${dateOnly(period.from)} s.d. ${dateOnly(period.to)}: ${result.total} karyawan (${perShift || 'kosong'}); baris dihapus ${result.removed}, digeser ${result.moved}`;
}

/** Rencana untuk audit: id dan tanggal saja, cukup untuk memulihkan baris yang dihapus/digeser. */
function describePlan(
    plan: ShiftRosterPlan,
    existing: readonly ExistingAssignment[],
) {
    const previousStart = new Map(existing.map((r) => [r.id, r.effectiveFrom]));
    return {
        create: plan.create,
        updateShift: plan.updateShift,
        remove: plan.remove.map((r) => ({
            id: r.id,
            employeeId: r.employeeId,
            workShiftId: r.workShiftId,
            effectiveFrom: dateOnly(r.effectiveFrom),
            effectiveTo: r.effectiveTo ? dateOnly(r.effectiveTo) : null,
        })),
        moveStart: plan.moveStart.map((m) => {
            const before = previousStart.get(m.id);
            return {
                id: m.id,
                from: before ? dateOnly(before) : null,
                to: dateOnly(m.effectiveFrom),
            };
        }),
    };
}

/**
 * Ganti jadwal shift satu periode dengan daftar karyawan per shift. Tanpa
 * perubahan nyata → tidak menulis apa pun dan tidak membuat audit.
 */
export async function saveShiftRoster(
    db: PrismaClient,
    input: unknown,
    userId: string,
): Promise<ShiftRosterSaveResult> {
    const roster = parseRosterInput(input);
    const shiftIds = [...new Set(roster.targets.values())];

    return db.$transaction(async (tx) => {
        const shiftNames = await loadActiveShiftNames(tx, shiftIds);
        await assertActiveEmployees(tx, [...roster.targets.keys()]);

        const existing = await loadExistingRows(tx, roster);
        const plan = planShiftRoster({ ...roster, existing });
        const result: ShiftRosterSaveResult = {
            total: roster.targets.size,
            created: plan.create.length,
            updated: plan.updateShift.length,
            removed: plan.remove.length,
            moved: plan.moveStart.length,
        };
        if (isEmptyPlan(plan)) return result;

        await writePlan(tx, plan, roster);
        await logActivity({
            userId,
            action: SHIFT_ROSTER_AUDIT_ACTION,
            entityType: 'EmployeeShiftAssignment',
            entityId: `${dateOnly(roster.from)}_${dateOnly(roster.to)}`,
            details: describeRoster(roster, roster.targets, shiftNames, result),
            changes: describePlan(plan, existing),
            tx,
        });
        return result;
    });
}
