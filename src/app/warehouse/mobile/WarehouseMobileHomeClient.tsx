'use client';

import Link from 'next/link';
import {
    ArrowRight,
    Boxes,
    ClipboardList,
    Clock,
    Package,
    Truck,
    type LucideIcon,
} from 'lucide-react';
import type { WarehouseMobileDashboard } from '@/actions/dashboard/warehouse-mobile-dashboard';
import { MobileDataFreshness } from '@/components/mobile';
import { MaterialDaysOfCoverCard } from '@/components/inventory/MaterialDaysOfCoverCard';

const SECTION_HEADING_CLASS =
    'text-xs font-semibold uppercase tracking-wider text-muted-foreground';
const FOCUS_RING_CLASS =
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 transition-all active:scale-[0.98]';
const TASK_ROW_CLASS = `grid min-h-[76px] grid-cols-[44px_1fr_auto] items-center gap-3 rounded-2xl border bg-card p-3 ${FOCUS_RING_CLASS}`;
const ICON_TILE_CLASS =
    'flex h-11 w-11 items-center justify-center rounded-xl bg-brand-teal/10 text-brand-teal dark:text-brand-teal-light';
const CARD_CLASS = 'rounded-2xl border bg-card p-4';
const LIST_CARD_CLASS = `block min-h-[76px] rounded-2xl border bg-card p-4 ${FOCUS_RING_CLASS}`;

function UnavailableCard({ label }: { label: string }) {
    return (
        <div className="rounded-2xl border border-dashed bg-muted/30 p-4">
            <p className="text-sm font-medium">{label} tidak tersedia</p>
            <p className="mt-1 text-xs text-muted-foreground">
                Data gagal dimuat dan tidak dihitung sebagai nol.
            </p>
        </div>
    );
}

function formatPlannedDate(isoDate: string): string {
    return new Date(isoDate).toLocaleDateString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    });
}

function NextIncomingCard({
    section,
}: {
    section: WarehouseMobileDashboard['nextIncoming'];
}) {
    if (section.status === 'UNAVAILABLE') {
        return <UnavailableCard label="Barang datang berikutnya" />;
    }
    if (section.status !== 'AVAILABLE' || section.data === null) return null;
    const { orderNumber, supplierName, expectedDate, itemCount } = section.data;
    return (
        <div className={CARD_CLASS}>
            <p className="text-xs text-muted-foreground">
                Barang datang berikutnya
            </p>
            <p className="mt-1 font-mono text-sm font-semibold">
                {orderNumber}
            </p>
            <p className="text-sm">{supplierName}</p>
            <p className="mt-1 text-xs text-muted-foreground">
                {expectedDate
                    ? `Rencana ${formatPlannedDate(expectedDate)}`
                    : 'Tanggal rencana belum diisi'}{' '}
                · {itemCount} item
            </p>
        </div>
    );
}

type TaskRowProps = {
    href: string;
    Icon: LucideIcon;
    title: string;
    subtitle: string;
    detail?: string;
    count?: number;
};

/** Baris tugas besar; tanpa `count` menampilkan panah (aksi, bukan angka). */
function WarehouseTaskRow({
    href,
    Icon,
    title,
    subtitle,
    detail,
    count,
}: TaskRowProps) {
    return (
        <Link href={href} className={TASK_ROW_CLASS}>
            <span className={ICON_TILE_CLASS}>
                <Icon aria-hidden="true" className="h-5 w-5" />
            </span>
            <span className="min-w-0">
                <span className="block text-base font-semibold">{title}</span>
                <span className="block truncate text-sm text-muted-foreground">
                    {subtitle}
                </span>
                {detail && (
                    <span className="block text-xs text-muted-foreground">
                        {detail}
                    </span>
                )}
            </span>
            {count === undefined ? (
                <ArrowRight
                    aria-hidden="true"
                    className="h-5 w-5 text-brand-teal dark:text-brand-teal-light"
                />
            ) : (
                <span className="font-mono text-[22px] font-bold tabular-nums">
                    {count}
                </span>
            )}
        </Link>
    );
}

