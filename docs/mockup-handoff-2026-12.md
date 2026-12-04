# Serah terima mockup PolyFlow (Desember 2026)

Sumber: artifact "Ruang Kerja PolyFlow" (mockup HTML + prototipe interaktif, data sintetis).
Plan kerja: `docs/plan/2026-12-03-mockup-polyflow-lanjutan.md` (lokal, tidak di-commit).
Status per 3 Des 2026: mockup selesai; di kode baru logo Fenghuang dan token merek (commit ini).
Semua layar di bawah masih **usulan**; tiap layar dikerjakan sebagai perubahan terpisah sesuai jalur AGENTS.md.

## Keputusan yang sudah diambil (3 Des 2026)

1. Pindah tahap SPK hanya oleh admin (PPIC / kepala produksi) di papan SPK; operator tidak.
2. Perangkat utama operator: HP pribadi.
3. "Stok cukup untuk berapa hari" dihitung dari jadwal SPK (resep × sisa target SPK terjadwal);
   cadangan rata-rata pemakaian 7 hari bila tidak ada SPK yang memakai barang itu (diberi label).
4. Pengingat piutang: teks untuk disalin; tombol WhatsApp ditampilkan "segera" dan belum berfungsi.
5. Logo Fenghuang + warna merek terpisah dari warna status.

Butir lain masih berupa varian di prototipe (halaman Keputusan di artifact): angka ringkas/lengkap,
jumlah KPI owner, papan vs tabel default, rework sebagai kolom/penanda, alur layar operator, input roll,
jumlah status stok, lokasi filter/kolom, batas umur piutang, tab Legacy Internal, pilihan cara SO,
pengelompokan temuan, tema Fenghuang vs netral.

## Catatan implementasi per layar

| Layar             | Route sekarang                                                      | Inti usulan                                                                                                                                  | Jalur                                    | Risiko / invariant                                                                                                               |
| ----------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard owner   | `/dashboard` (DashboardClient, role-dashboard-config)               | Judul = jumlah hal perlu perhatian; perhatian naik ke layar pertama; 4 KPI dengan perubahan; lantai produksi per tahap; aktivitas terbaru    | Normal                                   | Angka harus dari kontrak `docs/dashboard-metric-contract.md`; filter tenant pada setiap query                                    |
| Papan SPK         | `/production/orders` + board proses                                 | Papan per tahap sebagai tampilan utama; seret-lepas + tombol "Pindah ke…" khusus PPIC/Owner; konfirmasi bila hasil < target; riwayat per SPK | Kritis                                   | Transisi tahap = status produksi: permission server-side, `logActivity` di dalam transaksi, tidak boleh lompat tahap tanpa audit |
| Operator HP       | `/kiosk/jobs`                                                       | Layar satu-SPK, stepper ±5 kg (atau input angka), simpan roll, lapor kendala (mesin henti), serah terima shift                               | Kritis                                   | Roll memengaruhi HPP, stok, dan upah borongan; idempotensi simpan (cegah ketuk ganda), validasi berat 1–200 kg                   |
| Stok              | `/warehouse/inventory`                                              | Kolom "cukup untuk" dari jadwal SPK; tab jenis barang; batang terhadap minimum; Buat PR dari baris                                           | Normal (hitungan baru → regression test) | Kebutuhan bahan = resep BOM × sisa target SPK tahap rilis/mixing; jangan menghitung bahan yang sudah dikonsumsi                  |
| Pembelian         | `/purchasing/requests`, `/purchasing/orders`, `/warehouse/incoming` | Satu layar bertab PR → PO → Terima; konsolidasi PR jadi PO; penerimaan membuka SPK menunggu bahan                                            | Kritis                                   | Penerimaan menambah stok + jurnal; persetujuan PO sesuai permission                                                              |
| Surat jalan       | `/sales/deliveries`                                                 | SO siap kirim di atas; langkah Menunggu → Dimuat → Dalam perjalanan → Terkirim → Invoice; kendaraan & sopir sebelum dimuat                   | Kritis                                   | Stok dipotong saat berangkat (ikuti SOP hot loading); jangan memotong dua kali                                                   |
| Invoice & piutang | `/finance/invoices/sales`                                           | Batang umur piutang; tab Jatuh tempo default; panel detail dengan catat pembayaran dan teks pengingat                                        | Kritis                                   | Pembayaran = jurnal kas/bank; tanggal WIB; pengingat tidak mengirim apa pun otomatis                                             |
| Penjualan (SO)    | `/sales/orders`                                                     | Tab fase; panel SO bergaris waktu (penawaran → SPK → kirim → invoice); cek stok saat membuat SO                                              | Normal                                   | Rilis SPK dari SO tetap lewat service yang ada                                                                                   |
| Temuan            | `/findings`                                                         | Judul jumlah temuan; klaim/tunda/buka; varian kelompok per status atau per jenis                                                             | Normal                                   | Batas tunda 14 hari + catatan wajib tetap                                                                                        |
| HRD & /my         | `/hrd/attendance`, `/hrd/payroll`, `/my`                            | HRD bertab (absensi, borongan, izin, tarif); /my di HP dengan absen, hasil, estimasi gaji                                                    | Kritis (payroll)                         | Estimasi upah dari roll terverifikasi; koreksi absen tercatat audit                                                              |

## Tema warna (token diterapkan 4 Des 2026; lihat DESIGN_SYSTEM.md › Brand Colors)

Mockup memakai tema Fenghuang: sidebar navy (`--brand-navy` lebih gelap), penanda menu aktif emas,
tombol utama/tautan/tab aktif teal. Status tetap `--kiosk-*`. Menerapkannya ke aplikasi menyentuh
`--primary`, `--sidebar-*`, dan `--ring` di `src/app/globals.css` serta komponen shadcn; kerjakan
sebagai perubahan tersendiri dengan cek kontras (WCAG AA) dan visual review per modul.

## Sudah di kode (commit ini)

- Token `--brand-gold`, `--brand-gold-light`, `--brand-teal`, `--brand-teal-light`, `--brand-navy`,
  `--logo-gold`, `--logo-teal` di `src/app/globals.css` (+ utilitas Tailwind `brand-*`, `logo-*`).
- `PolyFlowLogo` memakai simbol Fenghuang (API props tidak berubah).
- `public/polyflow-icon.svg` dan ikon PWA `icon-192.png` / `icon-512.png` (ubin navy).
- `docs/DESIGN_SYSTEM.md`: bagian Brand Colors (Fenghuang).

Belum: favicon sederhana (`favicon.ico` masih lama), cek merek dagang, motion logo di login/splash.
