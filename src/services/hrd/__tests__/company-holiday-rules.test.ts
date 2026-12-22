import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { BusinessRuleError } from '@/lib/errors/errors';
import {
    MAX_HOLIDAY_EMPLOYEES,
    dailyRateSnapshotFor,
    diffHolidayEmployees,
    formatConflictMessage,
    parseCompanyHolidayInput,
} from '../company-holiday-rules';

const TODAY = '2026-11-11';

const valid = {
    date: '2026-11-20',
    name: '  Cuti Bersama  ',
    isPaid: false,
    employeeIds: ['emp-1', 'emp-2'],
};

const parse = (override: Record<string, unknown>) =>
    parseCompanyHolidayInput({ ...valid, ...override }, TODAY);

describe('parseCompanyHolidayInput', () => {
    it('trims the name and keeps only the known fields', () => {
        expect(parse({ extra: 'x' })).toEqual({
            date: '2026-11-20',
            name: 'Cuti Bersama',
            isPaid: false,
            employeeIds: ['emp-1', 'emp-2'],
        });
    });

    it.each(['2025-11-11', '2027-11-11', TODAY])(
        'accepts %s inside the one year window',
        (date) => {
            expect(parse({ date }).date).toBe(date);
        },
    );

    it.each(['2025-11-10', '2027-11-12'])(
        'rejects %s outside the one year window',
        (date) => {
            expect(() => parse({ date })).toThrow(/1 tahun/);
        },
    );

    it.each(['2026-02-30', '20-11-2026', '', 20261120])(
        'rejects the invalid date %s',
        (date) => {
            expect(() => parse({ date })).toThrow('Tanggal libur tidak valid');
        },
    );

    it.each([
        [{ name: '   ' }, 'Nama libur wajib diisi'],
        [{ name: 'a'.repeat(101) }, 'Nama libur maksimal 100 karakter'],
        [{ isPaid: 'true' }, 'Pilihan bayaran libur tidak valid'],
        [{ employeeIds: [] }, 'Pilih minimal satu karyawan'],
        [{ employeeIds: ['emp-1', 'emp-1'] }, 'Ada karyawan yang terpilih dua kali'],
        [{ employeeIds: [''] }, 'Pilihan karyawan tidak valid'],
        [{ employeeIds: 'emp-1' }, 'Pilihan karyawan tidak valid'],
    ])('rejects %o', (override, message) => {
        expect(() => parse(override)).toThrow(message);
        expect(() => parse(override)).toThrow(BusinessRuleError);
    });

    it('accepts a 100 character name', () => {
        expect(parse({ name: 'a'.repeat(100) }).name).toHaveLength(100);
    });

    it('limits the number of employees', () => {
        const ids = Array.from(
            { length: MAX_HOLIDAY_EMPLOYEES + 1 },
            (_, index) => `emp-${index}`,
        );

        expect(() => parse({ employeeIds: ids })).toThrow(/Maksimal 2000/);
        expect(parse({ employeeIds: ids.slice(1) }).employeeIds).toHaveLength(
            MAX_HOLIDAY_EMPLOYEES,
        );
    });

    it('rejects a payload that is not an object', () => {
        expect(() => parseCompanyHolidayInput(null, TODAY)).toThrow(
            BusinessRuleError,
        );
    });
});

describe('diffHolidayEmployees', () => {
    it('splits ids into added, removed and kept without changing the input', () => {
        const existing = Object.freeze(['a', 'b']);
        const next = Object.freeze(['b', 'c']);

        expect(diffHolidayEmployees(existing, next)).toEqual({
            added: ['c'],
            removed: ['a'],
            kept: ['b'],
        });
    });
});

describe('dailyRateSnapshotFor', () => {
    const dailyRate = new Prisma.Decimal(90000);

    it('keeps the daily rate for daily paid employees only', () => {
        expect(dailyRateSnapshotFor({ payType: 'DAILY', dailyRate })).toBe(
            dailyRate,
        );
        expect(dailyRateSnapshotFor({ payType: 'PIECE', dailyRate })).toBeNull();
        expect(
            dailyRateSnapshotFor({ payType: 'MONTHLY', dailyRate }),
        ).toBeNull();
    });
});

describe('formatConflictMessage', () => {
    it('names each employee with the holiday they already have', () => {
        expect(
            formatConflictMessage([
                { employeeName: 'Ani', holidayName: 'Cuti Bersama' },
            ]),
        ).toBe(
            'Sudah tercatat libur lain pada tanggal ini: Ani (Cuti Bersama)',
        );
    });

    it('shortens long lists', () => {
        const conflicts = ['A', 'B', 'C', 'D', 'E'].map((name) => ({
            employeeName: name,
            holidayName: 'Libur',
        }));

        expect(formatConflictMessage(conflicts)).toBe(
            'Sudah tercatat libur lain pada tanggal ini: A (Libur), B (Libur), C (Libur), dan 2 lainnya',
        );
    });
});
