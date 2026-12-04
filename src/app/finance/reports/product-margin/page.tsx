import type { Metadata } from 'next';
import { getProductMarginReport } from '@/actions/finance/product-margin';
import { UrlTransactionDateFilter } from '@/components/common/url-transaction-date-filter';
import {
    ProductMarginReportClient,
    type ProductMarginReportData,
} from '@/components/finance/reports/product-margin/ProductMarginReportClient';
import {
    formatWibDate,
    getWibMonthBounds,
    toBusinessDateString,
} from '@/lib/utils/timezone';

export const metadata: Metadata = { title: 'Margin per Produk' };
export const dynamic = 'force-dynamic';

function parseParam(value: string | undefined): Date | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function resolveRange(params: { startDate?: string; endDate?: string }) {
    const [year, month] = toBusinessDateString(new Date())
        .split('-')
        .map(Number);
    const month_ = getWibMonthBounds(year, month);
    return {
        start: parseParam(params.startDate) ?? month_.start,
        end: parseParam(params.endDate) ?? month_.end,
    };
}

export default async function ProductMarginPage({
    searchParams,
}: {
    searchParams: Promise<{ startDate?: string; endDate?: string }>;
}) {
    const { start, end } = resolveRange(await searchParams);
    const result = await getProductMarginReport(start, end);
    const periodLabel = `${formatWibDate(start, 'd MMM yyyy')} – ${formatWibDate(end, 'd MMM yyyy')}`;

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight md:text-3xl">
                        Margin per Produk
                    </h1>
                    <p className="text-sm text-muted-foreground">
                        Pendapatan, HPP penjualan, dan margin per produk dari
                        jurnal yang sama dengan Laba Rugi. Periode:{' '}
                        {periodLabel}.
                    </p>
                </div>
                <UrlTransactionDateFilter
                    defaultPreset="this_month"
                    presetTimeZone="Asia/Jakarta"
                    align="end"
                />
            </div>
            {result.success && result.data ? (
                <ProductMarginReportClient
                    data={result.data as unknown as ProductMarginReportData}
                    fileSuffix={`${toBusinessDateString(start)}_${toBusinessDateString(end)}`}
                />
            ) : (
                <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
                    {result.success === false &&
                    result.error.toLowerCase().includes('unauthorized')
                        ? 'Anda tidak punya akses ke laporan Finance. Hubungi admin.'
                        : 'Gagal memuat laporan margin. Coba muat ulang halaman.'}
                </div>
            )}
        </div>
    );
}
