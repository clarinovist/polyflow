import type { LeaveType, Prisma, PrismaClient } from '@prisma/client';
import {
    ADMIN_APPROVAL_QUEUE_LIMIT,
    type AdminApprovalItem,
} from '@/lib/mobile/mobile-admin-approval-model';
import { buildPurchasingDashboardAwaitingApprovalRequestWhere } from '@/services/purchasing/purchasing-dashboard-query';

export type ApprovalReadDb = Pick<
    PrismaClient,
    'purchaseRequest' | 'leaveRequest'
>;

export interface AdminApprovalReadOptions {
    readPurchaseRequests: boolean;
    readLeaveRequests: boolean;
    includeAmounts: boolean;
}

interface DecimalLike {
    toNumber(): number;
}

const URGENT_PRIORITY = 'URGENT';
const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
    ANNUAL: 'Cuti tahunan',
    SICK: 'Sakit',
    PERMISSION: 'Izin',
    MATERNITY: 'Cuti melahirkan',
    UNPAID: 'Cuti tanpa upah',
    OTHER: 'Lainnya',
};
const DATE_LABEL_FORMAT = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
});
const QUANTITY_FORMAT = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 2,
});

const purchaseRequestSelect = {
    id: true,
    requestNumber: true,
    priority: true,
    createdAt: true,
    items: {
        select: {
            quantity: true,
            productVariant: {
                select: {
                    buyPrice: true,
                    primaryUnit: true,
                    product: { select: { name: true } },
                },
            },
        },
    },
} satisfies Prisma.PurchaseRequestSelect;

const leaveRequestSelect = {
    id: true,
    type: true,
    startDate: true,
    endDate: true,
    createdAt: true,
    employee: { select: { name: true } },
} satisfies Prisma.LeaveRequestSelect;

type PurchaseRequestRow = Prisma.PurchaseRequestGetPayload<{
    select: typeof purchaseRequestSelect;
}>;
type PurchaseRequestLine = PurchaseRequestRow['items'][number];
type LeaveRequestRow = Prisma.LeaveRequestGetPayload<{
    select: typeof leaveRequestSelect;
}>;

/** Antrean PR OPEN dan izin PENDING, paling lama dulu. */
export async function readAdminApprovalItems(
    db: ApprovalReadDb,
    options: AdminApprovalReadOptions,
): Promise<AdminApprovalItem[]> {
    const [purchase, leave] = await Promise.all([
        options.readPurchaseRequests
            ? readPendingPurchaseItems(db, options.includeAmounts)
            : [],
        options.readLeaveRequests ? readPendingLeaveItems(db) : [],
    ]);
    return [...purchase, ...leave].sort((a, b) =>
        a.createdAt.localeCompare(b.createdAt),
    );
}

async function readPendingPurchaseItems(
    db: ApprovalReadDb,
    includeAmounts: boolean,
): Promise<AdminApprovalItem[]> {
    const rows = await db.purchaseRequest.findMany({
        where: buildPurchasingDashboardAwaitingApprovalRequestWhere(),
        orderBy: { createdAt: 'asc' },
        take: ADMIN_APPROVAL_QUEUE_LIMIT,
        select: purchaseRequestSelect,
    });
    return rows.map((row) => toPurchaseItem(row, includeAmounts));
}

async function readPendingLeaveItems(
    db: ApprovalReadDb,
): Promise<AdminApprovalItem[]> {
    const rows = await db.leaveRequest.findMany({
        where: { status: 'PENDING' },
        orderBy: { createdAt: 'asc' },
        take: ADMIN_APPROVAL_QUEUE_LIMIT,
        select: leaveRequestSelect,
    });
    return rows.map(toLeaveItem);
}

function toPurchaseItem(
    row: PurchaseRequestRow,
    includeAmounts: boolean,
): AdminApprovalItem {
    return {
        kind: 'PR',
        id: row.id,
        title: row.requestNumber,
        subtitle: describePurchaseItems(row.items),
        amount: includeAmounts ? estimatePurchaseAmount(row.items) : null,
        urgent: row.priority === URGENT_PRIORITY,
        createdAt: row.createdAt.toISOString(),
    };
}

function toLeaveItem(row: LeaveRequestRow): AdminApprovalItem {
    return {
        kind: 'LEAVE',
        id: row.id,
        title: row.employee.name,
        subtitle: `${LEAVE_TYPE_LABELS[row.type]} · ${formatLeaveRange(row.startDate, row.endDate)}`,
        amount: null,
        urgent: false,
        createdAt: row.createdAt.toISOString(),
    };
}

function describePurchaseItems(items: PurchaseRequestLine[]): string {
    const [first] = items;
    if (!first) return 'Belum ada item';
    const head = `${first.productVariant.product.name} ${formatQuantity(first.quantity)} ${first.productVariant.primaryUnit}`;
    const others = items.length - 1;
    return others > 0 ? `${head} +${others} item lain` : head;
}

/** Estimasi = Σ quantity × buyPrice. Null bila ada item tanpa harga beli. */
function estimatePurchaseAmount(items: PurchaseRequestLine[]): number | null {
    if (items.length === 0) return null;
    const lines = items.map((item) => ({
        quantity: toNumber(item.quantity),
        buyPrice: item.productVariant.buyPrice,
    }));
    if (lines.some((line) => line.buyPrice === null)) return null;
    const total = lines.reduce(
        (sum, line) => sum + line.quantity * toNumber(line.buyPrice),
        0,
    );
    return Math.round(total * 100) / 100;
}

function formatLeaveRange(start: Date, end: Date): string {
    const from = DATE_LABEL_FORMAT.format(start);
    if (start.getTime() === end.getTime()) return from;
    return `${from} – ${DATE_LABEL_FORMAT.format(end)}`;
}

function formatQuantity(value: DecimalLike): string {
    return QUANTITY_FORMAT.format(toNumber(value));
}

function toNumber(value: DecimalLike | null): number {
    return value ? value.toNumber() : 0;
}
