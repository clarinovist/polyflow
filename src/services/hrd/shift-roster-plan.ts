/**
 * Perencana murni untuk jadwal shift per periode: dari daftar karyawan per shift
 * dan penugasan yang ada, hitung baris apa yang dibuat, diubah, dihapus, atau
 * digeser. Tanpa DB. Pembaca penugasan memilih baris yang mencakup tanggal dengan
 * effectiveFrom terbaru, jadi baris periode otomatis menang atas shift tetap.
 */

export interface ExistingAssignment {
    id: string;
    employeeId: string;
    workShiftId: string;
    effectiveFrom: Date;
    effectiveTo: Date | null;
}

export interface ShiftRosterPlan {
    create: { employeeId: string; workShiftId: string }[];
    updateShift: { id: string; workShiftId: string }[];
    remove: ExistingAssignment[];
    /** Baris yang mulai di dalam periode dan berlanjut sesudahnya: mulai digeser ke hari setelah periode. */
    moveStart: { id: string; effectiveFrom: Date }[];
}

export interface PlanShiftRosterInput {
    from: Date;
    to: Date;
    targets: ReadonlyMap<string, string>;
    existing: readonly ExistingAssignment[];
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const EMPTY_PLAN: ShiftRosterPlan = {
    create: [],
    updateShift: [],
    remove: [],
    moveStart: [],
};

/** Hari setelah tanggal (tanggal tanpa jam, UTC tengah malam). */
export function dayAfter(date: Date): Date {
    return new Date(date.getTime() + MS_PER_DAY);
}

/** Baris yang dari/sampainya sama persis dengan periode: baris yang tampil di papan. */
export function isExactPeriodRow(
    row: Pick<ExistingAssignment, 'effectiveFrom' | 'effectiveTo'>,
    from: Date,
    to: Date,
): boolean {
    return (
        row.effectiveFrom.getTime() === from.getTime() &&
        row.effectiveTo !== null &&
        row.effectiveTo.getTime() === to.getTime()
    );
}

/** Baris yang mulainya jatuh di dalam periode (batas ikut dihitung). */
export function startsInside(
    row: Pick<ExistingAssignment, 'effectiveFrom'>,
    from: Date,
    to: Date,
): boolean {
    const start = row.effectiveFrom.getTime();
    return start >= from.getTime() && start <= to.getTime();
}

function mergePlans(plans: readonly ShiftRosterPlan[]): ShiftRosterPlan {
    return {
        create: plans.flatMap((p) => p.create),
        updateShift: plans.flatMap((p) => p.updateShift),
        remove: plans.flatMap((p) => p.remove),
        moveStart: plans.flatMap((p) => p.moveStart),
    };
}

/** Karyawan yang tidak dijadwalkan: hanya baris periode persis yang dihapus. */
function planUnscheduled(
    exactRows: readonly ExistingAssignment[],
): ShiftRosterPlan {
    return { ...EMPTY_PLAN, remove: [...exactRows] };
}

/** Pertahankan satu baris persis (utamakan yang sudah bershift tujuan), buang sisanya. */
function planExactRows(
    employeeId: string,
    workShiftId: string,
    exactRows: readonly ExistingAssignment[],
): ShiftRosterPlan {
    const kept =
        exactRows.find((r) => r.workShiftId === workShiftId) ?? exactRows[0];
    if (!kept) {
        return { ...EMPTY_PLAN, create: [{ employeeId, workShiftId }] };
    }
    return {
        ...EMPTY_PLAN,
        updateShift:
            kept.workShiftId === workShiftId
                ? []
                : [{ id: kept.id, workShiftId }],
        remove: exactRows.filter((r) => r.id !== kept.id),
    };
}

/** Baris lain yang mulai di dalam periode: tertutup penuh dihapus, selain itu digeser. */
function planOverlappingRows(
    rows: readonly ExistingAssignment[],
    to: Date,
): ShiftRosterPlan {
    const isClosedWithinPeriod = (r: ExistingAssignment) =>
        r.effectiveTo !== null && r.effectiveTo.getTime() <= to.getTime();
    return {
        ...EMPTY_PLAN,
        remove: rows.filter(isClosedWithinPeriod),
        moveStart: rows
            .filter((r) => !isClosedWithinPeriod(r))
            .map((r) => ({ id: r.id, effectiveFrom: dayAfter(to) })),
    };
}

function planEmployee(
    input: PlanShiftRosterInput,
    employeeId: string,
    rows: readonly ExistingAssignment[],
): ShiftRosterPlan {
    const { from, to, targets } = input;
    const exactRows = rows.filter((r) => isExactPeriodRow(r, from, to));
    const workShiftId = targets.get(employeeId);
    if (workShiftId === undefined) return planUnscheduled(exactRows);

    const others = rows.filter(
        (r) => !isExactPeriodRow(r, from, to) && startsInside(r, from, to),
    );
    return mergePlans([
        planExactRows(employeeId, workShiftId, exactRows),
        planOverlappingRows(others, to),
    ]);
}

function groupByEmployee(
    existing: readonly ExistingAssignment[],
): Map<string, ExistingAssignment[]> {
    const groups = new Map<string, ExistingAssignment[]>();
    for (const row of existing) {
        groups.set(row.employeeId, [
            ...(groups.get(row.employeeId) ?? []),
            row,
        ]);
    }
    return groups;
}

export function planShiftRoster(input: PlanShiftRosterInput): ShiftRosterPlan {
    const rowsByEmployee = groupByEmployee(input.existing);
    const employeeIds = [
        ...new Set([...input.targets.keys(), ...rowsByEmployee.keys()]),
    ];
    return mergePlans(
        employeeIds.map((id) =>
            planEmployee(input, id, rowsByEmployee.get(id) ?? []),
        ),
    );
}

/** Baris periode lain (bukan baris periode ini) yang dihapus rencana. */
export function countRemovedOtherPeriod(
    plan: ShiftRosterPlan,
    period: { from: Date; to: Date },
): number {
    return plan.remove.filter(
        (r) => !isExactPeriodRow(r, period.from, period.to),
    ).length;
}

export function isEmptyPlan(plan: ShiftRosterPlan): boolean {
    return (
        plan.create.length +
            plan.updateShift.length +
            plan.remove.length +
            plan.moveStart.length ===
        0
    );
}

// ── Pratinjau dampak yang tidak terlihat di papan ──

/**
 * REMOVED = jadwal periode lain dihapus; REMOVED_INACTIVE_SHIFT / REMOVED_INACTIVE_EMPLOYEE =
 * baris periode ini yang tidak punya kolom di papan; RESTARTED = baris yang mulai
 * di dalam periode digeser ke hari setelah periode.
 */
export type ShiftRosterImpactKind =
    | 'REMOVED'
    | 'REMOVED_INACTIVE_SHIFT'
    | 'REMOVED_INACTIVE_EMPLOYEE'
    | 'RESTARTED';

export interface ShiftRosterImpact {
    kind: ShiftRosterImpactKind;
    employeeId: string;
    employeeCode: string;
    employeeName: string;
    shiftName: string;
    /** Periode baris lama, 'YYYY-MM-DD'; to null = tanpa tanggal akhir (shift tetap). */
    from: string;
    to: string | null;
    /** Hanya untuk RESTARTED: tanggal mulai baru. */
    newFrom: string | null;
}

export interface ShiftRosterPreview {
    impacts: ShiftRosterImpact[];
    /** Jadwal periode lain yang dihapus. */
    removedCount: number;
    /** Baris yang mulainya digeser ke setelah periode. */
    shortenedCount: number;
    /** Baris periode ini yang dihapus karena shift atau karyawannya nonaktif. */
    hiddenCount: number;
}

export interface ImpactLookups {
    shifts: ReadonlyMap<string, { name: string; isActive: boolean }>;
    employees: ReadonlyMap<
        string,
        { code: string; name: string; isActive: boolean }
    >;
}

const UNKNOWN_SHIFT_NAME = 'Shift tidak dikenal';
const UNKNOWN_EMPLOYEE_NAME = 'Karyawan tidak dikenal';

const dateOnly = (date: Date): string => date.toISOString().slice(0, 10);

/** Jenis dampak baris yang dihapus; null = tampil di papan, jadi bukan kejutan. */
function removalKind(
    row: ExistingAssignment,
    period: { from: Date; to: Date },
    lookups: ImpactLookups,
): ShiftRosterImpactKind | null {
    if (!isExactPeriodRow(row, period.from, period.to)) return 'REMOVED';
    if (!lookups.shifts.get(row.workShiftId)?.isActive) {
        return 'REMOVED_INACTIVE_SHIFT';
    }
    if (!lookups.employees.get(row.employeeId)?.isActive) {
        return 'REMOVED_INACTIVE_EMPLOYEE';
    }
    return null;
}

function toImpact(
    kind: ShiftRosterImpactKind,
    row: ExistingAssignment,
    newFrom: Date | null,
    lookups: ImpactLookups,
): ShiftRosterImpact {
    const employee = lookups.employees.get(row.employeeId);
    return {
        kind,
        employeeId: row.employeeId,
        employeeCode: employee?.code ?? '',
        employeeName: employee?.name ?? UNKNOWN_EMPLOYEE_NAME,
        shiftName:
            lookups.shifts.get(row.workShiftId)?.name ?? UNKNOWN_SHIFT_NAME,
        from: dateOnly(row.effectiveFrom),
        to: row.effectiveTo ? dateOnly(row.effectiveTo) : null,
        newFrom: newFrom ? dateOnly(newFrom) : null,
    };
}

function compareImpacts(a: ShiftRosterImpact, b: ShiftRosterImpact): number {
    return (
        a.employeeName.localeCompare(b.employeeName) ||
        a.from.localeCompare(b.from) ||
        a.kind.localeCompare(b.kind)
    );
}

/**
 * Dari rencana simpan, ambil perubahan yang TIDAK terlihat di papan: jadwal periode
 * lain yang dihapus atau digeser, dan baris periode ini tanpa kolom (shift atau
 * karyawan nonaktif). Murni dan read-only; rencananya sama dengan yang dipakai simpan.
 */
export function buildShiftRosterPreview(input: {
    plan: ShiftRosterPlan;
    existing: readonly ExistingAssignment[];
    period: { from: Date; to: Date };
    lookups: ImpactLookups;
}): ShiftRosterPreview {
    const { plan, existing, period, lookups } = input;
    const byId = new Map(existing.map((r) => [r.id, r]));

    const removals = plan.remove.flatMap((row) => {
        const kind = removalKind(row, period, lookups);
        return kind ? [toImpact(kind, row, null, lookups)] : [];
    });
    const restarts = plan.moveStart.flatMap((move) => {
        const row = byId.get(move.id);
        return row
            ? [toImpact('RESTARTED', row, move.effectiveFrom, lookups)]
            : [];
    });
    const impacts = [...removals, ...restarts].sort(compareImpacts);
    const count = (pick: (i: ShiftRosterImpact) => boolean) =>
        impacts.filter(pick).length;

    return {
        impacts,
        removedCount: count((i) => i.kind === 'REMOVED'),
        shortenedCount: count((i) => i.kind === 'RESTARTED'),
        hiddenCount: count(
            (i) =>
                i.kind === 'REMOVED_INACTIVE_SHIFT' ||
                i.kind === 'REMOVED_INACTIVE_EMPLOYEE',
        ),
    };
}