export function WarehouseMobileHomeClient({
    data,
}: {
    data: WarehouseMobileDashboard;
}) {
    return (
        <div className="space-y-6 p-4">
            <header className="space-y-1">
                <h1 className="text-base font-semibold">Gudang Mobile</h1>
                <p className="text-sm text-muted-foreground">
                    Ringkasan shift hari ini
                </p>
                <MobileDataFreshness generatedAt={data.generatedAt} />
            </header>

            <section aria-labelledby="tasks-heading" className="space-y-3">
                <h2 id="tasks-heading" className={SECTION_HEADING_CLASS}>
                    Tugas hari ini
                </h2>
                {data.receiving.status === 'AVAILABLE' &&
                data.links.incoming ? (
                    <WarehouseTaskRow
                        href={data.links.incoming}
                        Icon={Package}
                        title="Terima barang"
                        subtitle="PO dari supplier yang datang"
                        count={data.receiving.data.receivable}
                    />
                ) : data.receiving.status === 'UNAVAILABLE' ? (
                    <UnavailableCard label="Antrean penerimaan" />
                ) : null}
                {data.links.incoming && (
                    <NextIncomingCard section={data.nextIncoming} />
                )}
                {data.loads.status === 'AVAILABLE' && data.links.outgoing ? (
                    <WarehouseTaskRow
                        href={data.links.outgoing}
                        Icon={Truck}
                        title="Muat surat jalan"
                        subtitle="Barang jadi ke pelanggan"
                        detail={`${data.loads.data.loading} loading · ${data.loads.data.pending} pending`}
                        count={
                            data.loads.data.loading + data.loads.data.pending
                        }
                    />
                ) : data.loads.status === 'UNAVAILABLE' ? (
                    <UnavailableCard label="Antrean muat" />
                ) : null}
                {data.openOpname.status === 'AVAILABLE' && data.links.opname ? (
                    <WarehouseTaskRow
                        href={data.links.opname}
                        Icon={ClipboardList}
                        title="Hitung stok"
                        subtitle="Scan rak, isi jumlah fisik"
                    />
                ) : data.openOpname.status === 'UNAVAILABLE' ? (
                    <UnavailableCard label="Opname aktif" />
                ) : null}
            </section>

            <section aria-labelledby="today-heading" className="space-y-3">
                <h2 id="today-heading" className={SECTION_HEADING_CLASS}>
                    Selesai Hari Ini
                </h2>
                {data.todayShipped.status === 'HIDDEN' &&
                data.todayReceived.status === 'HIDDEN' &&
                data.todayMaterialIssues.status === 'HIDDEN' ? (
                    <p className="text-sm text-muted-foreground">
                        Aktivitas hari ini tidak tersedia untuk akses ini.
                    </p>
                ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        {data.todayShipped.status === 'AVAILABLE' ? (
                            <div className="rounded-2xl border bg-card p-3 text-center text-xs shadow-sm">
                                <p className="font-mono text-xl font-bold tabular-nums text-emerald-600">
                                    {data.todayShipped.data.count}
                                </p>
                                <p className="text-muted-foreground">
                                    DO Dikirim Hari Ini
                                </p>
                            </div>
                        ) : data.todayShipped.status === 'UNAVAILABLE' ? (
                            <UnavailableCard label="Pengiriman hari ini" />
                        ) : null}
                        {data.todayReceived.status === 'AVAILABLE' ? (
                            <div className="rounded-2xl border bg-card p-3 text-center text-xs shadow-sm">
                                <p className="font-mono text-xl font-bold tabular-nums text-blue-600">
                                    {data.todayReceived.data.count}
                                </p>
                                <p className="text-muted-foreground">
                                    Penerimaan Selesai
                                </p>
                            </div>
                        ) : data.todayReceived.status === 'UNAVAILABLE' ? (
                            <UnavailableCard label="Penerimaan hari ini" />
                        ) : null}
                        {data.todayMaterialIssues.status === 'AVAILABLE' ? (
                            <div className="rounded-2xl border bg-card p-3 text-center text-xs shadow-sm">
                                <p className="font-mono text-xl font-bold tabular-nums text-violet-600">
                                    {data.todayMaterialIssues.data.count}
                                </p>
                                <p className="text-muted-foreground">
                                    Material Produksi Keluar
                                </p>
                            </div>
                        ) : (
                            <UnavailableCard label="Material produksi keluar" />
                        )}
                    </div>
                )}
            </section>

            <section aria-labelledby="queue-heading" className="space-y-3">
                <h2 id="queue-heading" className={SECTION_HEADING_CLASS}>
                    Antrean lain
                </h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {data.materialQueue.status === 'AVAILABLE' ? (
                        <div className={CARD_CLASS}>
                            <Boxes
                                aria-hidden="true"
                                className="mb-2 h-5 w-5 text-violet-600"
                            />
                            <p className="font-mono text-2xl font-bold tabular-nums">
                                {data.materialQueue.data.count}
                            </p>
                            <p className="text-xs text-muted-foreground">
                                Antrean Material Produksi
                            </p>
                        </div>
                    ) : (
                        <UnavailableCard label="Antrean material produksi" />
                    )}
                    {data.openOpname.status === 'AVAILABLE' && (
                        <div className={CARD_CLASS}>
                            <ClipboardList
                                aria-hidden="true"
                                className="mb-2 h-5 w-5 text-amber-600"
                            />
                            <p className="font-mono text-2xl font-bold tabular-nums">
                                {data.openOpname.data.count}
                            </p>
                            <p className="text-xs text-muted-foreground">
                                Opname Aktif
                            </p>
                        </div>
                    )}
                </div>
            </section>

            {data.materialCover.status === 'AVAILABLE' ? (
                <MaterialDaysOfCoverCard
                    items={data.materialCover.data.items}
                />
            ) : data.materialCover.status === 'UNAVAILABLE' ? (
                <UnavailableCard label="Bahan hampir habis" />
            ) : null}

            {data.loadingAttention.status !== 'HIDDEN' && (
                <section
                    aria-labelledby="loading-heading"
                    className="space-y-3"
                >
                    <div className="space-y-1">
                        <h2
                            id="loading-heading"
                            className={SECTION_HEADING_CLASS}
                        >
                            Perlu Verifikasi Muat
                        </h2>
                        {data.loadingAttention.status === 'AVAILABLE' && (
                            <p className="text-xs text-muted-foreground">
                                Menampilkan{' '}
                                {data.loadingAttention.data.returned} dari{' '}
                                {data.loadingAttention.data.total} DO loading.
                            </p>
                        )}
                    </div>
                    {data.loadingAttention.status === 'UNAVAILABLE' ? (
                        <UnavailableCard label="Verifikasi muat" />
                    ) : data.loadingAttention.data.items.length === 0 ? (
                        <div className={CARD_CLASS}>
                            <p className="text-sm font-medium">
                                Tidak ada DO loading yang menunggu verifikasi.
                            </p>
                        </div>
                    ) : (
                        <div className="space-y-2">
                            {data.loadingAttention.data.items.map((order) =>
                                order.href ? (
                                    <Link
                                        key={order.id}
                                        href={order.href}
                                        className={LIST_CARD_CLASS}
                                    >
                                        <div className="flex items-center justify-between gap-3">
                                            <div className="min-w-0">
                                                <p className="truncate font-mono text-sm font-semibold">
                                                    {order.number}
                                                </p>
                                                <p className="truncate text-xs text-muted-foreground">
                                                    {order.customerName || '—'}
                                                </p>
                                                <time
                                                    dateTime={
                                                        order.deliveryDate
                                                    }
                                                    className="text-xs text-muted-foreground"
                                                >
                                                    Jadwal{' '}
                                                    {new Date(
                                                        order.deliveryDate,
                                                    ).toLocaleDateString(
                                                        'id-ID',
                                                        {
                                                            timeZone:
                                                                'Asia/Jakarta',
                                                        },
                                                    )}
                                                </time>
                                            </div>
                                            <span className="flex shrink-0 items-center gap-1 rounded-full bg-kiosk-warn-soft px-2 py-1 text-xs font-semibold text-kiosk-warn-ink">
                                                <Clock className="h-3 w-3" />
                                                Loading
                                            </span>
                                        </div>
                                    </Link>
                                ) : null,
                            )}
                        </div>
                    )}
                </section>
            )}
        </div>
    );
}
