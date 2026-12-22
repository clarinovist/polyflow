/**
 * Aturan libur perusahaan (modul murni, tanpa DB; aman dipakai komponen client):
 * validasi input, selisih daftar karyawan, snapshot tarif, dan pesan bentrok.
 */

import type { EmployeePayType, Prisma } from '@prisma/client';
import { z } from 'zod';
import { BusinessRuleError } from '@/lib/errors/errors';
import { isCalendarDate, shiftDate } from './overtime-request-rules';

/** Nama dicetak di kolom sempit slip mingguan. */
export const MAX_HOLIDAY_NAME_LENGTH = 60;
export const MAX_HOLIDAY_EMPLOYEES = 2000;
/** Maksimal satu tahun ke belakang dan ke depan dari hari ini (WIB). */
export const HOLIDAY_DATE_WINDOW_DAYS = 365;

const MAX_CONFLICTS_IN_MESSAGE = 3;
const INVALID_DATE = 'Tanggal libur tidak valid';
const INVALID_EMPLOYEES = 'Pilihan karyawan tidak valid';

export interface CompanyHolidayInput {
    /** 'YYYY-MM-DD' (WIB). */
    date: string;
    name: string;
    isPaid: boolean;
    employeeIds: string[];
}

export function holidayDateRange(today: string) {
    return {
        min: shiftDate(today, -HOLIDAY_DATE_WINDOW_DAYS),
        max: shiftDate(today, HOLIDAY_DATE_WINDOW_DAYS),
    };
}

function dateSchema(today: string) {
    const { min, max } = holidayDateRange(today);
    return z
        .string({ error: INVALID_DATE })
        .refine(isCalendarDate, { error: INVALID_DATE, abort: true })
        .refine((date) => date >= min && date <= max, {
            error: 'Tanggal libur paling jauh 1 tahun ke belakang atau ke depan',
        });
}

const nameSchema = z
    .string({ error: 'Nama libur wajib diisi' })
    .trim()
    .min(1, 'Nama libur wajib diisi')
    .max(
        MAX_HOLIDAY_NAME_LENGTH,
        `Nama libur maksimal ${MAX_HOLIDAY_NAME_LENGTH} karakter`,
    );

const employeeIdsSchema = z
    .array(z.string({ error: INVALID_EMPLOYEES }).min(1, INVALID_EMPLOYEES), {
        error: INVALID_EMPLOYEES,
    })
    .min(1, 'Pilih minimal satu karyawan')
    .max(
        MAX_HOLIDAY_EMPLOYEES,
        `Maksimal ${MAX_HOLIDAY_EMPLOYEES} karyawan per libur`,
    )
    .refine((ids) => new Set(ids).size === ids.length, {
        error: 'Ada karyawan yang terpilih dua kali',
    });

/** Payload client tidak tepercaya: hanya 4 field yang dikenal yang lolos. */
export function parseCompanyHolidayInput(
    raw: unknown,
    today: string,
): CompanyHolidayInput {
    const schema = z.object(
        {
            date: dateSchema(today),
            name: nameSchema,
            isPaid: z.boolean({ error: 'Pilihan bayaran libur tidak valid' }),
            employeeIds: employeeIdsSchema,
        },
        { error: 'Data libur tidak valid' },
    );
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
        throw new BusinessRuleError(parsed.error.issues[0].message);
    }
    return parsed.data;
}

export function diffHolidayEmployees(
    existingIds: readonly string[],
    nextIds: readonly string[],
) {
    const existing = new Set(existingIds);
    const next = new Set(nextIds);
    return {
        added: nextIds.filter((id) => !existing.has(id)),
        removed: existingIds.filter((id) => !next.has(id)),
        kept: nextIds.filter((id) => existing.has(id)),
    };
}

/** Tarif harian dibekukan saat dicatat; hanya karyawan harian yang punya. */
export function dailyRateSnapshotFor(employee: {
    payType: EmployeePayType;
    dailyRate: Prisma.Decimal;
}): Prisma.Decimal | null {
    return employee.payType === 'DAILY' ? employee.dailyRate : null;
}

export function formatConflictMessage(
    conflicts: ReadonlyArray<{ employeeName: string; holidayName: string }>,
): string {
    const shown = conflicts
        .slice(0, MAX_CONFLICTS_IN_MESSAGE)
        .map((c) => `${c.employeeName} (${c.holidayName})`)
        .join(', ');
    const rest = conflicts.length - MAX_CONFLICTS_IN_MESSAGE;
    const suffix = rest > 0 ? `, dan ${rest} lainnya` : '';
    return `Sudah tercatat libur lain pada tanggal ini: ${shown}${suffix}`;
}
