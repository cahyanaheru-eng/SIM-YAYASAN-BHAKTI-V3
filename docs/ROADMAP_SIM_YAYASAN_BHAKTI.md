# Roadmap Pengembangan — SIM YAYASAN BHAKTI

**SIM YAYASAN BHAKTI (Sistem Informasi Manajemen Yayasan Terintegrasi)** dibangun di atas fondasi modul **Keuangan & SPJ BOS / ARKAS** yang sudah berjalan dan teruji, tanpa mengganggu operasional unit yang sudah ada.

---

## Peta Pengembangan 8 Tahap

| Tahap | Ruang Lingkup | Status |
|---|---|---|
| **Tahap 1** | **Penyempurnaan Multi-Lembaga Menjadi 7 Unit**: Aktivasi PKBM, penamaan ulang MTs Miftahul Huda, MA Unggulan, SMK Bhakti, penambahan unit Pondok Pesantren (`PONPES`), audit isolasi `jenjang_id` hingga 6 tabel anak, dan penguncian data contoh (`SPJ_SEED_SAMPLE_DATA`). | **Selesai (Fondasi Aktif)** |
| **Tahap 2** | **Dashboard & Manajemen Pusat Yayasan**: Konsolidasi 7 unit (`YayasanDashboardView`), ekspor Excel/PDF gabungan 7 unit, manajemen akun & profil lintas unit. | **Selesai (Fondasi Aktif)** |
| **Tahap 3** | **Data Induk Terpusat (Santri, Siswa, Ustadz/Guru, Pegawai)**: Tabel `orang_induk` + `orang_peran_unit`, deduplikasi otomatis berbasis NIK/NISN, tautan `ustadz.orang_id` & `siswa.orang_id`, serta antarmuka pengelolaan lintas unit (`MasterOrangView`). | **Selesai (Fondasi Aktif)** |
| **Tahap 4** | **Modul Pondok Pesantren**: Manajemen asrama/kamar, musyrif, kurikulum kepesantrenan, izin santri, dan tagihan syahriah terhubung ke `orang_induk`. | Rencana Lanjutan |
| **Tahap 5** | **Modul Pendidikan Madin & PKBM**: Presensi diniyah, rapor MDT Ula/Wustha, serta jadwal tutorial & portofolio Paket A/B/C PKBM. | Rencana Lanjutan |
| **Tahap 6** | **Modul MTs, MA, dan SMK**: Jadwal pelajaran, penilaian/rapor, serta modul prakerin/PKL untuk SMK Bhakti. | Rencana Lanjutan |
| **Tahap 7** | **Kepegawaian, Aset & Persuratan Yayasan**: Pengembangan KIB aset terpusat, pengajuan cuti/honor terintegrasi SK Yayasan, dan agenda surat masuk/keluar yayasan. | Rencana Lanjutan |
| **Tahap 8** | **Integrasi Laporan Menyeluruh, Migrasi Cloud (PostgreSQL + Object Storage) & Uji Beban**: Migrasi ke PostgreSQL + penyimpanan berkas persisten untuk akses serentak skala produksi, uji penetrasi RBAC, dan pelaporan eksekutif terpadu. | Rencana Lanjutan |
