# Laporan Pengujian Keamanan, Isolasi Data, & Log Perbaikan

**Tanggal Verifikasi:** 7 Desember 2026  
**Database Teruji:** `SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db`  
**Cadangan Pra-Upgrade:** `SPJ_MIFTAHUL_ULUM/storage/backups/pre_sim_yayasan_bhakti.db`  
**Status Akhir:** **LULUS 100%** (Kompilasi, TypeScript Lint, Security/IDOR/RBAC API Test, Deduplikasi Data Induk, & Integritas SQLite)

---

## 1. Ringkasan Hasil Pengujian Sistem

### A. Build & Static Analysis
| Pemeriksaan | Perintah / Alat | Hasil |
|---|---|---|
| TypeScript Type Check | `npm run lint` (`tsc --noEmit`) | **PASS** (0 error) |
| Production Bundle & Build | `npm run build` / `compile_applet` | **PASS** (0 error) |

### B. Pengujian Keamanan API, Multi-Unit, & Data Induk Terpusat (Live Port 3000)
| Kategori Uji | Skenario Pengujian | Hasil |
|---|---|---|
| **Login 7 Unit & Yayasan** | Login `yayasan`, `admin_pkbm`, `admin_ponpes`, `admin_mts`, `admin_ma`, `admin_smk` | **PASS** (`200 OK`, role & `jenjang_id` sesuai) |
| **Daftar 7 Unit Aktif** | `GET /api/jenjang` & `GET /api/yayasan/dashboard?tahun=2026` | **PASS** (Tepat 7 unit aktif: `ULA`, `WST`, `PKBM`, `MTS` = `MTs Miftahul Huda`, `MA` = `MA Unggulan`, `SMK` = `SMK Bhakti`, `PONPES` = `Pondok Pesantren`) |
| **RBAC & Cross-Tenant Isolation** | `admin_ponpes` (`jenjang_id=7`) mengakses `/api/transaksi?jenjangId=1` & `/api/yayasan/dashboard`; `admin_pkbm` (`id=3`) mengakses `/api/transaksi?jenjangId=7` | **PASS** (Semua ditolak `403 Forbidden`) |
| **Data Induk Orang & Deduplikasi** | `POST /api/yayasan/orang`, penambahan peran lintas unit `POST /api/yayasan/orang/:id/peran`, penolakan duplikasi NIK (`409 Conflict`), dan sinkronisasi otomatis | **PASS** (`570` orang unik, `654` penempatan unit, `84` terdaftar lintas unit) |
| **Kebersihan Data Contoh (`PONPES`)** | Pemeriksaan unit baru `jenjang_id = 7` dengan `SPJ_SEED_SAMPLE_DATA=false` | **PASS** (`0` transaksi/pagu dummy, data historis `ULA` dst. terjaga utuh) |

### C. Integritas Database SQLite Terpusat
- `PRAGMA integrity_check`: **`ok`**
- `PRAGMA foreign_key_check`: **`0` baris error**
- Isolasi `jenjang_id` langsung pada 6 tabel anak (`detail_transaksi`, `kwitansi`, `nota`, `pajak`, `dokumen_pendukung`, `persetujuan`): **0 baris NULL / tidak cocok dengan tabel induk `transaksi`**.

---

## 2. Log Perubahan Ekspansi SIM YAYASAN BHAKTI

1. **Cadangan & Gating Data Contoh**: Backup penuh ke `pre_sim_yayasan_bhakti.db` dan gating 4 seeder contoh + rekanan awal di balik `SPJ_SEED_SAMPLE_DATA=true`.
2. **Ekspansi ke 7 Unit Lembaga Aktif**: Aktivasi `PKBM`, pembaruan nama `MTs Miftahul Huda`, `MA Unggulan`, `SMK Bhakti`, serta penambahan unit `Pondok Pesantren` (`PONPES`, `jenjang_id=7`) beserta akun operasionalnya.
3. **Audit & Penambahan `jenjang_id` Langsung pada Tabel Anak**: Penambahan kolom `jenjang_id`, backfill otomatis, indeks, dan penulisan `jenjang_id` pada seluruh `INSERT` untuk `detail_transaksi`, `kwitansi`, `nota`, `pajak`, `dokumen_pendukung`, dan `persetujuan`.
4. **Identitas Orang Terpusat (`orang_induk` & `orang_peran_unit`)**: Deduplikasi santri, siswa, ustadz/guru, dan pegawai lintas unit dengan UI manajemen di `Data Induk Orang`.
