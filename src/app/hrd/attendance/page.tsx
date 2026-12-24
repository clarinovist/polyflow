import { auth } from '@/auth';
import { hasAnyRole, hasRole } from '@/lib/auth/roles';
import {
    listAttendance,
    getAttendanceSummary,
} from '@/actions/admin/attendance';
import { getWorkShifts } from '@/actions/admin/work-shifts';
import { AttendanceRecap } from '@/components/hrd/AttendanceRecap';
import { parseStatusFilter } from '@/components/hrd/attendance/attendance-recap-helpers';
import { ScanFace, Settings } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { getMyPermissions } from '@/actions/admin/permissions';
import { isPathAllowedByResources } from '@/lib/auth/access-policy';
import { todayWibDateString } from '@/services/hrd/shift-window';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default async function AttendancePage({
    searchParams,
}: {
    searchParams: Promise<{
        date?: string;
        shift?: string;
        ot?: string;
        status?: string;
    }>;
}) {
    const params = await searchParams;
    const dateStr =
        params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
            ? params.date
            : todayWibDateString();
    // Kontrol koreksi massal hanya untuk ADMIN/HRD; server tetap otoritas.
    const session = await auth();
    const canBulkClose = hasAnyRole(session?.user, ['ADMIN', 'HRD']);
    // Tambah kehadiran khusus HRD (ADMIN tanpa peran HRD tidak melihat tombol).
    const canAddAttendance = hasRole(session?.user, 'HRD');

    const [attendanceResult, summaryResult, shiftsResult, permissionsResult] =
        await Promise.all([
            listAttendance(dateStr, {
                workShiftId: params.shift || undefined,
                overtimeOnly: params.ot === '1',
            }),
            getAttendanceSummary(dateStr),
            getWorkShifts(),
            getMyPermissions(),
        ]);
    // Pengaturan absensi ada di /dashboard/settings; tawarkan hanya bila boleh dibuka.
    const resources =
        permissionsResult.success && permissionsResult.data
            ? permissionsResult.data
            : [];
    const canOpenSettings = isPathAllowedByResources(
        '/dashboard/settings',
        resources,
    );
    const canOpenEmployeeDetail = isPathAllowedByResources(
        '/dashboard/employees',
        resources,
    );

    const records = attendanceResult.success
        ? (attendanceResult.data ?? [])
        : [];
    // Gagal memuat bukan data kosong: teruskan pesan supaya UI menampilkan galat.
    const loadError = attendanceResult.success
        ? null
        : (attendanceResult.error ?? 'Gagal memuat data absensi');
    const summary = summaryResult.success ? (summaryResult.data ?? null) : null;
    const shifts = shiftsResult.success ? (shiftsResult.data ?? []) : [];

    return (
        <div className="space-y-6">
            <PageHeader
                title="Rekap Kehadiran"
                description="Ringkasan kehadiran karyawan"
                actions={
                    canOpenSettings || canBulkClose ? (
                        <div className="flex flex-wrap gap-2">
                            {canBulkClose ? (
                                <Button
                                    asChild
                                    variant="outline"
                                    size="sm"
                                    className="gap-2"
                                >
                                    <Link href="/hrd/attendance/face-reference">
                                        <ScanFace className="h-4 w-4" />
                                        Data Wajah
                                    </Link>
                                </Button>
                            ) : null}
                            {canOpenSettings ? (
                                <Button
                                    asChild
                                    variant="outline"
                                    size="sm"
                                    className="gap-2"
                                >
                                    <Link href="/dashboard/settings?tab=attendance">
                                        <Settings className="h-4 w-4" />
                                        Pengaturan Absensi
                                    </Link>
                                </Button>
                            ) : null}
                        </div>
                    ) : undefined
                }
            />

            <AttendanceRecap
                records={records}
                summary={summary}
                shifts={shifts}
                currentDate={dateStr}
                currentShift={params.shift}
                overtimeOnly={params.ot === '1'}
                initialStatus={parseStatusFilter(params.status)}
                loadError={loadError}
                canBulkClose={canBulkClose}
                canOpenEmployeeDetail={canOpenEmployeeDetail}
                canAddAttendance={canAddAttendance}
            />
        </div>
    );
}
