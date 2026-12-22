import { filterNavItems } from '@/lib/auth/permission-match';

/**
 * Page groups — halaman yang jarang dibuka digabung lewat navigasi, bukan URL.
 *
 * Setiap halaman tetap di URL-nya sendiri (izin, bookmark, analitik tidak
 * berubah). Sidebar menampilkan satu entri per grup (`collapsePageGroups`),
 * dan `PageGroupTabs` menampilkan tab antar-anggota grup. Tab disaring
 * dengan aturan izin yang sama dengan sidebar (`filterNavItems`).
 *
 * Plan: docs/plan/2026-12-03-konsolidasi-halaman-sepi.md (lokal).
 */

export type PageGroupWorkspace = 'sales' | 'finance' | 'production' | 'hrd';

export interface PageGroupItem {
    href: string;
    label: string;
}

export interface PageGroup {
    id: string;
    workspace: PageGroupWorkspace;
    label: string;
    items: PageGroupItem[];
}

export const PAGE_GROUPS: readonly PageGroup[] = [
    // ─── Sales ───
    {
        id: 'sales-reports',
        workspace: 'sales',
        label: 'Laporan Sales',
        items: [
            {
                href: '/sales/reports/sales-performance',
                label: 'Performa Sales',
            },
            {
                href: '/sales/reports/customer-activity',
                label: 'Aktivitas Customer',
            },
            { href: '/sales/reports/commission', label: 'Komisi' },
            { href: '/sales/reports/shipping-cost', label: 'Biaya Kirim' },
        ],
    },
    {
        id: 'sales-settings',
        workspace: 'sales',
        label: 'Pengaturan Sales',
        items: [
            { href: '/sales/routes', label: 'Rute Harian' },
            { href: '/sales/team', label: 'Tim Sales' },
            { href: '/sales/targets', label: 'Target' },
            { href: '/sales/tariffs', label: 'Tarif Kirim' },
        ],
    },
    // ─── Finance ───
    {
        id: 'finance-rekap',
        workspace: 'finance',
        label: 'Rekap Hutang & Piutang',
        items: [
            { href: '/finance/rekap-hutang', label: 'Rekap Hutang' },
            { href: '/finance/rekap-piutang', label: 'Rekap Piutang' },
            {
                href: '/finance/rekap-piutang-karyawan',
                label: 'Piutang Karyawan',
            },
        ],
    },
    {
        id: 'finance-settings',
        workspace: 'finance',
        label: 'Pengaturan Keuangan',
        items: [
            { href: '/finance/periods', label: 'Periode Fiskal' },
            { href: '/finance/opening-balance', label: 'Saldo Awal' },
            { href: '/finance/payment-banks', label: 'Bank Pembayaran' },
        ],
    },
    {
        id: 'finance-planning',
        workspace: 'finance',
        label: 'Perencanaan & Aset',
        items: [
            { href: '/finance/budgeting', label: 'Anggaran' },
            { href: '/finance/budgeting/input', label: 'Input Anggaran' },
            { href: '/finance/budgeting/variance', label: 'Varians Anggaran' },
            { href: '/finance/foh-allocation', label: 'Alokasi FOH' },
            { href: '/finance/assets', label: 'Aset Tetap' },
        ],
    },
    // ─── Production ───
    {
        id: 'production-reports',
        workspace: 'production',
        label: 'Laporan Produksi',
        items: [
            { href: '/production/daily-report', label: 'Produksi Harian' },
            { href: '/production/output-report', label: 'Rekap Hasil' },
            { href: '/production/analytics', label: 'Analitik' },
            { href: '/production/history', label: 'Log Hasil' },
            { href: '/production/packing-monthly', label: 'Packing Bulanan' },
            { href: '/production/costing', label: 'Costing' },
            { href: '/production/costing/simulator', label: 'Simulator HPP' },
        ],
    },
    {
        id: 'production-team',
        workspace: 'production',
        label: 'Tim & Shift',
        items: [
            { href: '/production/resources', label: 'Tim & Sumber Daya' },
            { href: '/production/shifts', label: 'Shift Kerja' },
        ],
    },
    // ─── HRD ───
    {
        id: 'hrd-employees',
        workspace: 'hrd',
        label: 'Karyawan',
        items: [
            { href: '/hrd/employees', label: 'Data Karyawan' },
            { href: '/hrd/disciplinary', label: 'Sanksi Disiplin' },
            { href: '/hrd/alerts', label: 'Peringatan HR' },
        ],
    },
    {
        id: 'hrd-attendance',
        workspace: 'hrd',
        label: 'Kehadiran',
        items: [
            { href: '/hrd/attendance', label: 'Rekap Kehadiran' },
            { href: '/hrd/leave', label: 'Cuti & Izin' },
            { href: '/hrd/overtime', label: 'Lembur' },
            { href: '/hrd/shifts', label: 'Jam Shift' },
            { href: '/hrd/holidays', label: 'Libur Perusahaan' },
        ],
    },
    {
        id: 'hrd-payroll',
        workspace: 'hrd',
        label: 'Penggajian',
        items: [
            { href: '/hrd/payroll', label: 'Gaji Mingguan' },
            { href: '/hrd/payroll/rules', label: 'Aturan Gaji Mingguan' },
            { href: '/hrd/payroll-monthly', label: 'Gaji Bulanan' },
            { href: '/hrd/bpjs', label: 'BPJS' },
            { href: '/hrd/piece-rates', label: 'Tarif Borongan' },
            { href: '/hrd/loans', label: 'Kasbon' },
        ],
    },
];

