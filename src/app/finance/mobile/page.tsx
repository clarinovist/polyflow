import Link from 'next/link';
import { MobileInsightsLink } from '@/components/mobile/MobileInsightsLink';
import { MobileQueueRow } from '@/components/mobile/MobileQueueRow';
import { MobileReadError } from '@/components/mobile/MobileReadError';
import { getFinanceMobileOverview } from '@/actions/finance/mobile-dashboard';
import {
    MobileDataFreshness,
    MobileInsightCard,
    MobileSectionHeader,
} from '@/components/mobile';
import {
    ROUTE_HEADING_CLASS,
    buildDecisionHeadline,
} from '@/components/mobile/mobile-heading-styles';
import type { MobileSection } from '@/services/dashboard/mobile-section-state';
import {
    FinanceSectionNotice,
    financeMetricValue,
} from './finance-mobile-view';

const FINANCE_HEADLINE_FALLBACK = 'Finance Pulse Hari Ini';

function fiscalPeriodLabel(
    section: MobileSection<{ period: string; status: string }>,
): string {
    if (section.status === 'AVAILABLE') return section.data.status;
    if (section.status === 'NOT_CONFIGURED') return 'Belum dibuat';
    return '—';
}

export default async function FinanceMobilePage() {
    const response = await getFinanceMobileOverview();
    if (!response.success)
        return <MobileReadError title="Ringkasan finance belum tersedia" />;
    const { highlights, generatedAt, readiness } = response.data;
    const sections = response.data.sections ?? {};
    const payroll = readiness.payroll;
    const payrollLabel =
        payroll.status === 'AVAILABLE'
            ? `${payroll.data.status} · ${payroll.data.counts.paid}/${payroll.data.total} paid`
            : payroll.status === 'NOT_CONFIGURED'
              ? 'Belum ada periode OPEN'
              : '—';
    // Hitungan "menunggu Anda": antrean AR/AP, draf jurnal, dan rekonsiliasi terbuka.
    const headline = buildDecisionHeadline(
        [
            highlights.arCount,
            highlights.apCount,
            highlights.draftJournalCount,
            highlights.openReconCount,
        ],
        FINANCE_HEADLINE_FALLBACK,
    );
    return (
        <div className="space-y-6">
            <div className="space-y-1">
                <MobileSectionHeader
                    level={1}
                    title={headline}
                    className={ROUTE_HEADING_CLASS}
                />
                <MobileDataFreshness generatedAt={generatedAt} />
            </div>
            <FinanceSectionNotice sections={sections} />
            <section className="space-y-3">
                <MobileSectionHeader
                    title="Perlu keputusan"
                    className="px-0 py-0"
                />
                <MobileQueueRow
                    label="Piutang Terbuka"
                    value={financeMetricValue(highlights.arCount)}
                    unit="faktur"
                    href="/finance/mobile/tasks?type=AR"
                />
                <MobileQueueRow
                    label="Hutang Terbuka"
                    value={financeMetricValue(highlights.apCount)}
                    unit="faktur"
                    href="/finance/mobile/tasks?type=AP"
                    tone="stop"
                />
                <MobileQueueRow
                    label="Draft Jurnal"
                    value={financeMetricValue(highlights.draftJournalCount)}
                    unit="jurnal"
                />
                <MobileQueueRow
                    label="Rekonsiliasi Bank"
                    value={financeMetricValue(highlights.openReconCount)}
                    unit="item"
                />
                <Link
                    href="/finance/mobile/tasks"
                    className="inline-flex min-h-11 items-center rounded-lg border border-brand-teal px-4 text-sm font-semibold text-brand-teal dark:text-brand-teal-light"
                >
                    Buka antrean AR/AP
                </Link>
            </section>
            <section className="space-y-3">
                <MobileSectionHeader
                    title="Angka kunci"
                    className="px-0 py-0"
                />
                <div className="grid grid-cols-2 gap-3">
                    <MobileInsightCard
                        insight={{
                            key: 'fiscal-period',
                            label: 'Periode finance bulan ini',
                            value: fiscalPeriodLabel(readiness.fiscalPeriod),
                            severity: 'INFO',
                        }}
                    />
                    <MobileInsightCard
                        insight={{
                            key: 'payroll-open',
                            label: 'Payroll periode OPEN terakhir',
                            value: payrollLabel,
                            severity: 'INFO',
                        }}
                    />
                </div>
                <p className="text-xs text-muted-foreground">
                    Ringkasan payroll hanya agregat status, tanpa nama atau
                    nominal personal.
                </p>
            </section>
            <MobileInsightsLink href="/finance/mobile/insights" />
        </div>
    );
}
