import { format } from 'date-fns';
import { id as localeId } from 'date-fns/locale';
import { formatRupiah } from '@/lib/utils/utils';

export type ReminderInput = {
    customerName: string;
    invoiceNumber: string;
    remaining: number;
    dueDate: Date | string | null;
};

type OverdueCandidate = { customerName: string; daysOverdue: number };

const REMINDER_DATE_FORMAT = 'd MMM yyyy';

function formatDueDate(dueDate: Date | string | null): string | null {
    if (!dueDate) return null;
    const date = new Date(dueDate);
    if (Number.isNaN(date.getTime())) return null;
    return format(date, REMINDER_DATE_FORMAT, { locale: localeId });
}

export function buildReminderText(input: ReminderInput): string {
    const dueText = formatDueDate(input.dueDate);
    const dueClause = dueText ? ` ${dueText}` : '';
    return `Yth. ${input.customerName}, invoice ${input.invoiceNumber} sebesar ${formatRupiah(input.remaining)} sudah lewat jatuh tempo${dueClause}. Mohon dibantu pembayarannya. Terima kasih.`;
}

export function countOverdueCustomers(
    invoices: readonly OverdueCandidate[],
): number {
    const names = new Set(
        invoices
            .filter((inv) => inv.daysOverdue > 0)
            .map((inv) => inv.customerName),
    );
    return names.size;
}
