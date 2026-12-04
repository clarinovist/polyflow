import Link from 'next/link';
import { Clock, HandCoins, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HrdAttendanceOverview } from '@/components/hrd/dashboard/HrdAttendanceOverview';
import { hasHrdFinanceAccess } from '@/lib/auth/hrd-access';
import { logger } from '@/lib/config/logger';

export const dynamic = 'force-dynamic';

const LOG_MODULE = 'hrd-dashboard';

/** Attendance charts are for HRD/Finance/Admin; a failed check hides them. */
async function canSeeAttendanceOverview(): Promise<boolean> {
    try {
        return await hasHrdFinanceAccess();
    } catch (error) {
        logger.error('Cek akses grafik kehadiran gagal', {
            module: LOG_MODULE,
            error,
        });
        return false;
    }
}

const QUICK_LINKS = [
    {
        href: '/hrd/attendance',
        label: 'Rekap absensi',
        icon: Clock,
        variant: 'default',
    },
    {
        href: '/hrd/payroll-monthly',
        label: 'Payroll bulanan',
        icon: Wallet,
        variant: 'outline',
    },
    {
        href: '/hrd/payroll',
        label: 'Gaji mingguan',
        icon: HandCoins,
        variant: 'ghost',
    },
] as const;

function HrdDashboardHeader() {
    return (
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
            <div className="min-w-0">
                <h1 className="text-3xl font-bold tracking-tight">HRD</h1>
                <p className="mt-2 max-w-2xl text-sm text-muted-foreground sm:text-base">
                    Kehadiran tim dan persentase masuk tiap karyawan.
                </p>
            </div>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                {QUICK_LINKS.map(({ href, label, icon: Icon, variant }) => (
                    <Button
                        key={href}
                        asChild
                        size="lg"
                        variant={variant}
                        className="min-h-11 gap-2"
                    >
                        <Link href={href}>
                            <Icon className="h-4 w-4" aria-hidden /> {label}
                        </Link>
                    </Button>
                ))}
            </div>
        </div>
    );
}

export default async function HrdDashboardPage() {
    const showOverview = await canSeeAttendanceOverview();

    return (
        <div className="mx-auto min-w-0 max-w-[1600px] space-y-6">
            <HrdDashboardHeader />
            {showOverview ? (
                <HrdAttendanceOverview />
            ) : (
                <p className="rounded-lg border p-4 text-sm text-muted-foreground">
                    Grafik kehadiran hanya untuk Admin, Finance, dan HRD.
                    Gunakan tombol di atas untuk membuka menu HRD.
                </p>
            )}
        </div>
    );
}
