import { getCompanyConfigAsync } from '@/lib/config/company';
import { MyNav } from '@/components/employee/MyNav';
import { EmployeeUsageTracker } from '@/components/analytics/employee-usage-tracker';
import { MobileWorkHeader } from '@/components/mobile';
import { getEmployeeSession } from '@/lib/auth/employee-session';
import { headers } from 'next/headers';
import { extractSubdomain } from '@/lib/core/subdomain';
import type { CompanyConfig } from '@/lib/config/company';

const MY_HEADER_TITLES = [
    { prefix: '/my', title: 'Beranda', exact: true },
    { prefix: '/my/absensi', title: 'Absen' },
    { prefix: '/my/produksi', title: 'Hasil' },
    { prefix: '/my/gaji', title: 'Gaji' },
];

function buildMyWho(name: string | undefined, tenantLabel: string): string {
    const firstName = name?.trim().split(/\s+/)[0];
    return firstName ? 'Karyawan · ' + firstName : tenantLabel;
}

function EmployeeAvatar({ name }: { name: string }) {
    return (
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-xs font-bold text-white">
            {name.slice(0, 1).toUpperCase()}
        </div>
    );
}

export default async function MyLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const company: CompanyConfig = await getCompanyConfigAsync().catch(
        () => ({ name: 'PolyFlow', logoUrl: null }) as CompanyConfig,
    );
    const session = await getEmployeeSession().catch(() => null);

    // Tenant name for branding
    let tenantLabel = company?.name || 'PolyFlow';
    try {
        const h = await headers();
        const host = h.get('host') || '';
        const forwarded = h.get('x-forwarded-host') || '';
        const sub = extractSubdomain(forwarded || host);
        if (sub) tenantLabel = sub.toUpperCase();
    } catch {
        /* ignore */
    }

    return (
        <div className="min-h-dvh bg-muted/40 dark:bg-zinc-950 flex flex-col">
            {session && <EmployeeUsageTracker />}
            <MobileWorkHeader
                tone="work"
                who={buildMyWho(session?.name, tenantLabel)}
                titles={MY_HEADER_TITLES}
                actions={
                    session ? <EmployeeAvatar name={session.name} /> : undefined
                }
            />

            <div className="flex-1 max-w-5xl w-full mx-auto flex flex-col lg:flex-row">
                {session && (
                    <aside className="lg:w-60 lg:shrink-0 lg:border-r bg-white dark:bg-zinc-900 lg:min-h-[calc(100dvh-56px)]">
                        <MyNav />
                    </aside>
                )}
                <main className="flex-1 p-3 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:p-4 sm:pb-[calc(5rem+env(safe-area-inset-bottom))] lg:p-6 lg:pb-6">
                    {children}
                </main>
            </div>
        </div>
    );
}
