-- Additive: libur perusahaan per tanggal (CompanyHoliday) dan karyawan yang diliburkan.
-- Tabel baru, kosong di semua tenant; tanpa backfill dan tanpa perubahan pada tabel lama.
-- Gaji mingguan tidak berubah selama tidak ada baris libur.

-- CreateTable
CREATE TABLE "CompanyHoliday" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "isPaid" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyHoliday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyHolidayEmployee" (
    "id" TEXT NOT NULL,
    "holidayId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "dailyRateSnapshot" DECIMAL(12,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyHolidayEmployee_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CompanyHoliday_date_idx" ON "CompanyHoliday"("date");

-- CreateIndex
CREATE INDEX "CompanyHolidayEmployee_holidayId_idx" ON "CompanyHolidayEmployee"("holidayId");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyHolidayEmployee_employeeId_date_key" ON "CompanyHolidayEmployee"("employeeId", "date");

-- AddForeignKey
ALTER TABLE "CompanyHoliday" ADD CONSTRAINT "CompanyHoliday_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyHolidayEmployee" ADD CONSTRAINT "CompanyHolidayEmployee_holidayId_fkey" FOREIGN KEY ("holidayId") REFERENCES "CompanyHoliday"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyHolidayEmployee" ADD CONSTRAINT "CompanyHolidayEmployee_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
