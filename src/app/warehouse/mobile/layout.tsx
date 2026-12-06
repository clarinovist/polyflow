import { WarehouseBottomNav } from '@/components/warehouse/mobile/WarehouseBottomNav';
import { MobileAccountMenuServer } from '@/components/layout/mobile-account-menu-server';
import { MobilePortalShell, MobileWorkHeader } from '@/components/mobile';
import { auth } from '@/auth';
import { requireMobilePortalPageAccess } from '@/lib/mobile/mobile-portal-page-access';

const WAREHOUSE_HEADER_TITLES = [
    { prefix: '/warehouse/mobile', title: 'Tugas hari ini', exact: true },
    { prefix: '/warehouse/mobile/outgoing', title: 'Muat barang' },
    { prefix: '/warehouse/mobile/incoming', title: 'Terima barang' },
    { prefix: '/warehouse/mobile/opname', title: 'Opname' },
];

function buildWarehouseWho(name: string | null | undefined): string {
    const firstName = name?.trim().split(/\s+/)[0];
    return firstName ? 'Gudang · ' + firstName : 'Gudang';
}

export default async function WarehouseMobileLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    await requireMobilePortalPageAccess('warehouse');
    const session = await auth();

    return (
        <MobilePortalShell
            contentId="warehouse-mobile-content"
            telemetryPortalId="warehouse"
            className="bg-background dark:bg-background"
            mainClassName="px-0 py-0"
            header={
                <MobileWorkHeader
                    tone="work"
                    who={buildWarehouseWho(session?.user?.name)}
                    titles={WAREHOUSE_HEADER_TITLES}
                    actions={<MobileAccountMenuServer user={session?.user} />}
                />
            }
            bottomNavigation={<WarehouseBottomNav />}
        >
            {children}
        </MobilePortalShell>
    );
}
