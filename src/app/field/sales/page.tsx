import { getFieldSalesMobileOverview } from '@/actions/sales/mobile-field-sales';
import {
    ChevronRight,
    MapPin,
    Navigation,
    Plus,
    ReceiptText,
    Search,
    ShoppingCart,
    Wallet,
    type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { auth } from '@/auth';
import { RouteTodaySection } from '@/components/field/RouteTodaySection';
import { PipelineSummaryCard } from '@/components/field/PipelineSummaryCard';
import { FollowUpTodaySection } from '@/components/field/FollowUpTodaySection';
import { VisitSyncBanner } from '@/components/sales/mobile/VisitSyncBanner';
import { formatRupiah } from '@/lib/utils/utils';
import { MobileDataFreshness, MobileReadError } from '@/components/mobile';

const SECONDARY_LINKS: { href: string; label: string; icon: LucideIcon }[] = [
    { href: '/field/sales/customers', label: 'Cari customer', icon: Search },
    { href: '/field/sales/visits', label: 'Riwayat kunjungan', icon: MapPin },
    { href: '/field/sales/claims', label: 'Klaim nota', icon: Wallet },
    { href: '/field/sales/orders/create', label: 'Buat order', icon: Plus },
];

function SectionUnavailable({ label }: { label: string }) {
    return (
        <div
            role="status"
            className="rounded-xl border border-dashed bg-muted/30 p-4"
        >
            <p className="text-sm font-medium">{label} tidak tersedia</p>
            <p className="mt-1 text-xs text-muted-foreground">
                Data gagal dimuat dan tidak dihitung sebagai nol.
            </p>
        </div>
    );
}

function SecondaryLinks() {
    return (
        <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Lainnya
            </h2>
            <div className="divide-y rounded-2xl border bg-card">
                {SECONDARY_LINKS.map(({ href, label, icon: Icon }) => (
                    <Link
                        key={href}
                        href={href}
                        className="flex min-h-[52px] items-center gap-3 px-3.5 text-sm font-medium active:bg-muted/50"
                    >
                        <Icon
                            aria-hidden="true"
                            className="h-4 w-4 shrink-0 text-brand-teal dark:text-brand-teal-light"
                        />
                        <span className="flex-1">{label}</span>
                        <ChevronRight
                            aria-hidden="true"
                            className="h-4 w-4 shrink-0 text-muted-foreground"
                        />
                    </Link>
                ))}
            </div>
        </section>
    );
}

export default async function FieldSalesDashboardPage() {
    const session = await auth();
    const userName =
        (session?.user as { name?: string })?.name?.split(' ')[0] ?? '';
    const queuePartition =
        session?.user?.id && session.user.tenantId
            ? { tenantId: session.user.tenantId, userId: session.user.id }
            : null;
    const response = await getFieldSalesMobileOverview();
    if (!response.success || !response.data) {
        return (
            <MobileReadError title="Ringkasan sales lapangan belum tersedia" />
        );
    }

    const overview = response.data;
    const { sections } = overview;
    const route = sections.route;
    const customers = sections.activeCustomers;
    const pipeline = sections.pipeline;
    const receivables = sections.receivables;

    return (
        <div className="space-y-4 p-4">
            <div className="space-y-0.5">
                <h1 className="text-base font-semibold">
                    {overview.greeting}
                    {userName ? `, ${userName}` : ''}
                </h1>
                <p className="text-sm text-muted-foreground">
                    {overview.displayDate}
                </p>
                <MobileDataFreshness generatedAt={overview.generatedAt} />
            </div>

            {queuePartition && <VisitSyncBanner partition={queuePartition} />}

            {route.status === 'UNAVAILABLE' ? (
                <SectionUnavailable label="Rute hari ini" />
            ) : (
                <>
                    <RouteTodaySection
                        businessDate={overview.businessDate}
                        routePlan={route.data}
                        routeReceivables={
                            sections.routeReceivables.status === 'AVAILABLE'
                                ? sections.routeReceivables.data
                                : null
                        }
                        activeCustomers={
                            customers.status === 'AVAILABLE'
                                ? customers.data
                                : []
                        }
                    />
                    {customers.status === 'UNAVAILABLE' && (
                        <SectionUnavailable label="Daftar customer aktif" />
                    )}
                </>
            )}

            {sections.followUps.status === 'AVAILABLE' ? (
                <FollowUpTodaySection items={sections.followUps.data.items} />
            ) : (
                <SectionUnavailable label="Follow-up hari ini" />
            )}

            <Link
                href="/field/sales/customers?startVisit=true"
                className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-brand-teal px-4 text-base font-semibold text-white transition-transform active:scale-[0.98]"
            >
                <Navigation aria-hidden="true" className="h-5 w-5" />
                Mulai kunjungan baru
            </Link>

            <SecondaryLinks />

            {sections.compliance.status === 'AVAILABLE' ? (
                sections.compliance.data.assigned > 0 && (
                    <div className="rounded-xl border bg-card p-3">
                        <div className="mb-1.5 flex items-center justify-between">
                            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                Compliance Hari Ini
                            </span>
                            <span className="font-mono text-xs font-bold tabular-nums">
                                {sections.compliance.data.completed}/
                                {sections.compliance.data.assigned} toko
                            </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                            <div
                                className="h-1.5 rounded-full bg-brand-teal"
                                style={{
                                    width: `${sections.compliance.data.compliance}%`,
                                }}
                            />
                        </div>
                        <div className="mt-1 flex justify-between">
                            <span className="text-xs text-muted-foreground">
                                {sections.compliance.data.compliance}% selesai
                            </span>
                            {sections.compliance.data.extraCalls > 0 && (
                                <span className="text-xs font-semibold text-kiosk-warn-ink">
                                    +{sections.compliance.data.extraCalls} EC
                                </span>
                            )}
                        </div>
                    </div>
                )
            ) : (
                <SectionUnavailable label="Compliance hari ini" />
            )}

            <div className="grid grid-cols-2 gap-3">
                {receivables.status === 'AVAILABLE' ? (
                    receivables.data.href &&
                    receivables.data.nominal.status === 'AVAILABLE' ? (
                        <Link
                            href={receivables.data.href}
                            className="flex min-h-[48px] items-center gap-3 rounded-xl border p-3 text-sm transition-transform active:scale-[0.98]"
                        >
                            <ReceiptText
                                aria-hidden="true"
                                className="h-5 w-5 shrink-0 text-kiosk-stop-ink"
                            />
                            <div className="min-w-0">
                                <p className="text-xs text-muted-foreground">
                                    Piutang
                                    {receivables.data.overdueCount > 0
                                        ? ` (${receivables.data.overdueCount} overdue)`
                                        : ''}
                                </p>
                                <p className="truncate font-mono text-sm font-bold tabular-nums text-kiosk-stop-ink">
                                    {formatRupiah(
                                        receivables.data.nominal.data
                                            .totalOutstanding,
                                    )}
                                </p>
                            </div>
                        </Link>
                    ) : (
                        <div className="flex min-h-[48px] items-center gap-3 rounded-xl border p-3 text-sm">
                            <ReceiptText
                                aria-hidden="true"
                                className="h-5 w-5 shrink-0 text-kiosk-stop-ink"
                            />
                            <div className="min-w-0">
                                <p className="text-xs text-muted-foreground">
                                    Piutang aktif
                                </p>
                                <p className="font-mono text-sm font-bold tabular-nums">
                                    {receivables.data.total}
                                </p>
                            </div>
                        </div>
                    )
                ) : (
                    <SectionUnavailable label="Piutang" />
                )}
                {pipeline.status === 'AVAILABLE' ? (
                    <div className="flex min-h-[48px] items-center gap-3 rounded-xl border p-3">
                        <ShoppingCart
                            aria-hidden="true"
                            className="h-5 w-5 shrink-0 text-kiosk-info"
                        />
                        <div className="min-w-0">
                            <p className="text-xs text-muted-foreground">
                                Order Aktif
                            </p>
                            <p className="font-mono text-sm font-bold tabular-nums">
                                {pipeline.data.activeCount}
                            </p>
                        </div>
                    </div>
                ) : (
                    <SectionUnavailable label="Order aktif" />
                )}
            </div>

            {pipeline.status === 'AVAILABLE' ? (
                <PipelineSummaryCard
                    activeCount={pipeline.data.activeCount}
                    {...(pipeline.data.nominal.status === 'AVAILABLE'
                        ? {
                              pipelineAmount:
                                  pipeline.data.nominal.data.pipelineAmount,
                              openQuotationAmount:
                                  pipeline.data.nominal.data
                                      .openQuotationAmount,
                          }
                        : {})}
                    openQuotationCount={pipeline.data.openQuotationCount}
                    followUpCount={0}
                    topItems={pipeline.data.items}
                />
            ) : (
                <SectionUnavailable label="Pipeline saya" />
            )}
        </div>
    );
}
