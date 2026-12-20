-- Additive: saran nama lewat wajah di kiosk absensi (uji coba). Dua tabel baru, kosong
-- di semua tenant; tanpa backfill dan tanpa perubahan pada tabel lama.
--  - EmployeeFaceEmbedding: embedding SFace 128-d per clock-in kiosk yang lolos PIN
--    (maks. 10 terbaru per karyawan per modelVersion dipangkas oleh aplikasi).
--  - KioskFaceSuggestionLog: log akurasi (karyawan sebenarnya vs kandidat teratas).
-- Wajah hanya menyarankan nama; PIN dan alur clock-in tidak berubah.
-- Rollback image aman: tabel boleh tertinggal. Setiap statement idempoten.
-- Plan: docs/plan/2026-12-20-face-kiosk.md

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmployeeFaceEmbedding" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "embedding" DOUBLE PRECISION[],
    "sourcePhotoUrl" TEXT NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "quality" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeFaceEmbedding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "KioskFaceSuggestionLog" (
    "id" TEXT NOT NULL,
    "actualEmployeeId" TEXT NOT NULL,
    "suggestedEmployeeId" TEXT,
    "suggestedScore" DOUBLE PRECISION,
    "modelVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KioskFaceSuggestionLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeFaceEmbedding_employeeId_idx" ON "EmployeeFaceEmbedding"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "EmployeeFaceEmbedding_employeeId_sourcePhotoUrl_modelVersio_key" ON "EmployeeFaceEmbedding"("employeeId", "sourcePhotoUrl", "modelVersion");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "KioskFaceSuggestionLog_createdAt_idx" ON "KioskFaceSuggestionLog"("createdAt");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EmployeeFaceEmbedding_employeeId_fkey') THEN
        ALTER TABLE "EmployeeFaceEmbedding" ADD CONSTRAINT "EmployeeFaceEmbedding_employeeId_fkey"
            FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
