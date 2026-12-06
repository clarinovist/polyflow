import Link from 'next/link';
import { ArrowRight, ChevronRight, Monitor } from 'lucide-react';
import { getAdminApprovalQueue } from '@/actions/dashboard/mobile-admin-approvals';
import { getAdminMobileOverview } from '@/actions/dashboard/mobile-admin';
import {
    MobileDataFreshness,
    MobileInsightCard,
    MobileReadError,
    MobileSectionHeader,
} from '@/components/mobile';
import { DesktopViewButton } from '@/components/mobile/DesktopViewButton';
import { ApprovalDeck } from './approval-deck';
import { AdminMobileTaskLink } from './admin-mobile-task-link';
import { ADMIN_TASK_CARD_CLASS } from './admin-mobile-classes';

const DESKTOP_AREAS = [
    { label: 'Settings', from: '/dashboard/settings' },
    { label: 'User & permission', from: '/dashboard/settings' },
    { label: 'Master data', from: '/dashboard/products' },
    { label: 'Proses bulk', from: '/dashboard' },
] as const;

/** Jumlah kelompok tugas yang tampil di beranda; sisanya lewat "Semua". */
const DECISION_PREVIEW_LIMIT = 3;

function buildHeadline(total: number): string {
    return total > 0 ? `${total} hal menunggu Anda` : 'Semua beres hari ini';
}

export default async function AdminMobilePage() {
    const [response, approvals] = await Promise.all([
        getAdminMobileOverview(),
        getAdminApprovalQueue(),
    ]);
    if (!response.success) {
        return <MobileReadError title="Ringkasan admin belum tersedia" />;
    }
    const overview = response.data;
    const previewTasks = overview.tasks.slice(0, DECISION_PREVIEW_LIMIT);

    // Mode keputusan (mockup HP 6 Des): jumlah yang menunggu keputusan dulu,
    // lalu kartu setuju/tolak PR dan izin (hanya bila kapabilitas diberikan),
    // lalu antrean, angka kunci, dan pintasan portal.
    return (
        <div className="space-y-6">
            <header className="space-y-2">
                <h1 className="text-xl font-bold">
                    {buildHeadline(overview.counts.total)}
                </h1>
                <MobileDataFreshness generatedAt={overview.generatedAt} />
                <DesktopViewButton />
            </header>

            {overview.unavailableModules.length > 0 && (
                <p
                    role="alert"
                    className="rounded-2xl border border-kiosk-warn bg-kiosk-warn-soft p-3 text-sm text-kiosk-warn-ink"
                >
                    Sebagian data modul belum tersedia. Nilai tersebut tidak
                    dianggap nol.
                </p>
            )}

            <section className="space-y-3">
                <MobileSectionHeader
                    title="Perlu keputusan"
                    className="px-0 py-0"
                    action={
                        overview.counts.total > 0 && (
                            <Link
                                href="/mobile/admin/attention"
                                className="inline-flex min-h-11 items-center text-xs font-semibold text-brand-teal dark:text-brand-teal-light"
                            >
                                Semua {overview.counts.total}{' '}
                                <span aria-hidden="true">→</span>
                            </Link>
                        )
                    }
                />
                {approvals.success && (
                    <ApprovalDeck items={approvals.data.items} />
                )}
                {overview.tasks.length === 0 ? (
                    <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">
                        Tidak ada yang menunggu keputusan.
                    </p>
                ) : (
                    <div className="space-y-2.5">
                        {previewTasks.map((item) => {
                            const body = (
                                <>
                                    <div className="min-w-0 flex-1">
                                        <p className="text-xs font-semibold text-brand-teal dark:text-brand-teal-light">
                                            {item.module}
                                        </p>
                                        <h3 className="mt-1 text-sm font-semibold">
                                            {item.title}
                                        </h3>
                                    </div>
                                    <span className="font-mono text-xl font-bold tabular-nums">
                                        {item.count}
                                    </span>
                                    {item.href && (
                                        <ChevronRight
                                            aria-hidden="true"
                                            className="h-4 w-4 shrink-0 text-muted-foreground"
                                        />
                                    )}
                                </>
                            );
                            return item.href ? (
                                <AdminMobileTaskLink
                                    key={item.id}
                                    href={item.href}
                                    taskType={item.type}
                                    className={`${ADMIN_TASK_CARD_CLASS} active:scale-[0.99]`}
                                >
                                    {body}
                                </AdminMobileTaskLink>
                            ) : (
                                <article
                                    key={item.id}
                                    className={ADMIN_TASK_CARD_CLASS}
                                >
                                    {body}
                                </article>
                            );
                        })}
                    </div>
                )}
                <p className="text-xs text-muted-foreground">
                    Menampilkan {previewTasks.length} dari{' '}
                    {overview.counts.total} kelompok tugas.
                </p>
            </section>

            <section className="space-y-3">
                <MobileSectionHeader
                    title="Angka kunci"
                    className="px-0 py-0"
                />
                <div className="grid grid-cols-2 gap-3">
                    {overview.highlights.map((highlight) => (
                        <MobileInsightCard
                            key={highlight.key}
                            insight={highlight}
                        />
                    ))}
                </div>
            </section>

            {overview.shortcuts.length > 0 && (
                <section className="space-y-3">
                    <MobileSectionHeader title="Portal" className="px-0 py-0" />
                    <div className="grid grid-cols-2 gap-3">
                        {overview.shortcuts.map((shortcut) => (
                            <Link
                                key={shortcut.id}
                                href={shortcut.href}
                                className="flex min-h-[84px] flex-col justify-between rounded-2xl border bg-card p-3.5 active:scale-[0.99]"
                            >
                                <ArrowRight
                                    aria-hidden="true"
                                    className="h-4 w-4 text-brand-teal dark:text-brand-teal-light"
                                />
                                <span className="mt-3 text-sm font-semibold">
                                    {shortcut.label}
                                </span>
                            </Link>
                        ))}
                    </div>
                </section>
            )}

            <section className="space-y-3">
                <MobileSectionHeader
                    title="Perlu desktop"
                    className="px-0 py-0"
                />
                <div className="grid grid-cols-2 gap-3">
                    {DESKTOP_AREAS.map((area) => (
                        <Link
                            key={area.label}
                            href={
                                '/device/desktop-required?from=' +
                                encodeURIComponent(area.from)
                            }
                            className="flex min-h-[84px] items-start gap-2 rounded-2xl border border-dashed bg-muted/40 p-3.5 text-sm font-medium text-muted-foreground"
                        >
                            <Monitor
                                aria-hidden="true"
                                className="h-4 w-4 shrink-0"
                            />
                            {area.label}
                        </Link>
                    ))}
                </div>
                <p className="text-xs text-muted-foreground">
                    Pekerjaan rinci (input jurnal, ubah resep, atur tarif) tetap
                    di desktop. HP untuk melihat dan memutuskan.
                </p>
            </section>
        </div>
    );
}
