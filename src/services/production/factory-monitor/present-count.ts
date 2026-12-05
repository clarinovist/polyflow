export interface PresentRow {
    workDate: Date;
    employeeId: string;
}

/** Distinct employees with a PRESENT record per work date (YYYY-MM-DD). */
export function countPresentByDate(
    rows: readonly PresentRow[],
): Record<string, number> {
    const employeesByDate = new Map<string, Set<string>>();
    for (const row of rows) {
        const date = row.workDate.toISOString().slice(0, 10);
        const employees = employeesByDate.get(date) ?? new Set<string>();
        employees.add(row.employeeId);
        employeesByDate.set(date, employees);
    }
    return Object.fromEntries(
        [...employeesByDate].map(([date, employees]) => [date, employees.size]),
    );
}
