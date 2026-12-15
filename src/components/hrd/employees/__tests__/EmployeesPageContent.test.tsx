// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EmployeeRecord } from '@/lib/hrd/employee-directory-helpers';

const mocks = vi.hoisted(() => ({ getEmployees: vi.fn() }));

vi.mock('@/actions/admin/employees', () => ({
    getEmployees: mocks.getEmployees,
}));
vi.mock('@/components/hrd/EmployeesDirectory', () => ({
    EmployeesDirectory: ({ employees }: { employees: EmployeeRecord[] }) => (
        <output>{JSON.stringify(employees)}</output>
    ),
}));

import { EmployeesPageContent } from '../EmployeesPageContent';

describe('EmployeesPageContent', () => {
    it('meneruskan tanggal masuk ke direktori karyawan', async () => {
        mocks.getEmployees.mockResolvedValue({
            success: true,
            data: [
                {
                    id: 'e1',
                    name: 'Karyawan Satu',
                    code: 'EMP-001',
                    joinDate: new Date('2024-01-12T00:00:00Z'),
                    dailyRate: 88000,
                },
            ],
        });

        render(
            await EmployeesPageContent({
                title: 'Data Karyawan',
                params: {},
                canManage: false,
                retryHref: '/hrd/employees',
            }),
        );

        const employees = JSON.parse(
            screen.getByRole('status').textContent ?? '[]',
        );
        expect(employees).toEqual([
            expect.objectContaining({
                id: 'e1',
                joinDate: '2024-01-12T00:00:00.000Z',
            }),
        ]);
    });
});
