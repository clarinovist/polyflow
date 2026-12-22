/**
 * Single source of truth for the Access Control matrix (Settings) and,
 * eventually, per-portal nav filtering.
 *
 * See docs/plan/2026-07-20-granular-access-control.md section 4.
 * Resource keys are stored verbatim in RolePermission.resource — plain
 * URL paths (or `feature:*` flags), no separate enum.
 */
export type PermissionNode = {
    key: string;
    label: string;
    description?: string;
    children?: PermissionNode[];
    /** true = rendered in the separate feature-flag table, not the module tree */
    isFeature?: boolean;
};

export const PERMISSION_CATALOG: PermissionNode[] = [
    {
        key: '/dashboard',
        label: 'Dashboard',
        children: [
            { key: '/dashboard/products', label: 'Katalog Produk' },
            { key: '/dashboard/boms', label: 'BOM / Formula' },
            { key: '/dashboard/machines', label: 'Mesin (Master)' },
            { key: '/dashboard/employees', label: 'Karyawan (Master)' },
        ],
    },
    {
        key: '/sales',
        label: 'Sales',
        children: [
            { key: '/sales/mobile', label: 'Mode Mobile (Legacy)' },
            { key: '/field/sales', label: 'Sales Field Mobile' },
            {
                key: '/field/marketing',
                label: 'Marketing Supervisor Mobile',
            },
            // /sales/quotations adalah redirect ke /sales/orders?status=QUOTATION.
            // Grant tanpa /sales/orders akan berujung redirect-loop-ish
            // (guard /sales/orders menolak). Selalu grant bareng /sales/orders.
            { key: '/sales/quotations', label: 'Penawaran' },
            { key: '/sales/orders', label: 'Sales Order' },
            { key: '/sales/routes', label: 'Rute Harian' },
            { key: '/sales/invoices', label: 'Invoice & Piutang' },
            { key: '/sales/returns', label: 'Retur Penjualan' },
            { key: '/sales/delivery-schedules', label: 'Jadwal Kirim' },
            { key: '/sales/deliveries', label: 'Surat Jalan' },
            { key: '/sales/vehicles', label: 'Armada' },
            { key: '/sales/tariffs', label: 'Tarif Pengiriman' },
            { key: '/sales/customers', label: 'Pelanggan' },
            { key: '/sales/price-list', label: 'Price List' },
            { key: '/sales/team', label: 'Daftar Sales' },
            { key: '/sales/targets', label: 'Target Sales' },
            { key: '/sales/visits', label: 'Kunjungan' },
            { key: '/sales/claims', label: 'Klaim Reimburse' },
            { key: '/sales/prospects', label: 'Prospek' },
            {
                key: '/sales/reports/shipping-cost',
                label: 'Laporan Biaya Kirim',
            },
            { key: '/sales/pipeline', label: 'Pipeline Penawaran' },
            { key: '/sales/reports/margin', label: 'Laporan Margin' },
            {
                key: '/sales/reports/customer-activity',
                label: 'Aktivitas Customer',
            },
            {
                key: '/sales/reports/sales-performance',
                label: 'Performa Penjualan',
            },
            {
                key: '/sales/reports/commission',
                label: 'Laporan Komisi',
            },
            { key: '/sales/collection', label: 'Penagihan' },
        ],
    },
    {
        key: '/purchasing',
        label: 'Purchasing',
        children: [
            { key: '/purchasing/requests', label: 'Purchase Request' },
            { key: '/purchasing/orders', label: 'Purchase Order' },
            { key: '/purchasing/invoices', label: 'Invoice Pembelian' },
            { key: '/purchasing/returns', label: 'Retur Pembelian' },
            { key: '/purchasing/suppliers', label: 'Supplier' },
            { key: '/purchasing/analytics', label: 'Analitik Purchasing' },
        ],
    },
    {
        key: '/production',
        label: 'Produksi',
        children: [
            { key: '/production/orders', label: 'SPK' },
            { key: '/production/boms', label: 'BOM (alias production)' },
            { key: '/production/routings', label: 'Routing Produksi' },
            { key: '/production/runs', label: 'Production Runs' },
            { key: '/production/requests', label: 'Permintaan Barang Jadi' },
            { key: '/production/schedule', label: 'Jadwal' },
            { key: '/production/mrp', label: 'MRP' },
            { key: '/production/daily', label: 'SPK Aktif' },
            { key: '/production/machines', label: 'Status Mesin' },
            { key: '/production/maintenance', label: 'Maintenance' },
            { key: '/production/inventory', label: 'Stok Lantai' },
            { key: '/production/resources', label: 'Tim & Shift' },
            { key: '/production/history', label: 'Log Hasil' },
            { key: '/production/packing-monthly', label: 'Laporan Packing' },
            { key: '/production/shifts', label: 'Shift Kerja' },
            { key: '/production/analytics', label: 'Analitik Produksi' },
            { key: '/production/daily-report', label: 'Produksi Harian' },
            { key: '/production/output-report', label: 'Rekap Hasil Produksi' },
            { key: '/production/costing', label: 'Costing' },
            { key: '/kiosk', label: 'Kiosk Operator' },
        ],
    },
    {
        key: '/warehouse',
        label: 'Stok / Gudang',
        children: [
            { key: '/warehouse/incoming', label: 'Penerimaan' },
            {
                key: '/warehouse/incoming/walk-in',
                label: 'Terima dari Nota (Walk-in)',
            },
            { key: '/warehouse/outgoing', label: 'Pengeluaran' },
            {
                key: '/warehouse/outgoing/walk-in',
                label: 'Muat Pesanan Dadakan',
            },
            {
                key: '/warehouse/outgoing/walk-in-approve',
                label: 'Approval Pesanan Dadakan',
            },
            { key: '/warehouse/materials', label: 'Bahan Produksi' },
            {
                key: '/warehouse/internal-usage',
                label: 'Pemakaian Internal',
                description:
                    'Lihat bukti dan catat pemakaian Barang Operasional.',
            },
            { key: '/warehouse/opname', label: 'Stock Opname' },
            {
                key: '/warehouse/maklon/receipts',
                label: 'Penerimaan Maklon (WH)',
            },
            { key: '/warehouse/maklon/returns', label: 'Retur Maklon (WH)' },
            {
                key: '/warehouse/inventory',
                label: 'Lihat Stok (overview)',
                children: [
                    {
                        key: '/warehouse/inventory/transfer',
                        label: 'Transfer Stok',
                    },
                    {
                        key: '/warehouse/inventory/adjustment',
                        label: 'Adjustment',
                    },
                    { key: '/warehouse/inventory/aging', label: 'Aging' },
                    {
                        key: '/warehouse/inventory/history',
                        label: 'Riwayat Mutasi',
                    },
                    {
                        key: '/warehouse/inventory/ledger-gaps',
                        label: 'Selisih Kartu Stok',
                    },
                ],
            },
            { key: '/warehouse/locations', label: 'Lokasi Gudang' },
            { key: '/warehouse/analytics', label: 'Analitik Gudang' },
        ],
    },
    {
        key: '/finance',
        label: 'Finance',
        children: [
            {
                key: '/finance/petty-cash',
                label: 'Petty Cash',
                children: [
                    {
                        key: '/finance/petty-cash/reports/daily',
                        label: 'Laporan Harian Kas',
                    },
                    {
                        key: '/finance/petty-cash/reports/cash-opname',
                        label: 'Cash Opname',
                    },
                    {
                        key: '/finance/petty-cash/reports/rekap',
                        label: 'Rekap Kas',
                    },
                ],
            },
            { key: '/finance/reimbursements', label: 'Reimburse Sales' },
            { key: '/finance/bank-reconciliation', label: 'Rekonsiliasi Bank' },
            { key: '/finance/aging', label: 'Aging AR/AP' },
            { key: '/finance/quick-entry', label: 'Quick Entry' },
            { key: '/finance/invoices/sales', label: 'Piutang' },
            { key: '/finance/returns', label: 'Retur Penjualan' },
            { key: '/finance/payments/received', label: 'Penerimaan Customer' },
            { key: '/finance/invoices/purchase', label: 'Hutang' },
            { key: '/finance/payments/sent', label: 'Pembayaran Supplier' },
            { key: '/finance/rekap-hutang', label: 'Rekap Hutang Dagang' },
            { key: '/finance/rekap-piutang', label: 'Rekap Piutang Dagang' },
            {
                key: '/finance/rekap-piutang-karyawan',
                label: 'Rekap Piutang Karyawan',
            },
            { key: '/finance/journals', label: 'Jurnal' },
            {
                key: '/finance/inventory-reconciliation',
                label: 'Rekonsiliasi nilai ATK',
            },
            { key: '/finance/assets', label: 'Aset Tetap' },
            { key: '/finance/foh-allocation', label: 'Alokasi FOH' },
            {
                key: '/finance/budgeting',
                label: 'Budgeting',
                children: [
                    {
                        key: '/finance/budgeting/input',
                        label: 'Input Anggaran',
                    },
                    {
                        key: '/finance/budgeting/variance',
                        label: 'Varians Anggaran',
                    },
                ],
            },
            {
                key: '/finance/reports',
                label: 'Semua Laporan',
                children: [
                    { key: '/finance/reports/balance-sheet', label: 'Neraca' },
                    {
                        key: '/finance/reports/income-statement',
                        label: 'Laba Rugi',
                    },
                    { key: '/finance/reports/cash-flow', label: 'Arus Kas' },
                    {
                        key: '/finance/reports/trial-balance',
                        label: 'Trial Balance',
                    },
                    {
                        key: '/finance/reports/general-ledger',
                        label: 'Buku Besar',
                    },
                    { key: '/finance/reports/hpp', label: 'HPP' },
                    {
                        key: '/finance/reports/product-margin',
                        label: 'Margin per Produk',
                    },
                    {
                        key: '/finance/reports/fixed-assets',
                        label: 'Daftar Aset Tetap',
                    },
                    { key: '/finance/reports/tax', label: 'Pajak' },
                    {
                        key: '/finance/reports/maklon',
                        label: 'Profitabilitas Maklon',
                    },
                ],
            },
            {
                key: '/finance/coa',
                label: 'COA',
                children: [
                    { key: '/finance/coa/roles', label: 'Role Mapping COA' },
                    {
                        key: '/finance/coa/revenue-rules',
                        label: 'Revenue Rules',
                    },
                ],
            },
            {
                key: '/finance/production-cost-recovery',
                label: 'Pemulihan biaya SPK',
            },
            { key: '/finance/periods', label: 'Periode Fiskal' },
            { key: '/finance/opening-balance', label: 'Saldo Awal' },
            { key: '/finance/payment-banks', label: 'Bank Pembayaran' },
        ],
    },
    {
        key: '/hrd',
        label: 'HRD',
        children: [
            { key: '/hrd/employees', label: 'Data Karyawan' },
            { key: '/hrd/attendance', label: 'Kehadiran' },
            { key: '/hrd/alerts', label: 'Alert Absensi' },
            { key: '/hrd/payroll', label: 'Payroll Harian/Piece' },
            { key: '/hrd/payroll-monthly', label: 'Payroll Bulanan' },
            { key: '/hrd/bpjs', label: 'Rekap BPJS' },
            { key: '/hrd/piece-rates', label: 'Tarif Borongan' },
            { key: '/hrd/loans', label: 'Kasbon' },
            { key: '/hrd/leave', label: 'Cuti' },
            { key: '/hrd/overtime', label: 'Lembur' },
            { key: '/hrd/shifts', label: 'Jam Shift' },
            { key: '/hrd/holidays', label: 'Libur Perusahaan' },
            { key: '/hrd/disciplinary', label: 'Disiplin' },
        ],
    },
    {
        key: '/maklon',
        label: 'Maklon',
        children: [
            { key: '/maklon/receipts', label: 'Penerimaan Maklon' },
            { key: '/maklon/returns', label: 'Retur Maklon' },
        ],
    },
    {
        // Fase 1: hanya hub landing; item fitur menyusul setelah discovery (Fase 2)
        key: '/distribution',
        label: 'Distributor',
    },
];

