'use client';

import { useState, useEffect, useMemo } from 'react';
import { CheckCircle2, Route } from 'lucide-react';
import Link from 'next/link';
import { formatRupiah } from '@/lib/utils/utils';

type CustomerSummary = {
    id: string;
    name: string;
    code: string | null;
    city: string | null;
};

type RouteItem = CustomerSummary & {
    status: 'PENDING' | 'VISITING' | 'COMPLETED';
};

type RoutePlanItem = {
    id: string;
    customerId: string;
    sortOrder: number;
    status: string;
    customer: CustomerSummary;
};

type RoutePlan = {
    id: string;
    date: string;
    status: string;
    items: RoutePlanItem[];
};

export type RouteReceivableSummary = {
    customerId: string;
    openInvoiceCount: number;
    remainingAmount: number | null;
};

type RouteTodaySectionProps = {
    businessDate: string;
    routePlan?: RoutePlan | null;
    activeCustomers: CustomerSummary[];
    /** null when receivables are unavailable; stops without open invoices are simply absent. */
    routeReceivables?: readonly RouteReceivableSummary[] | null;
};

function getStorageKey(businessDate: string): string {
    return `today_journey_plan_${businessDate}`;
}

export function RouteTodaySection({
    businessDate,
    routePlan,
    activeCustomers,
    routeReceivables,
}: RouteTodaySectionProps) {
    const [localPlan, setLocalPlan] = useState<RouteItem[]>(() => {
        if (typeof window !== 'undefined') {
            const key = getStorageKey(businessDate);
            const saved = localStorage.getItem(key);
            if (saved) return JSON.parse(saved) as RouteItem[];
        }
        return [];
    });

    useEffect(() => {
        const handleStorageChange = () => {
            const key = getStorageKey(businessDate);
            const saved = localStorage.getItem(key);
            if (saved) {
                const parsed = JSON.parse(saved) as RouteItem[];
                setLocalPlan((prev) => {
                    if (JSON.stringify(prev) !== JSON.stringify(parsed)) {
                        return parsed;
                    }
                    return prev;
                });
            }
        };

        window.addEventListener('storage', handleStorageChange);
        const interval = setInterval(handleStorageChange, 2000);

        return () => {
            window.removeEventListener('storage', handleStorageChange);
            clearInterval(interval);
        };
    }, [businessDate]);

    // Server route takes priority over local
    const journeyPlan: RouteItem[] = useMemo(() => {
        if (routePlan?.items && routePlan.items.length > 0) {
            return routePlan.items.map((item) => ({
                id: item.customerId,
                name: item.customer.name,
                code: item.customer.code,
                city: item.customer.city,
                status: item.status as RouteItem['status'],
            }));
        }
        return localPlan;
    }, [routePlan, localPlan]);

    // Sync routePlan items to localStorage for offline / list fallback
    useEffect(() => {
        if (
            typeof window !== 'undefined' &&
            businessDate &&
            routePlan?.items &&
            routePlan.items.length > 0
        ) {
            const key = getStorageKey(businessDate);
            const itemsToStore: RouteItem[] = routePlan.items.map((item) => ({
                id: item.customerId,
                name: item.customer?.name ?? '',
                code: item.customer?.code ?? null,
                city: item.customer?.city ?? null,
                status: (item.status as RouteItem['status']) || 'PENDING',
            }));
            try {
                localStorage.setItem(key, JSON.stringify(itemsToStore));
            } catch {
                // Ignore storage errors
            }
        }
    }, [businessDate, routePlan]);

    const stats = useMemo(() => {
        const total = journeyPlan.length;
        const completed = journeyPlan.filter(
            (j) => j.status === 'COMPLETED',
        ).length;
        const visiting = journeyPlan.filter(
            (j) => j.status === 'VISITING',
        ).length;
        const percent = total > 0 ? Math.round((completed / total) * 100) : 0;

        return { total, completed, visiting, percent };
    }, [journeyPlan]);

    const receivableByCustomer = new Map<string, RouteReceivableSummary>(
        (routeReceivables ?? []).map(
            (summary) => [summary.customerId, summary] as const,
        ),
    );

    if (activeCustomers.length === 0 && journeyPlan.length === 0) return null;

    return (
        <section className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm">
            <RouteHeader
                hasRoute={journeyPlan.length > 0}
                completed={stats.completed}
                total={stats.total}
                percent={stats.percent}
            />
            {journeyPlan.length > 0 ? (
                <div className="space-y-2.5">
                    {journeyPlan.map((item, index) => (
                        <RouteStopCard
                            key={item.id}
                            item={item}
                            order={index + 1}
                            receivable={
                                receivableByCustomer.get(item.id) ?? null
                            }
                        />
                    ))}
                </div>
            ) : (
                <RouteEmptyState />
            )}
        </section>
    );
}

