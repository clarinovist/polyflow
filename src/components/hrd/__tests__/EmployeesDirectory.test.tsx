// @vitest-environment jsdom

import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmployeeRecord } from '@/lib/hrd/employee-directory-helpers';
import { EmployeesDirectory } from '../EmployeesDirectory';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/production/EmployeeActions', () => ({
    EmployeeActions: () => null,
}));

function emp(overrides: Partial<EmployeeRecord>): EmployeeRecord {
    return {
        id: 'e1',
        name: 'Karyawan Satu',
        code: 'EMP-001',
        role: 'OPERATOR',
        status: 'ACTIVE',
        payType: 'DAILY',
        employmentStatus: 'PERMANENT',
        dailyRate: 88000,
        monthlySalary: null,
        joinDate: new Date('2024-01-12T00:00:00Z'),
        probationEndDate: null,
        contractEndDate: null,
        ...overrides,
    };
}

function rowOf(name: string): HTMLElement {
    const row = screen.getByText(name).closest('tr');
    if (!row) throw new Error('baris tidak ditemukan: ' + name);
    return row;
}

describe('EmployeesDirectory: lama kerja', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-15T03:00:00Z'));
    });
    afterEach(() => vi.useRealTimers());

    it('menampilkan lama kerja dan tanggal masuk', () => {
        render(<EmployeesDirectory employees={[emp({})]} />);

        expect(
            screen.getByRole('columnheader', { name: 'Lama Kerja' }),
        ).toBeTruthy();
        const row = within(rowOf('Karyawan Satu'));
        expect(row.getByText('2 tahun 11 bulan')).toBeTruthy();
        expect(row.getByText('sejak 12 Jan 2024')).toBeTruthy();
    });

    it('mengingatkan bila tanggal masuk belum diisi', () => {
        render(<EmployeesDirectory employees={[emp({ joinDate: null })]} />);

        expect(
            within(rowOf('Karyawan Satu')).getByText(
                'Tanggal masuk belum diisi',
            ),
        ).toBeTruthy();
    });

    it('karyawan nonaktif hanya menampilkan tanggal masuk', () => {
        render(
            <EmployeesDirectory employees={[emp({ status: 'INACTIVE' })]} />,
        );

        const row = within(rowOf('Karyawan Satu'));
        expect(row.getByText('masuk 12 Jan 2024')).toBeTruthy();
        expect(row.queryByText(/tahun|bulan/)).toBeNull();
    });

    it('baris kosong tetap selebar tabel', () => {
        render(<EmployeesDirectory employees={[]} />);

        const cell = screen.getByText(/Belum ada karyawan/);
        expect(cell.getAttribute('colspan')).toBe(
            String(screen.getAllByRole('columnheader').length),
        );
    });
});
