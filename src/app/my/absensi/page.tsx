import { requireEmployeeSession } from '@/lib/auth/employee-session';
import { redirect } from 'next/navigation';
import { getMyAttendanceMonth } from '@/actions/employee/self';
import { getSelfServiceFaceVerifyEnabled } from '@/actions/employee/attendance';
import { listMyLeaveRequests } from '@/actions/employee/leave';
import { listMyOvertimeRequests } from '@/actions/employee/overtime';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { MyAttendanceClock } from '@/components/employee/MyAttendanceClock';
import { LeaveRequestSheet } from '@/components/employee/LeaveRequestSheet';
import { MyLeaveRequestsCard } from '@/components/employee/MyLeaveRequestsCard';
import { OvertimeRequestSheet } from '@/components/employee/OvertimeRequestSheet';
import { MyOvertimeRequestsCard } from '@/components/employee/MyOvertimeRequestsCard';
import { attendanceStatusLabel } from '@/lib/hrd/attendance-status-label';
import { cn } from '@/lib/utils/utils';

type AttendanceRes = Awaited<ReturnType<typeof getMyAttendanceMonth>>;
type AttendanceRow = NonNullable<AttendanceRes['data']>[number];
type LeaveRes = Awaited<ReturnType<typeof listMyLeaveRequests>>;
type OvertimeRes = Awaited<ReturnType<typeof listMyOvertimeRequests>>;

const LEAVE_PREVIEW_LIMIT = 5;

const SECTION_HEADING_CLASS =
    'text-xs font-semibold uppercase tracking-wider text-muted-foreground';

/** Chip status kehadiran memakai token kiosk dan selalu membawa teks. */
const ATTENDANCE_CHIP_CLASS: Partial<Record<string, string>> = {
    PRESENT: 'bg-kiosk-go-soft text-kiosk-go-ink',
    LATE: 'bg-kiosk-warn-soft text-kiosk-warn-ink',
    ON_LEAVE: 'bg-kiosk-info-soft text-kiosk-info',
    ABSENT: 'bg-kiosk-stop-soft text-kiosk-stop-ink',
    NO_RECORD: 'bg-kiosk-stop-soft text-kiosk-stop-ink',
};
const ATTENDANCE_CHIP_FALLBACK_CLASS = 'bg-muted text-muted-foreground';

