import Link from 'next/link';
import { MobileInsightsLink } from '@/components/mobile/MobileInsightsLink';
import { MobileQueueRow } from '@/components/mobile/MobileQueueRow';
import { getPurchasingMobileOverview } from '@/actions/purchasing/mobile-dashboard';
import {
    MobileDataFreshness,
    MobileReadError,
    MobileSectionHeader,
} from '@/components/mobile';
import {
    ROUTE_HEADING_CLASS,
    buildDecisionHeadline,
} from '@/components/mobile/mobile-heading-styles';
import {
    PurchasingSectionNotice,
    PurchasingTaskQueue,
    purchasingMetricValue,
} from './purchasing-mobile-view';
import { formatRupiah } from '@/lib/utils/utils';

const PURCHASING_HEADLINE_FALLBACK = 'Purchasing Hari Ini';

export default async function PurchasingMobilePage() {
    const response = await getPurchasingMobileOverview('ALL');
    if (!response.success) {
        return <MobileReadError title="Ringkasan purchasing belum tersedia" />;
    }
    const overview = response.data;
    const { highlights } = overview;
    const sections = overview.sections ?? {};
    // Hitungan "menunggu Anda": total exception antrean (item tidak dihitung ganda).
    const headline = buildDecisionHeadline(
        [overview.queue.total],
        PURCHASING_HEADLINE_FALLBACK,
    );

    return (
        <div className="min-w-0 space-y-6">
            <div className="space-y-1">
                <MobileSectionHeader
                    level={1}
                    title={headline}
                    className={ROUTE_HEADING_CLASS}
                />
                <MobileDataFreshness generatedAt={overview.generatedAt} />
            </div>
            <PurchasingSectionNotice sections={sections} />
            <section className="space-y-3">
                <MobileSectionHeader
                    title="Perlu keputusan"
                    className="px-0 py-0"
                />
                <MobileQueueRow
                    label="PR Perlu Diproses"
                    value={purchasingMetricValue(
                        highlights.pendingRequestCount,
                    )}
                    unit="PR"
                />
                <MobileQueueRow
                    label="Draft PO"
                    value={purchasingMetricValue(highlights.draftPoCount)}
                    unit="PO"
                />
                <MobileQueueRow
                    label="Menunggu Penerimaan"
                    value={purchasingMetricValue(
                        highlights.waitingReceiptCount,
                    )}
                    unit="PO"
                />
                <MobileQueueRow
                    label="ETA Terlewat"
                    value={purchasingMetricValue(highlights.etaExceptionCount)}
                    unit="PO"
                    tone="stop"
                />
            </section>
            <section
                className="space-y-3"
                aria-labelledby="purchasing-priority-heading"
            >
                <div className="flex items-center justify-between gap-3">
                    <h2
                        id="purchasing-priority-heading"
                        className="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
                    >
                        Prioritas awal
                    </h2>
                    <Link
                        href="/purchasing/mobile/tasks"
                        className="inline-flex min-h-11 items-center text-xs font-semibold text-brand-teal dark:text-brand-teal-light"
                    >
                        Lihat antrean
                    </Link>
                </div>
                {sections.requests === 'UNAVAILABLE' &&
                sections.drafts === 'UNAVAILABLE' &&
                sections.receipts === 'UNAVAILABLE' &&
                sections.reorder === 'UNAVAILABLE' ? (
                    <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">
                        Antrean prioritas belum dapat dibaca. Detail per bagian
                        ada pada catatan di atas.
                    </p>
                ) : (
                    <PurchasingTaskQueue
                        items={overview.queue.items.slice(0, 3)}
                    />
                )}
                <p className="text-xs text-muted-foreground">
                    Menampilkan {Math.min(overview.queue.returned, 3)} dari{' '}
                    {overview.queue.total ?? '—'} exception.
                </p>
            </section>
            <section className="space-y-3">
                <MobileSectionHeader
                    title="Angka kunci"
                    className="px-0 py-0"
                />
                <div className="rounded-2xl border bg-card p-4 text-sm">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <p className="text-muted-foreground">AP overdue</p>
                            <p className="font-mono text-lg font-bold tabular-nums">
                                {highlights.overdueApCount == null
                                    ? '—'
                                    : `${highlights.overdueApCount} invoice`}
                            </p>
                        </div>
                        {'overdueApAmount' in highlights && (
                            <p className="text-right font-mono font-semibold tabular-nums">
                                {formatRupiah(highlights.overdueApAmount)}
                            </p>
                        )}
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">
                        Nominal hanya dikirim server ketika izin harga tersedia.
                    </p>
                </div>
            </section>
            <MobileInsightsLink href="/purchasing/mobile/insights" />
        </div>
    );
}
