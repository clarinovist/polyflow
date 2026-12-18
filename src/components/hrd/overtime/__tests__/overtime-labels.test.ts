import { describe, expect, it } from 'vitest';
import {
    OVERTIME_POLICY_NOTE,
    overtimePolicyNote,
    paysApprovedHoursInFull,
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
