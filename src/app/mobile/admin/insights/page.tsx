import { getAdminMobileOverview } from '@/actions/dashboard/mobile-admin';
import {
    MobileDataFreshness,
    MobileInsightCard,
    MobileReadError,
} from '@/components/mobile';
import { ADMIN_SECTION_HEADING_CLASS } from '../admin-mobile-classes';

export default async function AdminInsightsPage() {
    const response = await getAdminMobileOverview();
    if (!response.success) {
        return <MobileReadError title="Insight admin belum tersedia" />;
    }
    const overview = response.data;

    return (
        <div className="space-y-5">
            <h1 className="text-lg font-bold">Insight</h1>
            <MobileDataFreshness generatedAt={overview.generatedAt} />
            <section className="space-y-3">
                <h2 className={ADMIN_SECTION_HEADING_CLASS}>Status modul</h2>
                <div className="grid gap-3">
                    {overview.modules.map((module) => (
                        <article
                            key={module.key}
                            className="rounded-2xl border bg-card p-4"
                        >
                            <div className="flex items-center justify-between gap-3">
                                <h3 className="font-semibold">
                                    {module.label}
                                </h3>
                                <span
                                    className={
                                        module.state === 'AVAILABLE'
                                            ? 'rounded-full bg-kiosk-go-soft px-2 py-0.5 text-xs font-semibold text-kiosk-go-ink'
                                            : 'rounded-full bg-kiosk-stop-soft px-2 py-0.5 text-xs font-semibold text-kiosk-stop-ink'
                                    }
                                >
                                    {module.state === 'AVAILABLE'
                                        ? 'Tersedia'
                                        : 'Tidak tersedia'}
                                </span>
                            </div>
                            <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                                <p>
                                    Pengecualian
                                    <br />
                                    <strong className="font-mono text-lg tabular-nums">
                                        {module.exceptionCount ?? '—'}
                                    </strong>
                                </p>
                                <p>
                                    Menunggu persetujuan
                                    <br />
                                    <strong className="font-mono text-lg tabular-nums">
                                        {module.approvalCount ?? '—'}
                                    </strong>
                                </p>
                            </div>
                        </article>
                    ))}
                </div>
            </section>
            <section className="space-y-3">
                <h2 className={ADMIN_SECTION_HEADING_CLASS}>Sorotan agregat</h2>
                <div className="grid grid-cols-2 gap-3">
                    {overview.highlights
                        .filter((highlight) => highlight.key !== 'tasks')
                        .map((highlight) => (
                            <MobileInsightCard
                                key={highlight.key}
                                insight={highlight}
                            />
                        ))}
                </div>
            </section>
        </div>
    );
}
