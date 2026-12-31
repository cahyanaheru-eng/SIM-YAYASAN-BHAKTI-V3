# Panduan Pengguna — SIM YAYASAN BHAKTI

**SIM YAYASAN BHAKTI** mengintegrasikan data induk yayasan serta pengelolaan keuangan dan SPJ BOS/BOSP untuk **7 unit lembaga aktif** dalam satu aplikasi dan satu database terpusat:
1. **MDT Ula** (`Madrasah Diniyah Ula Miftahul Ulum`)
2. **MDT Wustha** (`Madrasah Diniyah Wustha Miftahul Ulum`)
3. **PKBM** (`PKBM Miftahul Ulum`)
4. **MTs Miftahul Huda**
5. **MA Unggulan**
6. **SMK Bhakti**
7. **Pondok Pesantren**

---

## 1. Masuk ke Aplikasi (Login)

1. Buka aplikasi melalui browser (`http://localhost:3000`).
2. Pilih Tahun Anggaran, lalu masukkan **Username** dan **Kata Sandi** sesuai peran Anda (`yayasan`, `admin_pkbm`, `admin_mts`, `admin_ma`, `admin_smk`, `admin_ponpes`, dll.).
3. Setelah berhasil masuk:
   - Akun **Yayasan** (`SUPER_ADMIN_YAYASAN`) langsung diarahkan ke **Dashboard Yayasan (Konsolidasi 7 Unit)** dan memiliki pemilih unit di bilah atas serta sidebar.
   - Akun **Unit Lembaga** langsung masuk ke ruang kerja unitnya masing-masing dengan isolasi data penuh.

---

## 2. Panduan Super Admin Yayasan

1. **Dashboard Yayasan**:
   - Menampilkan KPI gabungan 7 unit lembaga: Total Anggaran, Dana Diterima, Realisasi Pengeluaran, Sisa Anggaran, Persentase Penyerapan, Jumlah Transaksi, Progres SPJ, serta ringkasan **Identitas Orang Terpusat**.
   - Menyediakan filter Tahun Anggaran, Unit Lembaga, Jenis Laporan, Periode Laporan, serta ekspor **Excel (.xlsx)** dan **PDF Rekap**.
2. **Data Induk Orang Terpusat (`Data Induk Orang`)**:
   - Mengelola profil tunggal santri, siswa, ustadz/guru, pegawai, dan pengurus lintas 7 unit (`YYS-00001`, dst.) tanpa duplikasi berdasarkan NIK/NISN.
   - Gunakan **Sinkronkan dari Ustadz & Siswa** untuk menautkan data unit yang sudah ada secara otomatis, lalu klik **+ Unit** pada baris seseorang untuk menambahkan peran di unit lain (misalnya santri Pondok Pesantren yang sekaligus bersekolah di MTs Miftahul Huda).
3. **Melihat & Mengelola Unit Lembaga**:
   - Pilih unit dari pemilih unit atau klik **Buka Lembaga** di tabel konsolidasi untuk mengelola Profil, Anggaran, Transaksi, ARKAS, Buku Kas, dan SPJ unit tersebut.

---

## 3. Panduan Admin, Bendahara & Kepala Unit

1. **Admin & Bendahara Unit**:
   - Lengkapi **Profil Lembaga** (termasuk NSM/NPSN/NSPP, Kepala/Ketua/Pimpinan unit, Bendahara, Bank, Logo & Stempel).
   - Kelola Pagu Anggaran, Pencairan Dana, ARKAS/RKAS, Transaksi Penerimaan & Pengeluaran, Mutasi Kas, Kwitansi, Nota, Buku Kas, Pajak, Lampiran Kegiatan, dan Cetak Paket SPJ Lengkap (PDF F4 / Word / Excel).
2. **Kepala / Ketua / Pimpinan Unit**:
   - Pantau realisasi anggaran, periksa bukti transaksi & buku kas, serta berikan persetujuan di menu **Persetujuan Transaksi**.
