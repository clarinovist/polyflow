import type {
    ShiftRosterEmployee,
    ShiftRosterShift,
} from '@/services/hrd/shift-roster-service';

/** employeeId -> id shift terjadwal; null = belum diatur. */
export type RosterAssignment = Readonly<Record<string, string | null>>;

export interface RosterGroupInput {
    workShiftId: string;
    employeeIds: string[];
}

export function buildAssignment(
    employees: readonly ShiftRosterEmployee[],
): RosterAssignment {
    return Object.fromEntries(
        employees.map((e) => [e.id, e.rosterShiftId] as const),
    );
}

/** Kunci perbandingan: urutan karyawan tetap, jadi sama artinya tidak ada perubahan. */
export function assignmentKey(
    employees: readonly ShiftRosterEmployee[],
    assignment: RosterAssignment,
): string {
    return JSON.stringify(
        employees
            .filter((e) => assignment[e.id])
            .map((e) => [e.id, assignment[e.id]]),
    );
}

/** Kelompok yang dikirim ke server: hanya shift yang punya karyawan. */
export function toGroups(
    employees: readonly ShiftRosterEmployee[],
    shifts: readonly ShiftRosterShift[],
    assignment: RosterAssignment,
): RosterGroupInput[] {
    return shifts
        .map((shift) => ({
            workShiftId: shift.id,
            employeeIds: employees
                .filter((e) => assignment[e.id] === shift.id)
                .map((e) => e.id),
        }))
        .filter((group) => group.employeeIds.length > 0);
}

export function moveEmployees(
    assignment: RosterAssignment,
    employeeIds: ReadonlySet<string>,
    targetShiftId: string | null,
): RosterAssignment {
    return {
        ...assignment,
        ...Object.fromEntries(
            [...employeeIds].map((id) => [id, targetShiftId] as const),
        ),
    };
}

export function filterEmployees(
    employees: readonly ShiftRosterEmployee[],
    query: string,
): ShiftRosterEmployee[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return [...employees];
    return employees.filter((e) =>
        `${e.name} ${e.code}`.toLowerCase().includes(needle),
    );
}

export function toggleIds(
    selected: ReadonlySet<string>,
    ids: readonly string[],
): ReadonlySet<string> {
    const isAllSelected = ids.length > 0 && ids.every((id) => selected.has(id));
    const next = new Set(selected);
    ids.forEach((id) => (isAllSelected ? next.delete(id) : next.add(id)));
    return next;
}

/** Karyawan yang sedang berada di satu kolom (shiftId null = belum diatur). */
export function employeesInColumn(
    employees: readonly ShiftRosterEmployee[],
    assignment: RosterAssignment,
    shiftId: string | null,
): ShiftRosterEmployee[] {
    return employees.filter((e) => (assignment[e.id] ?? null) === shiftId);
}

/** Berapa karyawan yang dicentang tetapi sedang tersembunyi oleh pencarian. */
export function countHiddenSelected(
    selected: ReadonlySet<string>,
    visible: readonly ShiftRosterEmployee[],
): number {
    const visibleIds = new Set(visible.map((e) => e.id));
    return [...selected].filter((id) => !visibleIds.has(id)).length;
}
