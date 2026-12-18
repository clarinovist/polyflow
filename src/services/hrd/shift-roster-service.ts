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
    buildShiftRosterPreview,
    countRemovedOtherPeriod,
    isEmptyPlan,
    isExactPeriodRow,
    planShiftRoster,
    startsInside,
    type ExistingAssignment,
    type ImpactLookups,
    type ShiftRosterPlan,
    type ShiftRosterPreview,
} from './shift-roster-plan';

export type {
    ShiftRosterImpact,
    ShiftRosterImpactKind,
    ShiftRosterPreview,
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
    /** Periode baris yang berlaku pada tanggal "dari"; null = shift tetap (tanpa tanggal akhir). */
    currentShiftPeriod: { from: string; to: string } | null;
    /** Shift yang berlaku sekarang sudah nonaktif, jadi tidak punya kolom di papan. */
    hasInactiveShift: boolean;
    /** Ada jadwal periode lain yang beririsan dengan periode ini (sebagian di antaranya bisa dihapus/digeser saat simpan). */
    hasOtherPeriodSchedule: boolean;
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
    /** Dari removed: baris jadwal periode lain (bukan baris periode ini yang sengaja dikosongkan). */
    removedOtherPeriod: number;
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

function fetchRosterSources(db: PrismaClient, from: Date, to: Date) {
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
                effectiveFrom: { lte: to },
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

/** Baris yang mencakup tanggal "dari" (query mengambil semua yang beririsan dengan periode). */
function coversDate(row: RosterAssignmentRow, date: Date): boolean {
    return (
        row.effectiveFrom.getTime() <= date.getTime() &&
        (row.effectiveTo === null ||
            row.effectiveTo.getTime() >= date.getTime())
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

/**
 * Ada jadwal lain yang beririsan dengan periode: baris periode (ada tanggal akhir),
 * atau baris apa pun yang mulai di dalam periode (yang ini bisa dihapus/digeser saat
 * simpan). Shift tetap yang sudah berjalan sebelum periode tidak dihitung.
 */
function hasOtherPeriodSchedule(
    rows: readonly RosterAssignmentRow[],
    { from, to }: ShiftRosterPeriod,
): boolean {
    return rows.some(
        (row) =>
            !isExactPeriodRow(row, from, to) &&
            (row.effectiveTo !== null || startsInside(row, from, to)),
    );
}

function toRosterEmployees(
    employees: readonly { id: string; code: string; name: string }[],
    assignments: readonly RosterAssignmentRow[],
    activeShiftIds: ReadonlySet<string>,
    period: ShiftRosterPeriod,
): ShiftRosterEmployee[] {
    const covering = assignments.filter((a) => coversDate(a, period.from));
    const latest = firstPerEmployee(covering);
    // Baris persis milik shift yang sudah nonaktif tidak punya kolom, jadi dianggap belum diatur.
    const exact = firstPerEmployee(
        covering.filter(
            (a) =>
                isExactPeriodRow(a, period.from, period.to) &&
                activeShiftIds.has(a.workShiftId),
        ),
    );
    const rowsByEmployee = Map.groupBy(assignments, (a) => a.employeeId);
    return employees.map((e) => {
        const current = latest.get(e.id);
        return {
            ...e,
            rosterShiftId: exact.get(e.id)?.workShiftId ?? null,
            currentShiftName: current?.workShift.name ?? null,
            currentShiftPeriod: current?.effectiveTo
                ? {
                      from: dateOnly(current.effectiveFrom),
                      to: dateOnly(current.effectiveTo),
                  }
                : null,
            hasInactiveShift: current
                ? !activeShiftIds.has(current.workShiftId)
                : false,
            hasOtherPeriodSchedule: hasOtherPeriodSchedule(
                rowsByEmployee.get(e.id) ?? [],
                period,
            ),
        };
    });
}

/** Tiga query tetap: shift aktif, karyawan aktif, dan penugasan yang beririsan dengan periode. */
export async function loadShiftRoster(
    db: PrismaClient,
    from: Date,
    to: Date,
): Promise<ShiftRoster> {
    const [shifts, employees, assignments] = await fetchRosterSources(
        db,
        from,
        to,
    );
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
 * Validasi shift/karyawan lalu hitung rencana. Satu-satunya jalan menuju rencana,
 * dipakai simpan dan pratinjau supaya keduanya selalu sama.
 */
async function buildRosterPlan(
    db: Prisma.TransactionClient,
    roster: ParsedRoster,
): Promise<{
    shiftNames: Map<string, string>;
    existing: ExistingAssignment[];
    plan: ShiftRosterPlan;
}> {
    const shiftIds = [...new Set(roster.targets.values())];
    const shiftNames = await loadActiveShiftNames(db, shiftIds);
    await assertActiveEmployees(db, [...roster.targets.keys()]);

    const existing = await loadExistingRows(db, roster);
    const plan = planShiftRoster({ ...roster, existing });
    return { shiftNames, existing, plan };
}

/** Id shift dan karyawan dari baris yang disentuh rencana (dihapus atau digeser). */
function touchedIds(
    plan: ShiftRosterPlan,
    existing: readonly ExistingAssignment[],
): { shiftIds: string[]; employeeIds: string[] } {
    const moved = new Set(plan.moveStart.map((m) => m.id));
    const rows = [...plan.remove, ...existing.filter((r) => moved.has(r.id))];
    return {
        shiftIds: [...new Set(rows.map((r) => r.workShiftId))],
        employeeIds: [...new Set(rows.map((r) => r.employeeId))],
    };
}

/** Dua query (shift dan karyawan) untuk nama dan status baris yang disentuh. */
async function loadImpactLookups(
    db: Prisma.TransactionClient,
    plan: ShiftRosterPlan,
    existing: readonly ExistingAssignment[],
): Promise<ImpactLookups> {
    const { shiftIds, employeeIds } = touchedIds(plan, existing);
    const [shifts, employees] = await Promise.all([
        shiftIds.length === 0
            ? []
            : db.workShift.findMany({
                  where: { id: { in: shiftIds } },
                  select: { id: true, name: true, status: true },
              }),
        employeeIds.length === 0
            ? []
            : db.employee.findMany({
                  where: { id: { in: employeeIds } },
                  select: { id: true, code: true, name: true, status: true },
              }),
    ]);
    return {
        shifts: new Map(
            shifts.map((s) => [
                s.id,
                { name: s.name, isActive: s.status === 'ACTIVE' },
            ]),
        ),
        employees: new Map(
            employees.map((e) => [
                e.id,
                {
                    code: e.code,
                    name: e.name,
                    isActive: e.status === 'ACTIVE',
                },
            ]),
        ),
    };
}

/**
 * Pratinjau simpan (read-only): rencana yang sama dengan simpan, dipilah menjadi
 * perubahan yang tidak terlihat di papan. Tidak menulis dan tidak membuat audit.
 */
export async function previewShiftRoster(
    db: PrismaClient,
    input: unknown,
): Promise<ShiftRosterPreview> {
    const roster = parseRosterInput(input);
    const { existing, plan } = await buildRosterPlan(db, roster);
    const lookups = await loadImpactLookups(db, plan, existing);
    return buildShiftRosterPreview({ plan, existing, period: roster, lookups });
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

    return db.$transaction(async (tx) => {
        const { shiftNames, existing, plan } = await buildRosterPlan(
            tx,
            roster,
        );
        const result: ShiftRosterSaveResult = {
            total: roster.targets.size,
            created: plan.create.length,
            updated: plan.updateShift.length,
            removed: plan.remove.length,
            removedOtherPeriod: countRemovedOtherPeriod(plan, roster),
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
