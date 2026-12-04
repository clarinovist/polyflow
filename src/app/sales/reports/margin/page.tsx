import { redirect } from 'next/navigation';

/**
 * /sales/reports/margin → Finance margin per produk.
 * Margin now reads the posted GL (same HPP as Laba Rugi); the old Sales
 * report used production-period cost and disagreed with the income statement.
 */
export default async function SalesMarginReportPage({
    searchParams,
}: {
    searchParams: Promise<{ startDate?: string; endDate?: string }>;
}) {
    const params = await searchParams;
    const q = new URLSearchParams();
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    const query = q.toString();
    redirect(`/finance/reports/product-margin${query ? `?${query}` : ''}`);
}
