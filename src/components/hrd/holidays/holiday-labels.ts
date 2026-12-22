import { holidayDateRange } from '@/services/hrd/company-holiday-rules';

export interface PickerEmployee {
    id: string;
    code: string;
    name: string;
    /** false = sudah tercatat di libur ini tetapi kini nonaktif. */
    isActive?: boolean;
}

export interface HolidayFormValues {
    date: string;
    name: string;
    isPaid: boolean;
    employeeIds: string[];
}

export const PAST_DATE_NOTE =
    'Tanggal libur sudah lewat. Slip gaji minggu itu ikut dihitung ulang.';

export function formatHolidayDate(isoDate: string): string {
    return new Date(`${isoDate}T12:00:00Z`).toLocaleDateString('id-ID', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
    });
}

export function holidayPayLabel(isPaid: boolean): string {
    return isPaid ? 'Dibayar' : 'Tidak dibayar';
}

export function isPastDate(date: string | undefined, today: string): boolean {
    return Boolean(date) && (date as string) < today;
}

export function filterEmployees(
    employees: ReadonlyArray<PickerEmployee>,
    query: string,
): PickerEmployee[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return [...employees];
    return employees.filter((employee) =>
        `${employee.code} ${employee.name}`.toLowerCase().includes(needle),
    );
}

export function addIds(
    selected: ReadonlyArray<string>,
    ids: ReadonlyArray<string>,
): string[] {
    return [...new Set([...selected, ...ids])];
}

export function removeIds(
    selected: ReadonlyArray<string>,
    ids: ReadonlyArray<string>,
): string[] {
    const removed = new Set(ids);
    return selected.filter((id) => !removed.has(id));
}

/** Karyawan aktif, ditambah yang sudah tercatat walau kini nonaktif. */
export function pickerOptions(
    active: ReadonlyArray<PickerEmployee>,
    recorded: ReadonlyArray<PickerEmployee> = [],
): PickerEmployee[] {
    const activeIds = new Set(active.map((employee) => employee.id));
    return [
        ...recorded.filter((employee) => !activeIds.has(employee.id)),
        ...active,
    ];
}

export function holidayFormProblems(
    values: HolidayFormValues,
    today: string,
): string[] {
    const { min, max } = holidayDateRange(today);
    const isOutOfRange =
        values.date !== '' && (values.date < min || values.date > max);
    return [
        values.date === '' ? 'Isi tanggal libur.' : null,
        isOutOfRange
            ? 'Tanggal libur paling jauh 1 tahun ke belakang atau ke depan.'
            : null,
        values.name.trim() === '' ? 'Isi nama libur.' : null,
        values.employeeIds.length === 0 ? 'Pilih minimal satu karyawan.' : null,
    ].filter((problem): problem is string => problem !== null);
}
