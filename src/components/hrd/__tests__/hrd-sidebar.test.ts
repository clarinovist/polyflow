import { describe, expect, it, vi } from 'vitest';
import { getHrdNavGroups } from '../hrd-sidebar';

vi.mock('@/components/layout/portal-sidebar-base', () => ({ PortalSidebarBase: () => null }));
vi.mock('@/components/layout/portal-nav-item', () => ({ PortalNavGroup: () => null }));
vi.mock('@/components/layout/admin-back-button', () => ({ AdminBackButton: () => null }));
vi.mock('@/components/layout/tenant-switcher', () => ({ TenantSwitcher: () => null }));

function entries(permissions: string[] | 'ALL') {
    return getHrdNavGroups(permissions).flatMap((group) =>
        group.items.map((item) => [
            item.label,
            item.href,
            'matchHrefs' in item ? item.matchHrefs : [],
        ]),
    );
}

describe('HRD sidebar', () => {
    it('shows four entries without group headings for full access', () => {
        const groups = getHrdNavGroups('ALL');

        expect(groups).toHaveLength(1);
        expect(groups[0].heading).toBe('');
        expect(entries('ALL')).toEqual([
            ['Ringkasan', '/hrd', []],
            ['Karyawan', '/hrd/employees', ['/hrd/employees', '/hrd/disciplinary', '/hrd/alerts']],
            ['Kehadiran', '/hrd/attendance', ['/hrd/attendance', '/hrd/leave', '/hrd/overtime', '/hrd/shifts', '/hrd/holidays']],
            [
                'Penggajian',
                '/hrd/payroll',
                ['/hrd/payroll', '/hrd/payroll/rules', '/hrd/payroll-monthly', '/hrd/bpjs', '/hrd/piece-rates', '/hrd/loans'],
            ],
        ]);
    });

    it('keeps a single visible page under its own label and link', () => {
        expect(entries(['/hrd/loans'])).toEqual([['Kasbon Karyawan', '/hrd/loans', []]]);
    });

    it('collapses only the pages the user may open', () => {
        expect(entries(['/hrd/payroll-monthly', '/hrd/bpjs'])).toEqual([
            ['Penggajian', '/hrd/payroll-monthly', ['/hrd/payroll', '/hrd/payroll/rules', '/hrd/payroll-monthly', '/hrd/bpjs', '/hrd/piece-rates', '/hrd/loans']],
        ]);
    });
});