type RouteHeaderProps = {
    hasRoute: boolean;
    completed: number;
    total: number;
    percent: number;
};

function RouteHeader({
    hasRoute,
    completed,
    total,
    percent,
}: RouteHeaderProps) {
    return (
        <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm text-muted-foreground">Rute hari ini</h3>
                {hasRoute ? (
                    <span className="font-mono text-sm font-semibold tabular-nums">
                        {`${completed} / ${total}`}
                    </span>
                ) : (
                    <span className="text-xs text-muted-foreground">
                        Dari admin
                    </span>
                )}
            </div>
            {hasRoute && <RouteProgressBar percent={percent} />}
        </div>
    );
}

function RouteProgressBar({ percent }: { percent: number }) {
    return (
        <div
            role="progressbar"
            aria-label="Progres rute hari ini"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
        >
            <div
                className="h-full rounded-full bg-brand-teal transition-[width] duration-300"
                style={{ width: `${percent}%` }}
            />
        </div>
    );
}

function RouteEmptyState() {
    return (
        <div className="rounded-xl bg-muted/30 p-4 text-center">
            <Route className="mx-auto mb-2 h-8 w-8 text-muted-foreground opacity-50" />
            <p className="text-sm font-medium text-muted-foreground">
                Belum ada rute dari admin
            </p>
            <p className="mt-1 text-xs text-muted-foreground/70">
                Hubungi supervisor untuk mengatur rute harian
            </p>
        </div>
    );
}

type RouteStopCardProps = {
    item: RouteItem;
    order: number;
    receivable: RouteReceivableSummary | null;
};

function RouteStopCard({ item, order, receivable }: RouteStopCardProps) {
    const isCompleted = item.status === 'COMPLETED';
    return (
        <div className="flex flex-col gap-2 rounded-2xl border bg-card p-3.5">
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                    <p
                        className={`truncate font-semibold ${isCompleted ? 'text-muted-foreground line-through' : 'text-foreground'}`}
                    >
                        {item.name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                        {formatStopMeta(item)}
                    </p>
                    {receivable && <ReceivableChip receivable={receivable} />}
                </div>
                <span className="shrink-0 font-mono text-sm tabular-nums text-muted-foreground">
                    {`#${order}`}
                </span>
            </div>
            <StopAction
                status={item.status}
                href={`/field/sales/customers/${item.id}`}
            />
        </div>
    );
}

function ReceivableChip({
    receivable,
}: {
    receivable: RouteReceivableSummary;
}) {
    const countLabel = `Piutang ${receivable.openInvoiceCount} nota`;
    const label =
        receivable.remainingAmount === null
            ? countLabel
            : `${countLabel} · ${formatRupiah(receivable.remainingAmount)}`;
    return (
        <span
            className={`${STOP_CHIP_CLASS} self-start bg-kiosk-warn-soft text-kiosk-warn-ink`}
        >
            {label}
        </span>
    );
}

function formatStopMeta(item: RouteItem): string {
    const code = item.code || '-';
    return item.city ? `${code} · ${item.city}` : code;
}

const STOP_CHIP_CLASS =
    'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold';
const TEAL_BUTTON_CLASS =
    'flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-brand-teal px-4 text-sm font-semibold text-white transition-transform active:scale-[0.98]';

function StopAction({
    status,
    href,
}: {
    status: RouteItem['status'];
    href: string;
}) {
    if (status === 'COMPLETED') {
        return (
            <div className="flex items-center justify-between gap-2">
                <span
                    className={`${STOP_CHIP_CLASS} bg-kiosk-go-soft text-kiosk-go-ink`}
                >
                    Selesai
                </span>
                <Link
                    href={href}
                    className="text-sm font-medium text-brand-teal underline-offset-4 hover:underline dark:text-brand-teal-light"
                >
                    Lihat customer
                </Link>
            </div>
        );
    }
    if (status === 'VISITING') {
        return (
            <>
                <span
                    className={`${STOP_CHIP_CLASS} self-start bg-kiosk-info-soft text-kiosk-info`}
                >
                    Sedang dikunjungi
                </span>
                <Link href={href} className={TEAL_BUTTON_CLASS}>
                    Lanjutkan kunjungan
                </Link>
            </>
        );
    }
    return (
        <Link href={href} className={TEAL_BUTTON_CLASS}>
            <CheckCircle2 aria-hidden="true" className="h-5 w-5 shrink-0" />
            Check-in di lokasi
        </Link>
    );
}
