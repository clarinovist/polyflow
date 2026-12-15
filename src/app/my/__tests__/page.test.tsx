// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    getMyAttendanceMonth,
    getMyLoansAndBpjs,
    getMyProductions,
    getMyWeeklyPayroll,
} from '@/actions/employee/self';
import {
    getCurrentEmployeeFull,
    requireEmployeeSession,
} from '@/lib/auth/employee-session';
import MyHomePage from '../page';

vi.mock('@/lib/auth/employee-session', () => ({
    requireEmployeeSession: vi.fn(),
    getCurrentEmployeeFull: vi.fn(),
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/components/employee/MyNav', () => ({ MyLogoutButton: () => null }));
vi.mock('@/actions/employee/self', () => ({
    getMyWeeklyPayroll: vi.fn(),
    getMyProductions: vi.fn(),
    getMyAttendanceMonth: vi.fn(),
    getMyLoansAndBpjs: vi.fn(),
}));

function mockEmployee(overrides: Record<string, unknown> = {}) {
    vi.mocked(getCurrentEmployeeFull).mockResolvedValue({
        id: 'e-1',
        phone: '0800',
        role: 'OPERATOR',
        payType: 'DAILY',
        status: 'ACTIVE',
        employmentStatus: 'PERMANENT',
        joinDate: new Date('2024-01-12T00:00:00Z'),
        ...overrides,
    } as never);
}

describe('MyHomePage: lama kerja', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-15T03:00:00Z'));
        vi.mocked(requireEmployeeSession).mockResolvedValue({
            employeeId: 'e-1',
            name: 'Karyawan Satu',
        } as never);
        const failed = { success: false, error: 'Gagal' } as never;
        vi.mocked(getMyWeeklyPayroll).mockResolvedValue(failed);
        vi.mocked(getMyProductions).mockResolvedValue(failed);
        vi.mocked(getMyAttendanceMonth).mockResolvedValue(failed);
        vi.mocked(getMyLoansAndBpjs).mockResolvedValue(failed);
    });
    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    it('menampilkan lama kerja karyawan yang sedang login', async () => {
        mockEmployee();
        render(await MyHomePage());

        expect(
            screen.getByText(
                'Lama kerja: 2 tahun 11 bulan (sejak 12 Jan 2024)',
            ),
        ).toBeTruthy();
    });

    it('tidak menampilkan baris lama kerja bila tanggal masuk belum diisi', async () => {
        mockEmployee({ joinDate: null });
        render(await MyHomePage());

        expect(screen.queryByText(/Lama kerja/)).toBeNull();
    });
});
