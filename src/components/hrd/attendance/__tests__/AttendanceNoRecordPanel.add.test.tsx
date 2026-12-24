// @vitest-environment jsdom

import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { AttendanceNoRecordPanel } from '../AttendanceNoRecordPanel';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/actions/admin/attendance', () => ({ setAbsent: vi.fn() }));

const EMPLOYEE = {
    employeeId: 'e-1',
    name: 'Budi Contoh',
    code: 'E001',
    assignedShift: { id: 's-1', name: 'Shift Pagi' },
};

function setup(
    props: Partial<React.ComponentProps<typeof AttendanceNoRecordPanel>> = {},
) {
    render(
        <AttendanceNoRecordPanel
            state={{
                status: 'ready',
                data: { isNonWorkingDay: false, employees: [EMPLOYEE] },
            }}
            workDate="2026-11-10"
            shifts={[]}
            query=""
            onRetry={vi.fn()}
            onMarked={vi.fn()}
            {...props}
        />,
    );
}

const addButton = () => screen.queryByRole('button', { name: 'Tambah hadir' });

describe('AttendanceNoRecordPanel — tambah hadir', () => {
    it('tanpa handler tidak menampilkan tombol', () => {
        setup();

        expect(addButton()).toBeNull();
    });

    it('meneruskan karyawan baris itu ke handler', () => {
        const onAdd = vi.fn();
        setup({ onAdd });

        fireEvent.click(addButton() as HTMLElement);

        expect(onAdd).toHaveBeenCalledWith(EMPLOYEE);
    });

    it('nonaktif untuk tanggal yang belum tiba', () => {
        setup({ onAdd: vi.fn(), workDate: '2999-01-01' });

        expect(addButton()?.hasAttribute('disabled')).toBe(true);
    });
});
