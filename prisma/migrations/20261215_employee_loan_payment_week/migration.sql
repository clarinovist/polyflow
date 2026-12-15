-- Additive: tautan potongan kasbon ke minggu gajian (EmployeeLoanPayment.payrollWeekStart).
-- Kolom nullable tanpa backfill: pembayaran lama (manual dan slip bulanan) tetap NULL.
-- NULL dianggap berbeda satu sama lain oleh unique index, jadi yang dibatasi hanya potongan
-- gaji mingguan: paling banyak satu per kasbon per minggu gajian.
-- Plan: docs/plan/2026-12-15-lama-kerja-dan-kasbon-slip-mingguan.md

-- AlterTable
ALTER TABLE "EmployeeLoanPayment" ADD COLUMN     "payrollWeekStart" DATE;

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeLoanPayment_loanId_payrollWeekStart_key" ON "EmployeeLoanPayment"("loanId", "payrollWeekStart");
