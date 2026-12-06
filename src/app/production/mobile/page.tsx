import Link from 'next/link';
import {
    CalendarCheck,
    ChevronRight,
    Package,
    Wrench,
    type LucideIcon,
} from 'lucide-react';
import { MobileInsightsLink } from '@/components/mobile/MobileInsightsLink';
import { MobileReadError } from '@/components/mobile/MobileReadError';
import {
    getFactoryManagerExecutiveOverview,
    getProductionSupervisorOverview,
    type FactoryManagerExecutiveOverview,
} from '@/actions/production/mobile-supervisor';
import { MobileDataFreshness, MobileSectionHeader } from '@/components/mobile';
import type {
    ProductionMobileOverview,
    ProductionMobilePendingApprovals,
    ProductionMobileSection,
} from '@/services/production/production-mobile-dashboard-service';
import { auth } from '@/auth';
import { hasRole } from '@/lib/auth/roles';
import { cn } from '@/lib/utils/utils';
import { PendingApprovalsCard } from './PendingApprovalsCard';
import { ExecutiveAttendanceSection } from './ExecutiveAttendanceSection';
import {
    ROUTE_HEADING_CLASS,
    ProductionNotConfigured,
    ProductionQueueRow,
    ProductionSectionHeading,
    ProductionSectionUnavailable,
    ProductionStatTile,
    ProductionStatusChip,
    ProductionMaterialCoverSection,
} from './production-home-parts';
import {
    buildProductionHomeHeadline,
    countPendingApprovals,
} from './production-home-summary';

type HealthSection = ProductionMobileOverview['health'];
type DowntimeSection = HealthSection['downtime'];
type DowntimeData = NonNullable<DowntimeSection['data']>;
type LongestDowntime = NonNullable<DowntimeData['longest']>;
type QuickLinks = ProductionMobileOverview['links'];

const PROCESS_LABEL: Record<string, string> = {
    MIXING: 'Mixing',
    EXTRUSION: 'Extrusion',
    PACKING: 'Packing',
    OTHER: 'Proses lain',
};

const DOWNTIME_UNAVAILABLE_LABEL = 'Downtime dan ambang tenant';

function CountTile({
    section,
    label,
    unit,
}: {
    section: ProductionMobileSection<{ count: number }>;
    label: string;
    unit: string;
}) {
    if (section.status !== 'AVAILABLE') {
        return <ProductionSectionUnavailable label={label} />;
    }
    return (
        <ProductionStatTile
            label={label}
            value={section.data.count}
            unit={unit}
        />
    );
}

function OutputTiles({ output }: { output: HealthSection['outputToday'] }) {
    if (output.status !== 'AVAILABLE') {
        return <ProductionSectionUnavailable label="Output hari ini" />;
    }
    const totals = output.data.processTotals;
    if (totals.length === 0) {
        return (
            <p className="py-3 text-sm text-muted-foreground">
                Belum ada output non-voided pada hari bisnis WIB ini.
            </p>
        );
    }
    return (
        <div className="grid grid-cols-2 gap-3">
            {totals.map((total) => (
                <ProductionStatTile
                    key={`${total.processKey}-${total.unit}`}
                    label={PROCESS_LABEL[total.processKey] ?? total.processKey}
                    value={total.quantity}
                    unit={total.unit}
                />
            ))}
        </div>
    );
}

function LongestDowntimeCard({
    longest,
    thresholdMinutes,
}: {
    longest: LongestDowntime;
    thresholdMinutes: number;
}) {
    const isCritical = longest.severity === 'red';
    return (
        <article
            className={cn(
                'rounded-2xl border border-l-4 bg-card p-4',
                isCritical ? 'border-l-kiosk-stop' : 'border-l-kiosk-warn',
            )}
        >
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">
                        Insiden terbuka terlama
                    </p>
                    <p className="text-sm font-semibold">
                        Mesin{' '}
                        <span className="font-mono">{longest.machineCode}</span>
                    </p>
                </div>
                <ProductionStatusChip tone={isCritical ? 'stop' : 'warn'}>
                    {isCritical ? 'Kritis' : 'Perhatian'}
                </ProductionStatusChip>
            </div>
            <p className="mt-2 text-sm">{longest.reason}</p>
            <p className="mt-1 text-xs text-muted-foreground">
                <span className="font-mono tabular-nums">
                    {longest.minutes} menit
                </span>{' '}
                · terhadap ambang insiden {thresholdMinutes} menit
            </p>
        </article>
    );
}