const groupByHref = new Map<string, PageGroup>(
    PAGE_GROUPS.flatMap((group) =>
        group.items.map((item) => [item.href, group] as const),
    ),
);

/** Grup milik workspace, hanya dengan tab yang boleh dilihat pengguna. */
export function filterPageGroups(
    workspace: PageGroupWorkspace | string,
    permissions: string[] | 'ALL' | undefined,
    options: { exclude?: readonly string[] } = {},
): PageGroup[] {
    const excluded = new Set(options.exclude ?? []);
    return PAGE_GROUPS.filter((group) => group.workspace === workspace)
        .map((group) => ({
            ...group,
            items: filterNavItems(
                group.items.filter((item) => !excluded.has(item.href)),
                permissions,
            ),
        }))
        .filter((group) => group.items.length > 0);
}

/**
 * Grup + tab aktif untuk pathname. Hanya halaman anggota persis (bukan
 * halaman detail di bawahnya), dan hanya bila ada ≥2 tab yang terlihat.
 */
export function findActivePageGroup(
    groups: readonly PageGroup[],
    pathname: string,
): { group: PageGroup; activeHref: string } | null {
    for (const group of groups) {
        const active = group.items.find((item) => item.href === pathname);
        if (active && group.items.length > 1) {
            return { group, activeHref: active.href };
        }
    }
    return null;
}

interface CollapsibleItem {
    href: string;
    label: string;
    matchHrefs?: string[];
}

interface CollapsibleGroup<T extends CollapsibleItem> {
    heading: string;
    items: T[];
}

/**
 * Ganti anggota page group yang terlihat di sidebar dengan satu entri grup,
 * di posisi anggota pertama. Dipanggil SETELAH filter izin, jadi hanya
 * anggota yang memang terlihat yang dihitung. Tidak memutasi input.
 */
export function collapsePageGroups<
    T extends CollapsibleItem,
    G extends CollapsibleGroup<T>,
>(navGroups: readonly G[]): G[] {
    const visibleByGroup = new Map<string, T[]>();
    for (const navGroup of navGroups) {
        for (const item of navGroup.items) {
            const group = groupByHref.get(item.href);
            if (!group) continue;
            visibleByGroup.set(group.id, [
                ...(visibleByGroup.get(group.id) ?? []),
                item,
            ]);
        }
    }

    const placed = new Set<string>();
    return navGroups
        .map((navGroup) => ({
            ...navGroup,
            items: navGroup.items.flatMap((item): T[] => {
                const group = groupByHref.get(item.href);
                const visible = group
                    ? (visibleByGroup.get(group.id) ?? [])
                    : [];
                if (!group || visible.length < 2) return [item];
                if (placed.has(group.id)) return [];
                placed.add(group.id);
                const first =
                    group.items
                        .map((member) =>
                            visible.find((v) => v.href === member.href),
                        )
                        .find((v): v is T => v !== undefined) ?? item;
                return [
                    {
                        ...first,
                        label: group.label,
                        matchHrefs: group.items.map((member) => member.href),
                        children: undefined,
                    },
                ];
            }),
        }))
        .filter((navGroup) => navGroup.items.length > 0);
}
