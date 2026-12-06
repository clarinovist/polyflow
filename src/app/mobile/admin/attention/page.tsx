import { getAdminMobileOverview } from '@/actions/dashboard/mobile-admin';
import { MobileDataFreshness, MobileReadError } from '@/components/mobile';
import { AdminMobileTaskLink } from '../admin-mobile-task-link';
import { ADMIN_TASK_CARD_CLASS } from '../admin-mobile-classes';

export default async function AdminAttentionPage() {
    const response = await getAdminMobileOverview();
    if (!response.success) {
        return <MobileReadError title="Antrean perhatian belum tersedia" />;
    }
    const overview = response.data;

    return (
        <div className="space-y-5">
            <h1 className="text-lg font-bold">Perhatian</h1>
            <MobileDataFreshness generatedAt={overview.generatedAt} />
            {overview.unavailableModules.length > 0 && (
                <p
                    role="alert"
                    className="rounded-2xl border border-kiosk-warn bg-kiosk-warn-soft p-3 text-sm text-kiosk-warn-ink"
                >
                    Sebagian data belum tersedia dan tidak dihitung sebagai nol.
                </p>
            )}
            <p className="text-sm text-muted-foreground">
                Menampilkan {overview.counts.returned} dari{' '}
                {overview.counts.total} kelompok tugas. PR dan izin bisa
                disetujui dari Beranda; lainnya di desktop.
            </p>
            <div className="space-y-3">
                {overview.tasks.map((item) => {
                    const content = (
                        <>
                            <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold text-brand-teal dark:text-brand-teal-light">
                                    {item.module} · {item.priority}
                                </p>
                                <h2 className="mt-1 text-sm font-semibold">
                                    {item.title}
                                </h2>
                            </div>
                            <span className="font-mono text-xl font-bold tabular-nums">
                                {item.count}
                            </span>
                        </>
                    );
                    return item.href ? (
                        <AdminMobileTaskLink
                            key={item.id}
                            href={item.href}
                            taskType={item.type}
                            className={`${ADMIN_TASK_CARD_CLASS} active:scale-[0.99]`}
                        >
                            {content}
                        </AdminMobileTaskLink>
                    ) : (
                        <article
                            key={item.id}
                            className={ADMIN_TASK_CARD_CLASS}
                        >
                            {content}
                        </article>
                    );
                })}
                {overview.tasks.length === 0 && (
                    <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">
                        Tidak ada kelompok tugas pada snapshot ini.
                    </p>
                )}
            </div>
        </div>
    );
}