const FEATURE_CATALOG: PermissionNode[] = [
    { key: 'feature:view-prices', label: 'Lihat Harga', isFeature: true },
    {
        key: 'feature:mobile-maintenance-approval',
        label: 'Aksi Approval Maintenance Mobile',
        description: 'Setujui atau tolak maintenance dari portal mobile.',
        isFeature: true,
    },
    {
        key: 'feature:mobile-admin-approvals',
        label: 'Setujui PR & izin dari HP admin',
        description:
            'Setujui atau tolak PR dan izin karyawan dari portal admin mobile.',
        isFeature: true,
    },
    {
        key: 'feature:mobile-purchasing-actions',
        label: 'Aksi Purchasing Mobile',
        isFeature: true,
    },
    {
        key: 'feature:mobile-finance-actions',
        label: 'Aksi Finance Mobile',
        isFeature: true,
    },
    {
        key: 'feature:mobile-hrd-actions',
        label: 'Aksi HRD Mobile',
        isFeature: true,
    },
    {
        key: 'feature:mobile-marketing-actions',
        label: 'Aksi Marketing Mobile',
        isFeature: true,
    },
];

/** Flattens the tree (module + nested); does not include feature flags. */
export function flattenCatalog(
    nodes: PermissionNode[] = PERMISSION_CATALOG,
): PermissionNode[] {
    return nodes.flatMap((node) => [
        { key: node.key, label: node.label },
        ...(node.children ? flattenCatalog(node.children) : []),
    ]);
}

/** Root module resource for a given path, e.g. `/warehouse/inventory` -> `/warehouse`. */
export function getModuleRoot(path: string): string | null {
    const segments = path.split('/').filter(Boolean);
    return segments.length ? `/${segments[0]}` : null;
}

export function getFeatureCatalog(): PermissionNode[] {
    return FEATURE_CATALOG;
}
