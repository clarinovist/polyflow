// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ManualOvertimeBasis, OvertimeSource } from '@/services/hrd/weekly-payroll-policy';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('next/link', () => ({
    default: ({
        children,
        href,
        ...rest
    }: { children: React.ReactNode; href: string } & Record<string, unknown>) => (
        <a href={href} {...rest}>
            {children}
        </a>
    ),
}));
vi.mock('../OvertimeRecordDialog', () => ({ OvertimeRecordDialog: () => null }));
vi.mock('../OvertimeActionDialog', () => ({ OvertimeActionDialog: () => null }));

import { OvertimeRequestsManager, type OvertimeRow } from '../OvertimeRequestsManager';
import type { OvertimeFilter } from '../overtime-labels';

afterEach(cleanup);

const row: OvertimeRow = {
    id: 'ot-1',
    employeeCode: 'EMP-001',
    employeeName: 'Budi',
    workDate: '2026-07-15',
    hours: 1,
    attendanceOvertimeHours: 0,
    estimatedPaidHours: 1,
    reason: null,
    source: 'HRD',
    status: 'APPROVED',
    reviewedByName: null,
    reviewNotes: null,
};

const COUNTS = { PENDING: 3, APPROVED: 5, REJECTED: 1, CANCELLED: 0 };

interface RenderOptions {
    source?: OvertimeSource;
    basis?: ManualOvertimeBasis;
    requests?: OvertimeRow[];
    activeFilter?: OvertimeFilter;
    canEdit?: boolean;
}

function renderWith({
    source = 'MANUAL',
    basis = 'ATTENDANCE_CAPPED',
    requests = [row],
    activeFilter = 'ALL',
    canEdit = false,
}: RenderOptions = {}) {
    render(
        <OvertimeRequestsManager
            requests={requests}
            employees={[]}
            today="2026-07-15"
            overtimeSource={source}
            manualOvertimeBasis={basis}
            canEdit={canEdit}
            counts={COUNTS}
            activeFilter={activeFilter}
        />,
    );
}

function renderManager(source: OvertimeSource, basis: ManualOvertimeBasis) {
    renderWith({ source, basis });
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

describe('OvertimeRequestsManager rule banner', () => {
    it.each(['AUTO', 'NONE'] as const)(
        'shows the %s configuration note as a yellow warning, not an error',
        (source) => {
            renderWith({ source });

            const banner = screen.getByRole('alert');
            expect(banner.className).toContain('bg-amber-50');
            expect(banner.className).not.toContain('text-destructive');
        },
    );

    it('keeps the plain style for the manual rule', () => {
        renderWith({ source: 'MANUAL' });

        expect(screen.getByRole('alert').className).not.toContain('bg-amber-50');
    });
});

describe('OvertimeRequestsManager status filter', () => {
    it('shows the number of requests on every chip', () => {
        renderWith();

        expect(screen.getByRole('link', { name: 'Semua (9)' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Menunggu (3)' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Disetujui (5)' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Ditolak (1)' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Dibatalkan (0)' })).toBeTruthy();
    });

    it('links "Semua" explicitly so it is not replaced by the pending default', () => {
        renderWith();

        expect(
            screen.getByRole('link', { name: 'Semua (9)' }).getAttribute('href'),
        ).toBe('/hrd/overtime?status=ALL');
        expect(
            screen.getByRole('link', { name: 'Menunggu (3)' }).getAttribute('href'),
        ).toBe('/hrd/overtime?status=PENDING');
    });

    it('marks only the active chip as the current page', () => {
        renderWith({ activeFilter: 'PENDING' });

        expect(
            screen.getByRole('link', { name: 'Menunggu (3)' }).getAttribute('aria-current'),
        ).toBe('page');
        expect(
            screen.getByRole('link', { name: 'Semua (9)' }).getAttribute('aria-current'),
        ).toBeNull();
    });

    it.each([
        ['ALL', 'Belum ada pengajuan lembur.'],
        ['PENDING', 'Tidak ada pengajuan yang menunggu.'],
        ['APPROVED', 'Belum ada lembur yang disetujui.'],
        ['REJECTED', 'Belum ada pengajuan yang ditolak.'],
        ['CANCELLED', 'Belum ada lembur yang dibatalkan.'],
    ] as const)('says what is empty for the %s filter', (filter, message) => {
        renderWith({ requests: [], activeFilter: filter });

        expect(screen.getByText(message)).toBeTruthy();
    });
});

describe('OvertimeRequestsManager estimated paid hours', () => {
    it('shows the estimated paid hours in their own column', () => {
        renderWith({ requests: [{ ...row, estimatedPaidHours: 1.5 }] });

        expect(
            screen.getByRole('columnheader', { name: 'Perkiraan dibayar' }),
        ).toBeTruthy();
        expect(screen.getByText('1,5 jam')).toBeTruthy();
    });

    it('shows a dash and "belum disetujui" for a pending request without estimate', () => {
        renderWith({
            requests: [{ ...row, status: 'PENDING', estimatedPaidHours: null }],
        });

        expect(screen.getByLabelText('Tidak ada perkiraan')).toBeTruthy();
        expect(screen.getByText('belum disetujui')).toBeTruthy();
    });

    it('shows "tidak dibayar" for a rejected request without estimate', () => {
        renderWith({
            requests: [{ ...row, status: 'REJECTED', estimatedPaidHours: null }],
        });

        expect(screen.getByText('tidak dibayar')).toBeTruthy();
    });

    it('puts the action column before the free-text note so scrolling cannot hide it', () => {
        renderWith({ canEdit: true });

        const headers = screen
            .getAllByRole('columnheader')
            .map((h) => h.textContent);
        expect(headers.indexOf('Aksi')).toBeLessThan(headers.indexOf('Keterangan'));
    });
});

describe('OvertimeRequestsManager approve button', () => {
    const pending: OvertimeRow = { ...row, status: 'PENDING' };

    it('is the main button when approval changes the pay (manual rule)', () => {
        renderWith({ source: 'MANUAL', requests: [pending], canEdit: true });

        expect(screen.getByRole('button', { name: 'Setujui' }).className).toContain(
            'bg-primary',
        );
    });

    it.each(['AUTO', 'NONE'] as const)(
        'is an outline button under the %s rule',
        (source) => {
            renderWith({ source, requests: [pending], canEdit: true });

            expect(
                screen.getByRole('button', { name: 'Setujui' }).className,
            ).not.toContain('bg-primary');
        },
    );
});
