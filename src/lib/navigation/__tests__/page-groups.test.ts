import { describe, expect, it } from 'vitest';
import {
    PAGE_GROUPS,
    collapsePageGroups,
    filterPageGroups,
    findActivePageGroup,
} from '../page-groups';

const hrefsOf = (groups: readonly { items: readonly { href: string }[] }[]) =>
    groups.flatMap((g) => g.items.map((i) => i.href));

describe('PAGE_GROUPS', () => {
    it('keeps the quotation pipeline as its own sidebar entry', () => {
        expect(hrefsOf(PAGE_GROUPS)).not.toContain('/sales/pipeline');
    });

    it('never lists the same href in two groups', () => {
        const all = hrefsOf(PAGE_GROUPS);
        expect(new Set(all).size).toBe(all.length);
    });
});

describe('filterPageGroups', () => {
    it('keeps every tab of a workspace for ALL permissions', () => {
        const groups = filterPageGroups('sales', 'ALL');
        const reports = groups.find((g) => g.id === 'sales-reports');
        expect(reports?.items.map((i) => i.href)).toContain('/sales/reports/customer-activity');
        expect(reports?.items.map((i) => i.href)).not.toContain('/sales/reports/margin');
        expect(groups.every((g) => g.id.startsWith('sales-'))).toBe(true);
    });

    it('keeps only granted tabs for a nested-only grant', () => {
        const groups = filterPageGroups('sales', ['/sales/reports/customer-activity']);
        expect(hrefsOf(groups)).toEqual(['/sales/reports/customer-activity']);
    });

    it('grants all children through the workspace root', () => {
        const groups = filterPageGroups('finance', ['/finance']);
        const rekap = groups.find((g) => g.id === 'finance-rekap');
        expect(rekap?.items).toHaveLength(3);
    });

    it('drops excluded hrefs (e.g. the HPP simulator without price access)', () => {
        const groups = filterPageGroups('production', 'ALL', {
            exclude: ['/production/costing/simulator'],
        });
        expect(hrefsOf(groups)).not.toContain('/production/costing/simulator');
        expect(hrefsOf(groups)).toContain('/production/costing');
    });

    it('returns nothing for a workspace without page groups', () => {
        expect(filterPageGroups('warehouse', 'ALL')).toEqual([]);
    });
});

describe('findActivePageGroup', () => {
    const groups = filterPageGroups('finance', 'ALL');

    it('finds the group and tab for an exact member path', () => {
        const res = findActivePageGroup(groups, '/finance/rekap-piutang');
        expect(res?.group.id).toBe('finance-rekap');
        expect(res?.activeHref).toBe('/finance/rekap-piutang');
    });

    it('does not confuse sibling paths that share a prefix', () => {
        const res = findActivePageGroup(groups, '/finance/rekap-piutang-karyawan');
        expect(res?.activeHref).toBe('/finance/rekap-piutang-karyawan');
    });

    it('ignores detail pages below a member and unrelated pages', () => {
        expect(findActivePageGroup(groups, '/finance/assets/123')).toBeNull();
        expect(findActivePageGroup(groups, '/finance/journals')).toBeNull();
    });

    it('hides the tab bar when only one tab is granted', () => {
        const single = filterPageGroups('finance', ['/finance/rekap-hutang']);
        expect(findActivePageGroup(single, '/finance/rekap-hutang')).toBeNull();
    });
});

describe('collapsePageGroups', () => {
    const icon = () => null;
    type Item = { href: string; icon: typeof icon; label: string; matchHrefs?: string[] };
    const nav: { heading: string; items: Item[] }[] = [
        {
            heading: 'Pelanggan',
            items: [
                { href: '/sales/customers', icon, label: 'Pelanggan' },
                { href: '/sales/routes', icon, label: 'Rute' },
                { href: '/sales/team', icon, label: 'Tim' },
            ],
        },
        {
            heading: 'Pengiriman',
            items: [{ href: '/sales/tariffs', icon, label: 'Tarif' }],
        },
        {
            heading: 'Laporan',
            items: [{ href: '/sales/reports/margin', icon, label: 'Margin' }],
        },
    ];

    it('replaces visible members with one entry at the first member position', () => {
        const out = collapsePageGroups(nav);
        const pelanggan = out.find((g) => g.heading === 'Pelanggan')!;
        expect(pelanggan.items.map((i) => i.href)).toEqual(['/sales/customers', '/sales/routes']);
        const grouped = pelanggan.items[1];
        expect(grouped.label).toBe('Pengaturan Sales');
        expect(grouped.matchHrefs).toEqual(
            expect.arrayContaining(['/sales/routes', '/sales/team', '/sales/tariffs']),
        );
        expect(out.find((g) => g.heading === 'Pengiriman')).toBeUndefined();
    });

    it('leaves a lone visible member untouched', () => {
        const out = collapsePageGroups(nav);
        const laporan = out.find((g) => g.heading === 'Laporan')!;
        expect(laporan.items).toEqual([{ href: '/sales/reports/margin', icon, label: 'Margin' }]);
    });

    it('does not mutate its input', () => {
        const copy = JSON.stringify(nav);
        collapsePageGroups(nav);
        expect(JSON.stringify(nav)).toBe(copy);
    });
});
