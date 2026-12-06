import React from 'react';
import { MobileInsightsLink } from '@/components/mobile/MobileInsightsLink';
import { MobileQueueRow } from '@/components/mobile/MobileQueueRow';
import { getHrdMobileHealth } from '@/actions/hrd/mobile-dashboard';
import { DashboardSectionState } from '@/components/dashboard/DashboardMetricPrimitives';
import {
    HrdAttendanceCards,
    HrdFollowUpCard,
} from '@/components/hrd/mobile/HealthCards';
import { HrdReadError } from '@/components/hrd/mobile/HrdReadError';
import {
    MobileDataFreshness,
    MobileInsightCard,
    MobileSectionHeader,
} from '@/components/mobile';
import {
    ROUTE_HEADING_CLASS,
    buildDecisionHeadline,
} from '@/components/mobile/mobile-heading-styles';
import type { HrdDashboardAggregate } from '@/services/hrd/hrd-dashboard-service';

const HRD_HEADLINE_FALLBACK = 'Ringkasan HRD Hari Ini';

type PayrollReadiness = HrdDashboardAggregate['health']['payrollReadiness'];

function payrollDraftCount(readiness: PayrollReadiness): number | null {
    return readiness.status === 'AVAILABLE' ? readiness.data.draft : null;
}

export default async function HrdMobilePage() {
    const response = await getHrdMobileHealth();
    if (!response.success)
        return (
            <HrdReadError
                title="Ringkasan HRD belum tersedia"
                message={response.error}
            />
        );

    const { generatedAt, workDate, health } = response.data;
    // Hitungan "menunggu Anda": slip payroll berstatus draf yang belum direview.
    const headline = buildDecisionHeadline(
        [payrollDraftCount(health.payrollReadiness)],
        HRD_HEADLINE_FALLBACK,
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

            <section className="space-y-3">
                <MobileSectionHeader
                    title="Perlu keputusan"
                    className="px-0 py-0"
                />
                <PayrollReadinessQueue readiness={health.payrollReadiness} />
            </section>

            <section className="space-y-3">
                <MobileSectionHeader
                    title="Angka kunci"
                    className="px-0 py-0"
                />
                {health.activeHeadcount.status === 'AVAILABLE' ? (
                    <MobileInsightCard
                        insight={{
                            key: 'active-headcount',
                            label: 'Karyawan Aktif',
                            value: health.activeHeadcount.data.count,
                            unit: 'karyawan',
                            severity: 'INFO',
                        }}
                    />
                ) : (
                    <DashboardSectionState
                        state="UNAVAILABLE"
                        title="Karyawan aktif tidak tersedia"
                    />
                )}
                <HrdAttendanceCards
                    attendance={health.attendanceToday}
                    workDate={workDate}
                />
                <HrdFollowUpCard followUp={health.employmentFollowUp} />
            </section>
            <MobileInsightsLink href="/hrd/mobile/insights" />
        </div>
    );
}

function PayrollReadinessQueue({ readiness }: { readiness: PayrollReadiness }) {
    if (readiness.status !== 'AVAILABLE') {
        return (
            <DashboardSectionState
                state={readiness.status}
                title={
                    readiness.status === 'NOT_CONFIGURED'
                        ? 'Belum ada periode payroll terbuka'
                        : 'Status payroll tidak tersedia'
                }
                description={
                    readiness.status === 'NOT_CONFIGURED'
                        ? 'Buka periode payroll sebelum status slip dapat ditampilkan.'
                        : 'Gagal memuat bukan berarti nol.'
                }
            />
        );
    }
    const { finalized, paid, total, month, year } = readiness.data;
    return (
        <>
            <MobileQueueRow
                label="Slip payroll menunggu review"
                value={readiness.data.draft}
                unit="slip"
            />
            <p className="text-xs text-muted-foreground">
                {finalized + paid}/{total} slip selesai review · periode terbuka
                terbaru {month}/{year}; hanya slip yang sudah dibuat, bukan
                kelengkapan seluruh karyawan. Agregat tanpa nama, rekening, atau
                nominal individual.
            </p>
        </>
    );
}
