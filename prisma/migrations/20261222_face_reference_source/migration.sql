-- Additive: asal referensi wajah, supaya foto yang diunggah HRD bisa dijadikan acuan utama.
-- Satu enum baru dan satu kolom di "EmployeeFaceEmbedding"; baris lama menjadi
-- ATTENDANCE (dari selfie absen), tanpa backfill lain.
-- Rollback image: kolom boleh tertinggal, tetapi image lama memangkas tanpa melihat
-- sumber sehingga foto HRD bisa terhapus dari tabel (pulihkan dari foto di R2).
-- Setiap statement idempoten.
-- Plan: docs/plan/2026-12-22-foto-wajah-hrd.md

-- CreateEnum
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'FaceEmbeddingSource' AND n.nspname = current_schema()) THEN
        CREATE TYPE "FaceEmbeddingSource" AS ENUM ('ATTENDANCE', 'HRD_UPLOAD');
    END IF;
END $$;

-- AlterTable
ALTER TABLE "EmployeeFaceEmbedding"
    ADD COLUMN IF NOT EXISTS "source" "FaceEmbeddingSource" NOT NULL DEFAULT 'ATTENDANCE';
