// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ShiftList } from '../ShiftList';

vi.mock('@/actions/admin/work-shifts', () => ({ deleteWorkShift: vi.fn() }));
vi.mock('../ShiftDialog', () => ({ ShiftDialog: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(cleanup);

describe('ShiftList copy', () => {
    it('says there is no shift yet instead of "not found" when the list is empty', () => {
        render(<ShiftList shifts={[]} />);

        expect(screen.getByText('Belum ada shift')).toBeTruthy();
        expect(screen.queryByText('Tidak ada shift ditemukan')).toBeNull();
    });
});