export default async function MyAbsensiPage({
    searchParams,
}: {
    searchParams: Promise<{ year?: string; month?: string }>;
}) {
    const session = await requireEmployeeSession().catch(() => null);
    if (!session) redirect('/my/login');

    const sp = await searchParams;
    const year = Number(sp.year) || new Date().getFullYear();
    const month = Number(sp.month) || new Date().getMonth() + 1;

    const [attRes, leaveRes, overtimeRes, faceVerifyEnabled] =
        await Promise.all([
            getMyAttendanceMonth(year, month).catch(
                (): AttendanceRes => ({
                    success: false,
                    error: 'Gagal memuat absensi',
                }),
            ),
            listMyLeaveRequests(LEAVE_PREVIEW_LIMIT).catch(
                (): LeaveRes => ({
                    success: false,
                    error: 'Gagal memuat pengajuan izin',
                }),
            ),
            listMyOvertimeRequests(LEAVE_PREVIEW_LIMIT).catch(
                (): OvertimeRes => ({
                    success: false,
                    error: 'Gagal memuat pengajuan lembur',
                }),
            ),
            // Gagal baca = fitur dianggap mati; halaman absen tetap normal.
            getSelfServiceFaceVerifyEnabled().catch(() => false),
        ]);
    const records: AttendanceRow[] = attRes.data ?? [];
    const leaveRequests = leaveRes.data ?? [];
    const overtimeRequests = overtimeRes.data ?? [];

    const present = records.filter((r) => r.status === 'PRESENT').length;
    const absent = records.filter((r) => r.status === 'ABSENT').length;
    const leave = records.filter((r) => r.status === 'ON_LEAVE').length;
    const hours = records.reduce((s, r) => s + (r.actualHours ?? 0), 0);

    const prevMonth =
        month === 1
            ? { year: year - 1, month: 12 }
            : { year, month: month - 1 };
    const nextMonth =
        month === 12
            ? { year: year + 1, month: 1 }
            : { year, month: month + 1 };

    return (
        <div className="space-y-4">
            <h1 className="sr-only">Absensi &amp; Izin</h1>

            <MyAttendanceClock faceVerifyEnabled={faceVerifyEnabled} />

            <div className="grid gap-2">
                <LeaveRequestSheet />
                <OvertimeRequestSheet />
            </div>

            <div className="flex items-center justify-between">
                <div className="text-sm font-semibold">
                    {new Date(year, month - 1, 1).toLocaleDateString('id-ID', {
                        month: 'long',
                        year: 'numeric',
                    })}
                </div>
                <div className="flex gap-2">
                    <a
                        href={`/my/absensi?year=${prevMonth.year}&month=${prevMonth.month}`}
                        className="flex h-11 w-11 items-center justify-center rounded-xl border bg-card text-base"
                    >
                        ‹
                    </a>
                    <a
                        href={`/my/absensi?year=${nextMonth.year}&month=${nextMonth.month}`}
                        className="flex h-11 w-11 items-center justify-center rounded-xl border bg-card text-base"
                    >
                        ›
                    </a>
                </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
                <Card className="rounded-2xl py-0">
                    <CardContent className="p-3">
                        <div className="text-xs text-muted-foreground">
                            Hadir
                        </div>
                        <div className="font-mono text-lg font-black tabular-nums text-kiosk-go-ink">
                            {present}
                        </div>
                    </CardContent>
                </Card>
                <Card className="rounded-2xl py-0">
                    <CardContent className="p-3">
                        <div className="text-xs text-muted-foreground">
                            Alfa
                        </div>
                        <div className="font-mono text-lg font-black tabular-nums text-kiosk-stop-ink">
                            {absent}
                        </div>
                    </CardContent>
                </Card>
                <Card className="rounded-2xl py-0">
                    <CardContent className="p-3">
                        <div className="text-xs text-muted-foreground">
                            Izin/Cuti
                        </div>
                        <div className="font-mono text-lg font-black tabular-nums text-kiosk-info">
                            {leave}
                        </div>
                    </CardContent>
                </Card>
                <Card className="rounded-2xl py-0">
                    <CardContent className="p-3">
                        <div className="text-xs text-muted-foreground">Jam</div>
                        <div className="font-mono text-lg font-black tabular-nums">
                            {hours.toFixed(1)}
                        </div>
                    </CardContent>
                </Card>
            </div>

            <MyLeaveRequestsCard requests={leaveRequests} />

            <MyOvertimeRequestsCard requests={overtimeRequests} />

            <Card className="rounded-2xl">
                <CardHeader className="pb-2">
                    <CardTitle className={SECTION_HEADING_CLASS}>
                        Riwayat
                    </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                    {records.length === 0 ? (
                        <div className="py-8 text-center text-xs text-muted-foreground">
                            Tidak ada data bulan ini.
                        </div>
                    ) : (
                        <div className="divide-y">
                            {records.map((r) => (
                                <div
                                    key={r.id}
                                    className="flex justify-between p-3"
                                >
                                    <div>
                                        <div className="text-xs font-medium">
                                            {new Date(
                                                r.workDate,
                                            ).toLocaleDateString('id-ID', {
                                                weekday: 'short',
                                                day: 'numeric',
                                                month: 'short',
                                            })}{' '}
                                            • {r.shiftName}
                                        </div>
                                        <div className="font-mono text-xs tabular-nums text-muted-foreground">
                                            {r.clockInAt
                                                ? new Date(
                                                      r.clockInAt,
                                                  ).toLocaleTimeString(
                                                      'id-ID',
                                                      {
                                                          hour: '2-digit',
                                                          minute: '2-digit',
                                                          timeZone:
                                                              'Asia/Jakarta',
                                                      },
                                                  )
                                                : '-'}{' '}
                                            -{' '}
                                            {r.clockOutAt
                                                ? new Date(
                                                      r.clockOutAt,
                                                  ).toLocaleTimeString(
                                                      'id-ID',
                                                      {
                                                          hour: '2-digit',
                                                          minute: '2-digit',
                                                          timeZone:
                                                              'Asia/Jakarta',
                                                      },
                                                  )
                                                : '...'}
                                        </div>
                                    </div>
                                    <div className="text-right">
                                        <div
                                            className={cn(
                                                'inline-block rounded-full px-2 py-0.5 text-xs font-medium',
                                                ATTENDANCE_CHIP_CLASS[
                                                    r.status
                                                ] ??
                                                    ATTENDANCE_CHIP_FALLBACK_CLASS,
                                            )}
                                        >
                                            {attendanceStatusLabel(r.status)}
                                        </div>
                                        <div className="mt-1 font-mono text-xs tabular-nums">
                                            {r.actualHours != null
                                                ? `${Number(r.actualHours).toFixed(1)}j`
                                                : '-'}
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
