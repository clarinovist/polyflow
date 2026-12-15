-- Additive: penerima premi hadir gaji mingguan per karyawan (EmployeeAttendanceBonus).
-- Tabel baru, kosong di semua tenant; tanpa backfill dan tanpa perubahan pada tabel lama.
-- Aturan premi (aktif, nominal standar, syarat hadir) disimpan di AppSetting
-- `payroll.weeklyRules`; baris di tabel ini hanya menandai siapa yang menerima.
-- Plan: docs/plan/2026-12-15-aturan-gaji-mingguan.md (Tahap 1)

-- CreateTable
CREATE TABLE "EmployeeAttendanceBonus" (
    "employeeId" TEXT NOT NULL,
    "amount" DECIMAL(12,2),
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeAttendanceBonus_pkey" PRIMARY KEY ("employeeId")
);

-- AddForeignKey
ALTER TABLE "EmployeeAttendanceBonus" ADD CONSTRAINT "EmployeeAttendanceBonus_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
