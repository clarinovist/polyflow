-- Additive: pengajuan lembur karyawan (OvertimeRequest) dari kiosk, HP karyawan, atau HRD.
-- Tabel baru, kosong di semua tenant; tanpa backfill dan tanpa perubahan pada tabel lama.
-- Gaji mingguan hanya membaca baris APPROVED bila aturan lembur tenant = MANUAL
-- (AppSetting `payroll.weeklyRules`); tenant AUTO/NONE tidak terpengaruh.
-- Plan: docs/plan/2026-12-16-pengajuan-lembur.md

-- CreateEnum
CREATE TYPE "OvertimeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OvertimeRequestSource" AS ENUM ('KIOSK', 'SELF_SERVICE', 'HRD');

-- CreateTable
CREATE TABLE "OvertimeRequest" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "workDate" DATE NOT NULL,
    "hours" DECIMAL(4,2) NOT NULL,
    "reason" TEXT,
    "source" "OvertimeRequestSource" NOT NULL,
    "status" "OvertimeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "createdById" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OvertimeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OvertimeRequest_employeeId_workDate_idx" ON "OvertimeRequest"("employeeId", "workDate");

-- CreateIndex
CREATE INDEX "OvertimeRequest_status_workDate_idx" ON "OvertimeRequest"("status", "workDate");

-- AddForeignKey
ALTER TABLE "OvertimeRequest" ADD CONSTRAINT "OvertimeRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OvertimeRequest" ADD CONSTRAINT "OvertimeRequest_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OvertimeRequest" ADD CONSTRAINT "OvertimeRequest_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Satu pengajuan aktif (menunggu/disetujui) per karyawan per tanggal, juga saat dua
-- kiosk mengirim bersamaan. Yang ditolak/dibatalkan boleh diajukan ulang.
CREATE UNIQUE INDEX "OvertimeRequest_employeeId_workDate_active_key" ON "OvertimeRequest"("employeeId", "workDate") WHERE "status" IN ('PENDING', 'APPROVED');
