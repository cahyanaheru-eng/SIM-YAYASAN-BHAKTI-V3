# Panduan Backup, Restore & Migrasi Data — SIM YAYASAN BHAKTI

## 1. Lokasi Data & Cadangan Pra-Upgrade

- **Database Utama Terpusat**: `SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db`
- **Folder Lampiran**: `SPJ_MIFTAHUL_ULUM/storage/`
- **Cadangan Pra-Upgrade SIM YAYASAN BHAKTI**: `SPJ_MIFTAHUL_ULUM/storage/backups/pre_sim_yayasan_bhakti.db`
- **Cadangan Pra-Migrasi Awal**: `SPJ_MIFTAHUL_ULUM/storage/backups/pre_multilembaga_migration.db`

Seluruh data historis **MDT Ula** (`jenjang_id=1`), **MDT Wustha** (`jenjang_id=2`), **PKBM** (`jenjang_id=3`), **MTs Miftahul Huda** (`jenjang_id=4`), **MA Unggulan** (`jenjang_id=5`), dan **SMK Bhakti** (`jenjang_id=6`) dipertahankan utuh tanpa kehilangan satu baris pun, sementara unit baru **Pondok Pesantren** (`jenjang_id=7`) dibuat bersih tanpa data contoh fiktif.

---

## 2. Prosedur Backup & Restore

- **Backup Manual / Otomatis (.zip)**: Mengarsipkan SQLite hot-backup (`db.backup()`) beserta seluruh berkas bukti di `/storage/`.
- **Restore (Khusus `SUPER_ADMIN_YAYASAN`)**: Memulihkan arsip `.zip` atau `.db` dan otomatis menjalankan sinkronisasi skema idempoten.

---

## 3. Pengaturan Data Contoh (`SPJ_SEED_SAMPLE_DATA`)

Secara default (`SPJ_SEED_SAMPLE_DATA="false"`), inisialisasi server **hanya** membuat:
- Skema 39 tabel & indeks isolasi `jenjang_id`.
- 7 unit lembaga aktif (`ULA`, `WST`, `PKBM`, `MTS`, `MA`, `SMK`, `PONPES`), profil awal unit kosong yang aman, serta akun operator/admin/bendahara/kepala.
- Referensi global (`tahun_anggaran`, `sumber_dana`, `kategori_belanja`, `konfigurasi_pajak`, `pengaturan_nomor`) serta sinkronisasi awal `orang_induk`.

Seeder data simulasi/contoh hanya berjalan apabila variabel lingkungan `SPJ_SEED_SAMPLE_DATA=true` diaktifkan secara eksplisit pada lingkungan pengujian/demo.

---

## 4. Rencana Migrasi Cloud (PostgreSQL & Object Storage Persisten)

Untuk skala pemakaian serentak lintas banyak operator yayasan dan 7 unit di cloud:
1. **Database Relasional**: Migrasi bertahap dari `better-sqlite3` ke **PostgreSQL** dengan skema identik (kolom `jenjang_id` + indeks komposit + `orang_induk`/`orang_peran_unit`), koneksi terkelola via pool, dan migrasi versi SQL.
2. **Penyimpanan Dokumen Persisten**: Memindahkan direktori `SPJ_MIFTAHUL_ULUM/storage/*` ke object storage persisten (mis. GCS/S3-compatible bucket) dengan URL bertanda tangan (*signed URL*) serta tetap mempertahankan kontrol akses berbasis `jenjang_id` dan peran RBAC.
