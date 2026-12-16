-- Additive: tarif borongan bertingkat (batas kg per operator per shift + tarif di atas batas).
-- Kedua kolom nullable; kosong = tarif flat seperti sebelumnya. Tanpa backfill; baris lama tetap.
-- Plan: docs/plan/2026-12-16-borongan-bertingkat.md

-- AlterTable
ALTER TABLE "ProcessPieceRate" ADD COLUMN "tierThresholdKg" DECIMAL(12,2),
ADD COLUMN "upperRatePerKg" DECIMAL(12,2);
