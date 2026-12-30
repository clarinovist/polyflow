/**
 * Penyimpanan aturan gaji mingguan dan daftar penerima premi hadir.
 * Setiap perubahan ditulis bersama audit log di dalam transaksi yang sama.
 * Otorisasi (HRD/ADMIN) dilakukan pemanggil (server action).
 */

import type { EmployeePayType, Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { BusinessRuleError, ValidationError } from '@/lib/errors/errors';
import { logActivity } from '@/lib/tools/audit';
import { cutoffProblem } from './pay-period';
import {
    MAX_ATTENDANCE_BONUS_AMOUNT,
    WEEKLY_PAYROLL_POLICY_KEY,
    describeWeeklyPayrollPolicy,
    formatPolicyDate,
    parseWeeklyPayrollPolicy,
    weeklyPayrollPolicySchema,
    type WeeklyPayrollPolicy,
} from './weekly-payroll-policy';
import {
    ATTENDANCE_BONUS_CANDIDATE_WHERE,
    toNullableAmount,
} from './weekly-payroll-policy-reader';

export const WEEKLY_PAYROLL_RULES_AUDIT_ACTION = 'WEEKLY_PAYROLL_RULES_UPDATED';
export const ATTENDANCE_BONUS_RECIPIENTS_AUDIT_ACTION =
    'ATTENDANCE_BONUS_RECIPIENTS_UPDATED';

const MAX_BONUS_RECIPIENTS = 2000;
const MAX_EMPLOYEE_ID_LENGTH = 100;
const BONUS_ELIGIBLE_PAY_TYPES: readonly EmployeePayType[] =
    ATTENDANCE_BONUS_CANDIDATE_WHERE.payType.in;

function validationDetails(error: z.ZodError): Record<string, unknown> {
    return {
        issues: error.issues.map((issue) => ({
            path: issue.path.map(String).join('.'),
            message: issue.message,
        })),
    };
}

/**
 * Cut off khusus yang baru ditambahkan harus sesuai minggu gajian. Yang sudah
 * tersimpan tidak diperiksa ulang, supaya mengganti hari awal minggu tetap bisa.
 */
function assertNewCutoffs(
    before: WeeklyPayrollPolicy,
    next: WeeklyPayrollPolicy,
): void {
    const known = new Set(before.cutoffs.map((c) => c.cutoffDate));
    for (const { cutoffDate } of next.cutoffs) {
        if (known.has(cutoffDate)) continue;
        const problem = cutoffProblem(cutoffDate, next);
        if (problem) {
            throw new BusinessRuleError(
                `Cut off khusus ${formatPolicyDate(cutoffDate)}: ${problem}`,
            );
        }
    }
}

/** Validasi lalu simpan seluruh aturan (satu baris AppSetting) + audit. */
export async function saveWeeklyPayrollPolicy(
    db: PrismaClient,
    input: unknown,
    userId: string,
): Promise<WeeklyPayrollPolicy> {
    const parsed = weeklyPayrollPolicySchema.safeParse(input);
    if (!parsed.success) {
        throw new ValidationError(
            'Aturan gaji mingguan tidak valid',
            validationDetails(parsed.error),
        );
    }
    const next = parsed.data;
    const value = JSON.stringify(next);

    return db.$transaction(async (tx) => {
        const existing = await tx.appSetting.findUnique({
            where: { key: WEEKLY_PAYROLL_POLICY_KEY },
            select: { value: true },
        });
        const before = parseWeeklyPayrollPolicy(existing?.value);
        assertNewCutoffs(before, next);
        await tx.appSetting.upsert({
            where: { key: WEEKLY_PAYROLL_POLICY_KEY },
            create: {
                key: WEEKLY_PAYROLL_POLICY_KEY,
                value,
                updatedBy: userId,
            },
            update: { value, updatedBy: userId },
        });
        await logActivity({
            userId,
            action: WEEKLY_PAYROLL_RULES_AUDIT_ACTION,
            entityType: 'AppSetting',
            entityId: WEEKLY_PAYROLL_POLICY_KEY,
            details: describeWeeklyPayrollPolicy(next).join('; '),
            changes: {
                before,
                after: next,
            },
            tx,
        });
        return next;
    });
}

// ── Penerima premi hadir ──

const attendanceBonusRecipientsSchema = z.object({
    recipients: z
        .array(
            z.object({
                employeeId: z
                    .string()
                    .trim()
                    .min(1)
                    .max(MAX_EMPLOYEE_ID_LENGTH),
                /** null = ikut nominal standar pada aturan. */
                amount: z
                    .number()
                    .int()
                    .min(1)
                    .max(MAX_ATTENDANCE_BONUS_AMOUNT)
                    .nullable(),
            }),
        )
        .max(MAX_BONUS_RECIPIENTS),
});

export type AttendanceBonusRecipientInput = z.infer<
    typeof attendanceBonusRecipientsSchema
>['recipients'][number];

export interface AttendanceBonusRecipientsResult {
    total: number;
    added: number;
    removed: number;
    changed: number;
}

interface RecipientEmployee {
    id: string;
    name: string;
    payType: EmployeePayType;
    status: string;
}

function parseRecipients(input: unknown): AttendanceBonusRecipientInput[] {
    const parsed = attendanceBonusRecipientsSchema.safeParse(input);
    if (!parsed.success) {
        throw new ValidationError(
            'Daftar penerima premi hadir tidak valid',
            validationDetails(parsed.error),
        );
    }
    const { recipients } = parsed.data;
    const uniqueIds = new Set(recipients.map((r) => r.employeeId));
    if (uniqueIds.size !== recipients.length) {
        throw new ValidationError(
            'Karyawan penerima premi hadir tidak boleh ganda',
        );
    }
    return recipients;
}

/** Hanya karyawan yang tampil di daftar penerima (aktif, harian/borongan) yang boleh dikirim. */
function assertSelectableRecipients(
    employees: readonly RecipientEmployee[],
    submittedCount: number,
): void {
    if (employees.length !== submittedCount) {
        throw new ValidationError(
            'Sebagian karyawan penerima premi hadir tidak ditemukan',
        );
    }
    const names = (rows: readonly RecipientEmployee[]) =>
        rows.map((e) => e.name).join(', ');
    const ineligible = employees.filter(
        (e) => !BONUS_ELIGIBLE_PAY_TYPES.includes(e.payType),
    );
    if (ineligible.length > 0) {
        throw new BusinessRuleError(
            `Premi hadir hanya untuk karyawan harian atau borongan: ${names(ineligible)}`,
        );
    }
    const inactive = employees.filter((e) => e.status !== 'ACTIVE');
    if (inactive.length > 0) {
        throw new BusinessRuleError(
            `Karyawan nonaktif tidak bisa dipilih sebagai penerima premi hadir: ${names(inactive)}. Muat ulang halaman lalu simpan lagi.`,
        );
    }
}

function diffRecipients(
    before: ReadonlyMap<string, number | null>,
    next: readonly AttendanceBonusRecipientInput[],
) {
    const nextIds = new Set(next.map((r) => r.employeeId));
    return {
        added: next.filter((r) => !before.has(r.employeeId)),
        removed: [...before]
            .filter(([employeeId]) => !nextIds.has(employeeId))
            .map(([employeeId, amount]) => ({ employeeId, amount })),
        changed: next
            .filter(
                (r) =>
                    before.has(r.employeeId) &&
                    before.get(r.employeeId) !== r.amount,
            )
            .map((r) => ({
                employeeId: r.employeeId,
                from: before.get(r.employeeId) ?? null,
                to: r.amount,
            })),
    };
}

type RecipientDiff = ReturnType<typeof diffRecipients>;

/** Karyawan yang nominalnya berubah, dikelompokkan per nominal baru. */
function groupByNewAmount(
    changed: RecipientDiff['changed'],
): Map<number | null, string[]> {
    const groups = new Map<number | null, string[]>();
    for (const { employeeId, to } of changed) {
        groups.set(to, [...(groups.get(to) ?? []), employeeId]);
    }
    return groups;
}

/** Satu query per jenis perubahan (dan per nominal baru), bukan satu query per karyawan. */
async function writeRecipientDiff(
    tx: Prisma.TransactionClient,
    diff: RecipientDiff,
    userId: string,
): Promise<void> {
    if (diff.removed.length > 0) {
        await tx.employeeAttendanceBonus.deleteMany({
            where: {
                employeeId: { in: diff.removed.map((r) => r.employeeId) },
            },
        });
    }
    if (diff.added.length > 0) {
        await tx.employeeAttendanceBonus.createMany({
            data: diff.added.map(({ employeeId, amount }) => ({
                employeeId,
                amount,
                updatedById: userId,
            })),
        });
    }
    for (const [amount, employeeIds] of groupByNewAmount(diff.changed)) {
        await tx.employeeAttendanceBonus.updateMany({
            where: { employeeId: { in: employeeIds } },
            data: { amount, updatedById: userId },
        });
    }
}

/**
 * Ganti daftar penerima premi hadir dengan daftar baru. Hanya baris yang berubah
 * yang ditulis; karyawan bulanan, nonaktif, atau tidak dikenal ditolak.
 *
 * Daftar yang diganti hanya milik karyawan yang tampil di halaman (aktif, harian
 * atau borongan). Penerima yang sedang nonaktif atau pindah ke bulanan tidak
 * terlihat HRD, jadi barisnya dibiarkan dan berlaku lagi saat ia kembali.
 */
export async function replaceAttendanceBonusRecipients(
    db: PrismaClient,
    input: unknown,
    userId: string,
): Promise<AttendanceBonusRecipientsResult> {
    const next = parseRecipients(input);
    const ids = next.map((r) => r.employeeId);

    return db.$transaction(async (tx) => {
        const employees =
            ids.length > 0
                ? await tx.employee.findMany({
                      where: { id: { in: ids } },
                      select: {
                          id: true,
                          name: true,
                          payType: true,
                          status: true,
                      },
                  })
                : [];
        assertSelectableRecipients(employees, ids.length);

        const existing = await tx.employeeAttendanceBonus.findMany({
            where: { employee: ATTENDANCE_BONUS_CANDIDATE_WHERE },
            select: { employeeId: true, amount: true },
        });
        const diff = diffRecipients(
            new Map(
                existing.map((row) => [
                    row.employeeId,
                    toNullableAmount(row.amount),
                ]),
            ),
            next,
        );
        const result: AttendanceBonusRecipientsResult = {
            total: next.length,
            added: diff.added.length,
            removed: diff.removed.length,
            changed: diff.changed.length,
        };
        if (result.added + result.removed + result.changed === 0) return result;

        await writeRecipientDiff(tx, diff, userId);
        await logActivity({
            userId,
            action: ATTENDANCE_BONUS_RECIPIENTS_AUDIT_ACTION,
            entityType: 'EmployeeAttendanceBonus',
            entityId: 'recipients',
            details: `Penerima premi hadir: ${result.total} karyawan (tambah ${result.added}, hapus ${result.removed}, ubah nominal ${result.changed})`,
            changes: diff,
            tx,
        });
        return result;
    });
}
