import Link from 'next/link';
import { getWeeklyPayrollRules } from '@/actions/hrd/payroll-rules';
import { AttendanceBonusRecipients } from '@/components/hrd/payroll-rules/AttendanceBonusRecipients';
import { WeeklyPayrollRulesForm } from '@/components/hrd/payroll-rules/WeeklyPayrollRulesForm';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { WEEKLY_PAYROLL_SECTION_LABELS } from '@/services/hrd/weekly-payroll-policy';

const TITLE = 'Aturan Gaji Mingguan';
const CARD_CLASS =
    'bg-background/40 backdrop-blur-xl border-white/10 shadow-xl border-0';

export default async function WeeklyPayrollRulesPage() {
    const res = await getWeeklyPayrollRules();
    if (!res.success || !res.data) {
        return (
            <div className="space-y-6">
                <PageHeader title={TITLE} />
                <p role="alert" className="text-sm text-destructive">
                    Gagal memuat aturan gaji mingguan. Muat ulang halaman.
                </p>
            </div>
        );
    }
    const { policy, invalidSections, lateGraceMinutes, candidates, canEdit } =
        res.data;

    return (
        <div className="space-y-6">
            <PageHeader
                title={TITLE}
                description="Pilih sendiri cara hitung gaji mingguan karyawan harian dan borongan. Selama belum diubah, hitungan berjalan seperti sebelumnya."
                actions={
                    <Link
                        href="/hrd/payroll"
                        className="text-sm font-medium text-primary hover:underline"
                    >
                        Lihat Gaji Mingguan
                    </Link>
                }
            />

            {invalidSections.length > 0 && (
                <Alert variant="destructive">
                    <AlertTitle>
                        Sebagian aturan tersimpan tidak terbaca
                    </AlertTitle>
                    <AlertDescription>
                        Bagian berikut sementara memakai pilihan bawaan:{' '}
                        {invalidSections
                            .map(
                                (section) =>
                                    WEEKLY_PAYROLL_SECTION_LABELS[section],
                            )
                            .join(', ')}
                        . Periksa pilihannya lalu simpan ulang.
                    </AlertDescription>
                </Alert>
            )}

            <WeeklyPayrollRulesForm
                initialPolicy={policy}
                canEdit={canEdit}
                lateGraceMinutes={lateGraceMinutes}
                needsResave={invalidSections.length > 0}
            />

            <Card className={CARD_CLASS}>
                <CardHeader>
                    <CardTitle className="text-base">
                        Penerima premi hadir
                    </CardTitle>
                    <CardDescription>
                        Centang karyawan yang berhak atas premi hadir. Daftar
                        ini disimpan terpisah dari aturan di atas.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <AttendanceBonusRecipients
                        initialCandidates={candidates}
                        defaultAmount={policy.attendanceBonus.defaultAmount}
                        isBonusEnabled={policy.attendanceBonus.enabled}
                        canEdit={canEdit}
                    />
                </CardContent>
            </Card>
        </div>
    );
}
