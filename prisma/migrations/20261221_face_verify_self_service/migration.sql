-- Additive: penanda cocok-wajah untuk absen self-service /my (uji coba, bawaan mati).
-- Satu enum baru dan 4 kolom nullable di "AttendanceRecord"; tanpa backfill, tanpa
-- perubahan pada baris lama (null = fitur mati / tidak berlaku).
--  - FaceCheckStatus: MATCH, MISMATCH, NO_REFERENCE, NO_FACE, NOT_CHECKED.
--  - clockIn/clockOut FaceStatus + FaceScore: hasil cocok-wajah selfie vs referensi karyawan.
-- Wajah hanya MENANDAI untuk HRD; absen tidak pernah ditolak karena wajah.
-- Rollback image aman: enum dan kolom boleh tertinggal (writer lama mengabaikannya).
-- Setiap statement idempoten.
-- Plan: docs/plan/2026-12-21-face-verify-my.md

-- CreateEnum
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'FaceCheckStatus' AND n.nspname = current_schema()) THEN
        CREATE TYPE "FaceCheckStatus" AS ENUM ('MATCH', 'MISMATCH', 'NO_REFERENCE', 'NO_FACE', 'NOT_CHECKED');
    END IF;
END $$;

-- AlterTable
ALTER TABLE "AttendanceRecord"
    ADD COLUMN IF NOT EXISTS "clockInFaceStatus" "FaceCheckStatus",
    ADD COLUMN IF NOT EXISTS "clockInFaceScore" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "clockOutFaceStatus" "FaceCheckStatus",
    ADD COLUMN IF NOT EXISTS "clockOutFaceScore" DOUBLE PRECISION;
