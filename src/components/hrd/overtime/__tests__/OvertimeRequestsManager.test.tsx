// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ManualOvertimeBasis, OvertimeSource } from '@/services/hrd/weekly-payroll-policy';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('next/link', () => ({
    default: ({ children, href }: { children: React.ReactNode; href: string }) => (
        <a href={href}>{children}</a>
    ),
}));
vi.mock('../OvertimeRecordDialog', () => ({ OvertimeRecordDialog: () => null }));
vi.mock('../OvertimeActionDialog', () => ({ OvertimeActionDialog: () => null }));

import { OvertimeRequestsManager, type OvertimeRow } from '../OvertimeRequestsManager';

afterEach(cleanup);

const row: OvertimeRow = {
    id: 'ot-1',
    employeeCode: 'EMP-001',
    employeeName: 'Budi',
    workDate: '2026-07-15',
    hours: 1,
    attendanceOvertimeHours: 0,
    reason: null,
    source: 'HRD',
    status: 'APPROVED',
    reviewedByName: null,
    reviewNotes: null,
};

function renderManager(source: OvertimeSource, basis: ManualOvertimeBasis) {
    render(
        <OvertimeRequestsManager
            requests={[row]}
            employees={[]}
            today="2026-07-15"
            overtimeSource={source}
            manualOvertimeBasis={basis}
            canEdit={false}
            activeFilter="ALL"
        />,
    );
}

describe('OvertimeRequestsManager overtime rule text', () => {
    it('warns that attendance caps the paid hours on the attendance-capped basis', () => {
        renderManager('MANUAL', 'ATTENDANCE_CAPPED');

        expect(
            screen.getByText(/paling banyak sebesar jam lembur di absensi tanggal itu/),
        ).toBeTruthy();
        expect(screen.getByText(/Absensi hanya mencatat/)).toBeTruthy();
    });

    it('pays the approved hours in full and hides the attendance note on the approved-hours basis', () => {
        renderManager('MANUAL', 'APPROVED_HOURS');

        expect(
            screen.getByText(/sesuai jam yang disetujui, selama karyawan hadir/),
        ).toBeTruthy();
        expect(screen.queryByText(/Absensi hanya mencatat/)).toBeNull();
    });
});
