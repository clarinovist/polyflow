// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MyLogoutButton, MyNav } from '../MyNav';

const nav = vi.hoisted(() => ({
    pathname: '/my',
    push: vi.fn(),
    refresh: vi.fn(),
    logoutEmployee: vi.fn(),
    toastSuccess: vi.fn(),
}));

vi.mock('next/navigation', () => ({
    usePathname: () => nav.pathname,
    useRouter: () => ({ push: nav.push, refresh: nav.refresh }),
}));
vi.mock('@/actions/employee/auth', () => ({
    logoutEmployee: nav.logoutEmployee,
}));
vi.mock('sonner', () => ({ toast: { success: nav.toastSuccess } }));

function bottomBar() {
    return screen.getByRole('navigation', { name: 'Navigasi karyawan' });
}

describe('MyNav', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        nav.pathname = '/my';
        nav.logoutEmployee.mockResolvedValue(undefined);
    });

    it('lists the four bottom bar tabs in order with their hrefs', () => {
        render(<MyNav />);

        const links = within(bottomBar()).getAllByRole('link');

        expect(links.map((link) => link.textContent)).toEqual([
            'Beranda',
            'Absen',
            'Hasil',
            'Gaji',
        ]);
        expect(links.map((link) => link.getAttribute('href'))).toEqual([
            '/my',
            '/my/absensi',
            '/my/produksi',
            '/my/gaji',
        ]);
    });

    it('marks the tab for a sub-route as the current page', () => {
        nav.pathname = '/my/gaji/slip';
        render(<MyNav />);

        const gaji = within(bottomBar()).getByRole('link', { name: 'Gaji' });
        const beranda = within(bottomBar()).getByRole('link', {
            name: 'Beranda',
        });

        expect(gaji.getAttribute('aria-current')).toBe('page');
        expect(beranda.getAttribute('aria-current')).toBeNull();
    });

    it('keeps the Beranda tab active only on the exact home path', () => {
        nav.pathname = '/my/absensi';
        render(<MyNav />);

        const beranda = within(bottomBar()).getByRole('link', {
            name: 'Beranda',
        });
        const absen = within(bottomBar()).getByRole('link', { name: 'Absen' });

        expect(beranda.getAttribute('aria-current')).toBeNull();
        expect(absen.getAttribute('aria-current')).toBe('page');
    });

    it('pins the bar to the bottom, hides it from lg up, and gives tabs a 60px target', () => {
        render(<MyNav />);

        const classes = bottomBar().className.split(/\s+/);
        expect(classes).toEqual(
            expect.arrayContaining(['fixed', 'bottom-0', 'z-50', 'lg:hidden']),
        );
        for (const link of within(bottomBar()).getAllByRole('link')) {
            expect(link.className.split(/\s+/)).toContain('min-h-[60px]');
        }
    });

    it('keeps the sidebar labels for lg and up', () => {
        render(<MyNav />);

        for (const label of [
            'Gaji Saya',
            'Hasil Produksi',
            'Absensi & Izin',
        ]) {
            expect(screen.getByRole('link', { name: label })).toBeTruthy();
        }
    });
});

describe('MyLogoutButton', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        nav.logoutEmployee.mockResolvedValue(undefined);
    });

    it('logs out, then sends the employee to the login page', async () => {
        render(<MyLogoutButton />);

        fireEvent.click(screen.getByRole('button', { name: 'Keluar' }));

        await waitFor(() =>
            expect(nav.push).toHaveBeenCalledWith('/my/login'),
        );
        expect(nav.logoutEmployee).toHaveBeenCalledTimes(1);
        expect(nav.toastSuccess).toHaveBeenCalledWith('Keluar');
        expect(nav.refresh).toHaveBeenCalledTimes(1);
    });
});
