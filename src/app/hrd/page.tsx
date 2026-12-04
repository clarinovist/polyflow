import { getHrdShiftBoard } from '@/actions/hrd/dashboard-kpis';
import { HrdShiftBoardComponent } from '@/components/hrd/HrdShiftBoard';
import { HrdAttendanceOverview } from '@/components/hrd/dashboard/HrdAttendanceOverview';
import { hasHrdFinanceAccess } from '@/lib/auth/hrd-access';
import { logger } from '@/lib/config/logger';

export const dynamic = 'force-dynamic';

const LOG_MODULE = 'hrd-dashboard';

type BoardResult = Awaited<ReturnType<typeof getHrdShiftBoard>>;

/** A failed load is logged and shown as an error state, never as empty data. */
async function loadBoard(): Promise<BoardResult | null> {
    try {
        return await getHrdShiftBoard();
    } catch (error) {
        logger.error('Dashboard HRD gagal dimuat', {
            module: LOG_MODULE,
            error,
        });
        return null;
    }
}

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

export default async function HrdDashboardPage() {
    const [boardRes, showOverview] = await Promise.all([
        loadBoard(),
        canSeeAttendanceOverview(),
    ]);
    if (boardRes && !boardRes.success) {
        logger.error('Dashboard HRD ditolak atau gagal', {
            module: LOG_MODULE,
            code: boardRes.code,
        });
    }

    return (
        <div className="min-w-0 space-y-6">
            <HrdShiftBoardComponent
                data={boardRes?.success && boardRes.data ? boardRes.data : null}
            />
            {showOverview && <HrdAttendanceOverview />}
        </div>
    );
}
