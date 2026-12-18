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

function isExactPeriodRow(
    row: ExistingAssignment,
    from: Date,
    to: Date,
): boolean {
    return (
        row.effectiveFrom.getTime() === from.getTime() &&
        row.effectiveTo !== null &&
        row.effectiveTo.getTime() === to.getTime()
    );
}

function startsInside(row: ExistingAssignment, from: Date, to: Date): boolean {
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

export function isEmptyPlan(plan: ShiftRosterPlan): boolean {
    return (
        plan.create.length +
            plan.updateShift.length +
            plan.remove.length +
            plan.moveStart.length ===
        0
    );
}
