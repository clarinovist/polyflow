import { describe, expect, it } from 'vitest';
import {
    OVERTIME_FILTERS,
    OVERTIME_POLICY_NOTE,
    isApprovalPrimary,
    overtimeActionImpact,
    overtimeFilterHref,
    overtimeFilterLabel,
    overtimePolicyNote,
    paysApprovedHoursInFull,
    unpaidEstimateNote,
} from '../overtime-labels';

describe('paysApprovedHoursInFull', () => {
    it('is true only for the manual source on the approved-hours basis', () => {
        expect(paysApprovedHoursInFull('MANUAL', 'APPROVED_HOURS')).toBe(true);
        expect(paysApprovedHoursInFull('MANUAL', 'ATTENDANCE_CAPPED')).toBe(
            false,
        );
        expect(paysApprovedHoursInFull('AUTO', 'APPROVED_HOURS')).toBe(false);
        expect(paysApprovedHoursInFull('NONE', 'APPROVED_HOURS')).toBe(false);
    });
});

describe('overtimePolicyNote', () => {
    it('explains the approved-hours basis of the manual rule', () => {
        const note = overtimePolicyNote('MANUAL', 'APPROVED_HOURS');

        expect(note.tone).toBe('info');
        expect(note.text).toBe(
            'Aturan lembur: Manual. Gaji mingguan karyawan harian membayar lembur yang disetujui di sini sesuai jam yang disetujui, selama karyawan hadir di tanggal itu.',
        );
    });

    it('keeps the attendance-capped wording for the manual rule', () => {
        expect(overtimePolicyNote('MANUAL', 'ATTENDANCE_CAPPED')).toBe(
            OVERTIME_POLICY_NOTE.MANUAL,
        );
        expect(OVERTIME_POLICY_NOTE.MANUAL.text).toContain(
            'paling banyak sebesar jam lembur di absensi tanggal itu',
        );
    });

    it.each(['AUTO', 'NONE'] as const)(
        'ignores the basis for the %s source',
        (source) => {
            expect(overtimePolicyNote(source, 'APPROVED_HOURS')).toBe(
                OVERTIME_POLICY_NOTE[source],
            );
        },
    );
});

const APPROVED_TARGET = { status: 'APPROVED', workDate: '2026-07-15' } as const;
const PENDING_TARGET = { status: 'PENDING', workDate: '2026-07-15' } as const;

describe('overtimeActionImpact', () => {
    it('says approving does not change pay under the automatic rule', () => {
        const impact = overtimeActionImpact('APPROVE', 'AUTO', PENDING_TARGET);

        expect(impact).toEqual({
            tone: 'info',
            text: 'Aturan lembur saat ini Otomatis: persetujuan ini tidak mengubah gaji; lembur dibayar dari absensi.',
        });
    });

    it('says overtime is not paid through payroll under the NONE rule', () => {
        const impact = overtimeActionImpact('REJECT', 'NONE', PENDING_TARGET);

        expect(impact.text).toBe(
            'Aturan lembur saat ini Tidak dihitung: penolakan ini tidak mengubah gaji; lembur tidak dibayar lewat gaji.',
        );
    });

    it('says approved hours enter the pay week under the manual rule', () => {
        const impact = overtimeActionImpact('APPROVE', 'MANUAL', PENDING_TARGET);

        expect(impact).toEqual({
            tone: 'info',
            text: 'Jam yang disetujui masuk upah lembur minggu gajian tanggal itu.',
        });
    });

    it('warns that cancelling an approved request changes that week\'s pay', () => {
        const impact = overtimeActionImpact('CANCEL', 'MANUAL', APPROVED_TARGET);

        expect(impact.tone).toBe('warning');
        expect(impact.text).toContain('Lembur ini tidak dibayar lagi.');
        expect(impact.text).toContain('Gaji minggu yang memuat tanggal');
        expect(impact.text).toContain('15 Jul 2026');
        expect(impact.text).toContain('ikut berubah.');
    });

    it('only says it is not paid when cancelling a pending request', () => {
        const impact = overtimeActionImpact('CANCEL', 'MANUAL', PENDING_TARGET);

        expect(impact).toEqual({ tone: 'info', text: 'Lembur ini tidak dibayar.' });
    });

    it('says a rejected request is not paid under the manual rule', () => {
        expect(overtimeActionImpact('REJECT', 'MANUAL', PENDING_TARGET).text).toBe(
            'Lembur ini tidak dibayar.',
        );
    });
});

describe('isApprovalPrimary', () => {
    it('is true only when approval changes the pay', () => {
        expect(isApprovalPrimary('MANUAL')).toBe(true);
        expect(isApprovalPrimary('AUTO')).toBe(false);
        expect(isApprovalPrimary('NONE')).toBe(false);
    });
});

describe('overtimeFilterLabel', () => {
    const counts = { PENDING: 3, APPROVED: 5, REJECTED: 1, CANCELLED: 0 };
    const filter = (value: string) => {
        const found = OVERTIME_FILTERS.find((f) => f.value === value);
        if (!found) throw new Error('filter tidak ada');
        return found;
    };

    it('appends the count of that status', () => {
        expect(overtimeFilterLabel(filter('PENDING'), counts)).toBe('Menunggu (3)');
        expect(overtimeFilterLabel(filter('CANCELLED'), counts)).toBe(
            'Dibatalkan (0)',
        );
    });

    it('counts every status for "Semua"', () => {
        expect(overtimeFilterLabel(filter('ALL'), counts)).toBe('Semua (9)');
    });
});

describe('overtimeFilterHref', () => {
    it('writes every filter, including ALL, into the query', () => {
        expect(overtimeFilterHref('ALL')).toBe('/hrd/overtime?status=ALL');
        expect(overtimeFilterHref('PENDING')).toBe('/hrd/overtime?status=PENDING');
    });
});

describe('unpaidEstimateNote', () => {
    it('distinguishes waiting requests from closed ones', () => {
        expect(unpaidEstimateNote('PENDING')).toBe('belum disetujui');
        expect(unpaidEstimateNote('REJECTED')).toBe('tidak dibayar');
        expect(unpaidEstimateNote('CANCELLED')).toBe('tidak dibayar');
    });
});