function ExecutiveQueueRows({
    executive,
}: {
    executive: FactoryManagerExecutiveOverview;
}) {
    const { stock, purchasing } = executive;
    return (
        <>
            {stock.status === 'AVAILABLE' ? (
                <>
                    <ProductionQueueRow
                        label="Stok Kritis"
                        value={stock.data.lowStockCount}
                        unit="varian"
                    />
                    <ProductionQueueRow
                        label="Perlu Reorder"
                        value={stock.data.suggestedReorderCount}
                        unit="varian"
                    />
                </>
            ) : (
                <ProductionSectionUnavailable label="Ringkasan stok" />
            )}
            {purchasing.status === 'AVAILABLE' ? (
                <ProductionQueueRow
                    label="PO Menunggu Terima"
                    value={purchasing.data.waitingReceiptCount}
                    unit="dokumen"
                />
            ) : (
                <ProductionSectionUnavailable label="Ringkasan penerimaan Purchasing" />
            )}
        </>
    );
}

function EmptyQueue() {
    return (
        <div className="flex items-center justify-between gap-3 rounded-2xl border bg-card p-4">
            <p className="text-sm text-muted-foreground">
                Tidak ada yang perlu ditindak.
            </p>
            <ProductionStatusChip tone="go">Aman</ProductionStatusChip>
        </div>
    );
}

type ActionQueueProps = {
    approvals: ProductionMobilePendingApprovals | null;
    downtime: DowntimeSection;
    executive: FactoryManagerExecutiveOverview | null;
    executiveFailed: boolean;
};

function ActionQueueSection({
    approvals,
    downtime,
    executive,
    executiveFailed,
}: ActionQueueProps) {
    const longest =
        downtime.status === 'AVAILABLE'
            ? (downtime.data.longest ?? null)
            : null;
    const hasRows =
        Boolean(approvals) ||
        downtime.status !== 'AVAILABLE' ||
        Boolean(longest) ||
        executive !== null ||
        executiveFailed;

    return (
        <section
            className="space-y-3"
            aria-labelledby="production-queue-heading"
        >
            <ProductionSectionHeading id="production-queue-heading">
                Perlu tindakan
            </ProductionSectionHeading>
            {approvals && <PendingApprovalsCard approvals={approvals} />}
            {downtime.status !== 'AVAILABLE'
                ? null
                : longest && (
                      <LongestDowntimeCard
                          longest={longest}
                          thresholdMinutes={downtime.data.thresholdMinutes}
                      />
                  )}
            {executive ? (
                <ExecutiveQueueRows executive={executive} />
            ) : (
                executiveFailed && (
                    <ProductionSectionUnavailable label="Ringkasan eksekutif Kepala Pabrik" />
                )
            )}
            {!hasRows && <EmptyQueue />}
        </section>
    );
}

function ResultSection({ health }: { health: HealthSection }) {
    return (
        <section
            className="space-y-3"
            aria-labelledby="production-results-heading"
        >
            <ProductionSectionHeading id="production-results-heading">
                Hasil per tahap
            </ProductionSectionHeading>
            <OutputTiles output={health.outputToday} />
            <div className="grid grid-cols-2 gap-3">
                <CountTile
                    section={health.activeSpk}
                    label="SPK Aktif"
                    unit="SPK"
                />
                <CountTile
                    section={health.qcPending}
                    label="QC Pending"
                    unit="item"
                />
            </div>
        </section>
    );
}

function DowntimeTotals({ data }: { data: DowntimeData }) {
    return (
        <>
            <div className="grid grid-cols-2 gap-3">
                <ProductionStatTile
                    label="Insiden terbuka"
                    value={data.openCount}
                    unit="insiden"
                />
                <ProductionStatTile
                    label="Total durasi hari ini"
                    value={data.totalMinutesToday}
                    unit="menit"
                />
            </div>
            {!data.longest && (
                <p className="py-3 text-sm text-muted-foreground">
                    Tidak ada insiden downtime yang masih terbuka.
                </p>
            )}
            <p className="text-xs text-muted-foreground">
                Total durasi harian adalah fakta operasional dan tidak
                diklasifikasikan dengan ambang per-insiden.
            </p>
        </>
    );
}

function MachineSection({ downtime }: { downtime: DowntimeSection }) {
    return (
        <section
            className="space-y-3"
            aria-labelledby="production-machine-heading"
        >
            <ProductionSectionHeading id="production-machine-heading">
                Mesin
            </ProductionSectionHeading>
            {downtime.status === 'AVAILABLE' ? (
                <DowntimeTotals data={downtime.data} />
            ) : (
                <ProductionSectionUnavailable
                    label={DOWNTIME_UNAVAILABLE_LABEL}
                />
            )}
        </section>
    );
}

function QuickActionRow({
    href,
    icon: Icon,
    label,
}: {
    href: string;
    icon: LucideIcon;
    label: string;
}) {
    return (
        <Link
            href={href}
            className="flex min-h-[52px] items-center gap-3 px-4 py-3 text-sm font-semibold"
        >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-teal/10 text-brand-teal dark:text-brand-teal-light">
                <Icon aria-hidden="true" className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">{label}</span>
            <ChevronRight
                aria-hidden="true"
                className="h-4 w-4 text-muted-foreground"
            />
        </Link>
    );
}

