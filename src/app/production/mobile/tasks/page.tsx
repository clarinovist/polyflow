import Link from 'next/link';
import { Plus } from 'lucide-react';
import { MobileReadError } from '@/components/mobile/MobileReadError';
import {
    getMobileSupervisorSpkList,
    type MobileSupervisorSpkItem,
} from '@/actions/production/mobile-supervisor';
import { MobileDataFreshness, MobileSectionHeader } from '@/components/mobile';
import { ROUTE_HEADING_CLASS } from '../production-home-parts';

type SearchParams = {
    status?: string;
    q?: string;
};

const STATUS_LABEL: Record<string, string> = {
    RELEASED: 'Dirilis',
    IN_PROGRESS: 'Berjalan',
    DRAFT: 'Draft',
    WAITING_MATERIAL: 'Tunggu Material',
};

const STATUS_TONE: Record<string, string> = {
    RELEASED: 'bg-kiosk-info-soft text-kiosk-info',
    IN_PROGRESS: 'bg-kiosk-go-soft text-kiosk-go-ink',
    DRAFT: 'bg-muted text-foreground',
    WAITING_MATERIAL: 'bg-kiosk-warn-soft text-kiosk-warn-ink',
};

const PRIORITY_TONE: Record<string, string> = {
    URGENT: 'bg-kiosk-stop-soft text-kiosk-stop-ink',
    NORMAL: 'bg-muted text-muted-foreground',
    LOW: 'bg-muted/50 text-muted-foreground',
};

const STATUS_FILTERS = [
    { value: 'ALL', label: 'Semua' },
    { value: 'IN_PROGRESS', label: 'Berjalan' },
    { value: 'RELEASED', label: 'Dirilis' },
    { value: 'DRAFT', label: 'Draft' },
];

const CARD_CLASS =
    'block min-h-11 rounded-2xl border bg-card p-4 transition-colors';

function TaskContent({ order }: { order: MobileSupervisorSpkItem }) {
    return (
        <>
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-foreground tabular-nums">
                            {order.spkNumber}
                        </span>
                        <span
                            className={`rounded px-1.5 py-0.5 text-xs font-semibold ${PRIORITY_TONE[order.priority] || PRIORITY_TONE.NORMAL}`}
                        >
                            {order.priority}
                        </span>
                    </div>
                    <div className="mt-1 truncate text-xs text-foreground">
                        {order.productName}
                        {order.productCode ? ` • ${order.productCode}` : ''}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                        {order.machineName
                            ? `Mesin: ${order.machineName}`
                            : 'Mesin: -'}{' '}
                        • {order.locationName || 'Lokasi: -'}
                    </div>
                </div>
                <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[order.status] || 'bg-muted text-muted-foreground'}`}
                >
                    {STATUS_LABEL[order.status] || order.status}
                </span>
            </div>
            <div className="mt-3">
                <div className="mb-1 flex items-center justify-between font-mono text-xs text-muted-foreground tabular-nums">
                    <span>
                        {order.actualQty} / {order.plannedQty}
                    </span>
                    <span>{order.progressPercent}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div
                        className="h-full bg-brand-teal transition-all"
                        style={{ width: `${order.progressPercent}%` }}
                    />
                </div>
            </div>
            <div
                className={`mt-2 text-xs font-medium ${order.href ? 'text-brand-teal dark:text-brand-teal-light' : 'text-muted-foreground'}`}
            >
                {order.href
                    ? 'Buka eksekusi di Kiosk →'
                    : 'Informasi saja · tujuan Kiosk tidak diizinkan'}
            </div>
        </>
    );
}

function StatusFilters({
    activeStatus,
    q,
}: {
    activeStatus: string;
    q?: string;
}) {
    return (
        <div className="flex gap-2 overflow-x-auto pb-1">
            {STATUS_FILTERS.map((option) => {
                const active = activeStatus === option.value;
                return (
                    <Link
                        key={option.value}
                        href={`/production/mobile/tasks?status=${option.value}${q ? `&q=${encodeURIComponent(q)}` : ''}`}
                        className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-3 py-2 text-xs font-medium ${
                            active
                                ? 'border-brand-teal bg-brand-teal text-white'
                                : 'border-border bg-card text-muted-foreground'
                        }`}
                    >
                        {option.label}
                    </Link>
                );
            })}
        </div>
    );
}

export default async function ProductionTasksPage({
    searchParams,
}: {
    searchParams: Promise<SearchParams>;
}) {
    const sp = await searchParams;
    const response = await getMobileSupervisorSpkList({
        status: sp.status || 'ALL',
        q: sp.q?.trim() || undefined,
    });
    if (!response.success) {
        return <MobileReadError title="Daftar SPK belum tersedia" />;
    }
    const { generatedAt, total, returned, limit, createHref, items } =
        response.data;

    return (
        <div className="space-y-4">
            <MobileSectionHeader
                level={1}
                title="Tugas & Status SPK"
                className={ROUTE_HEADING_CLASS}
                action={
                    createHref && (
                        <Link
                            href={createHref}
                            className="inline-flex min-h-11 items-center gap-1 rounded-full bg-brand-teal px-3 py-2 text-xs font-semibold text-white hover:bg-brand-teal/90"
                        >
                            <Plus aria-hidden="true" className="h-4 w-4" />
                            Buat SPK
                        </Link>
                    )
                }
            />
            <MobileDataFreshness generatedAt={generatedAt} />
            <p className="text-xs text-muted-foreground">
                Menampilkan {returned} dari {total} SPK · batas cuplikan {limit}
            </p>

            <StatusFilters activeStatus={sp.status || 'ALL'} q={sp.q} />

            {!items.length ? (
                <p className="py-4 text-sm text-muted-foreground">
                    Tidak ada SPK untuk filter ini.
                </p>
            ) : (
                <div className="space-y-3">
                    {items.map((order) =>
                        order.href ? (
                            <Link
                                key={order.id}
                                href={order.href}
                                className={`${CARD_CLASS} hover:border-brand-teal/40`}
                            >
                                <TaskContent order={order} />
                            </Link>
                        ) : (
                            <article key={order.id} className={CARD_CLASS}>
                                <TaskContent order={order} />
                            </article>
                        ),
                    )}
                </div>
            )}
        </div>
    );
}
