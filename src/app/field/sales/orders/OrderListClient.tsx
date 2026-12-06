'use client';

import { useState, useMemo } from 'react';
import { Input } from '@/components/ui/input';
import { ChevronRight, Plus, Search, ShoppingBag } from 'lucide-react';
import Link from 'next/link';
import { format } from 'date-fns';
import { formatRupiah } from '@/lib/utils/utils';
import {
    getMobileStatusLabel,
    filterOrders,
    type StatusFilter,
    type MobileOrder,
} from '../lib/status-helpers';

export type FieldMobileOrder = MobileOrder & {
    nextFollowUpDate?: string | null;
    validUntil?: string | null;
};

export type OrderListFilter = StatusFilter | 'FOLLOW_UP';

const FILTER_OPTIONS: { value: OrderListFilter; label: string }[] = [
    { value: 'ALL', label: 'Semua' },
    { value: 'FOLLOW_UP', label: 'Butuh Follow-up' },
    { value: 'PIPELINE', label: 'Penawaran' },
    { value: 'DRAFT', label: 'Draft' },
    { value: 'ACTIVE', label: 'Berjalan' },
    { value: 'DONE', label: 'Selesai' },
    { value: 'CANCELLED', label: 'Ditolak/Batal' },
];

const ORDER_TONE_CLASS = {
    warn: 'bg-kiosk-warn-soft text-kiosk-warn-ink',
    info: 'bg-kiosk-info-soft text-kiosk-info',
    go: 'bg-kiosk-go-soft text-kiosk-go-ink',
    stop: 'bg-kiosk-stop-soft text-kiosk-stop-ink',
    neutral: 'bg-muted text-muted-foreground',
} as const;

type OrderTone = keyof typeof ORDER_TONE_CLASS;

const ORDER_STATUS_TONE: Record<string, OrderTone | undefined> = {
    QUOTATION: 'warn',
    QUOTATION_SENT: 'warn',
    DRAFT: 'warn',
    CONFIRMED: 'info',
    IN_PRODUCTION: 'info',
    READY_TO_SHIP: 'info',
    SHIPPED: 'info',
    DELIVERED: 'go',
    CANCELLED: 'stop',
    QUOTATION_REJECTED: 'stop',
    QUOTATION_EXPIRED: 'stop',
};

function OrderStatusChip({
    status,
    orderType,
}: {
    status: string;
    orderType?: string;
}) {
    const tone = ORDER_STATUS_TONE[status] ?? 'neutral';
    return (
        <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${ORDER_TONE_CLASS[tone]}`}
        >
            {getMobileStatusLabel(status, orderType)}
        </span>
    );
}

interface OrderListClientProps {
    orders: FieldMobileOrder[];
    initialFollowUpDue?: boolean;
}

export function OrderListClient({
    orders,
    initialFollowUpDue,
}: OrderListClientProps) {
    const [search, setSearch] = useState('');
    const [statusFilter, setStatusFilter] = useState<OrderListFilter>(
        initialFollowUpDue ? 'FOLLOW_UP' : 'ALL',
    );

    const filtered = useMemo(() => {
        if (statusFilter === 'FOLLOW_UP') {
            const now = new Date();
            const todayEnd = new Date(
                now.getFullYear(),
                now.getMonth(),
                now.getDate(),
                23,
                59,
                59,
                999,
            );
            let result = orders.filter((o) => {
                if (!o.nextFollowUpDate) return false;
                if (
                    [
                        'CANCELLED',
                        'DELIVERED',
                        'QUOTATION_REJECTED',
                        'QUOTATION_EXPIRED',
                    ].includes(o.status)
                ) {
                    return false;
                }
                const d = new Date(o.nextFollowUpDate);
                return !isNaN(d.getTime()) && d <= todayEnd;
            });
            if (search) {
                const q = search.toLowerCase();
                result = result.filter(
                    (o) =>
                        o.orderNumber.toLowerCase().includes(q) ||
                        o.customerName.toLowerCase().includes(q),
                );
            }
            return result;
        }
        return filterOrders(orders, search, statusFilter) as FieldMobileOrder[];
    }, [orders, search, statusFilter]);

    return (
        <div className="space-y-4 p-4">
            <Link
                href="/field/sales/orders/create"
                className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-brand-teal px-4 text-base font-semibold text-white transition-transform active:scale-[0.98]"
            >
                <Plus aria-hidden="true" className="h-5 w-5" />
                Buat order
            </Link>

            <div>
                <h1 className="sr-only">Order</h1>
                <p className="text-sm text-muted-foreground">
                    {orders.length} order
                </p>
            </div>

            {/* Search */}
            <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                    placeholder="Cari no order atau customer..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="pl-9 h-11"
                />
            </div>

            {/* Status Filter Pills */}
            <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4">
                {FILTER_OPTIONS.map((opt) => (
                    <button
                        key={opt.value}
                        type="button"
                        onClick={() => setStatusFilter(opt.value)}
                        className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                            statusFilter === opt.value
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-muted text-muted-foreground'
                        }`}
                    >
                        {opt.label}
                    </button>
                ))}
            </div>

            {/* Order List */}
            {filtered.length === 0 ? (
                <div className="text-center py-12">
                    <ShoppingBag className="h-12 w-12 mx-auto mb-3 text-muted-foreground opacity-50" />
                    <p className="text-sm text-muted-foreground">
                        {statusFilter === 'FOLLOW_UP'
                            ? 'Tidak ada order yang butuh follow-up saat ini'
                            : search || statusFilter !== 'ALL'
                              ? 'Order tidak ditemukan'
                              : 'Belum ada order'}
                    </p>
                </div>
            ) : (
                <div className="space-y-2">
                    {filtered.map((order) => (
                        <Link
                            key={order.id}
                            href={`/field/sales/orders/${order.id}`}
                            className="flex items-center gap-3 rounded-xl border p-3 transition-transform active:scale-[0.98]"
                        >
                            <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="truncate font-mono text-sm font-semibold">
                                        {order.orderNumber}
                                    </span>
                                    <OrderStatusChip
                                        status={order.status}
                                        orderType={order.orderType}
                                    />
                                </div>
                                <p className="truncate text-xs text-muted-foreground">
                                    {`${order.customerName} · ${format(
                                        new Date(order.orderDate),
                                        'd MMM yyyy',
                                    )}`}
                                </p>
                                {order.nextFollowUpDate && (
                                    <p className="text-[11px] font-medium text-kiosk-warn-ink">
                                        Follow-up:{' '}
                                        {format(
                                            new Date(order.nextFollowUpDate),
                                            'd MMM yyyy',
                                        )}
                                    </p>
                                )}
                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-muted-foreground">
                                        {order.itemCount} item
                                    </span>
                                    <span className="font-mono text-sm font-semibold tabular-nums text-brand-teal dark:text-brand-teal-light">
                                        {order.totalAmount
                                            ? formatRupiah(order.totalAmount)
                                            : '-'}
                                    </span>
                                </div>
                            </div>
                            <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                        </Link>
                    ))}
                </div>
            )}
        </div>
    );
}