function QuickActionsSection({ links }: { links: QuickLinks }) {
    return (
        <section
            className="space-y-3"
            aria-labelledby="production-quick-heading"
        >
            <ProductionSectionHeading id="production-quick-heading">
                Aksi cepat
            </ProductionSectionHeading>
            {links.quickSpk && (
                <Link
                    href={links.quickSpk}
                    className="flex min-h-14 items-center justify-center rounded-xl bg-brand-teal px-4 text-base font-semibold text-white hover:bg-brand-teal/90"
                >
                    Buat SPK mendadak
                </Link>
            )}
            <div className="divide-y rounded-2xl border bg-card">
                <QuickActionRow
                    href="/production/mobile/material-orders"
                    icon={Package}
                    label="Permintaan bahan"
                />
                {links.maintenance && (
                    <QuickActionRow
                        href={links.maintenance}
                        icon={Wrench}
                        label="Maintenance mesin"
                    />
                )}
                {links.attendance && (
                    <QuickActionRow
                        href={links.attendance}
                        icon={CalendarCheck}
                        label="Absensi produksi"
                    />
                )}
            </div>
        </section>
    );
}

function HeldMetricsSection() {
    return (
        <section
            className="space-y-3"
            aria-labelledby="production-held-heading"
        >
            <ProductionSectionHeading id="production-held-heading">
                Metrik yang Ditahan
            </ProductionSectionHeading>
            <ProductionNotConfigured>
                Target, attainment, dan efisiensi output belum dikonfigurasi;
                tidak ada persentase atau target sintetis yang ditampilkan.
            </ProductionNotConfigured>
            <ProductionNotConfigured>
                Severity scrap rate/quantity belum dikonfigurasi karena
                denominator dan satuan global belum ditandatangani owner.
            </ProductionNotConfigured>
        </section>
    );
}

function ExecutiveWorkforceSection({
    executive,
}: {
    executive: FactoryManagerExecutiveOverview;
}) {
    const { workforce } = executive;
    if (workforce.status !== 'AVAILABLE') {
        return (
            <section
                className="space-y-3"
                aria-labelledby="production-team-heading"
            >
                <ProductionSectionHeading id="production-team-heading">
                    Kondisi Tim
                </ProductionSectionHeading>
                <ProductionSectionUnavailable label="Ringkasan tenaga kerja" />
            </section>
        );
    }
    const teamFigures = [
        { label: 'Karyawan Aktif', value: workforce.data.activeCount },
        { label: 'Hadir Tercatat', value: workforce.data.presentCount },
        { label: 'Absen Tercatat', value: workforce.data.absentCount },
        { label: 'Cuti Tercatat', value: workforce.data.onLeaveCount },
    ];
    return (
        <section
            className="space-y-3"
            aria-labelledby="production-team-heading"
        >
            <ProductionSectionHeading id="production-team-heading">
                Kondisi Tim
            </ProductionSectionHeading>
            <div className="grid grid-cols-2 gap-3">
                {teamFigures.map(({ label, value }) =>
                    value === null ? (
                        <ProductionSectionUnavailable
                            key={label}
                            label={label}
                        />
                    ) : (
                        <ProductionStatTile
                            key={label}
                            label={label}
                            value={value}
                            unit="orang"
                        />
                    ),
                )}
            </div>
        </section>
    );
}

export default async function ProductionMobilePage() {
    const overviewRes = await getProductionSupervisorOverview();
    if (!overviewRes.success) {
        return <MobileReadError title="Ringkasan produksi belum tersedia" />;
    }
    const overview = overviewRes.data;
    // Admin melihat semua: tampilan operasional + monitor Kepala Pabrik.
    const session = await auth();
    const showExecutive =
        overview.audience === 'EXECUTIVE' || hasRole(session?.user, 'ADMIN');
    const executiveRes = showExecutive
        ? await getFactoryManagerExecutiveOverview()
        : null;
    const executive = executiveRes?.success ? executiveRes.data : null;
    const executiveFailed = executiveRes?.success === false;
    const { downtime } = overview.health;

    const headline = buildProductionHomeHeadline({
        openDowntimeCount:
            downtime.status === 'AVAILABLE' ? downtime.data.openCount : null,
        pendingApprovalCount: countPendingApprovals(overview.pendingApprovals),
        criticalStockCount:
            executive?.stock.status === 'AVAILABLE'
                ? executive.stock.data.lowStockCount
                : null,
    });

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
            <ActionQueueSection
                approvals={overview.pendingApprovals ?? null}
                downtime={downtime}
                executive={executive}
                executiveFailed={executiveFailed}
            />
            <ResultSection health={overview.health} />
            <MachineSection downtime={downtime} />
            <QuickActionsSection links={overview.links} />
            {!showExecutive && <HeldMetricsSection />}
            {executive && <ExecutiveWorkforceSection executive={executive} />}
            {executive && (
                <ProductionMaterialCoverSection
                    cover={executive.materialCover}
                />
            )}
            <ExecutiveAttendanceSection isVisible={showExecutive} />
            <MobileInsightsLink href="/production/mobile/insights" />
        </div>
    );
}
